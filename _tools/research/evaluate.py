"""Attach outcomes after routing. Metrics always count eligible window ends."""

from dataclasses import asdict
from statistics import median
import numpy as np
from sklearn.metrics import average_precision_score

from dataset import PROTOCOL as RULES, WINDOW, metadata
from pipeline import ALERT, CLEAR, REVIEW, BASE, CLASSIFIERS, endpoints

COUNTS = ("eligible", "positive", "tp", "fp", "tn", "fn", "pending", "pendingPositive",
          "alertEpisodes", "reviewEpisodes")
ROUTES = ("workflow", *RULES["ablation"])


def fraction(numerator, denominator):
    return round(numerator / denominator, 8) if denominator else None


def onsets(ends, decisions, kind):
    positions = ends[decisions == kind]
    if not len(positions):
        return positions
    return positions[np.r_[True, np.diff(positions) > 1]]


def match(starts, intervals):
    """One-to-one onset matching. The labels and start positions are ordered."""
    delays = []
    cursor = 0
    for pair in intervals:
        while cursor < len(starts) and starts[cursor] < pair.start:
            cursor += 1
        if cursor < len(starts) and starts[cursor] <= pair.end:
            delays.append(int(starts[cursor]) - pair.start)
            cursor += 1
        else:
            delays.append(None)
    return delays


def metrics(counts, delays, ap, defined):
    total, positive, tp, fp = (counts[key] for key in ("eligible", "positive", "tp", "fp"))
    resolved = total - counts["pending"]
    if (resolved != tp + fp + counts["tn"] + counts["fn"]
            or positive != tp + counts["fn"] + counts["pendingPositive"]):
        raise ValueError("Unbalanced endpoint counts")
    matched = [value for value in delays if value is not None]
    false = counts["alertEpisodes"] - len(matched)
    if false < 0:
        raise ValueError("A single episode cannot credit multiple intervals")
    return {
        **counts, "negative": total - positive, "resolved": resolved,
        "precision": fraction(tp, tp + fp), "recall": fraction(tp, positive),
        "f1": fraction(2 * tp, positive + tp + fp),
        "ap": round(ap, 8) if ap is not None else None, "apChannels": defined,
        "falseEpisodes": false, "falsePer1000": fraction(false * 1000, total),
        "events": len(delays), "detected": len(matched), "missed": len(delays) - len(matched),
        "medianDelay": median(matched) if matched else None, "delays": delays,
        "workload": fraction(counts["pending"], total),
    }


def evaluate(ends, annotation, decisions, scores=None):
    if (ends.ndim != 1 or not len(ends) or np.any(np.diff(ends) <= 0)
            or decisions.shape != ends.shape or not np.isin(decisions, [ALERT, CLEAR, REVIEW]).all()):
        raise ValueError("Expected one ordered decision per eligible sample")
    if scores is not None and (scores.shape != ends.shape or not np.isfinite(scores).all()):
        raise ValueError("Invalid score vector")
    positive = annotation.at(ends).astype(bool)
    alerts, clear, pending = decisions == ALERT, decisions == CLEAR, decisions == REVIEW
    starts = onsets(ends, decisions, ALERT)
    counts = {
        "eligible": len(ends), "positive": int(positive.sum()),
        "tp": int((alerts & positive).sum()), "fp": int((alerts & ~positive).sum()),
        "tn": int((clear & ~positive).sum()), "fn": int((clear & positive).sum()),
        "pending": int(pending.sum()), "pendingPositive": int((pending & positive).sum()),
        "alertEpisodes": len(starts), "reviewEpisodes": len(onsets(ends, decisions, REVIEW)),
    }
    ap = (float(average_precision_score(positive, scores))
          if scores is not None and positive.any() else None)
    return metrics(counts, match(starts, annotation.intervals), ap, int(ap is not None))


