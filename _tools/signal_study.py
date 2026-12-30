"""Reproduce the P-10 comparisons and derive inputs for the signal inspector.

From the repository root, using the pinned versions in README.md:

    python3 _tools/signal_study.py "$AEGIS_DATA_DIR" --check
    node --test _tools/signal.test.mjs

To compare the full extraction and individual tree decisions, also supply
--reference with a fresh path outside the site. Then set SIGNAL_REFERENCE to
that file and P10_FILE to the pinned test/P-10.npy when running the Node tests.
An optional --notebook verifies the exact source without executing its cells.

Only fixed-model parameters, aggregate metrics, standardized feature vectors
and five-reading means are written to the site. The window edits are simulations.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score, confusion_matrix, precision_recall_curve, roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC
from threadpoolctl import threadpool_limits

from build_telemetry import (
    FILES, LENGTH, OUTPUT as MODEL, ROOT, SEED, SOURCE, STEP, describe, read_channel, tree_node,
)

OUTPUT = ROOT / "data" / "signal.json"
NOTEBOOK = "cc411fc70b2fa9df83a542b75fd203f9c510d5e0db4288c0149874b79441df91"
# First and last test windows, all four disagreements and two direct flags.
PRESET_STARTS = (5, 3550, 4580, 4625, 4630, 4635, 4715, 6045)
KINDS = ("spike", "drift", "noise", "missing")
LEVEL = 6


def window_inputs(signal, first, last):
    """Reconstruct the split from the notebook's test stream, column zero."""
    lower, upper = np.percentile(signal, [25, 75])
    pad = 3 * (upper - lower)
    bounds = (lower - pad, upper + pad)  # Full series, including the test set.
    windows = np.lib.stride_tricks.sliding_window_view(signal, LENGTH)[::STEP]
    labels = np.zeros(len(signal), dtype=int)
    labels[first:last + 1] = 1
    y = np.lib.stride_tricks.sliding_window_view(labels, LENGTH)[::STEP].max(axis=1)
    rows = np.array([features(w, bounds) for w in windows])
    indices = np.arange(len(rows))
    train, rest = train_test_split(indices, test_size=.4, random_state=SEED, stratify=y)
    val, test = train_test_split(rest, test_size=.5, random_state=SEED, stratify=y[rest])
    scaler = StandardScaler().fit(rows[train])
    return indices * STEP, scaler.transform(rows), y, train, val, np.sort(test), bounds, scaler


def features(window, bounds):
    return describe(window, (window < bounds[0]) | (window > bounds[1]))


def audit_overlap(train, test):
    """Union coverage and the largest single overlap answer different questions."""
    train_keys = set(np.add.outer(train, np.arange(LENGTH)).ravel())
    test_keys = set(np.add.outer(test, np.arange(LENGTH)).ravel())
    gap = np.abs(np.subtract.outer(test, train)).min(axis=1)
    shared = np.maximum(0, LENGTH - gap)
    return {
        "distinctTest": len(test_keys),
        "coveredByTrain": len(test_keys & train_keys),
        "minSingle": int(shared.min()),
        "histogram": sorted(Counter(shared.tolist()).items()),
    }


def ranking(y, scores):
    # The notebook calls this PR-AUC but computes average_precision_score.
    return {
        "averagePrecision": float(average_precision_score(y, scores)),
        "rocAuc": float(roc_auc_score(y, scores)),
    }


def at_cutoff(y, scores, cutoff):
    tn, fp, fn, tp = map(int, confusion_matrix(y, scores >= cutoff, labels=[0, 1]).ravel())
    return {
        **ranking(y, scores), "tp": tp, "fp": fp, "tn": tn, "fn": fn,
        "precision": tp / (tp + fp) if tp + fp else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "f1": 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else None,
    }


