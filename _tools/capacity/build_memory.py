"""Fit the local Harbor retrieval index on original fictional notes only."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

import numpy as np
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "data/memory/library.json"
REFERENCES = ROOT / "js/memory-references.js"
DIMENSIONS = 6

# The counterexamples are fictional records, not third-party text or provider output.
NOTES = [
    ("plan.v1", 1, "team",
     "Original Harbor drill plan. Use six local workers, spend up to $0.30 per run and aim for 8000 ms p95."),
    ("allocation.v2", 2, "researcher",
     "Harbor drill update. The local worker limit is three replicas during the burst. This replaces the original allocation."),
    ("budget.v2", 2, "team",
     "Harbor drill update. The spending limit is $0.20 per run including hosted overflow. This replaces the original budget."),
    ("deadline.v2", 2, "team",
     "Harbor drill update. The response deadline is 5000 ms at p95 for completed requests. This replaces the original latency target."),
    ("alternate.v2", 2, "researcher",
     "Harbor drill update. The local worker limit is four replicas during the burst. A second allocation also claims approval."),
    ("allocation.v3", 3, "researcher",
     "Harbor drill correction. The approved local worker limit is three replicas during the burst. This replaces both allocation notes."),
    ("shelf.v1", 1, "team",
     "Catalog cover images must fit a square frame. Keep thumbnails small and preserve the original page count."),
    ("jacket.v1", 1, "team",
     "Catalog page count includes foldouts. Cover images and thumbnail sizes belong in the display guide."),
    ("display.v1", 1, "team",
     "Catalog display guide. Crop cover images to a square and record the page count below the thumbnail."),
    ("glossary.v1", 1, "team",
     "Compute glossary. A replica runs on a worker. The local pool absorbs a burst before hosted overflow starts."),
    ("billing.v1", 1, "team",
     "A spending ceiling is a budget. Metering counts each hosted prompt and generated reply toward the run total."),
    ("latency.v1", 1, "team",
     "The p95 latency target describes the response time for most completed requests. It does not specify a spending ceiling."),
    ("exhibit.v1", 1, "team",
     "Archive volunteers label new shelf cards and record page counts during the catalog exhibition."),
    ("safety.v1", 1, "team",
     "The first aid drill uses the west stairwell. Check the room occupancy limit with the facilities team."),
    ("network.v1", 1, "team",
     "A library branch sends catalog requests through a gateway. Its response cache stores thumbnails for one hour."),
]
QUERIES = {
    "limits-a": "Harbor drill update local worker limit replicas burst spending limit per run response deadline p95",
    "limits-b": "Harbor drill update local worker limit spending ceiling p95 latency",
    "noise-a": "Catalog display cover images thumbnail sizes and original page count",
    "noise-b": "Catalog page count square cover images and thumbnail display guide",
}


def terms(text):
    return re.findall(r"[a-z]+|\d+(?:\.\d+)?", text.lower())


def normalized(rows):
    sizes = np.linalg.norm(rows, axis=1)
    if np.any(sizes < 1e-12):
        raise ValueError("A record or fixed query has no representation")
    return rows / sizes[:, None]


def build():
    texts = [text for _, _, _, text in NOTES]
    lexicon = sorted({word for text in texts for word in terms(text)})
    bags = [Counter(terms(text)) for text in [*texts, *QUERIES.values()]]
    counts = np.array([[bag[word] for word in lexicon] for bag in bags], dtype=float)
    train = counts[:len(texts)]
    idf = np.log((len(texts) + 1) / (np.count_nonzero(train, axis=0) + 1)) + 1
    lexical = normalized(counts * idf)
    # Fit only on documents. Fixed query rows never enter IDF or the decomposition.
    _, singular, axes = np.linalg.svd(lexical[:len(texts)], full_matrices=False)
    axes = axes[:DIMENSIONS]
    # Resolve sign ambiguity without changing cosine similarities.
    for axis in axes:
        if axis[np.argmax(np.abs(axis))] < 0:
            axis *= -1
    vectors = normalized(lexical @ axes.T)

    def entry(index, text):
        return {"text": text, "lexical": lexical[index].round(9).tolist(), "vector": vectors[index].round(9).tolist()}

    return {
        "schema": "memory-library/1",
        "model": {
            "id": "harbor-1", "terms": len(lexicon), "dimensions": DIMENSIONS, "documents": len(texts),
            "sourceSha256": sha256(json.dumps(NOTES, separators=(",", ":")).encode()).hexdigest(),
            "singularValues": singular[:DIMENSIONS].round(9).tolist(),
        },
        "records": [{"id": key, "version": version, "owner": owner, **entry(index, text)}
                    for index, (key, version, owner, text) in enumerate(NOTES)],
        "queries": {key: entry(index, text)
                    for index, (key, text) in enumerate(QUERIES.items(), start=len(texts))},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        library = build()
    output = json.dumps(library, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
    # Pin the records separately from the loadable ranking file. A stale JSON
    # file cannot change the wording or authority of a cited constraint.
    reference = {
        "model": library["model"],
        "notes": {key: [version, owner, text] for key, version, owner, text in NOTES},
        "queries": QUERIES,
    }
    header = "// Generated by _tools/capacity/build_memory.py. The index must match these sources.\n"
    text = header + "export const references = " + json.dumps(reference, indent=4) + ";\n"
    text += """for (const item of Object.values(references.notes)) Object.freeze(item);
Object.freeze(references.model.singularValues);
Object.freeze(references.model);
Object.freeze(references.notes);
Object.freeze(references.queries);
Object.freeze(references);
"""
    for path, expected in ((OUTPUT, output), (REFERENCES, text)):
        if args.check:
            if expected != path.read_text(encoding="utf-8"):
                raise SystemExit(f"{path.name} changed. Check the input text and numerical library.")
        else:
            path.write_text(expected, encoding="utf-8")
    print(f"Verified {len(NOTES)} notes, {len(QUERIES)} controlled queries and {DIMENSIONS} latent dimensions.")
