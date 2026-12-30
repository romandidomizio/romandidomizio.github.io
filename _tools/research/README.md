# Reproduce the extended Curiosity evaluation

[Open the alert lab](https://romandidomizio.com/telemetry.html) · [Read the findings](RESULTS.md) · [Read the fixed rules](PROTOCOL.md) · [Inspect the input manifest](../../data/research/manifest.json) · [Review the recorded comparisons](../../data/research/results.json)

I ask when three checks should alert, when they should clear a window and when a person should look at it. The browser replays decisions produced by this offline pipeline. It reads local JSON. It never needs a model service, a source archive or credentials. The [coursework reproduction](../../README.md#reproduce-the-telemetry-demo) uses a different split and target.

## Start with a short check

From the repository root, use Python 3.12 with the standard library.

```sh
python3 _tools/research/test_public.py -v
```

This checks source and calibration fingerprints and reads all channel timelines. It independently counts every method’s decisions, review workload and onset matches, verifies the pooled and duplicate-sensitive totals, and checks the selected cases against their recorded scores, cutoffs, training references and outcomes. No network or training is required.

## Rebuild the results

I used CPython 3.12.14 with [these package versions](requirements.txt), one compute thread and seed 42. Keep the environment and downloaded ZIP outside the website. I use a fresh environment so scientific dependencies stay separate from the static site.

```sh
python3.12 -m venv ../msl-env
. ../msl-env/bin/activate
python -m pip install -r _tools/research/requirements.txt
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
python -m unittest discover -s _tools/research -v
```

The additional tests generate short signals in memory, exercise the actual fit and calibration code and check known answers. They cover malformed inputs, split boundaries, numerical ties, constant data, causal features, held-out labels, retrieval distances, missing evidence, routing and episode accounting. They never contribute data to the recorded benchmark.

Obtain the [Telemanom data mirror, version 1](https://www.kaggle.com/datasets/patrickfleith/nasa-anomaly-detection-dataset-smap-msl/versions/1) under its terms. For a public download the command below worked for this run. If the host changes its download flow, use its version 1 download and give the same path to the script. Keep the ZIP intact.

```sh
ARCHIVE=../msl-v1.zip
curl --fail --location --output "$ARCHIVE" \
  https://www.kaggle.com/api/v1/datasets/download/patrickfleith/nasa-anomaly-detection-dataset-smap-msl
python _tools/research/archive_counts.py "$ARCHIVE"
python _tools/research/run.py "$ARCHIVE" --audit
python _tools/research/run.py "$ARCHIVE" --check
```

The 86,004,011-byte ZIP has SHA-256 `6084d3ee3906381f2c98aa3773b6b2d77c82413503faa78f962196582e873733`. The loader checks that digest first, then verifies the annotation CSV and each selected member. It opens bounded numeric arrays with pickle disabled. It never extracts paths from the archive or loads external trained model files.

- `--audit` verifies the data and compares the checked-in inventory without fitting.
- `--check` refits, verifies every calibration entry, predicts before attaching held-out labels and compares all recorded files byte for byte. Allow several minutes on a single CPU. A different numerical library or architecture can affect thresholds. Treat a difference as a review item.
- `--prepare` writes the manifest and creates a missing calibration file, or verifies an existing one. It stops before test prediction.
- `--write` regenerates the result, case and timeline files only after the manifest and calibration match. Run this on a working branch when intentionally rebuilding. Preserve previous results and name a new protocol if the rules change.

## Follow one decision

1. Pick `published-p-10-4684` from [cases.json](../../data/research/cases.json). The identifier encodes the **end** of the 50 readings that start at 4,635. That case is also present in the held-out channel experiment. The coursework classifies any overlap. This evaluation labels the endpoint.
2. Check the published split bounds and P-14 duplicate in [manifest.json](../../data/research/manifest.json). [dataset.py](dataset.py) creates the raw partitions before any features exist.
3. [pipeline.py](pipeline.py) builds the ten features, fits on the designated streams and retrieves three disjoint fitting windows. Check each score against the operator and cutoff in [calibration.json](../../data/research/calibration.json). Check the third distance against the support limit. The published reference values have no labels.
4. [evaluate.py](evaluate.py) attaches the label and matches alert onsets to intervals. The [P-10 timeline](../../data/research/channels/published-p-10.json) records the full route history and five-sample averages. The final bin absorbs any remainder. Case averages begin at the selected window, so their bin boundaries can differ from the timeline.
5. [test_pipeline.py](test_pipeline.py) uses small controlled inputs. [test_public.py](test_public.py) reconstructs counts from serialized decisions using an independent calculation.

## Recount decisions without fitting

Every channel file represents window ends from position 49 through the final reading, inclusive. For each endpoint, count how many of the three checks have flagged ranges covering it. With two or three, issue an alert. With one, queue the window. With zero, inspect the verifier's ranges. If the endpoint appears in either the distant or positive ranges, queue it. Otherwise clear it.

The extraFlags map holds inclusive alert ranges for the other classifiers. Removing the evidence requirement bypasses only the verifier. Removing a check still requires two flags. These masks let the short test recompute the confusion counts, workload, interval matches and delays for every method. Average precision requires the original ranked scores, so use the full check to reproduce that metric.

## Data credit and limits

Kyle Hundman, Valentino Constantinou, Christopher Laporte, Ian Colwell and Tom Soderstrom, [Detecting Spacecraft Anomalies Using LSTMs and Nonparametric Dynamic Thresholding](https://arxiv.org/abs/1802.04431v3), 2018. I use the [pinned Telemanom annotations and metadata](https://github.com/khundman/telemanom/tree/2e6c5b6c3558e7835601519b7bdef37c649bdbdc) and the archive linked from that revision. I filter the labels to MSL, sort class and interval together, map the two classes to a single positive endpoint label, and add measurements from this pipeline.

The project README mentions Apache 2.0. Its [licensing file](https://github.com/khundman/telemanom/blob/2e6c5b6c3558e7835601519b7bdef37c649bdbdc/LICENSE.txt) contains Caltech's terms, [retained here](TELEMANOM-LICENSE.txt). The external mirror lists “Data files © Original Authors.” I publish my analysis, label mappings and aggregated displays. I leave the raw arrays, command data, CSV and external models with their source. No affiliation, endorsement, spacecraft diagnosis or operational validation is implied.
