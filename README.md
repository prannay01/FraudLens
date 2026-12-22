# FraudLens

A payment risk dashboard for simulated mobile-money transactions. The included CatBoost model runs on the FastAPI server. Upload a PaySim CSV, inspect ranked payments and their SHAP contributions, compare seven approaches, export filtered results, or use the browser print dialog to save a PDF. The demo opens with 403 invented payments, including deliberately large transfers.

The project uses [PaySim](https://www.kaggle.com/datasets/ealaxi/paysim1) and takes inspiration from [juniorcl's classification study](https://github.com/juniorcl/transaction-fraud-detection). This implementation evaluates pre-payment features on a chronological split. Results are for simulated data and should not drive real approvals or declines.

## Start the full app

With Docker installed, run these commands from the extracted project folder.

```sh
docker build -t fraudlens .
docker run --rm -p 127.0.0.1:8000:8000 fraudlens
```

Open http://127.0.0.1:8000. The standalone container stores summaries in temporary SQLite storage. To use PostgreSQL, set POSTGRES_PASSWORD to a long random URL-safe value in an untracked .env file and run `docker compose up --build`. Compose stores data in a named volume.

For local development use Python 3.13 and Node 22 or newer. Activate a virtual environment before installing dependencies.

```sh
python -m pip install -r requirements.txt
npm ci
npm run build
python -m uvicorn api:app --host 127.0.0.1 --port 8000
```

The API also serves the built site. Rebuild after editing the frontend. For hot reload, set WEB_ORIGIN=http://localhost:3000 on FastAPI, set NEXT_PUBLIC_API_URL=http://127.0.0.1:8000 in .env.local, and run `npm run dev`. Remove that override before a combined deployment.

## Try the workflow

1. Open Overview. Click a payment to inspect the three largest SHAP contributions in calibrated log-odds. The feature named Log amount uses log(1 + amount). Risk from an isolated payment assumes zero prior incoming payments.
2. Choose Upload CSV and download the sample. Use synthetic IDs. The API accepts UTF-8, up to 2,000,000 bytes and 5,000 records. The required columns are step, type, amount, nameOrig and nameDest. Step starts at 1 and represents an hour. Types are PAYMENT, TRANSFER, CASH_IN, CASH_OUT and DEBIT. Amounts are simulated units. A recipient's history comes from earlier hours within the uploaded file. For comparable behavior include preceding history.
3. A statement with Date (YYYY-MM-DD), Transaction_ID, Debit and Credit uses a separate descriptive rule. Amounts over the median plus three median absolute deviations for the same direction receive Review. This uses the whole file retrospectively. Use a single currency. No fraud score is generated.
4. Use the level selector and search before exporting CSV or printing. Scan history stores aggregate counts, timestamps and mode under a random browser workspace ID. The UI displays the latest 50 summaries. The server receives raw inputs for scoring and does not persist payment rows in the database. The workspace ID is not user authentication. Restrict the demo to synthetic data. Deploy behind authenticated access and rate limits before opening it to untrusted users.

## Evaluation

| Model | Average precision | ROC-AUC | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| CatBoost (served) | .589 | .976 | .710 | .447 | .549 |
| LightGBM | .560 | .976 | .787 | .376 | .509 |
| XGBoost | .557 | .974 | .844 | .329 | .474 |
| Hybrid | .591 | .976 | .702 | .453 | .551 |

Full precision metrics for all seven models, including logistic regression, Isolation Forest and a PyTorch autoencoder, are in [metrics.json](model/metrics.json). AP summarizes the precision-recall curve. The hybrid adds both anomaly scores to CatBoost. The served configuration was fixed as CatBoost to keep a single explainable inference artifact. The hybrid found 21 additional frauds at the cost of 37 additional false positives. Calibrated Isolation Forest performed poorly and reversed the score ranking in the final period.

| Purpose | Simulation hours | Payments | Frauds |
| --- | ---: | ---: | ---: |
| Training pool | 1–322 | 4,433,703 | 3,633 |
| Optuna tuning | 323–334 | 337,684 | 112 |
| Probability calibration | 335–354 | 297,710 | 210 |
| Risk cutoffs | 355–377 | 337,779 | 248 |
| Held-out test | 378–743 | 955,744 | 4,010 |

The split approximates 70/5/5/5/15% of rows at hour boundaries. We processed all 6,362,620 rows. The training sample includes all 3,633 training frauds plus 300,000 randomly sampled legitimate payments. Anomaly models learn from 50,000 sampled normal examples. The remaining periods preserve the source distribution. Features use transaction type, log amount, cyclic hour and log prior recipient count. The model excludes balance fields, identifiers as direct predictors, post-transaction changes and existing fraud flags.

Five Optuna trials tune CatBoost by average precision. Logistic calibration maps model output to an estimated probability. The high-risk threshold maximizes F1 in the cutoff period. The review threshold uses the 99th percentile capped at the high threshold. Only High counts as positive. CatBoost flagged 1,794 true positives and 732 false positives, with 951,002 true negatives and 2,216 false negatives. Missed fraud volume was 1.615 billion simulated units. This measures exposure, not realized losses. Fraud prevalence rose from 0.071% during calibration to 0.420% in testing. This shift limits probability reliability. Small uploads lack the full recipient history used during evaluation. The scores do not establish performance on real bank records.

## Retraining

Use [the Colab notebook](FraudLens_Colab.ipynb) in a hosted runtime and upload this project ZIP when prompted. Alternatively, download the original single-CSV PaySim ZIP to data/paysim.zip. Run the following in a fresh Python environment from the project root.

```sh
python -m pip install -r training.txt
python prepare.py
python train.py
```

Prepare writes a local pickle cache. Only use caches you generated yourself. Train replaces model/fraud.cbm and model/metrics.json. Keep these two files together. The original ZIP SHA-256 was f7eef9ffad5cfa64a034143a5c9b30491d189420b273d5ad5723ca40b596613d. The measured CPU run used Python 3.13, CatBoost 1.2.10, LightGBM 4.7.0, XGBoost 3.5.0, scikit-learn 1.9.0, Optuna 5.1.0, PyTorch 2.9.1, NumPy 2.5.5 and pandas 3.0.5. Dependencies permit compatible versions and results can vary. For optional MLflow logging set MLFLOW_TRACKING_URI to your tracking server before training.

## Verification and publishing

```sh
python -m unittest test_features -v
npm run build
npx playwright install chromium
npx playwright test
```

Tests use a separate local SQLite file unless TEST_DATABASE_URL points to an isolated PostgreSQL test database. CI also builds and starts the Docker image. Check Actions after pushing.

Extract the ZIP into its own folder outside any existing repository. In GitHub Desktop choose File → Add local repository, create a repository in that folder if prompted, review files including model/ and .github/, commit and choose Publish repository. The ZIP excludes raw data, secrets, database files and dependencies.

For a single-service deployment, connect the repository to a Docker-capable web host. Use the root Dockerfile, set DATABASE_URL to your managed PostgreSQL connection string and use /api/metrics as the health check. The image honors PORT with default 8000. For a separate Vercel frontend, deploy the FastAPI service first, set NEXT_PUBLIC_API_URL to its HTTPS origin without a trailing slash in Vercel, and set WEB_ORIGIN to the exact frontend HTTPS origin on the API. Rebuild the frontend after changing its API origin. Vercel serves the static out/ export. API documentation lives at /docs on the backend.

## Interview summary

I built an explainable fraud screening prototype using PaySim. I separated tuning, calibration and threshold selection by time, compared seven approaches and evaluated them on 955,744 future payments. CatBoost achieved 0.589 average precision and 0.976 ROC-AUC. At the selected cutoff it caught 44.7% of frauds with 71.0% precision. I would next test how changing review capacity and delayed labels affects missed fraud value and analyst workload.