def compare(x, y, train, val, test):
    """Notebook cells 16 to 20. Only the validation winner gets test metrics."""
    models = {
        "Dummy (Stratified)": DummyClassifier(strategy="stratified", random_state=SEED),
        "Logistic Regression": LogisticRegression(
            class_weight="balanced", max_iter=1000, random_state=SEED),
        "RBF SVM": SVC(kernel="rbf", C=10, gamma="scale", class_weight="balanced",
                       probability=True, random_state=SEED),
        "Random Forest": RandomForestClassifier(n_estimators=200, max_depth=20,
                                                class_weight="balanced", random_state=SEED),
        "Gradient Boosting": GradientBoostingClassifier(n_estimators=200, max_depth=5,
                                                        learning_rate=.1, random_state=SEED),
    }
    validation = []
    for name, estimator in models.items():
        estimator.fit(x[train], y[train])
        scores = estimator.predict_proba(x[val])[:, 1]
        validation.append({"name": name, **ranking(y[val], scores)})
    validation.sort(key=lambda row: row["averagePrecision"], reverse=True)
    name = validation[0]["name"]
    winner = models[name]
    scores = winner.predict_proba(x[val])[:, 1]
    precision, recall, thresholds = precision_recall_curve(y[val], scores)
    # Thresholds ascend, so argmax selects the lowest observed threshold in a tie.
    eligible = np.flatnonzero(recall[:-1] >= .8)
    cutoff = float(thresholds[eligible[precision[eligible].argmax()]]) if len(eligible) else .5
    selected = {
        "name": name, "cutoff": cutoff,
        "validation": at_cutoff(y[val], scores, cutoff),
        "test": at_cutoff(y[test], winner.predict_proba(x[test])[:, 1], cutoff),
    }
    return validation, selected, models["Random Forest"], models["Logistic Regression"]


def uniform_draws(seed):
    """Match the browser's 32-bit linear congruential generator."""
    state = seed
    for i in range(LENGTH + 3):
        state = (1664525 * state + 1013904223) % (2 ** 32)
        if i >= 3:
            yield state / (2 ** 32)


