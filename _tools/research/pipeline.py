"""Deterministic fit, calibration, retrieval and routing. Scoring takes no test labels."""

from dataclasses import dataclass
import hashlib

import numpy as np
from scipy.spatial.distance import cdist
from sklearn.ensemble import GradientBoostingClassifier, IsolationForest, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.svm import SVC

from dataset import PROTOCOL as RULES, WINDOW, Segment, digest

SEED = RULES["seed"]
DECIMALS = RULES["scoreDecimals"]
NEIGHBORS = RULES["neighbors"]
BASE = ("statistical", "temporal", "isolation")
CLASSIFIERS = ("logistic", "forest", "svm", "boosting")
ALERT, CLEAR, REVIEW = "alert", "clear", "review"


def features(values):
    """One row per complete window. No global transforms and no padding."""
    if values.ndim != 1 or len(values) < WINDOW or not np.isfinite(values).all():
        raise ValueError("Expected complete, finite, one-dimensional readings")
    windows = np.lib.stride_tricks.sliding_window_view(values, WINDOW)
    changes = np.diff(windows, axis=1)
    width = RULES["bin"]
    columns = {
        "level": windows[:, -1],
        "mean": windows.mean(axis=1),
        "sd": windows.std(axis=1),
        "low": windows.min(axis=1),
        "high": windows.max(axis=1),
        "delta": windows[:, -1] - windows[:, 0],
        "contrast": windows[:, -width:].mean(axis=1) - windows[:, :-width].mean(axis=1),
        "meanStep": np.abs(changes).mean(axis=1),
        "peakStep": np.abs(changes).max(axis=1),
        "stepSd": changes.std(axis=1),
    }
    matrix = np.column_stack([columns[name] for name in RULES["features"]])
    if not np.isfinite(matrix).all():
        raise ValueError("A feature is not finite")
    return matrix


def endpoints(part):
    return np.arange(part.first + WINDOW - 1, part.stop)


def targets(segments, annotations):
    if any(part.stream != "test" for part in segments):
        raise ValueError("The published training stream has no labels")
    return np.concatenate([annotations[part.channel].at(endpoints(part)) for part in segments])


def fit_scale(matrix):
    center, scale = matrix.mean(axis=0), matrix.std(axis=0)
    scale[scale < RULES["minimumScale"]] = 1
    return center, scale


def quantile(scores, q):
    if not len(scores) or not np.isfinite(scores).all():
        raise ValueError("A calibration score is missing")
    return float(np.quantile(scores, q, method="higher"))


def best_cutoff(labels, scores):
    """Inclusive F1 optimum with tied scores grouped and exact integer comparisons."""
    if (scores.shape != labels.shape or scores.ndim != 1 or not np.isfinite(scores).all()
            or set(np.unique(labels)) != {0, 1}):
        raise ValueError("Expected finite scores and both validation classes")
    order = np.argsort(-scores, kind="stable")
    ranked = scores[order]
    positives = int(labels.sum())
    cumulative = labels[order].cumsum()
    candidates = np.r_[np.flatnonzero(np.diff(ranked)), len(ranked) - 1]
    best = -1
    best_tp, best_denom = -1, 1
    for idx in candidates:
        tp, denom = int(cumulative[idx]), positives + int(idx) + 1
        if tp * best_denom > best_tp * denom:
            best, best_tp, best_denom = idx, tp, denom
    return float(ranked[best])


def dummy(part, prevalence):
    """Seed by sample key, so scoring another channel never advances this stream."""
    def flag(position):
        key = f"{SEED}/{part.channel}/{position}".encode("ascii")
        value = int.from_bytes(hashlib.sha256(key).digest()[:8], "big") / (1 << 64)
        return value < prevalence

    return np.fromiter((flag(i) for i in endpoints(part)), dtype=bool, count=part.eligible)


@dataclass(frozen=True)
class Evidence:
    indices: np.ndarray
    distances: np.ndarray
    labels: np.ndarray

    def verify(self, limit):
        # -1 denotes an unlabeled reference, never a verified negative.
        complete = (np.isfinite(self.distances).all(axis=1) & (self.distances >= 0).all(axis=1)
                    & (self.indices >= 0).all(axis=1)
                    & (np.diff(np.sort(self.indices, axis=1), axis=1) > 0).all(axis=1)
                    & (np.diff(self.distances, axis=1) >= 0).all(axis=1)
                    & np.isin(self.labels, [-1, 0, 1]).all(axis=1))
        if self.indices.shape[1] != NEIGHBORS or not np.isfinite(limit) or limit < 0:
            complete[:] = False
        covered = complete & (self.distances <= limit).all(axis=1)
        conflict = (self.labels == 1).any(axis=1)
        return complete, covered, conflict