def aggregate(rows, name):
    entries = [row["metrics"][name] for row in rows]
    counts = {key: sum(item[key] for item in entries) for key in COUNTS}
    delays = [delay for item in entries for delay in item["delays"]]
    defined = [item["ap"] for item in entries if item["ap"] is not None]
    return metrics(counts, delays, fraction(sum(defined), len(defined)), len(defined))


def spread(rows, name):
    values = {}
    for key in ("precision", "recall", "f1", "ap", "falsePer1000", "medianDelay", "workload"):
        points = [row["metrics"][name][key] for row in rows if row["metrics"][name][key] is not None]
        values[key] = ({
            "minimum": min(points), "median": round(median(points), 8),
            "maximum": max(points), "n": len(points),
        } if points else None)
    return values


METHODS = {
    "statistical": ("Level check", "Absolute distance of the last reading from the fit mean in standard units."),
    "temporal": ("Change check", "Standardized change between the first 45 and last five readings."),
    "isolation": ("Isolation forest", "Anomaly score from 100 trees fit without labels."),
    "logistic": ("Logistic regression", "Class-weighted linear model on ten standardized features."),
    "forest": ("Random forest", "Mean class-one output across 200 trees trained on labeled endpoints."),
    "svm": ("RBF support vector machine", "Signed distance score from a nonlinear classifier."),
    "boosting": ("Gradient boosting", "Class-one output after 200 sequential tree updates."),
    "dummy": ("Stratified dummy", "Seeded random alerts at the positive rate in the fit set."),
    "workflow": ("Review workflow", "Two flags alert. One goes to review. Clearing needs supporting evidence."),
    "withoutEvidence": ("Without evidence", "Allow a clear with zero flags even if references are distant or conflict."),
    "withoutStatistical": ("Without the level check", "Use only the change and learned checks. Both must flag to alert."),
    "withoutTemporal": ("Without the change check", "Use only the level and learned checks. Both must flag to alert."),
    "withoutLearned": ("Without the learned check", "Use only level and change. Both must flag to alert."),
}
TITLES = {"published": "Published streams", "supervised": "Held-out channels"}
DESCRIPTIONS = {
    "published": "I fit each channel on the first 75% of its unlabeled training stream and reserve the rest for calibration.",
    "supervised": "I repurpose whole test streams. I fit on F, M and T, validate on D and S, then test on C and P.",
}
EXPLANATIONS = {
    "two-or-more": "At least two checks flagged the window, so the workflow issued an alert.",
    "one-flag": "One flag sent this window to review.",
    "all-clear": "Every check cleared the window and the three nearby references passed verification.",
    "positive-neighbor": "Every check cleared the window. A nearby labeled example sent it to review.",
    "insufficient-evidence": "Every check cleared the window. A distant reference sent it to review.",
    "missing-evidence": "The evidence was incomplete, so the window needs review.",
    "invalid-check": "An invalid check sent the window to review.",
}


def example_id(experiment, channel, end):
    return f"{experiment}-{channel.lower()}-{int(end)}"


def sample(model, calibration, prediction, annotation, idx, tags, interval):
    """Package observable decisions and a small set of display averages."""
    part = prediction.part
    start = int(part.first + idx)
    end = start + WINDOW - 1
    means = part.values[idx:idx + WINDOW].reshape(-1, RULES["bin"]).mean(axis=1).round(5)
    checks = [{
        "id": name, "score": float(prediction.scores[name][idx]),
        "operator": calibration.operator, "cutoff": calibration.cutoffs[name],
        "flag": bool(prediction.flags[name][idx]),
    } for name in RULES["checks"][model.experiment]]
    evidence = prediction.evidence
    neighbors = []
    for rank, bank_idx in enumerate(evidence.indices[idx]):
        position = int(model.bank.ends[bank_idx])
        label = int(model.bank.labels[bank_idx])
        neighbors.append({
            "channel": str(model.bank.channels[bank_idx]), "start": position - WINDOW + 1, "end": position,
            "distance": float(evidence.distances[idx, rank]), "label": label if label >= 0 else None,
        })
    third = neighbors[-1]["distance"]
    routes = prediction.routes
    reason = str(routes["workflow"].reasons[idx])
    alternatives = {name: str(routes[name].decisions[idx]) for name in RULES["ablation"]}
    label = int(annotation.at(np.array([end]))[0])
    count = sum(check["flag"] for check in checks)
    return {
        "id": example_id(model.experiment, part.channel, end),
        "experiment": model.experiment, "channel": part.channel,
        "start": start, "end": end, "bin": RULES["bin"], "means": means.tolist(),
        "label": label, "interval": interval, "tags": sorted(tags),
        "checks": checks, "route": str(routes["workflow"].decisions[idx]), "reason": reason,
        "withoutEvidence": alternatives["withoutEvidence"], "ablations": alternatives,
        "evidence": {
            "limit": calibration.limit, "distance": third, "sufficient": third <= calibration.limit,
            "neighbors": neighbors,
        },
        "summary": f"{part.channel} at sample {end} had {count} of 3 flags. {EXPLANATIONS[reason]}",
    }


