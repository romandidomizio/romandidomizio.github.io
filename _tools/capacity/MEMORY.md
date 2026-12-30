# Which version of the plan reached the coordinator?

**Independent demo · Fictional records · 29 December 2026**

I gave four simulated roles a small decision. A late request asks the Harbor archive to use all six workers for a catalog drill. The plan is due Friday at 16:00 UTC. An updated allocation permits three local workers, a $0.20 run budget and a 5,000 ms p95 deadline. Those three constraints have separate sources. A visitor can change who sees them, which ones rank highly and how much of the record fits in context.

The [role engine](../../js/memory-engine.js) uses deterministic rules. No language model is called. The [source notes](build_memory.py) and all example numbers were written for this exercise. The search index contains all the fictional notes, including alternate versions. Memory scopes simulate visibility within a run. They provide no actual confidentiality between people.

## Try to break the handoff

Use the defaults unless a row says otherwise. Each comparison holds the seed fixed.

| First run | Change | What happens |
| --- | --- | --- |
| Shared notes with handoffs off | Make the researcher's notes private | The coordinator loses access to the revised allocation. The old six-worker proposal needs review. |
| Private notes with handoffs off | Turn handoffs on | Direct search finds two of the three sources. The explicit handoff restores the third and lets the plan pass. |
| Shared notes, 160 context tokens | Reduce the limit to 40 | Search still finds all three updates. Only one fits in the retained prefix. |
| Conflicting versions | Select the corrected record | Two version 2 notes disagree. A version 3 correction replaces both and restores a supported limit. |
| Seed 1,000, lexical, updated | Switch to vector retrieval | Lexical search ranks the p95 definition (`latency.v1`) second and the revised budget (`budget.v2`) fourth. With three results, only the latent ranking finds all three sources. |
| Seed 1,000, vector, corrected | Increase k from 3 to 4 | The correction ranks fourth. Increasing k brings it into context. |
| Updated, verified | Turn off citations | The numbers still reach the coordinator. The uncited proposal cannot drive a simulation. |

These examples were selected to expose specific behavior. They do not establish that one retrieval method performs better generally. The stale, missing and irrelevant scenarios also illustrate outdated indexes, incomplete support and a query about catalog cover images.

## How the search works

[The generator](build_memory.py) fits a small latent semantic index on 15 fictional notes. It lowercases words and keeps decimal numerals together. For each term it multiplies its count by log((1 + 15) / (1 + document frequency)) + 1. I normalize each row to unit length. Lexical mode uses cosine similarity between these TF-IDF rows.

For vector mode I compute a singular value decomposition of the normalized document matrix. I project each note and four controlled queries onto its six leading right singular vectors, then normalize again. The queries participate only in projection and ranking. They never enter vocabulary selection, IDF or fitting. I store [the representations](../../data/memory/library.json) rounded to nine decimals. The browser computes cosine similarity, orders ties by source ID and selects up to k results from the visible index. Seeded wording makes a replay repeatable.

## What a role can actually use

1. The planner starts with the original brief. The researcher sees the available updates. Shared allocation notes are searchable across roles. With private memory they are searchable only by the researcher.
2. A role can pass its retained notes to the next role. Explicit handoffs let a later role read a private source without granting search access to the whole private collection.
3. I take retrieved records in rank order, then the separately attached counterclaim in the conflict exercise, then incoming evidence, then the original plan. I keep the first copy of each source. When the next complete note exceeds the budget I drop it and the remaining suffix. The budget counts note content only. Each word, decimal number or punctuation mark counts as one local unit. The total across roles counts repeated reads. These units differ from provider-specific token counts.
4. A fixed mapping extracts fixture facts only from retained records. The most recent visible version wins unless equal-priority values disagree. The verifier knows which source IDs the scenario requires. It cannot substitute a missing value. It blocks missing, superseded, conflicting or uncited support. Switching verification off gives an unverified proposal.
5. [The adapter](../../js/memory-capacity.js) replays imported memory results from their exact controls and checks the full structured result. It passes a verified limit, budget and response deadline to the [queue simulation](INFERENCE.md). It uses the smaller of the requested and approved worker counts. A missing constraint stops the mission. The Operations Center scenario leaves handoffs off to isolate memory scope.

## How I score a run

- **Retention** counts proposed facts from current, unambiguous sources divided by the three required facts.
- **Recall at k** counts current relevant IDs among the coordinator's direct top-k hits divided by all relevant IDs, including unavailable ones. In the conflict exercise both competing notices are relevant. Handoffs and attachments never add direct search hits.
- **Citation support** counts correctly supported claims divided by cited claims. With no citations the fraction is undefined. A stale or uncited assertion counts as unsupported. A missing value is recorded separately.
- **External cost** is zero because the browser makes no provider requests. Local compute and electricity are unmeasured.

## Reproduce

Use Node 24 for the browser-module tests. The offline index check uses Python 3.12, NumPy 2.3.5 and threadpoolctl 3.6.0. Run from the repository root.

```sh
node --test _tools/memory.test.mjs _tools/memory-capacity.test.mjs _tools/inference.test.mjs
python3 _tools/capacity/build_memory.py --check
```

Omit `--check` to regenerate the compact ranking file and its [pinned reference metadata](../../js/memory-references.js). The [tests](../memory.test.mjs) independently reconstruct lexical weights, rerank records, check role visibility, compare seeded scenarios and reject malformed data. The [adapter tests](../memory-capacity.test.mjs) cover tampering, version mismatch, handoff recovery and common arrivals across the two plans.