@dataclass(frozen=True)
class Bank:
    matrix: np.ndarray
    channels: np.ndarray
    ends: np.ndarray
    labels: np.ndarray

    @classmethod
    def build(cls, segments, matrix, labels):
        # Preserve channel and then position order for a stable distance tie break.
        step = RULES["bankStride"]
        if step < WINDOW or len(matrix) != sum(part.eligible for part in segments):
            raise ValueError("Bank windows must be disjoint and aligned")
        channels, ends, indices = [], [], []
        offset = 0
        for part in segments:
            positions = endpoints(part)[::step]
            channels.extend([part.channel] * len(positions))
            ends.extend(positions)
            indices.extend(range(offset, offset + part.eligible, step))
            offset += part.eligible
        if len(indices) < NEIGHBORS or channels != sorted(channels):
            raise ValueError("Need at least three disjoint references in channel order")
        known = labels[indices] if labels is not None else np.full(len(indices), -1, dtype=np.int8)
        return cls(matrix[indices], np.array(channels), np.array(ends), known)

    def retrieve(self, matrix):
        """Bound memory, retain exact distances and resolve ties deterministically."""
        ids, distances = [], []
        for first in range(0, len(matrix), 512):
            scores = cdist(matrix[first:first + 512], self.matrix).round(DECIMALS)
            nearest = np.argsort(scores, axis=1, kind="stable")[:, :NEIGHBORS].copy()
            ids.append(nearest)
            distances.append(np.take_along_axis(scores, nearest, axis=1))
        indices = np.vstack(ids)
        return Evidence(indices, np.vstack(distances), self.labels[indices])


@dataclass(frozen=True)
class Fitted:
    experiment: str
    center: np.ndarray
    scale: np.ndarray
    detectors: dict
    bank: Bank
    prevalence: float | None

    def transform(self, part):
        return (features(part.values) - self.center) / self.scale

    def scores(self, matrix):
        columns = RULES["features"]
        result = {
            "statistical": np.abs(matrix[:, columns.index(RULES["statistic"])]),
            "temporal": np.abs(matrix[:, columns.index(RULES["temporal"])]),
            "isolation": -self.detectors["isolation"].score_samples(matrix),
        }
        if self.experiment == "supervised":
            for name in CLASSIFIERS:
                model = self.detectors[name]
                result[name] = (model.decision_function(matrix) if name == "svm"
                                else model.predict_proba(matrix)[:, 1])
        return {key: values.round(DECIMALS) for key, values in result.items()}


def fit(segments, annotations=None):
    """Pass only fitting partitions. A published run cannot access any annotations."""
    matrix = np.vstack([features(part.values) for part in segments])
    center, scale = fit_scale(matrix)
    normalized = (matrix - center) / scale
    isolation = RULES["isolation"].copy()
    # Preserve the library's cap on small synthetic fixtures without emitting a warning.
    isolation["max_samples"] = min(isolation["max_samples"], len(matrix))
    detectors = {"isolation": IsolationForest(random_state=SEED, **isolation).fit(normalized)}
    labels, prevalence = None, None
    experiment = "published" if annotations is None else "supervised"
    if experiment == "supervised":
        labels = targets(segments, annotations)
        if set(np.unique(labels)) != {0, 1}:
            raise ValueError("Both endpoint classes are required for supervised fitting")
        prevalence = float(labels.mean())
        for name, constructor in (
            ("logistic", LogisticRegression), ("forest", RandomForestClassifier),
            ("svm", SVC), ("boosting", GradientBoostingClassifier),
        ):
            detectors[name] = constructor(random_state=SEED, **RULES[name]).fit(normalized, labels)
    return Fitted(experiment, center, scale, detectors,
                  Bank.build(segments, normalized, labels), prevalence)