def examples(model, calibration, prediction, annotation, metrics_by_name, seen):
    positions = endpoints(prediction.part)
    routes = prediction.routes
    primary = routes["workflow"]
    choices = primary.decisions
    checks = RULES["checks"][model.experiment]
    count = np.sum([prediction.flags[name] for name in checks], axis=0)
    labels = annotation.at(positions)
    selectors = {
        **{route: choices == route for route in (ALERT, CLEAR, REVIEW)},
        "one-flag": count == 1,
        "shared-error": ((count == len(checks)) & (labels == 0)) | ((count == 0) & (labels == 1)),
        "insufficient-evidence": primary.reasons == "insufficient-evidence",
        "positive-neighbor": primary.reasons == "positive-neighbor",
        "false-alert": (choices == ALERT) & (labels == 0),
        **{name: choices != routes[name].decisions for name in RULES["ablation"]},
    }
    selected = set()
    channel = prediction.part.channel
    intervals = []
    by_index = {}
    for pair, delay in zip(annotation.intervals, metrics_by_name["workflow"]["delays"], strict=True):
        end = (pair.start + pair.end) // 2 if delay is None else pair.start + delay
        idx = int(np.searchsorted(positions, end))
        if idx >= len(positions) or positions[idx] != end:
            raise ValueError("Ineligible event replay")
        selected.add(idx)
        by_index[idx] = "missed" if delay is None else "matched"
        intervals.append({**asdict(pair), "case": example_id(model.experiment, channel, end)})
    for tag, mask in selectors.items():
        if tag not in seen and mask.any():
            selected.add(int(np.flatnonzero(mask)[0]))
            seen.add(tag)
    if channel == "P-10":
        idx = 4635 - prediction.part.first
        if 0 <= idx < len(positions):
            selected.add(idx)
            by_index[idx] = "counterpart"
    cases = []
    for idx in sorted(selected):
        tags = {name for name, values in selectors.items() if values[idx]}
        if idx in by_index:
            tags.add(by_index[idx])
        pair = next((pair for pair in intervals if pair["start"] <= positions[idx] <= pair["end"]), None)
        cases.append(sample(model, calibration, prediction, annotation, idx, tags, pair))
    return intervals, cases


