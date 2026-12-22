import numpy as np
import pandas as pd

TYPES = ["PAYMENT", "TRANSFER", "CASH_OUT", "CASH_IN", "DEBIT"]
COLUMNS = ["step", "type", "amount", "nameOrig", "nameDest"]


def features(frame):
    # Group simultaneous transfers before counting history to avoid within-hour lookahead.
    counts = frame.groupby(["nameDest", "step"], sort=True, observed=True).size()
    prior = counts.groupby(level=0, sort=False).cumsum() - counts
    keys = pd.MultiIndex.from_frame(frame[["nameDest", "step"]])
    hour = (frame.step.to_numpy() - 1) % 24
    values = {
        "Log amount": np.log1p(frame.amount.to_numpy(dtype=float)),
        "Hour sine": np.sin(hour * np.pi / 12),
        "Hour cosine": np.cos(hour * np.pi / 12),
        "Prior recipient transactions": np.log1p(prior.reindex(keys).to_numpy()),
    }
    for kind in TYPES:
        values[kind] = (frame.type == kind).to_numpy()
    return pd.DataFrame(values, dtype=np.float32)