@dataclass(frozen=True)
class Calibration:
    cutoffs: dict
    operator: str
    limit: float
    eligible: int

    def record(self, model):
        # Fingerprints cover coordinates, normalization and fit labels without exposing the bank.
        def fingerprint(array):
            return digest(np.asarray(array, dtype="<f8").round(DECIMALS).tobytes())

        return {
            "operator": self.operator, "cutoffs": self.cutoffs, "distanceLimit": self.limit,
            "validationEndpoints": self.eligible, "bankWindows": len(model.bank.matrix),
            "fitPrevalence": model.prevalence,
            "scalerSha256": fingerprint([model.center, model.scale]),
            "bankSha256": fingerprint(np.column_stack((model.bank.matrix, model.bank.labels))),
        }


def calibrate(model, segments, annotations=None):
    matrix = np.vstack([model.transform(part) for part in segments])
    scores = model.scores(matrix)
    third = model.bank.retrieve(matrix).distances[:, -1]
    limit = quantile(third, RULES["neighborQuantile"])
    if model.experiment == "published":
        if annotations is not None:
            raise ValueError("Published calibration is unlabeled")
        cutoffs = {key: quantile(values, RULES["publishedQuantile"]) for key, values in scores.items()}
        return Calibration(cutoffs, ">", limit, len(matrix))
    labels = targets(segments, annotations)
    cutoffs = {key: best_cutoff(labels, values) for key, values in scores.items()}
    return Calibration(cutoffs, ">=", limit, len(matrix))


@dataclass(frozen=True)
class Routes:
    decisions: np.ndarray
    reasons: np.ndarray


def coordinate(flags, valid, evidence, limit, use_evidence=True):
    """A missing check or missing evidence cannot silently become an automatic clear."""
    if flags.ndim != 2 or valid.shape != flags.shape or flags.shape[1] not in (2, 3):
        raise ValueError("Expected two or three aligned checks")
    count = flags.sum(axis=1)
    complete, covered, conflict = evidence.verify(limit)
    routes = np.full(len(flags), REVIEW, dtype="<U6")
    reasons = np.full(len(flags), "one-flag", dtype="<U24")
    alert = count >= RULES["minimumFlags"]
    routes[alert], reasons[alert] = ALERT, "two-or-more"
    clear = count == 0
    routes[clear], reasons[clear] = CLEAR, "all-clear"
    if use_evidence:
        for condition, name in (
            (clear & conflict, "positive-neighbor"),
            (clear & ~covered, "insufficient-evidence"),
            (~complete, "missing-evidence"),
        ):
            routes[condition], reasons[condition] = REVIEW, name
    invalid = ~valid.all(axis=1)
    routes[invalid], reasons[invalid] = REVIEW, "invalid-check"
    return Routes(routes, reasons)


@dataclass(frozen=True)
class Prediction:
    """A label-free result. True outcomes enter only in the downstream evaluator."""
    part: Segment
    scores: dict
    flags: dict
    evidence: Evidence
    routes: dict

    def decisions(self):
        direct = {key: np.where(flag, ALERT, CLEAR) for key, flag in self.flags.items()}
        return {**direct, **{key: result.decisions for key, result in self.routes.items()}}


def predict(model, calibration, part):
    matrix = model.transform(part)
    scores = model.scores(matrix)
    evidence = model.bank.retrieve(matrix)
    compare = {">": np.greater, ">=": np.greater_equal}[calibration.operator]
    flags = {key: compare(values, calibration.cutoffs[key]) for key, values in scores.items()}
    if model.prevalence is not None:
        flags["dummy"] = dummy(part, model.prevalence)
    names = RULES["checks"][model.experiment]
    votes = np.column_stack([flags[key] for key in names])
    valid = np.column_stack([np.isfinite(scores[key]) & np.isfinite(calibration.cutoffs[key]) for key in names])
    routes = {
        "workflow": coordinate(votes, valid, evidence, calibration.limit),
        "withoutEvidence": coordinate(votes, valid, evidence, calibration.limit, use_evidence=False),
    }
    for excluded, name in enumerate(("withoutStatistical", "withoutTemporal", "withoutLearned")):
        keep = np.arange(len(names)) != excluded
        routes[name] = coordinate(votes[:, keep], valid[:, keep], evidence, calibration.limit)
    if not all(np.isfinite(x).all() for x in scores.values()):
        raise ValueError("Invalid component score. Stop the batch.")
    return Prediction(part, scores, flags, evidence, routes)