def reports(predictions, annotations):
    experiments, cases = [], []
    for experiment, title in TITLES.items():
        seen = set()
        channels = []
        extra = (*CLASSIFIERS, "dummy") if experiment == "supervised" else ()
        names = ("workflow", *BASE, *extra, *RULES["ablation"])
        for model, calibration, prediction in predictions:
            if model.experiment != experiment:
                continue
            channel = prediction.part.channel
            label = annotations[channel]
            ends = endpoints(prediction.part)
            decisions = prediction.decisions()
            if set(decisions) != set(names):
                raise ValueError("A method is missing")
            values = {name: evaluate(ends, label, decisions[name], prediction.scores.get(name)) for name in names}
            intervals, examples_for_channel = examples(model, calibration, prediction, label, values, seen)
            cases.extend(examples_for_channel)
            channels.append({
                "id": channel, "samples": label.size, "firstEligible": int(ends[0]),
                "intervals": intervals, "metrics": values,
            })
        reduced = [row for row in channels if row["id"] not in RULES["sensitivityDrop"]]
        experiments.append({
            "id": experiment, "title": title, "description": DESCRIPTIONS[experiment],
            "checks": RULES["checks"][experiment],
            "methods": [{"id": name, "name": METHODS[name][0], "description": METHODS[name][1],
                         "ranked": name not in ROUTES and name != "dummy"} for name in names],
            "overall": {key: aggregate(channels, key) for key in names},
            "variation": {key: spread(channels, key) for key in names},
            "sensitivity": {
                "excluded": RULES["sensitivityDrop"],
                "overall": {key: aggregate(reduced, key) for key in names},
            },
            "channels": channels,
        })
    return (
        {**metadata(), "window": WINDOW, "stride": RULES["stride"], "experiments": experiments},
        {**metadata(), "window": WINDOW, "bin": RULES["bin"], "cases": cases},
    )


def ranges(ends, decisions):
    """Run-length encoding for inclusive endpoint ranges in the browser."""
    starts = np.r_[0, np.flatnonzero(decisions[1:] != decisions[:-1]) + 1]
    stops = np.r_[starts[1:] - 1, len(ends) - 1]
    return [[int(ends[a]), int(ends[b]), str(decisions[a])] for a, b in zip(starts, stops, strict=True)]


def true_ranges(ends, mask):
    """Inclusive spans let a reader verify decisions without downloading the fitted model."""
    edges = np.diff(np.r_[0, mask, 0])
    return [[int(ends[a]), int(ends[b - 1])] for a, b in
            zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1), strict=True)]


def timeline(experiment, prediction, calibration, intervals, cases):
    values = prediction.part.values
    width = RULES["bin"]
    stop = (len(values) // width - 1) * width
    # Keep any short tail together with its previous bin. Never expose a trailing singleton.
    bins = np.r_[values[:stop].reshape(-1, width).mean(axis=1), values[stop:].mean()]
    ends = endpoints(prediction.part)
    channel = prediction.part.channel
    names = RULES["checks"][experiment]
    checks = [{"id": name, "operator": calibration.operator, "cutoff": calibration.cutoffs[name],
               "flagged": true_ranges(ends, prediction.flags[name])} for name in names]
    complete, covered, conflict = prediction.evidence.verify(calibration.limit)
    if not complete.all():
        raise ValueError("Incomplete evidence in timeline")
    extra = {name: true_ranges(ends, mask) for name, mask in prediction.flags.items() if name not in names}
    examples_for_channel = [{"end": item["end"], "id": item["id"]} for item in cases
                            if item["channel"] == channel and item["experiment"] == experiment]
    return {
        **metadata(), "experiment": experiment, "channel": channel, "samples": len(values),
        "firstEligible": int(ends[0]), "window": WINDOW, "bin": width, "lastBin": len(values) - stop,
        "means": bins.round(5).tolist(), "intervals": intervals, "checks": checks,
        "runs": ranges(ends, prediction.routes["workflow"].decisions),
        "verification": {"distanceLimit": calibration.limit, "distant": true_ranges(ends, ~covered),
                         "positive": true_ranges(ends, conflict)},
        "extraFlags": extra,
        "examples": examples_for_channel,
    }


def timelines(predictions, results, cases):
    index = {(experiment["id"], channel["id"]): channel["intervals"]
             for experiment in results["experiments"] for channel in experiment["channels"]}
    for model, calibration, prediction in predictions:
        experiment, channel = model.experiment, prediction.part.channel
        data = timeline(experiment, prediction, calibration, index[experiment, channel], cases["cases"])
        yield f"{experiment}-{channel.lower()}.json", data
