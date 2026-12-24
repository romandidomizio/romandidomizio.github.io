"""Rebuild and check the compact inference inputs for the Curiosity demonstration.

Run with the data directory from the pinned AegisNav project (see README).
The browser receives derived features, model parameters and five-sample
averages. It never receives the raw NumPy archive or Python model objects.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy import stats
from scipy.fft import fft
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, confusion_matrix, precision_recall_curve
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data/curiosity.json"
SOURCE = "a71ac9d291b7a138276a6e908ca555c3bbad5f00"
FILES = {
    "test/P-10.npy": "2a34698f41fd1a16324f26d86a9443f3c633e7554f524e53d4773b40ca83a52a",
    "labeled_anomalies.csv": "057ce2d6c8875982bf4e5404aefea14efdcbce413d80826d2b737c95b59b7539",
}
LENGTH, STEP, SEED = 50, 5, 42


def read_channel(folder):
    for name, expected in FILES.items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Unexpected {name}. Check the source revision.")
    with (folder / "labeled_anomalies.csv").open(newline="", encoding="utf-8") as stream:
        row, = [r for r in csv.DictReader(stream) if r["chan_id"] == "P-10" and r["spacecraft"] == "MSL"]
    ((first, last),) = json.loads(row["anomaly_sequences"])
    signal = np.load(folder / "test/P-10.npy", allow_pickle=False)[:, 0]
    assert len(signal) == int(row["num_values"]) == 6100
    assert (first, last) == (4590, 4720) and np.isfinite(signal).all()
    return signal, first, last


def describe(w, outliers):
    """Same 23 inputs and band boundaries as the published experiment."""
    q1, median, q3 = np.percentile(w, [25, 50, 75])
    change = np.diff(w)
    power = np.abs(fft(w)[:LENGTH // 2]) ** 2
    return [
        w.mean(), w.std(), w.min(), w.max(), median, np.ptp(w), q1, q3, q3 - q1,
        stats.skew(w), stats.kurtosis(w), w[0], w[-1], w[-1] - w[0],
        np.polyfit(np.arange(LENGTH), w, 1)[0], change.mean(), change.std(),
        np.abs(change).max(), np.corrcoef(w[:-1], w[1:])[0, 1],
        power[:8].sum(), power[8:16].sum(), power[16:].sum(), outliers.sum(),
    ]


def split(signal, first, last):
    # The original notebook computes outlier bounds on the complete channel
    # before windowing. Reproduce it, including this limitation.
    q1, q3 = np.percentile(signal, [25, 75])
    pad = 3 * (q3 - q1)
    flags = (signal < q1 - pad) | (signal > q3 + pad)
    starts = np.arange(0, len(signal) - LENGTH + 1, STEP)
    rows = np.array([describe(signal[i:i+LENGTH], flags[i:i+LENGTH]) for i in starts])
    labels = ((starts <= last) & (starts + LENGTH > first)).astype(int)
    train, rest = train_test_split(np.arange(len(rows)), test_size=.4, stratify=labels, random_state=SEED)
    val, test = train_test_split(rest, test_size=.5, stratify=labels[rest], random_state=SEED)
    assert [len(train), len(val), len(test)] == [726, 242, 243]
    assert [int(labels[part].sum()) for part in (train, val, test)] == [22, 7, 7]
    assert np.isfinite(rows).all()
    return starts, StandardScaler().fit(rows[train]).transform(rows), labels, train, val, np.sort(test)


def tree_node(tree, i=0):
    """Serialize pure leaves as votes. Internal nodes have two subtrees."""
    if tree.children_left[i] == -1:
        assert np.isclose(tree.value[i].max(), 1)
        return int(tree.value[i].argmax())
    return [int(tree.feature[i]), float(tree.threshold[i]),
            tree_node(tree, tree.children_left[i]), tree_node(tree, tree.children_right[i])]


def train_models(folder):
    signal, first, last = read_channel(folder)
    starts, x, y, train, val, test = split(signal, first, last)
    forest = RandomForestClassifier(n_estimators=200, max_depth=20, class_weight="balanced",
                                    random_state=SEED).fit(x[train], y[train])
    reviewer = LogisticRegression(class_weight="balanced", max_iter=1000,
                                  random_state=SEED).fit(x[train], y[train])
    precision, recall, thresholds = precision_recall_curve(y[val], forest.predict_proba(x[val])[:, 1])
    candidates = np.flatnonzero(recall[:-1] >= .80)
    cutoff = thresholds[candidates[np.argmax(precision[candidates])]]
    scores = forest.predict_proba(x[test])[:, 1]
    review = reviewer.predict_proba(x[test])[:, 1]
    assert np.isclose(cutoff, .155) and np.isclose(average_precision_score(y[test], scores), 1)
    assert confusion_matrix(y[test], scores >= cutoff).tolist() == [[235, 1], [0, 7]]
    assert confusion_matrix(y[test], review >= .5).tolist() == [[236, 0], [3, 4]]

    # Quantize test vectors only after verifying every tree vote is preserved.
    samples = x[test].round(12)
    for estimator in forest.estimators_:
        assert np.array_equal(estimator.predict(x[test]), estimator.predict(samples))
    assert np.allclose(reviewer.predict_proba(samples)[:, 1], review, atol=1e-6)
    reference = x[train].round(5)
    result = {
        "revision": SOURCE,
        "window": LENGTH,
        "bin": STEP,
        "defaultVotes": round(cutoff * len(forest.estimators_)),
        "trees": [tree_node(e.tree_) for e in forest.estimators_],
        "reviewer": {"bias": reviewer.intercept_[0], "weights": reviewer.coef_[0].tolist()},
        "windows": [[int(starts[i]), row.tolist()] for i, row in zip(test, samples)],
        "reference": [[int(starts[i]), int(y[i]), row.tolist()] for i, row in zip(train, reference)],
        "means": signal.reshape(-1, STEP).mean(axis=1).round(5).tolist(),
    }
    expected = [{"start": int(starts[i]), "votes": round(s * 200), "review": r, "label": int(y[i])}
                for i, s, r in zip(test, scores, review)]
    return result, expected


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Path to AegisNav-Anomaly-Detection/data")
    parser.add_argument("--check", action="store_true", help="Compare with the checked-in JSON without writing")
    parser.add_argument("--reference", type=Path, help="Optional output for the Node parity test")
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        data, expected = train_models(args.folder)
    encoded = json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n"
    if args.check:
        if encoded != OUTPUT.read_text():
            raise SystemExit("Model data changed. Check Python and package versions.")
    else:
        OUTPUT.write_text(encoded)
    if args.reference:
        args.reference.write_text(json.dumps(expected, allow_nan=False))
    print(f"Checked {len(data['trees'])} trees and {len(expected)} test windows. "
          f"Default threshold is {data['defaultVotes']} votes.")
