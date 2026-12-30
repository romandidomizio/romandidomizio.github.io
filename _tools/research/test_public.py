"""Independent standard-library checks on the recorded browser data. No model imports."""

from collections import Counter
from hashlib import sha256
import json
import math
from pathlib import Path
from statistics import median
import unittest

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / "data/research"
ABLATIONS = ["withoutEvidence", "withoutStatistical", "withoutTemporal", "withoutLearned"]


def sha(path):
    return sha256(path.read_bytes()).hexdigest()


def read(name):
    def invalid(value):
        raise ValueError(f"Unexpected nonfinite value {value}")
    return json.loads((DATA / name).read_text(encoding="utf-8"), parse_constant=invalid)


def marked(position, pairs):
    return any(pair["start"] <= position <= pair["end"] for pair in pairs)


def route(votes, blocked):
    if sum(votes) >= 2:
        return "alert"
    return "review" if any(votes) or blocked else "clear"


def changed_votes(votes, blocked):
    return dict(zip(ABLATIONS, [route(votes, False)] + [
        route(votes[:i] + votes[i + 1:], blocked) for i in range(3)
    ], strict=True))


def mask(ranges):
    return {i for start, end in ranges for i in range(start, end + 1)}


def direct_metrics(positions, decisions, pairs):
    """Count by direct iteration with an independent interval search at each episode."""
    events = [None] * len(pairs)
    counts = Counter()
    previous = None
    for position, decision in zip(positions, decisions, strict=True):
        tag = marked(position, pairs)
        if decision == "alert":
            counts["tp" if tag else "fp"] += 1
            if previous != "alert":
                counts["alertEpisodes"] += 1
                for index, pair in enumerate(pairs):
                    if pair["start"] <= position <= pair["end"] and events[index] is None:
                        events[index] = position - pair["start"]
                        break
                else:
                    counts["falseEpisodes"] += 1
        elif decision == "clear":
            counts["fn" if tag else "tn"] += 1
        else:
            counts["pending"] += 1
            counts["pendingPositive"] += int(tag)
            counts["reviewEpisodes"] += int(previous != "review")
        previous = decision
    keys = ["tp", "fp", "tn", "fn", "pending", "pendingPositive", "alertEpisodes", "reviewEpisodes", "falseEpisodes"]
    return {**{key: counts[key] for key in keys}, "delays": events}


class PublicContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = read("manifest.json")
        cls.channels = {row["id"]: row for row in cls.manifest["channels"]}
        cls.calibration = read("calibration.json")
        cls.experiments = read("results.json")["experiments"]
        cls.cases = read("cases.json")["cases"]

    def test_source_and_numeric_freeze(self):
        self.assertEqual(sha(DATA / "calibration.json"),
                         "93fadb4fae6ed4e4cec87b72c98e10f1186c967582f5b26659c1ba5f775c4c5f")
        self.assertEqual(sha(DATA / "manifest.json"),
                         "7af89920cf7fe686d4fdfecbac2d5f1ff076180daaf1f7a8546dfe502e460b1f")
        self.assertEqual(self.manifest["source"]["labelsSha256"],
                         "057ce2d6c8875982bf4e5404aefea14efdcbce413d80826d2b737c95b59b7539")
        for name in ("manifest.json", "calibration.json", "results.json", "cases.json"):
            data = read(name)
            self.assertEqual((data["schema"], data["protocol"]), (1, "msl-1"))
            self.assertEqual(data["protocolSha256"], sha(HERE / "protocol.json"))
            self.assertEqual(data["rulesSha256"], sha(HERE / "PROTOCOL.md"))

    def test_manifest_and_coverage(self):
        manifest = self.manifest
        self.assertEqual(len(self.channels), 27)
        self.assertEqual(manifest["totals"]["intervals"], 36)
        self.assertEqual(manifest["totals"]["point"], 19)
        self.assertEqual(manifest["totals"]["contextual"], 17)
        self.assertEqual(manifest["duplicateTests"], [["P-10", "P-14"]])
        self.assertEqual(self.channels["P-10"]["test"]["sha256"], self.channels["P-14"]["test"]["sha256"])
        self.assertNotEqual(self.channels["P-10"]["intervals"], self.channels["P-14"]["intervals"])
        self.assertEqual([pair["start"] for pair in self.channels["P-11"]["intervals"]], [1238, 1778])
        self.assertEqual(self.channels["F-8"]["intervals"][0]["end"], 2486)
        self.assertEqual([row["id"] for row in manifest["excluded"]], ["T-10"])
        for row in self.channels.values():
            self.assertEqual(row["test"]["shape"][1], 55)
            self.assertEqual(row["train"]["shape"][1], 55)
            self.assertEqual(row["eligible"], row["test"]["shape"][0] - 49)
            self.assertEqual(row["train"]["missing"] + row["test"]["missing"], 0)
            info = row["published"]
            self.assertEqual(info["fit"]["end"] + 1, info["validation"]["start"])
            self.assertEqual(info["validation"]["end"] + 1, row["train"]["shape"][0])
            for part in info.values():
                self.assertEqual(part["eligible"], part["end"] - part["start"] + 1 - 49)
                self.assertEqual(part["firstEligible"], part["start"] + 49)
            self.assertEqual(row["positive"], sum(p["end"] - p["start"] + 1 for p in row["intervals"]))
        self.assertEqual(sum(row["eligible"] for row in self.channels.values()), 72406)
        self.assertEqual(sum(row["positive"] for row in self.channels.values()), 7766)
        for experiment, groups in zip(self.experiments, ("CDFMPST", "CP"), strict=True):
            expected = sorted(channel for channel in self.channels if channel[0] in groups)
            self.assertEqual([row["id"] for row in experiment["channels"]], expected)
            for row in experiment["channels"]:
                source = self.channels[row["id"]]
                if groups == "CP":
                    self.assertEqual(source["supervised"], "test")
                self.assertEqual([{key: p[key] for key in ("start", "end", "kind")} for p in row["intervals"]],
                                 source["intervals"])

    def check_rates(self, values):
        def ratio(a, b):
            return round(a / b, 8) if b else None
        n, p, tp, fp = (values[key] for key in ("eligible", "positive", "tp", "fp"))
        self.assertEqual(n, values["positive"] + values["negative"])
        self.assertEqual(n, values["resolved"] + values["pending"])
        self.assertEqual(values["resolved"], tp + fp + values["tn"] + values["fn"])
        self.assertEqual(p, tp + values["fn"] + values["pendingPositive"])
        self.assertEqual(values["precision"], ratio(tp, tp + fp))
        self.assertEqual(values["recall"], ratio(tp, p))
        self.assertEqual(values["f1"], ratio(2 * tp, p + tp + fp))
        self.assertEqual(values["workload"], ratio(values["pending"], n))
        self.assertEqual(values["falsePer1000"], ratio(1000 * values["falseEpisodes"], n))
        delays = [delay for delay in values["delays"] if delay is not None]
        self.assertEqual(values["medianDelay"], median(delays) if delays else None)
        self.assertEqual(values["detected"], len(delays))
        self.assertEqual(values["missed"], values["events"] - len(delays))
        self.assertEqual(values["alertEpisodes"], values["falseEpisodes"] + len(delays))

    def test_each_aggregate_and_duplicate_sensitivity(self):
        for experiment in self.experiments:
            for method in experiment["methods"]:
                name = method["id"]
                with self.subTest(experiment=experiment["id"], method=name):
                    for row in experiment["channels"]:
                        item = row["metrics"][name]
                        self.check_rates(item)
                        self.assertEqual(item["events"], len(row["intervals"]))
                        self.assertEqual(item["eligible"], self.channels[row["id"]]["eligible"])
                        self.assertEqual(item["positive"], self.channels[row["id"]]["positive"])
                        self.assertEqual(item["ap"] is not None, method["ranked"])
                    for omitted, summary in [([], experiment), (["P-14"], experiment["sensitivity"])]:
                        items = [row["metrics"][name] for row in experiment["channels"] if row["id"] not in omitted]
                        values = summary["overall"][name]
                        self.check_rates(values)
                        for key in ("eligible", "positive", "tp", "fp", "tn", "fn", "pending", "pendingPositive",
                                    "falseEpisodes", "alertEpisodes", "reviewEpisodes", "events", "apChannels"):
                            self.assertEqual(values[key], sum(item[key] for item in items))
                        self.assertEqual(values["delays"], [d for item in items for d in item["delays"]])
                        if method["ranked"]:
                            self.assertAlmostEqual(values["ap"], sum(row["ap"] for row in items) / len(items), places=7)
                        else:
                            self.assertIsNone(values["ap"])

    def test_all_timelines_and_direct_alert_episodes(self):
        for experiment in self.experiments:
            key = experiment["id"]
            for row in experiment["channels"]:
                channel = row["id"]
                with self.subTest(experiment=key, channel=channel):
                    track = read(f"channels/{key}-{channel.lower()}.json")
                    self.assertEqual(track["channel"], channel)
                    self.assertEqual(track["experiment"], key)
                    self.assertEqual(track["intervals"], row["intervals"])
                    self.assertEqual(track["samples"], row["samples"])
                    every = range(49, track["samples"])
                    self.assertEqual(track["firstEligible"], 49)
                    self.assertEqual(track["lastBin"], 5 + track["samples"] % 5)
                    self.assertEqual(len(track["means"]), track["samples"] // 5)
                    self.assertTrue(all(math.isfinite(v) for v in track["means"]))
                    self.assertEqual(track["runs"][0][0], 49)
                    self.assertEqual(track["runs"][-1][1], row["samples"] - 1)
                    decisions = []
                    for a, b, action in track["runs"]:
                        self.assertEqual(a, len(decisions) + 49)
                        self.assertLessEqual(a, b)
                        self.assertIn(action, ("clear", "alert", "review"))
                        if decisions:
                            self.assertNotEqual(action, decisions[-1])
                        decisions.extend([action] * (b - a + 1))
                    self.assertEqual([v["id"] for v in track["checks"]], experiment["checks"])
                    flags = {v["id"]: mask(v["flagged"]) for v in track["checks"]}
                    extra = {name: mask(ranges) for name, ranges in track["extraFlags"].items()}
                    support = track["verification"]
                    lock = (self.calibration["supervised"] if key == "supervised"
                            else self.calibration["published"][channel])
                    self.assertEqual(support["distanceLimit"], lock["distanceLimit"])
                    distant = mask(support["distant"])
                    conflicting = mask(support["positive"])
                    if key == "published":
                        self.assertFalse(conflicting)
                    for indices in [*flags.values(), *extra.values(), distant, conflicting]:
                        self.assertTrue(indices.issubset(every))
                    observed = {"workflow": decisions}
                    for name, locations in {**flags, **extra}.items():
                        observed[name] = ["alert" if i in locations else "clear" for i in every]
                    for name in ABLATIONS:
                        observed[name] = []
                    for i, outcome in zip(every, decisions, strict=True):
                        votes = [i in locations for locations in flags.values()]
                        blocked = i in distant or i in conflicting
                        self.assertEqual(route(votes, blocked), outcome)
                        for name, decision in changed_votes(votes, blocked).items():
                            observed[name].append(decision)
                    self.assertEqual(set(observed), set(row["metrics"]))
                    for method, actions in observed.items():
                        independent = direct_metrics(every, actions, row["intervals"])
                        self.assertEqual(independent, {k: row["metrics"][method][k] for k in independent})
                    examples = [{"id": case["id"], "end": case["end"]} for case in self.cases
                                if case["channel"] == channel and case["experiment"] == key]
                    self.assertEqual(track["examples"], examples)
                    for ref in examples:
                        case = next(item for item in self.cases if item["id"] == ref["id"])
                        self.assertEqual(case["route"], decisions[ref["end"] - 49])
                        self.assertEqual(case["evidence"]["sufficient"], ref["end"] not in distant)
                        self.assertEqual(any(n["label"] == 1 for n in case["evidence"]["neighbors"]),
                                         ref["end"] in conflicting)
                        for check in case["checks"]:
                            self.assertEqual(check["flag"], ref["end"] in flags[check["id"]])

    def test_replay_inputs_labels_and_routes(self):
        ids = {item["id"] for item in self.cases}
        self.assertEqual(len(ids), len(self.cases))
        for experiment in self.experiments:
            for row in experiment["channels"]:
                for pair in row["intervals"]:
                    self.assertIn(pair["case"], ids)
        tags = {tag for item in self.cases for tag in item["tags"]}
        self.assertTrue({"shared-error", "insufficient-evidence", "one-flag", "counterpart"} <= tags)
        for item in self.cases:
            with self.subTest(case=item["id"]):
                channel = item["channel"]
                self.assertEqual(item["end"] - item["start"], 49)
                self.assertEqual((item["bin"], len(item["means"])), (5, 10))
                self.assertEqual(item["label"], int(marked(item["end"], self.channels[channel]["intervals"])))
                supervised = item["experiment"] == "supervised"
                lock = self.calibration["supervised"] if supervised else self.calibration["published"][channel]
                for check in item["checks"]:
                    self.assertEqual(check["operator"], lock["operator"])
                    self.assertEqual(check["cutoff"], lock["cutoffs"][check["id"]])
                    self.assertEqual(check["flag"], check["score"] >= check["cutoff"] if supervised
                                     else check["score"] > check["cutoff"])
                evidence = item["evidence"]
                neighbors = evidence["neighbors"]
                self.assertEqual(evidence["limit"], lock["distanceLimit"])
                distances = [n["distance"] for n in neighbors]
                self.assertEqual(sorted(distances), distances)
                self.assertEqual(len(neighbors), 3)
                self.assertEqual(distances[2], evidence["distance"])
                self.assertEqual(evidence["sufficient"], distances[2] <= evidence["limit"])
                seen = set()
                for ref in neighbors:
                    source = self.channels[ref["channel"]]
                    self.assertEqual(ref["start"] % 50, 0)
                    self.assertEqual(ref["end"], ref["start"] + 49)
                    seen.add((ref["channel"], ref["end"]))
                    if supervised:
                        self.assertEqual(source["supervised"], "fit")
                        self.assertLess(ref["end"], source["test"]["shape"][0])
                        self.assertEqual(ref["label"], int(marked(ref["end"], source["intervals"])))
                    else:
                        self.assertEqual(ref["channel"], channel)
                        self.assertLessEqual(ref["end"], source["published"]["fit"]["end"])
                        self.assertIsNone(ref["label"])
                self.assertEqual(len(seen), 3)
                blocked = not evidence["sufficient"] or any(ref["label"] == 1 for ref in neighbors)
                votes = [check["flag"] for check in item["checks"]]
                self.assertEqual(item["route"], route(votes, blocked))
                self.assertEqual(item["ablations"], changed_votes(votes, blocked))
                self.assertEqual(item["withoutEvidence"], item["ablations"]["withoutEvidence"])

    def test_report_tables_use_the_correct_population_and_rounding(self):
        report = (HERE / "RESULTS.md").read_text(encoding="utf-8")
        published, held = (experiment["overall"] for experiment in self.experiments)
        for name, label in (
            ("workflow", "Review workflow"), ("withoutEvidence", "Without evidence verification"),
            ("withoutStatistical", "Without the level check"), ("withoutTemporal", "Without the change check"),
            ("withoutLearned", "Without the isolation forest"), ("isolation", "Isolation forest alone"),
        ):
            m = published[name]
            self.assertIn(f"| {label} | {m['tp']:,} | {m['fp']:,} | {m['pending']:,} | "
                          f"{m['detected']}/{m['events']} | {m['falseEpisodes']:,} |", report)
        for name, label in (
            ("workflow", "Review workflow"), ("forest", "Random forest"),
            ("logistic", "Logistic regression"), ("svm", "RBF support vector machine"),
            ("dummy", "Stratified dummy"),
        ):
            m = held[name]
            precision, recall = (f"{m[key]:.1%}".replace(".0%", "%") for key in ("precision", "recall"))
            self.assertIn(f"| {label} | {precision} | {recall} | {m['pending']:,} | "
                          f"{m['detected']}/{m['events']} | {m['falseEpisodes']:,} |", report)


if __name__ == "__main__":
    unittest.main()