def edit(window, kind):
    """Apply one deterministic, bounded stress test to a copy of a real window."""
    draws = uniform_draws(SEED)
    result = window.copy()
    if kind == "spike":
        i = int(next(draws) * LENGTH)
        result[i] += (-1 if window[i] > 0 else 1) * LEVEL / 10
    elif kind == "drift":
        start = int(next(draws) * (LENGTH // 2))
        target = (-1 if window[-1] > 0 else 1) * LEVEL / 10
        for i in range(start, LENGTH):
            result[i] += target * (i - start) / (LENGTH - 1 - start)
    elif kind == "noise":
        result += np.array([(2 * value - 1) * LEVEL / 20 for value in draws])
    elif kind == "missing":
        i = int(next(draws) * (LENGTH - LEVEL + 1))
        # Forward fill inside this window, backfill only a leading gap.
        result[i:i + LEVEL] = window[i - 1] if i else window[LEVEL]
    else:
        raise ValueError("Unknown simulated fault")
    return np.clip(result, -1, 1)


def derive_presets(signal, bounds, scaler, forest):
    presets = []
    for start in PRESET_STARTS:
        original = signal[start:start + LENGTH]
        variants = {}
        for kind in KINDS:
            w = edit(original, kind)
            z = scaler.transform([features(w, bounds)])[0]
            rounded = z.round(12)
            # Verify each leaf, since different tree votes can cancel.
            leaves = forest.apply([z, rounded])
            np.testing.assert_array_equal(leaves[0], leaves[1])
            variants[kind] = {
                "x": rounded.tolist(),
                "means": w.reshape(-1, STEP).mean(axis=1).round(5).tolist(),
                "changed": int((w != original).sum()),
            }
        presets.append({"start": start, "variants": variants})
    return presets


def compare_to_model(starts, x, y, train, test, selected, forest, logistic):
    model = json.loads(MODEL.read_text(encoding="utf-8"))
    if (model["revision"] != SOURCE or selected["name"] != "Random Forest" or
            selected["cutoff"] != model["defaultVotes"] / len(model["trees"]) or
            model["trees"] != [tree_node(t.tree_) for t in forest.estimators_]):
        raise ValueError("The course selection differs from the browser model")
    rows = model["windows"]
    bank = model["reference"]
    np.testing.assert_array_equal(starts[test], [start for start, _ in rows])
    np.testing.assert_array_equal(starts[train], [start for start, _, _ in bank])
    np.testing.assert_array_equal(y[train], [label for _, label, _ in bank])
    np.testing.assert_allclose(x[test], [row for _, row in rows], atol=5.1e-13, rtol=0)
    np.testing.assert_allclose(x[train], [row for _, _, row in bank], atol=5.1e-6, rtol=0)
    np.testing.assert_allclose(logistic.coef_[0], model["reviewer"]["weights"], atol=1e-10, rtol=0)
    np.testing.assert_allclose(logistic.intercept_[0], model["reviewer"]["bias"], atol=1e-10, rtol=0)
    np.testing.assert_array_equal(forest.apply(x[test]), forest.apply([row for _, row in rows]))


def reference(x, starts, forest, logistic):
    """Independent checks for all tree votes and all one-feature substitutions."""
    rows, columns = x.shape
    variants = np.repeat(x[:, None, :], columns, axis=1)
    i = np.arange(columns)
    variants[:, i, i] = 0
    scores = forest.predict_proba(variants.reshape(-1, columns))[:, 1]
    votes = np.rint(scores * len(forest.estimators_)).astype(int).reshape(rows, columns)
    return {
        "starts": starts.tolist(),
        "x": x.tolist(),
        "logOdds": logistic.decision_function(x).tolist(),
        "trees": np.column_stack([t.predict(x) for t in forest.estimators_]).astype(int).tolist(),
        "votesAtMean": votes.tolist(),
    }


def study(folder, include_reference):
    signal, first, last = read_channel(folder)
    starts, x, y, train, val, test, bounds, scaler = window_inputs(signal, first, last)
    validation, selected, forest, logistic = compare(x, y, train, val, test)
    compare_to_model(starts, x, y, train, test, selected, forest, logistic)
    output = {
        "schema": "p10-signal-v1",
        "revision": SOURCE, "notebook": NOTEBOOK,
        "source": FILES["test/P-10.npy"], "annotations": FILES["labeled_anomalies.csv"],
        "seed": SEED, "presetLevel": LEVEL,
        "split": {name: {"windows": len(part), "positives": int(y[part].sum())}
                  for name, part in (("train", train), ("validation", val), ("test", test))},
        "bounds": bounds, "center": scaler.mean_.tolist(), "scale": scaler.scale_.tolist(),
        "importance": forest.feature_importances_.tolist(),
        "overlap": audit_overlap(starts[train], starts[test]),
        "validation": validation, "selected": selected,
        "presets": derive_presets(signal, bounds, scaler, forest),
    }
    checks = reference(x[test], starts[test], forest, logistic) if include_reference else None
    return output, checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Pinned AegisNav-Anomaly-Detection/data")
    parser.add_argument("--notebook", type=Path, help="Check anomaly_detection_final.ipynb")
    parser.add_argument("--check", action="store_true", help="Check the committed signal metadata")
    parser.add_argument("--reference", type=Path, help="Fresh Node test reference outside the site")
    args = parser.parse_args()
    if args.notebook and hashlib.sha256(args.notebook.read_bytes()).hexdigest() != NOTEBOOK:
        parser.error("Unexpected notebook revision")
    if args.reference and (args.reference.exists() or args.reference.resolve().is_relative_to(ROOT)):
        parser.error("Choose an unused reference path outside the site")
    with threadpool_limits(limits=1):
        data, checks = study(args.folder, bool(args.reference))
    encoded = json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n"
    if args.check:
        if OUTPUT.read_text(encoding="utf-8") != encoded:
            raise SystemExit("P-10 study changed. Check the source, Python and package versions.")
    else:
        OUTPUT.write_text(encoded, encoding="utf-8")
    if args.reference:
        with args.reference.open("x", encoding="utf-8") as file:
            json.dump(checks, file, allow_nan=False)
    print(f"Verified {len(data['validation'])} validation models, "
          f"{data['split']['test']['windows']} test windows and "
          f"{len(data['presets']) * len(KINDS)} simulated edits.")


if __name__ == "__main__":
    main()
