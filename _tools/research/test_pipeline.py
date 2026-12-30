"""Synthetic, deterministic tests. No archive, internet or credentials required."""

import io
from pathlib import Path
import tempfile
import unittest

import numpy as np
from threadpoolctl import threadpool_limits

from dataset import (
    Annotation, Interval, Segment, Split, annotation, first_column, load, published,
    read_annotations, supervised,
)
from evaluate import evaluate, ranges, timeline
from pipeline import (
    ALERT, CLEAR, REVIEW, Bank, Evidence, best_cutoff, calibrate, coordinate, dummy,
    endpoints, features, fit, predict, quantile,
)


def arrays(train=400, test=207):
    return {"train": np.cos(np.arange(train) / 19), "test": np.sin(np.arange(test) / 13)}


def row(bounds, kinds, size="100"):
    return {"anomaly_sequences": bounds, "class": kinds, "num_values": size}


def binary_annotation(size=207):
    return Annotation(size, (Interval(93, 138, "point"),))


def references(distances=(1., 2., 3.), labels=(-1, -1, -1), count=1):
    return Evidence(*(np.tile(np.array(x), (count, 1)) for x in (range(len(distances)), distances, labels)))


class DataTests(unittest.TestCase):
    def test_pairs_keep_original_classes_and_adjacent_intervals(self):
        sample = annotation(row("[[40,99],[15,39]]", "[contextual, point]"))
        self.assertEqual(sample.intervals, (Interval(15, 39, "point"), Interval(40, 99, "contextual")))
        self.assertEqual(sample.at(np.array([14, 15, 39, 40, 99])).tolist(), [0, 1, 1, 1, 1])
        self.assertRaises(ValueError, sample.at, np.array([-1]))

    def test_p11_and_f8_boundaries(self):
        p11 = annotation(row("[[1778,1898],[1238,1344]]", "[point,point]", "3535"))
        self.assertEqual([p.start for p in p11.intervals], [1238, 1778])
        f8 = annotation(row("[[1950,2486]]", "[contextual]", "2487"))
        self.assertEqual(f8.at(np.arange(2487)).sum(), 537)
        self.assertEqual(f8.at(np.array([2486])).item(), 1)

    def test_rejects_invalid_annotations(self):
        for value in ("[[0,100]]", "[[50,49]]", "[[1.0,50]]", "[[true,3]]", "[]", "{}",
                      "[[0,1],[1,2]]", "[[0,-1]]", "[[3]]", "[1,2]", "x"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                annotation(row(value, "[point]"))
        self.assertRaises(ValueError, annotation, row("[[1,3],[3,5]]", "[point,point]"))
        self.assertRaises(ValueError, annotation, row("[[1,3]]", "[ambiguous]"))
        self.assertRaises(ValueError, annotation, row("[[1,3]]", "[point,point]"))

    def test_duplicate_or_missing_stream_labels(self):
        header = b"chan_id,spacecraft,anomaly_sequences,class,num_values\n"
        record = b'A-1,MSL,"[[0,1]]",[point],2\n'
        self.assertRaises(ValueError, read_annotations, header)
        self.assertRaises(ValueError, read_annotations, header + 2 * record)
        self.assertRaises(ValueError, read_annotations, header + record.replace(b"MSL", b"unknown"))
        self.assertEqual(list(read_annotations(header + record)), ["A-1"])

    def test_missing_changed_and_malformed_files(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.zip"
            self.assertRaises(FileNotFoundError, load, path)
            path.write_bytes(b"unverified")
            self.assertRaises(ValueError, load, path)
        wrong = np.zeros((60, 55))
        wrong[0, 10] = np.nan
        for value in (np.zeros((60, 54)), np.zeros((60,)), np.zeros((60, 55, 1)),
                      np.zeros((60, 55), dtype=np.int16), np.zeros((59, 55)), wrong):
            memory = io.BytesIO()
            np.save(memory, value)
            self.assertRaises(ValueError, first_column, memory.getvalue(), 60)
        with self.assertRaises(ValueError):
            features(np.r_[np.inf, np.zeros(60)])

    def test_column_zero_only_and_read_only(self):
        memory = io.BytesIO()
        data = np.ones((60, 55))
        data[:, 0] = np.arange(60)
        np.save(memory, data)
        values = first_column(memory.getvalue(), 60)
        np.testing.assert_array_equal(values, np.arange(60))
        self.assertFalse(values.flags.writeable)


class PartitionTests(unittest.TestCase):
    def test_boundaries_and_sample_key_disjointness(self):
        split = published("A-1", arrays())
        self.assertEqual(split.fit[0].details(), {"start": 0, "end": 299, "firstEligible": 49, "eligible": 251})
        self.assertEqual(split.validation[0].details(),
                         {"start": 300, "end": 399, "firstEligible": 349, "eligible": 51})
        roles = [role[0].keys() for role in (split.fit, split.validation, split.test)]
        self.assertFalse(roles[0] & roles[1] or roles[0] & roles[2] or roles[1] & roles[2])
        self.assertRaises(ValueError, Split(split.fit, split.fit, split.test).verify, False)
        self.assertRaises(ValueError, published, "A-1", arrays(train=195))
        self.assertRaises(ValueError, features, np.zeros(49))

    def test_supervised_uses_whole_groups_including_duplicate_streams(self):
        signals = {key: arrays() for key in ("C-1", "P-14", "P-10", "T-4", "T-5", "S-2", "D-14")}
        split = supervised(signals)
        self.assertEqual([part.channel for part in split.test], ["C-1", "P-10", "P-14"])
        self.assertEqual([part.channel for part in split.fit], ["T-4", "T-5"])
        self.assertTrue(all(part.first == 0 and part.stream == "test" and len(part.values) == 207
                            for role in (split.fit, split.validation, split.test) for part in role))
        reused = Segment("C-2", "test", 0, np.arange(90))
        self.assertRaises(ValueError, Split(split.fit + (reused,), split.validation, split.test).verify, True)

    def test_features_against_hand_calculation(self):
        x = features(np.arange(50, dtype=float))
        np.testing.assert_allclose(x[0], [49, 24.5, np.sqrt(208.25), 0, 49, 49, 25, 1, 1, 0])
        self.assertEqual(x.shape, (1, 10))
        np.testing.assert_allclose(features(np.ones(50))[0], [1, 1, 0, 1, 1, 0, 0, 0, 0, 0])


class PredictionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.limiter = threadpool_limits(limits=1)
        cls.split = published("P-10", arrays())
        cls.model = fit(cls.split.fit)
        cls.calibration = calibrate(cls.model, cls.split.validation)

    @classmethod
    def tearDownClass(cls):
        cls.limiter.restore_original_limits()

    def test_fit_only_scaling_reference_and_calibration(self):
        expected = features(self.split.fit[0].values)
        np.testing.assert_allclose(self.model.center, expected.mean(axis=0))
        np.testing.assert_allclose(self.model.scale, expected.std(axis=0))
        np.testing.assert_array_equal(self.model.bank.ends, np.arange(49, 300, 50))
        self.assertTrue((self.model.bank.labels == -1).all())
        changed = published("P-10", {"train": np.r_[self.split.fit[0].values, np.full(100, 8.)],
                                      "test": np.full(100, 100.)})
        before = self.model.center.copy()
        calibration = calibrate(self.model, changed.validation)
        np.testing.assert_array_equal(before, self.model.center)
        self.assertNotEqual(self.calibration.cutoffs, calibration.cutoffs)
        self.assertRaises(ValueError, calibrate, self.model, changed.validation, {})

    def test_causality_and_held_out_label_invariance(self):
        part = self.split.test[0]
        later = Segment(part.channel, part.stream, 0, np.r_[part.values[:127], np.full(80, 7.)])
        original = predict(self.model, self.calibration, part)
        changed = predict(self.model, self.calibration, later)
        keep = endpoints(part) < 127
        for name in original.scores:
            np.testing.assert_array_equal(original.scores[name][keep], changed.scores[name][keep])
        for name in original.routes:
            np.testing.assert_array_equal(original.routes[name].decisions[keep], changed.routes[name].decisions[keep])
        np.testing.assert_array_equal(original.evidence.distances[keep], changed.evidence.distances[keep])
        snapshot = original.decisions()["workflow"].copy()
        after = []
        for labels in [binary_annotation(), Annotation(207, ())]:
            after.append(evaluate(endpoints(part), labels, original.decisions()["workflow"]))
        self.assertNotEqual(after[0]["positive"], after[1]["positive"])
        np.testing.assert_array_equal(snapshot, predict(self.model, self.calibration, part).decisions()["workflow"])

    def test_constant_reference_is_valid_and_tied_scores_clear(self):
        split = published("P-10", {"train": np.ones(400), "test": np.ones(200)})
        model = fit(split.fit)
        calibrated = calibrate(model, split.validation)
        outcome = predict(model, calibrated, split.test[0])
        self.assertEqual(calibrated.limit, 0)
        self.assertEqual(set(outcome.routes["workflow"].decisions), {CLEAR})
        self.assertTrue(all(not value.any() for value in outcome.flags.values()))

    def test_supervised_scores_do_not_read_held_out_labels(self):
        split = supervised({channel: arrays() for channel in ("F-1", "D-1", "P-1")})
        model = fit(split.fit, {"F-1": binary_annotation()})
        thresholds = calibrate(model, split.validation, {"D-1": binary_annotation()})
        part = split.test[0]
        result = predict(model, thresholds, part)
        before = {name: values.copy() for name, values in result.decisions().items()}
        for labels in (binary_annotation(), Annotation(207, ())):
            for name, values in result.decisions().items():
                evaluate(endpoints(part), labels, values, result.scores.get(name))
        for name, values in predict(model, thresholds, part).decisions().items():
            np.testing.assert_array_equal(values, before[name])
        self.assertTrue((model.bank.channels == "F-1").all())
        np.testing.assert_array_equal(model.bank.labels, binary_annotation().at(model.bank.ends))
        np.testing.assert_array_equal(result.flags["dummy"], dummy(part, model.prevalence))

    def test_retrieval_matches_independent_exhaustive_distance(self):
        query = self.model.transform(self.split.test[0])
        found = self.model.bank.retrieve(query)
        for idx, vector in enumerate(query):
            direct = sorted((round(float(np.linalg.norm(x - vector)), 10), pos)
                            for pos, x in enumerate(self.model.bank.matrix))[:3]
            self.assertEqual(list(found.indices[idx]), [pair[1] for pair in direct])
            np.testing.assert_allclose(found.distances[idx], [pair[0] for pair in direct], rtol=0, atol=1e-9)
        bank = Bank(np.zeros((6, 10)), np.arange(6), np.arange(6), np.full(6, -1))
        self.assertEqual(bank.retrieve(query).indices[0].tolist(), [0, 1, 2])

    def test_replay_bins_cover_the_short_tail(self):
        for n in range(200, 205):
            part = Segment("P-10", "test", 0, np.arange(n, dtype=float))
            result = predict(self.model, self.calibration, part)
            artifact = timeline("published", result, self.calibration, [], [])
            self.assertEqual(artifact["lastBin"], 5 + n % 5)
            self.assertEqual(artifact["means"][-1], np.mean(part.values[195:]))
            self.assertEqual(artifact["runs"][-1][1], n - 1)


class CoordinatorTests(unittest.TestCase):
    def test_development_quantiles_and_cutoff_ties(self):
        self.assertEqual(quantile(np.arange(10), .95), 9)
        self.assertRaises(ValueError, quantile, np.array([1., np.nan]), .5)
        self.assertRaises(ValueError, best_cutoff, np.ones(3), np.arange(3))
        # Precision drops from 1 to 1/2 as recall improves from 1/2 to 1.
        # F1 is 2/3 at both extremes. The larger cutoff wins.
        y = np.array([1, 0, 0, 1])
        self.assertEqual(best_cutoff(y, np.array([4., 3., 2., 1.])), 4)
        self.assertEqual(best_cutoff(y, np.array([4., 4., 4., 1.])), 1)
        rng = np.random.default_rng(42)
        for _ in range(100):
            truth = rng.integers(0, 2, size=31)
            scores = rng.integers(-6, 7, size=31)
            def candidate(t):
                flags = scores >= t
                return (2 * truth[flags].sum() / (truth.sum() + flags.sum()), t)
            self.assertEqual(best_cutoff(truth, scores), max(set(scores), key=candidate))

    def test_all_vote_patterns_and_ablation(self):
        votes = np.array([[bool(i & 1), bool(i & 2), bool(i & 4)] for i in range(8)])
        valid = np.ones_like(votes)
        found = coordinate(votes, valid, references(count=8), 3.)
        self.assertEqual(found.decisions.tolist(), [CLEAR, REVIEW, REVIEW, ALERT, REVIEW, ALERT, ALERT, ALERT])
        for removed in range(3):
            reduced = np.delete(votes, removed, axis=1)
            ablation = coordinate(reduced, np.ones_like(reduced), references(count=8), 3.)
            expected = [[CLEAR, REVIEW, ALERT][n] for n in reduced.sum(axis=1)]
            self.assertEqual(ablation.decisions.tolist(), expected)

    def test_missing_evidence_invalid_checks_and_conflicting_labels(self):
        for values, reason in (
            (references((1., 2., np.nan)), "missing-evidence"),
            (references((1., 2.), (0, 0)), "missing-evidence"),
            (references((1., 2., 3.0001)), "insufficient-evidence"),
            (references(labels=(1, 0, 0)), "positive-neighbor"),
        ):
            flags = np.zeros((1, 3), dtype=bool)
            valid = np.ones_like(flags)
            full = coordinate(flags, valid, values, 3.)
            self.assertEqual(full.decisions[0], REVIEW)
            self.assertEqual(full.reasons[0], reason)
            self.assertEqual(coordinate(flags, valid, values, 3., False).decisions[0], CLEAR)
            self.assertEqual(coordinate(valid, flags, values, 3.).reasons[0], "invalid-check")
        # A distant third example cannot cancel two flags. A missing one requires review.
        votes = np.array([[True, True, False]])
        self.assertEqual(coordinate(votes, valid, references(), 1.).decisions[0], ALERT)
        self.assertEqual(coordinate(votes, valid, references((1., np.nan, 3.)), 3.).decisions[0], REVIEW)


class MetricTests(unittest.TestCase):
    def test_pending_is_unresolved_and_point_adjustment_is_absent(self):
        truth = Annotation(9, (Interval(2, 5, "contextual"), Interval(7, 8, "point")))
        decisions = np.array([CLEAR, REVIEW, ALERT, REVIEW, ALERT, CLEAR, ALERT, ALERT, REVIEW])
        observed = evaluate(np.arange(9), truth, decisions)
        self.assertEqual({k: observed[k] for k in ("tp", "fp", "tn", "fn", "pending", "pendingPositive")},
                         {"tp": 3, "fp": 1, "tn": 1, "fn": 1, "pending": 3, "pendingPositive": 2})
        self.assertEqual(observed["precision"], .75)
        self.assertEqual(observed["recall"], .5)
        self.assertEqual(observed["f1"], .6)
        self.assertEqual(observed["delays"], [0, None])
        self.assertEqual(observed["reviewEpisodes"], 3)
        self.assertEqual(observed["falseEpisodes"], 2)
        self.assertAlmostEqual(observed["falsePer1000"], 2000 / 9)
        self.assertIsNone(observed["ap"])

    def test_adjacent_events_and_gaps_cannot_share_one_episode(self):
        truth = Annotation(10, (Interval(2, 5, "point"), Interval(6, 9, "point")))
        decisions = np.array([CLEAR, CLEAR, CLEAR] + [ALERT] * 7)
        merged = evaluate(np.arange(10), truth, decisions)
        self.assertEqual(merged["delays"], [1, None])
        separated = evaluate(np.delete(np.arange(10), 5), truth, np.delete(decisions, 5))
        self.assertEqual(separated["delays"], [1, 0])
        self.assertEqual(separated["medianDelay"], .5)
        self.assertEqual(ranges(np.arange(10), decisions), [[0, 2, CLEAR], [3, 9, ALERT]])

    def test_tied_average_precision_and_undefined_metrics(self):
        truth = Annotation(4, (Interval(1, 2, "contextual"),))
        decisions = np.array([CLEAR] * 4)
        observed = evaluate(np.arange(4), truth, decisions, np.ones(4))
        self.assertEqual(observed["ap"], .5)
        self.assertEqual(observed["recall"], 0.)
        self.assertIsNone(observed["precision"])
        self.assertIsNone(observed["medianDelay"])
        empty = evaluate(np.arange(4), Annotation(4, ()), decisions, np.arange(4))
        for name in ("precision", "recall", "f1", "medianDelay", "ap"):
            self.assertIsNone(empty[name])
        self.assertRaises(ValueError, evaluate, np.arange(4), truth, np.array(["bad"] * 4))


if __name__ == "__main__":
    unittest.main()
