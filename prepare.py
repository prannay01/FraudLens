from pathlib import Path
import numpy as np
import pandas as pd
from features import features

def prepare():
    data = pd.read_csv("data/paysim.zip", usecols=["step", "amount", "nameDest", "type", "isFraud"],
                       dtype={"type": "category", "nameDest": "category", "step": "int32", "isFraud": "int8"})
    data.sort_values("step", kind="stable", inplace=True, ignore_index=True)
    print("Loaded", len(data), "rows", flush=True)
    matrix = features(data)
    print("Features ready", flush=True)
    for name in ["step", "amount", "isFraud"]:
        matrix[name] = data[name].to_numpy()
    matrix.to_pickle(Path("data") / "prepared.pkl")

if __name__ == "__main__":
    prepare()
