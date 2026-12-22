import unittest
import pandas as pd
from features import features
from api import parse_csv, policy, model


class Checks(unittest.TestCase):
    def test_history_excludes_simultaneous_and_future(self):
        frame = pd.DataFrame({"type":"TRANSFER", "amount":10, "step":[3,1,2,2], "nameDest":"C1"})
        import numpy as np
        np.testing.assert_allclose(np.expm1(features(frame)["Prior recipient transactions"]), [3,0,1,1])

    def test_scores_match_and_contributions_add_up(self):
        from catboost import Pool
        import math
        text = "step,type,amount,nameOrig,nameDest\n1,TRANSFER,500000,C1,C2"
        row = parse_csv(text)[0][0]
        frame = features(pd.DataFrame([row]))
        parts = model.get_feature_importance(Pool(frame), type="ShapValues")[0]
        log_odds = parts.sum() * policy["slope"] + policy["intercept"]
        self.assertAlmostEqual(row["score"], 1/(1+math.exp(-log_odds)))

    def test_reject_invalid_amount(self):
        with self.assertRaises(ValueError):
            parse_csv("step,type,amount,nameOrig,nameDest\n1,PAYMENT,nan,C1,C2")
