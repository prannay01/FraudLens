"""Chronological PaySim benchmark. Run prepare.py first."""
import json
import os
from pathlib import Path

import numpy as np
import optuna
import pandas as pd
import torch
from catboost import CatBoostClassifier
from lightgbm import LGBMClassifier
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, confusion_matrix, roc_auc_score, brier_score_loss
from sklearn.preprocessing import StandardScaler
from torch import nn
from xgboost import XGBClassifier

SEED = 42
OUTPUT = Path("model")
rng = np.random.default_rng(SEED)
torch.manual_seed(SEED)
torch.set_num_threads(4)


def anomaly_scores(train, partitions):
    normal = train[rng.choice(len(train), min(50000, len(train)), replace=False)]
    forest = IsolationForest(n_estimators=48, random_state=SEED, n_jobs=4).fit(normal)
    scale = StandardScaler().fit(normal)
    network = nn.Sequential(nn.Linear(train.shape[1], 12), nn.ReLU(), nn.Linear(12, 3),
                            nn.ReLU(), nn.Linear(3, 12), nn.ReLU(), nn.Linear(12, train.shape[1]))
    optimizer = torch.optim.Adam(network.parameters(), lr=.004)
    tensor = torch.from_numpy(scale.transform(normal))
    for _ in range(10):
        for batch in tensor[torch.randperm(len(tensor))].split(512):
            optimizer.zero_grad()
            error = (network(batch) - batch).square().mean()
            error.backward()
            optimizer.step()
    result = []
    with torch.no_grad():
        for part in partitions:
            values = torch.from_numpy(scale.transform(part))
            mse = torch.cat([(network(b) - b).square().mean(1) for b in values.split(8192)])
            result.append(np.column_stack((-forest.score_samples(part), mse.numpy())))
    return result


def evaluate(name, predictions, labels, amounts):
    # Calibrate and set operating points on separate periods before the final test.
    _, calibration, policy, test = predictions
    calibrator = LogisticRegression(C=10).fit(calibration[:, None], labels[1])
    risk = calibrator.predict_proba(policy[:, None])[:, 1]
    order = np.argsort(-risk)
    positives = labels[2][order].cumsum()
    f1 = 2 * positives / (np.arange(len(order)) + 1 + labels[2].sum())
    ends = np.r_[risk[order][:-1] != risk[order][1:], True]
    cutoff = float(risk[order[np.argmax(np.where(ends, f1, -1))]])
    review = min(cutoff, float(np.quantile(risk, .99)))
    prob = calibrator.predict_proba(test[:, None])[:, 1]
    flagged = prob >= cutoff
    y = labels[3]
    tn, fp, fn, tp = map(int, confusion_matrix(y, flagged, labels=[0, 1]).ravel())
    result = dict(name=name, ap=average_precision_score(y, prob), auc=roc_auc_score(y, prob),
                  precision=tp/max(1, tp+fp), recall=tp/max(1, tp+fn), f1=2*tp/max(1, 2*tp+fp+fn),
                  brier=brier_score_loss(y, prob), tn=tn, fp=fp, fn=fn, tp=tp,
                  missed_amount=float(amounts[(y == 1) & ~flagged].sum()),
                  threshold=cutoff, review=review, slope=float(calibrator.coef_[0, 0]),
                  intercept=float(calibrator.intercept_[0]))
    print(name, result, flush=True)
    return result


def train():
    data = pd.read_pickle("data/prepared.pkl")
    dates = data.pop("step").to_numpy()
    amounts = data.pop("amount").to_numpy()
    y = data.pop("isFraud").to_numpy()
    edges = [0, *[int(dates.searchsorted(dates[int(len(y)*q)])) for q in (.70, .75, .80, .85)], len(y)]
    periods = [slice(a, b) for a, b in zip(edges, edges[1:])]
    splits = [dict(start=int(dates[s][0]), end=int(dates[s][-1]), rows=len(y[s]), fraud=int(y[s].sum())) for s in periods]
    print(splits, flush=True)
    assert all(0 < part["fraud"] < part["rows"] for part in splits)
    train_y = y[periods[0]]
    selected = np.r_[np.flatnonzero(train_y), rng.choice(np.flatnonzero(train_y == 0), 300000, replace=False)]
    rng.shuffle(selected)
    x = data.iloc[selected].reset_index(drop=True)
    target = y[selected]
    parts = [data.iloc[s] for s in periods[1:]]
    labels = [y[s] for s in periods[1:]]
    test_amount = amounts[periods[-1]]
    results = []

    def record(name, predictions):
        results.append(evaluate(name, predictions, labels, test_amount))

    def fit_cat(params, frame=x):
        return CatBoostClassifier(**params, random_seed=SEED, verbose=False, thread_count=4,
                                  allow_writing_files=False).fit(frame, target)

    def objective(trial):
        model = fit_cat(dict(depth=trial.suggest_int("depth", 4, 8),
                             iterations=trial.suggest_int("iterations", 80, 180, step=20),
                             learning_rate=trial.suggest_float("learning_rate", .04, .18),
                             scale_pos_weight=trial.suggest_float("scale_pos_weight", 1, 8)))
        return average_precision_score(labels[0], model.predict_proba(parts[0])[:, 1])

    study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=SEED))
    study.optimize(objective, n_trials=5)
    cat = fit_cat(study.best_params)
    record("CatBoost", [cat.predict(p, prediction_type="RawFormulaVal") for p in parts])
    OUTPUT.mkdir(exist_ok=True)
    cat.save_model(str(OUTPUT / "fraud.cbm"))
    models = {
        "Logistic regression": LogisticRegression(max_iter=500, class_weight="balanced"),
        "LightGBM": LGBMClassifier(n_estimators=120, num_leaves=20, random_state=SEED, verbosity=-1, n_jobs=4),
        "XGBoost": XGBClassifier(n_estimators=120, max_depth=5, random_state=SEED, n_jobs=4),
    }
    for name, model in models.items():
        model.fit(x, target)
        scores = [np.clip(model.predict_proba(p)[:, 1], 1e-10, 1 - 1e-10).astype(float) for p in parts]
        record(name, [np.log(p / np.maximum(1-p, 1e-10)) for p in scores])
    anomalies = anomaly_scores(x.to_numpy()[target == 0], [x.to_numpy(), *[p.to_numpy() for p in parts]])
    for i, name in enumerate(["Isolation Forest", "Autoencoder"]):
        record(name, [a[:, i] for a in anomalies[1:]])
    hybrid = fit_cat(study.best_params, np.column_stack((x, anomalies[0])))
    record("Hybrid", [hybrid.predict(np.column_stack((p, a)), prediction_type="RawFormulaVal")
                      for p, a in zip(parts, anomalies[1:])])
    report = dict(splits=splits, models=results, params=study.best_params, training_rows=len(x),
                  total_amount=float(test_amount[labels[-1] == 1].sum()), deployed="CatBoost")
    (OUTPUT / "metrics.json").write_text(json.dumps(report, indent=2, allow_nan=False))
    if os.getenv("MLFLOW_TRACKING_URI"):
        import mlflow
        with mlflow.start_run():
            mlflow.log_params(study.best_params)
            mlflow.log_artifacts(str(OUTPUT))
            for result in results:
                mlflow.log_metric(result["name"] + "_AP", result["ap"])


if __name__ == "__main__":
    train()
