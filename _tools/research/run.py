"""Reproduce the MSL-1 recorded evaluation from the pinned archive."""

import argparse
from importlib.metadata import version
import json
import os
from pathlib import Path
import platform
import tempfile

from threadpoolctl import threadpool_limits

from dataset import HERE, OUTPUT, PROTOCOL, load, manifest, metadata, published, supervised
from pipeline import fit, calibrate, predict


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"


def output(path, data, write):
    encoded = encode(data)
    if not write:
        if not path.exists() or path.read_text(encoding="utf-8") != encoded:
            raise ValueError(f"{path.name} changed. Check the source, environment and protocol.")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as stream:
        stream.write(encoded)
    os.replace(stream.name, path)


def dependencies():
    releases = {"python": PROTOCOL["python"]}
    for line in (HERE / "requirements.txt").read_text(encoding="utf-8").splitlines():
        name, pinned = line.split("==")
        if version(name) != pinned:
            raise ValueError(f"Expected {name} {pinned}. Install the pinned requirements.")
        releases[name] = pinned
    if platform.python_version_tuple()[:2] != tuple(PROTOCOL["python"].split(".")[:2]):
        raise ValueError("Expected Python 3.12")
    return releases


def build_models(signals, labels):
    """Only the labels for a fitting or validation role leave this function."""
    models = {}
    lock = {**metadata(), "dependencies": dependencies(), "seed": PROTOCOL["seed"], "published": {}}
    for channel, arrays in sorted(signals.items()):
        split = published(channel, arrays)
        model = fit(split.fit)
        calibration = calibrate(model, split.validation)
        lock["published"][channel] = calibration.record(model)
        models[channel] = model, calibration, split.test
    split = supervised(signals)
    print("Published calibration complete. Fitting on the supervised development channels.", flush=True)
    model = fit(split.fit, {part.channel: labels[part.channel] for part in split.fit})
    calibration = calibrate(model, split.validation, {part.channel: labels[part.channel] for part in split.validation})
    lock["supervised"] = calibration.record(model)
    models["supervised"] = model, calibration, split.test
    return models, lock


def run(path, mode, folder=OUTPUT):
    print(f"Verifying {PROTOCOL['protocol']} inputs with Python {platform.python_version()}", flush=True)
    signals, labels = load(path)
    inventory = manifest(signals, labels)
    totals = inventory["totals"]
    print(f"{totals['channels']} channels, {totals['intervals']} intervals, "
          f"{totals['eligible']} eligible published endpoints", flush=True)
    if mode == "audit":
        output(folder / "manifest.json", inventory, write=False)
        return
    with threadpool_limits(limits=1):
        models, lock = build_models(signals, labels)
        if mode == "prepare":
            # No test predictions or comparisons in this mode. Never silently replace a freeze.
            output(folder / "manifest.json", inventory, write=True)
            target = folder / "calibration.json"
            output(target, lock, write=not target.exists())
            print("Calibration frozen. Stopped before test prediction.")
            return
        output(folder / "manifest.json", inventory, write=False)
        output(folder / "calibration.json", lock, write=False)
        print("Numeric thresholds verified. Producing label-free predictions.", flush=True)
        predictions = [
            (model, calibration, predict(model, calibration, part))
            for model, calibration, segments in models.values() for part in segments
        ]
        # The evaluation module receives annotations only after every prediction exists.
        from evaluate import reports, timelines
        results, examples = reports(predictions, labels)
    output(folder / "results.json", results, write=mode == "write")
    output(folder / "cases.json", examples, write=mode == "write")
    for name, track in timelines(predictions, results, examples):
        output(folder / "channels" / name, track, write=mode == "write")
    for experiment in results["experiments"]:
        main = experiment["overall"]["workflow"]
        print(f"{experiment['title']} | {main['eligible']} endpoints | "
              f"{main['detected']}/{main['events']} intervals | {main['pending']} queued")
    print(f"Verified {len(examples['cases'])} replay cases.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Pinned Kaggle version 1 zip outside the served directory")
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--audit", action="store_const", dest="mode", const="audit", help="Check the inventory only")
    modes.add_argument("--prepare", action="store_const", dest="mode", const="prepare",
                       help="Build inventory and freeze or verify calibration, without scoring")
    modes.add_argument("--check", action="store_const", dest="mode", const="check", help="Verify all summaries, thresholds and channel files")
    modes.add_argument("--write", action="store_const", dest="mode", const="write",
                       help="Verify inventory and calibration, then replace only results and cases")
    args = parser.parse_args()
    try:
        run(args.archive, args.mode)
    except (ValueError, OSError) as error:
        parser.error(str(error))
