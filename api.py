import csv
import io
import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, Pool
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError, field_validator
from starlette.concurrency import run_in_threadpool

from features import COLUMNS, TYPES, features

app = FastAPI(title="FraudLens")
if os.getenv("WEB_ORIGIN"):
    app.add_middleware(CORSMiddleware, allow_origins=[os.environ["WEB_ORIGIN"]],
                       allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Workspace"])
metrics = json.loads(Path("model/metrics.json").read_text())
policy = next(m for m in metrics["models"] if m["name"] == metrics["deployed"])
model = CatBoostClassifier()
model.load_model("model/fraud.cbm")


def history(workspace, report=None):
    url = os.getenv("DATABASE_URL")
    if url:
        import psycopg
        connection = psycopg.connect(url)
    else:
        connection = sqlite3.connect(os.getenv("DB_PATH", "history.db"), timeout=10)
    with closing(connection) as db:
        def execute(query, params=()):
            return db.execute(query.replace("?", "%s") if url else query, params)
        execute("CREATE TABLE IF NOT EXISTS reports (owner TEXT, created TEXT, summary TEXT)")
        if report:
            execute("INSERT INTO reports VALUES (?, ?, ?)", (str(workspace), report["time"], json.dumps(report)))
        rows = execute("SELECT summary FROM reports WHERE owner=? ORDER BY created DESC LIMIT 50",
                       (str(workspace),)).fetchall()
        db.commit()
        return [json.loads(r[0]) for r in rows]


class Payment(BaseModel):
    step: int = Field(ge=1, le=1000000)
    type: str
    nameOrig: str = Field(pattern=r"^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$")
    nameDest: str = Field(pattern=r"^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$")
    amount: float = Field(ge=0, le=1e12, allow_inf_nan=False)

    @field_validator("type")
    @classmethod
    def validate_type(cls, value):
        if value not in TYPES:
            raise ValueError("Use " + ", ".join(TYPES))
        return value


def predict(payments):
    matrix = features(pd.DataFrame(payments))
    raw = model.predict(matrix, prediction_type="RawFormulaVal", thread_count=2)
    score = 1 / (1 + np.exp(-np.clip(policy["slope"] * raw + policy["intercept"], -50, 50)))
    shap = model.get_feature_importance(Pool(matrix), type="ShapValues", thread_count=2)
    results = []
    for i, value in enumerate(score):
        level = "High" if value >= policy["threshold"] else "Review" if value >= policy["review"] else "Low"
        impact = shap[i, :-1] * policy["slope"]
        reasons = [{"name": matrix.columns[j], "weight": float(impact[j])}
                   for j in np.argsort(-np.abs(impact))[:3]]
        results.append(dict(**payments[i], score=float(value), level=level, reasons=reasons))
    return results


def parse_csv(text):
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")), strict=True)
    fields = reader.fieldnames or []
    statement = {"Date", "Debit", "Credit", "Transaction_ID"}.issubset(fields)
    if len(set(fields)) != len(fields) or (not statement and not set(COLUMNS).issubset(fields)):
        raise ValueError("Use the sample CSV headers or Date, Debit, Credit, Transaction_ID.")
    rows = []
    for index, row in enumerate(reader, 2):
        if index > 5001:
            raise ValueError("Upload at most 5,000 transactions.")
        if None in row:
            raise ValueError(f"Extra columns on row {index}.")
        if statement:
            try:
                debit, credit = float(row["Debit"] or 0), float(row["Credit"] or 0)
                if not 0 <= debit <= 1e12 or not 0 <= credit <= 1e12 or (debit > 0) == (credit > 0):
                    raise ValueError()
                date = datetime.strptime(row["Date"], "%Y-%m-%d").date().isoformat()
                rows.append(dict(step=date, type="DEBIT" if debit else "CREDIT", amount=debit or credit,
                                 nameOrig=row["Transaction_ID"][:64], nameDest="Statement"))
            except (ValueError, TypeError):
                raise ValueError(f"Check date (YYYY-MM-DD), debit and credit on row {index}.")
        else:
            try:
                rows.append(Payment.model_validate(row).model_dump())
            except ValidationError as error:
                issue = error.errors()[0]
                raise ValueError(f"Row {index}, {issue['loc'][0]} — {issue['msg']}")
    if not rows:
        raise ValueError("CSV contains no payments.")
    if not statement:
        return predict(rows), "PaySim"
    for kind in ["DEBIT", "CREDIT"]:
        group = [r for r in rows if r["type"] == kind]
        if group:
            amounts = np.array([r["amount"] for r in group])
            median = np.median(amounts)
            cutoff = median + 3 * np.median(np.abs(amounts - median))
            for row in group:
                row.update(score=None, reasons=[], level="Review" if row["amount"] > cutoff else "Typical",
                           rule=f"{kind.title()} review threshold {cutoff:,.2f} (median + 3 median absolute deviations)")
    return rows, "Statement"


def save(rows, mode, workspace):
    info = dict(id=str(uuid4()), time=datetime.now(timezone.utc).isoformat(), mode=mode,
                count=len(rows), high=sum(r["level"] == "High" for r in rows),
                review=sum(r["level"] == "Review" for r in rows))
    history(workspace, info)
    return {"rows": rows, "info": info}


@app.get("/api/demo")
def demo():
    return {"rows": parse_csv(Path("public/sample.csv").read_text())[0]}


@app.get("/api/metrics")
def benchmark():
    return metrics


@app.get("/api/history")
def get_history(x_workspace: UUID = Header()):
    return history(x_workspace)


@app.post("/api/payment")
def payment(item: Payment, x_workspace: UUID = Header()):
    return save(predict([item.model_dump()]), "Single", x_workspace)


@app.post("/api/upload")
async def upload(request: Request, x_workspace: UUID = Header()):
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 2_000_000:
            raise HTTPException(413, "CSV exceeds 2 MB.")
    try:
        rows, mode = await run_in_threadpool(parse_csv, body.decode("utf-8-sig"))
    except (ValueError, csv.Error) as error:
        raise HTTPException(422, str(error)) from error
    return await run_in_threadpool(save, rows, mode, x_workspace)


if Path("out/index.html").exists():
    app.mount("/", StaticFiles(directory="out", html=True), name="dashboard")
