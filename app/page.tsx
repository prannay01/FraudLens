"use client";
import { useEffect, useState, useRef, FormEvent } from "react";
import {
  ScanEye,
  LayoutDashboard,
  History,
  ChartNoAxesCombined,
  Plus,
  Upload,
  Download,
  ArrowRightLeft,
  ShieldAlert,
  ScanSearch,
  ShieldCheck,
  Search,
  X,
  ChevronRight,
  ChevronLeft,
  Printer,
  FileDown,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";

type Row = {
  step: string | number;
  type: string;
  amount: number;
  nameOrig: string;
  nameDest: string;
  level: string;
  score: number | null;
  rule?: string;
  reasons: { name: string; weight: number }[];
};
type Summary = {
  id: string;
  mode: string;
  count: number;
  time: string;
  high: number;
  review: number;
};
type Metric = {
  name: string;
  ap: number;
  auc: number;
  precision: number;
  recall: number;
  f1: number;
  fp: number;
  fn: number;
  tp: number;
  tn: number;
  threshold: number;
  review: number;
  missed_amount: number;
};
type Benchmark = {
  models: Metric[];
  splits: { start: number; end: number; rows: number; fraud: number }[];
  deployed: string;
};
const base = process.env.NEXT_PUBLIC_API_URL || "";
const percent = (value: number) => (100 * value).toFixed(2) + "%";
const num = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const navigation = ["Overview", "Scan history", "Model results"];
const icons = [LayoutDashboard, History, ChartNoAxesCombined];
const types = ["TRANSFER", "CASH_OUT", "CASH_IN", "PAYMENT", "DEBIT"];
async function request(path: string, options: RequestInit = {}) {
  let owner = localStorage.getItem("fraudlens");
  if (!owner) {
    owner = crypto.randomUUID();
    localStorage.setItem("fraudlens", owner);
  }
  const res = await fetch(base + "/api/" + path, {
    ...options,
    headers: { "X-Workspace": owner, ...options.headers },
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(
      typeof error.detail === "string"
        ? error.detail
        : error.detail?.[0]?.msg ||
            "Analysis unavailable. Check the API connection.",
    );
  }
  return res.json();
}
function saveCsv(rows: Row[]) {
  const escape = (v: unknown) => {
    const s = String(v ?? "");
    return (
      '"' + (/^[=+@\-\s]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
    );
  };
  const csv = [
    "step,type,amount,nameOrig,nameDest,level,score,explanation",
    ...rows.map((r) =>
      [
        r.step,
        r.type,
        r.amount,
        r.nameOrig,
        r.nameDest,
        r.level,
        r.score,
        r.rule ||
          r.reasons.map((i) => i.name + " " + i.weight.toFixed(3)).join("; "),
      ]
        .map(escape)
        .join(","),
    ),
  ].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "fraudlens-results.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export default function Home() {
  const [view, setView] = useState(0),
    [rows, setRows] = useState<Row[]>([]),
    [mode, setMode] = useState("Demo");
  const [history, setHistory] = useState<Summary[]>([]),
    [benchmark, setBenchmark] = useState<Benchmark>();
  const [modal, setModal] = useState(""),
    [detail, setDetail] = useState<Row>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  const [filter, setFilter] = useState("All"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const statement = mode === "Statement";
  const policy = benchmark?.models.find((m) => m.name === benchmark.deployed);
  const low = statement ? "Typical" : "Low";
  const counts = [low, "Review", "High"].map(
    (level) => rows.filter((r) => r.level === level).length,
  );
  const filtered = rows.filter(
    (r) =>
      (filter === "All" || r.level === filter) &&
      [r.nameOrig, r.nameDest, r.type]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const volumes = new Map<Row["step"], number>();
  for (const row of rows)
    volumes.set(row.step, (volumes.get(row.step) ?? 0) + 1);
  const series = Array.from(volumes.keys())
    .sort((a, b) =>
      statement ? String(a).localeCompare(String(b)) : Number(a) - Number(b),
    )
    .map((step) => ({
      step: statement ? String(step).slice(5) : "H" + step,
      Payments: volumes.get(step),
    }));
  const stop = (counts[0] / Math.max(1, rows.length)) * 100;
  const middle = stop + (counts[1] / Math.max(1, rows.length)) * 100;
  function close() {
    setModal("");
    setError("");
  }
  function open(name: string) {
    setError("");
    setModal(name);
  }
  function fail(e: unknown) {
    setError(e instanceof Error ? e.message : "Unable to load results.");
  }
  async function analyze(action: string, body: string) {
    setError("");
    setBusy(true);
    try {
      const result = await request(action, {
        method: "POST",
        body,
        headers: {
          "Content-Type":
            action === "payment" ? "application/json" : "text/plain",
        },
      });
      setRows(result.rows.sort((a: Row, b: Row) => statementOrder(a, b)));
      setMode(result.info.mode);
      setFilter("All");
      setQuery("");
      setPage(0);
      setView(0);
      close();
      if (action === "payment") {
        setDetail(result.rows[0]);
        open("Payment details");
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  function statementOrder(a: Row, b: Row) {
    return a.score === null
      ? Number(b.level === "Review") - Number(a.level === "Review")
      : Number(b.score) - Number(a.score);
  }
  useEffect(() => {
    Promise.all([request("metrics"), request("demo")])
      .then(([metrics, result]) => {
        setBenchmark(metrics);
        setRows(result.rows.sort(statementOrder));
      })
      .catch(fail)
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  function navigate(index: number) {
    setView(index);
    setError("");
    if (index === 1) request("history").then(setHistory).catch(fail);
  }
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file") as File;
    if (file.size > 2000000) return setError("Choose a CSV under 2 MB.");
    try {
      await analyze("upload", await file.text());
    } catch (e) {
      fail(e);
    }
  }
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <ScanEye size={32} />
          FraudLens
        </div>
        <nav>
          {navigation.map((name, i) => {
            const Icon = icons[i];
            return (
              <button
                key={name}
                className={i === view ? "active" : ""}
                onClick={() => navigate(i)}
              >
                <Icon size={19} />
                {name}
              </button>
            );
          })}
        </nav>
        <div className="foot">
          <Activity size={19} />
          <div>
            CatBoost<small>PaySim · Synthetic data</small>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <h1>{navigation[view]}</h1>
            <p>
              {
                [
                  "Review payment activity and investigate flagged transactions.",
                  "Last 50 scans from this browser. Only summary counts are saved.",
                  "Chronological evaluation on simulated PaySim transactions.",
                ][view]
              }
            </p>
          </div>
          <div className="actions">
            <button disabled={busy} onClick={() => open("Check payment")}>
              <Plus />
              Check payment
            </button>
            <button
              disabled={busy}
              className="primary"
              onClick={() => open("Upload CSV")}
            >
              <Upload />
              Upload CSV
            </button>
          </div>
        </header>
        {!modal && error && <p role="alert">{error}</p>}
        {view === 0 && busy && <p role="status">Scoring transactions…</p>}
        {view === 0 && !busy && rows.length > 0 && (
          <>
            <div className="toolbar">
              <div>
                <span className="tag">
                  {mode === "Demo" ? "Demo data" : mode}
                </span>{" "}
                {statement
                  ? "Unusual amounts only · No fraud probabilities"
                  : mode === "Single"
                    ? "Single payment · No recipient history"
                    : "Recipient history within this file"}
              </div>
              <div className="actions">
                <button onClick={() => saveCsv(filtered)}>
                  <Download />
                  Export CSV
                </button>
                <button
                  title="Print or save PDF"
                  aria-label="Print or save PDF"
                  onClick={() => window.print()}
                >
                  <Printer />
                </button>
              </div>
            </div>
            <section className="cards">
              {[
                ["Transactions", rows.length, ArrowRightLeft, "blue"],
                ["High risk", statement ? "—" : counts[2], ShieldAlert, "red"],
                ["Needs review", counts[1], ScanSearch, "amber"],
                [
                  statement ? "Typical" : "Low risk",
                  counts[0],
                  ShieldCheck,
                  "green",
                ],
              ].map(([label, value, Icon, color]: any) => (
                <article key={label}>
                  <span className={"icon " + color}>
                    <Icon size={21} />
                  </span>
                  <div>
                    {label}
                    <strong>{value}</strong>
                  </div>
                </article>
              ))}
            </section>
            <section className="charts">
              <article>
                <div className="line">
                  <h2>Transaction volume</h2>
                  <small>{statement ? "By date" : "By simulation hour"}</small>
                </div>
                <ResponsiveContainer width="100%" height={215}>
                  <AreaChart
                    data={series}
                    margin={{ top: 18, right: 14, bottom: 0, left: -24 }}
                  >
                    <defs>
                      <linearGradient id="fade" x1="0" x2="0" y1="0" y2="1">
                        <stop
                          offset="0"
                          stopColor="#12b594"
                          stopOpacity=".28"
                        />
                        <stop
                          offset="1"
                          stopColor="#12b594"
                          stopOpacity=".01"
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} strokeDasharray="3 5" />
                    <XAxis
                      dataKey="step"
                      minTickGap={20}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip />
                    <Area
                      dataKey="Payments"
                      type="monotone"
                      stroke="#00997f"
                      fill="url(#fade)"
                      strokeWidth={2.5}
                      dot={series.length === 1}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </article>
              <article>
                <h2>{statement ? "Amount checks" : "Risk breakdown"}</h2>
                <div className="breakdown">
                  <div
                    className="ring"
                    style={{
                      background:
                        "conic-gradient(#13aa8a " +
                        stop +
                        "%,#f3aa34 " +
                        stop +
                        "% " +
                        middle +
                        "%,#eb5868 " +
                        middle +
                        "%)",
                    }}
                  >
                    <div>
                      <strong>{rows.length}</strong>Total
                    </div>
                  </div>
                  <div className="legend">
                    {[statement ? "Typical" : "Low risk", "Review", "High risk"]
                      .slice(0, statement ? 2 : 3)
                      .map((s, i) => (
                        <div key={s}>
                          <i />
                          {s}
                          <b>{counts[i]}</b>
                        </div>
                      ))}
                  </div>
                </div>
              </article>
            </section>
            <article className="table">
              <div className="line">
                <h2>Transactions</h2>
                <div className="actions">
                  <label className="search">
                    <Search />
                    <input
                      aria-label="Search transactions"
                      placeholder="Search ID or type"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setPage(0);
                      }}
                    />
                  </label>
                  <select
                    aria-label="Risk level"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setPage(0);
                    }}
                  >
                    {["All", "Review", low, ...(statement ? [] : ["High"])].map(
                      (l) => (
                        <option key={l} value={l}>
                          {l === "All" ? "All levels" : l}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        statement ? "Reference" : "Sender",
                        statement ? "Date" : "Hour",
                        "Type",
                        "Amount",
                        statement ? "Check" : "Risk score",
                        "Status",
                        "",
                      ].map((t) => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, i) => (
                      <tr
                        key={i}
                        className={Math.floor(i / 10) === page ? "" : "hidden"}
                        onClick={() => {
                          setDetail(r);
                          open("Payment details");
                        }}
                      >
                        <td>
                          <button className="plain">{r.nameOrig}</button>
                        </td>
                        <td>{r.step}</td>
                        <td>{r.type.replace("_", " ")}</td>
                        <td>{num(r.amount)}</td>
                        <td>
                          {r.score === null ? "Amount" : percent(r.score)}
                        </td>
                        <td>
                          <span className={"badge " + r.level}>{r.level}</span>
                        </td>
                        <td>
                          <ChevronRight size={16} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="line pager">
                {filtered.length
                  ? page * 10 +
                    1 +
                    "–" +
                    Math.min(page * 10 + 10, filtered.length) +
                    " of " +
                    filtered.length
                  : "No matching transactions"}
                <div className="actions">
                  <button
                    aria-label="Previous page"
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    aria-label="Next page"
                    disabled={(page + 1) * 10 >= filtered.length}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
            </article>
          </>
        )}
        {view === 1 && (
          <article>
            {!history.length && (
              <p>No scans yet. Upload a CSV or check a payment.</p>
            )}
            {history.map((h) => (
              <div key={h.id} className="line history">
                <b>{h.mode}</b>
                {new Date(h.time).toLocaleString()}
                <span>
                  {h.count} payments · {h.high} high · {h.review} review
                </span>
              </div>
            ))}
          </article>
        )}
        {view === 2 && benchmark && policy && (
          <>
            <article className="table">
              <h2>Test results</h2>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Model",
                        "Avg precision",
                        "ROC-AUC",
                        "Precision",
                        "Recall",
                        "F1",
                        "False alarms",
                        "Missed",
                      ].map((s) => (
                        <th key={s}>{s}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {benchmark.models.map((m) => (
                      <tr key={m.name}>
                        <td>
                          {m.name}
                          {m.name === policy.name ? " · Live" : ""}
                        </td>
                        {[m.ap, m.auc, m.precision, m.recall, m.f1].map(
                          (v, i) => (
                            <td key={i}>{v.toFixed(3)}</td>
                          ),
                        )}
                        <td>{num(m.fp)}</td>
                        <td>{num(m.fn)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
            <article>
              <h2>CatBoost decision thresholds</h2>
              <p>
                Review from {percent(policy.review)} · High risk from{" "}
                {percent(policy.threshold)}. Only high risk counts as a positive
                in the test metrics.
              </p>
              <p>
                {num(policy.tp)} frauds flagged, {num(policy.fn)} missed. Missed
                fraud value totaled {num(policy.missed_amount)} simulated units.
                Scores can change with the available recipient history.
              </p>
              {benchmark.splits.map((s, i) => (
                <div className="line history" key={s.start}>
                  <b>
                    {
                      [
                        "Training pool",
                        "Tuning",
                        "Calibration",
                        "Threshold selection",
                        "Final test",
                      ][i]
                    }
                  </b>
                  Hours {s.start}–{s.end}
                  <span>
                    {num(s.rows)} payments · {num(s.fraud)} frauds
                  </span>
                </div>
              ))}
            </article>
          </>
        )}
      </main>
      <dialog ref={dialog} onCancel={close}>
        <div className="line">
          <h2>{modal}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {modal === "Upload CSV" && (
          <form onSubmit={upload}>
            <p>
              Upload up to 5,000 simulated payments (2 MB). Use the sample
              headers and anonymous IDs.
            </p>
            <a href="/sample.csv" download>
              <FileDown size={16} /> Download sample CSV
            </a>
            <input
              aria-label="Choose CSV"
              name="file"
              type="file"
              accept=".csv"
              required
            />
            <p>
              Statements with Date, Transaction_ID, Debit and Credit receive an
              amount check only. Files are sent to the analysis server.
            </p>
            <button className="primary" disabled={busy}>
              {busy ? "Analyzing…" : "Analyze CSV"}
            </button>
          </form>
        )}
        {modal === "Check payment" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              analyze(
                "payment",
                JSON.stringify(
                  Object.fromEntries(new FormData(e.currentTarget)),
                ),
              );
            }}
          >
            <label>
              Payment type
              <select name="type">
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Amount
              <input
                required
                name="amount"
                type="number"
                step=".01"
                min="0"
                max="1000000000000"
              />
            </label>
            <label>
              Simulation hour (starts at 1)
              <input
                required
                name="step"
                type="number"
                min="1"
                max="1000000"
                defaultValue="1"
              />
            </label>
            <label>
              Sender ID
              <input required name="nameOrig" defaultValue="C1001" />
            </label>
            <label>
              Recipient ID
              <input required name="nameDest" defaultValue="C2001" />
            </label>
            <small>
              Uses zero prior recipient payments. Use anonymous IDs.
            </small>
            <button className="primary" disabled={busy}>
              Analyze payment
            </button>
          </form>
        )}
        {modal === "Payment details" && detail && (
          <>
            <p>
              {detail.nameOrig} → {detail.nameDest}
            </p>
            <strong>
              {num(detail.amount)} · {detail.type}
            </strong>
            <p>
              <span className={"badge " + detail.level}>{detail.level}</span>{" "}
              {detail.score !== null && percent(detail.score)}
            </p>
            {detail.rule || (
              <>
                <h2>What influenced the score?</h2>
                <p>
                  Top SHAP effects in calibrated log-odds. Arrows show how each
                  feature moved the score.
                </p>
                {detail.reasons.map((i) => (
                  <div className="line history" key={i.name}>
                    {i.name}
                    <b>
                      {i.weight > 0 ? (
                        <ArrowUpRight color="#c23c52" />
                      ) : (
                        <ArrowDownRight color="#028165" />
                      )}
                      {i.weight.toFixed(3)}
                    </b>
                  </div>
                ))}
                <p>
                  Simulated risk estimate. Confirm any suspicions independently.
                </p>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </dialog>
    </div>
  );
}
