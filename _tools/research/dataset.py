"""Read only the pinned arrays and CSV. Keep source identity separate from labels."""

import csv
import hashlib
import io
import json
import re
import zipfile
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "data/research"
PROTOCOL = json.loads((HERE / "protocol.json").read_text(encoding="utf-8"))
PINS = json.loads((HERE / "inputs.json").read_text(encoding="utf-8"))
SOURCE = PROTOCOL["source"]
WINDOW = PROTOCOL["window"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def metadata():
    return {
        "schema": PROTOCOL["schema"],
        "protocol": PROTOCOL["protocol"],
        "date": PROTOCOL["date"],
        "protocolSha256": digest((HERE / "protocol.json").read_bytes()),
        "rulesSha256": digest((HERE / "PROTOCOL.md").read_bytes()),
    }


@dataclass(frozen=True, order=True)
class Interval:
    start: int
    end: int
    kind: str


@dataclass(frozen=True)
class Annotation:
    size: int
    intervals: tuple[Interval, ...]

    def at(self, endpoints):
        result = np.zeros(self.size, dtype=np.int8)
        for interval in self.intervals:
            result[interval.start:interval.end + 1] = 1
        if np.any(endpoints < 0) or np.any(endpoints >= self.size):
            raise ValueError("Endpoint outside annotation stream")
        return result[endpoints]


def annotation(row):
    """Pair classes with original bounds before sorting. Adjacent labels stay separate."""
    if not row["num_values"].isascii() or not row["num_values"].isdigit():
        raise ValueError("Expected a whole number of samples")
    size = int(row["num_values"])
    bounds = json.loads(row["anomaly_sequences"])
    classes = row["class"].strip()
    if not re.fullmatch(r"\[\s*(?:point|contextual)(?:\s*,\s*(?:point|contextual))*\s*\]", classes):
        raise ValueError("Expected one class per interval")
    kinds = [name.strip() for name in classes[1:-1].split(",")]
    if not isinstance(bounds, list) or len(bounds) != len(kinds):
        raise ValueError("Interval and class counts differ")
    paired = []
    for pair, kind in zip(bounds, kinds, strict=True):
        if (not isinstance(pair, list) or len(pair) != 2
                or any(type(item) is not int for item in pair)
                or not 0 <= pair[0] <= pair[1] < size):
            raise ValueError(f"Invalid inclusive bounds for a stream of length {size}")
        paired.append(Interval(*pair, kind))
    ordered = tuple(sorted(paired))
    if any(left.end >= right.start for left, right in zip(ordered, ordered[1:])):
        raise ValueError("Intervals overlap")
    return Annotation(size, ordered)


def read_annotations(content):
    reader = csv.DictReader(io.StringIO(content.decode("utf-8"), newline=""))
    if reader.fieldnames != ["chan_id", "spacecraft", "anomaly_sequences", "class", "num_values"]:
        raise ValueError("Unexpected CSV schema")
    result = {}
    for row in reader:
        if row["spacecraft"] == "SMAP":
            continue
        channel = row["chan_id"]
        if (None in row or None in row.values() or row["spacecraft"] != "MSL"
                or not re.fullmatch(r"[A-Z]-[0-9]+", channel) or channel in result):
            raise ValueError("Malformed or duplicate MSL row")
        result[channel] = annotation(row)
    if not result:
        raise ValueError("No MSL labels")
    return dict(sorted(result.items()))


def partition(channel):
    matches = [role for role, letters in PROTOCOL["channelFamilies"].items() if channel[0] in letters]
    if len(matches) != 1:
        raise ValueError(f"Expected one supervised partition for {channel}")
    return matches[0]


@dataclass(frozen=True)
class Segment:
    """A half-open slice of a single physical array, before window construction."""
    channel: str
    stream: str
    first: int
    values: np.ndarray

    @property
    def stop(self):
        return self.first + len(self.values)

    @property
    def eligible(self):
        return len(self.values) - WINDOW + 1

    def keys(self):
        return {(self.channel, self.stream, i) for i in range(self.first, self.stop)}

    def details(self):
        return {
            "start": self.first, "end": self.stop - 1,
            "firstEligible": self.first + WINDOW - 1, "eligible": self.eligible
        }


@dataclass(frozen=True)
class Split:
    fit: tuple[Segment, ...]
    validation: tuple[Segment, ...]
    test: tuple[Segment, ...]

    def verify(self, grouped):
        seen_keys, seen_groups = set(), set()
        for role in (self.fit, self.validation, self.test):
            if not role:
                raise ValueError("Empty partition")
            groups = {part.channel[0] for part in role}
            if grouped and groups & seen_groups:
                raise ValueError("Channel families overlap")
            seen_groups.update(groups)
            for part in role:
                if (part.first < 0 or part.eligible < 1 or part.values.ndim != 1
                        or not np.isfinite(part.values).all()):
                    raise ValueError("Incomplete or nonfinite window partition")
                keys = part.keys()
                if keys & seen_keys:
                    raise ValueError("Raw sample keys overlap")
                seen_keys.update(keys)
        return self


def published(channel, arrays):
    train, test = arrays["train"], arrays["test"]
    cut = int(len(train) * PROTOCOL["trainingFraction"])
    return Split(
        (Segment(channel, "train", 0, train[:cut]),),
        (Segment(channel, "train", cut, train[cut:]),),
        (Segment(channel, "test", 0, test),),
    ).verify(grouped=False)


def supervised(signals):
    roles = {name: [] for name in ("fit", "validation", "test")}
    for channel, arrays in sorted(signals.items()):
        roles[partition(channel)].append(Segment(channel, "test", 0, arrays["test"]))
    return Split(*(tuple(roles[key]) for key in ("fit", "validation", "test"))).verify(grouped=True)


def first_column(content, expected_rows):
    values = np.load(io.BytesIO(content), allow_pickle=False)
    if (not isinstance(values, np.ndarray) or values.dtype != np.dtype("<f8")
            or values.shape != (expected_rows, PROTOCOL["columns"])):
        raise ValueError("Expected a float64 array with the pinned row count and 55 columns")
    if not np.isfinite(values).all():
        raise ValueError("Nonfinite array. No imputation is permitted.")
    result = values[:, PROTOCOL["signal"]].copy()
    result.flags.writeable = False
    return result


def checked_member(archive, name, sha):
    info = archive.getinfo(name)
    if not 0 < info.file_size <= 3_000_000:
        raise ValueError(f"Unexpected member size for {name}")
    data = archive.read(info)
    if digest(data) != sha:
        raise ValueError(f"Unexpected member digest for {name}")
    return data


def load(path):
    """Verify the archive before decompression. Never extract or load saved models."""
    expected = SOURCE["archive"]
    with path.open("rb") as stream:
        if (path.stat().st_size != expected["bytes"]
                or hashlib.file_digest(stream, "sha256").hexdigest() != expected["sha256"]):
            raise ValueError("Archive differs from the pinned version. Check the source and download.")
        stream.seek(0)
        with zipfile.ZipFile(stream) as archive:
            names = archive.namelist()
            if len(names) != len(set(names)):
                raise ValueError("Ambiguous ZIP members")
            content = checked_member(archive, SOURCE["labels"], SOURCE["labelsSha256"])
            labels = read_annotations(content)
            if set(labels) != set(PINS) - set(PROTOCOL["excludeUnannotated"]):
                raise ValueError("MSL coverage differs from the pinned channel list")
            signals = {}
            for channel, pins in sorted(PINS.items()):
                arrays = {}
                for key in ("train", "test"):
                    name = f"data/data/{key}/{channel}.npy"
                    data = checked_member(archive, name, pins[key]["sha256"])
                    arrays[key] = first_column(data, pins[key]["shape"][0])
                if channel in labels:
                    if labels[channel].size != len(arrays["test"]):
                        raise ValueError(f"{channel} test length does not match the CSV")
                    signals[channel] = arrays
    return signals, labels


def manifest(signals, labels):
    rows = []
    duplicates = {}
    for channel, arrays in sorted(signals.items()):
        split = published(channel, arrays)
        label = labels[channel]
        if any(pair.start < WINDOW - 1 for pair in label.intervals):
            raise ValueError("A pinned interval starts before the first eligible endpoint")
        duplicates.setdefault(PINS[channel]["test"]["sha256"], []).append(channel)
        row = {
            "id": channel, **PINS[channel],
            "supervised": partition(channel),
            "published": {key: getattr(split, key)[0].details() for key in ("fit", "validation", "test")},
            "eligible": split.test[0].eligible,
            "positive": sum(pair.end - pair.start + 1 for pair in label.intervals),
            "intervals": [asdict(pair) for pair in label.intervals],
        }
        for key, values in arrays.items():
            row[key] = {
                **row[key], "minimum": round(float(values.min()), 8), "maximum": round(float(values.max()), 8),
                "constant": bool(np.ptp(values) == 0), "missing": int((~np.isfinite(values)).sum())
            }
        rows.append(row)
    repeated = [ids for ids in duplicates.values() if len(ids) > 1]
    if any(len({partition(channel) for channel in ids}) != 1 for ids in repeated):
        raise ValueError("Repeated test files crossed a split")
    pairs = [pair for row in rows for pair in row["intervals"]]
    return {
        **metadata(), "source": SOURCE,
        "paper": {"incidentReports": 19, "evaluated": 66709, "intervals": 36, "channels": 27},
        "totals": {
            "channels": len(rows), "intervals": len(pairs),
            "point": sum(pair["kind"] == "point" for pair in pairs),
            "contextual": sum(pair["kind"] == "contextual" for pair in pairs),
            "train": sum(row["train"]["shape"][0] for row in rows),
            "test": sum(row["test"]["shape"][0] for row in rows),
            "eligible": sum(row["eligible"] for row in rows),
            "positive": sum(row["positive"] for row in rows),
        },
        "transform": {
            "signalColumn": PROTOCOL["signal"], "window": WINDOW, "stride": PROTOCOL["stride"],
            "unscoredPrefix": WINDOW - 1, "features": PROTOCOL["features"],
            "scaling": "Use the supplied values. Downstream standardization uses fitting windows only.",
            "imputation": "None. Nonfinite source data stops the run.",
            "target": "Last sample in the trailing window. Zero-based inclusive bounds.",
            "mapping": {"point": 1, "contextual": 1, "unmarked": 0},
            "trainingLabels": "Unlabeled in the published split.",
            "excludedColumns": "Columns 1 through 54 contain anonymized command features.",
        },
        "excluded": [
            {"id": key, **PINS[key], "reason": "No CSV row. The author excluded this short stream."}
            for key in PROTOCOL["excludeUnannotated"]
        ],
        "duplicateTests": repeated,
        "channels": rows,
    }
