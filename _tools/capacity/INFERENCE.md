# How would I keep an inference queue moving through an outage?

**Independent simulation · Fictional prices and service rates · 29 December 2026**

I give the same 200 arrivals to three routing policies. My illustrative goal is to finish every request with a completed-request p95 of at most five seconds and a projected run cost of at most $0.20. I use a discrete-event simulation in [inference-engine.js](../../js/inference-engine.js). No service runs, no tokens are purchased and no recovery decision touches infrastructure.

## One reproducible decision

The defaults use seed 42, an 8-billion-parameter model, 1,024 input tokens and 64 generated tokens. The local policies provision three workers with 16 GiB each, eight slots and batches of up to four. Worker 1 stops at second 25 and returns at second 45.

| Route | Completed | Failed | Peak waiting | p95 to first token | End-to-end p95 | Projected run cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hosted | 200/200 | 0 | 0 | 356 ms | 1,081 ms | $0.2969600 |
| Self-hosted | 198/200 | 2 | 32 | 6,636 ms | 7,916 ms | $0.0900000 |
| Hybrid | 200/200 | 0 | 8 | 2,360 ms | 3,579 ms | $0.1286048 |

Hybrid sends 26 requests to the hosted path. Two of those restart work interrupted on the offline worker. The projected cost includes both reserved workers and hosted work. Lowering the budget to $0.10 makes this plan miss the budget. Increasing the budget to $0.30 lets hosted service meet both targets. These are conditional results under invented assumptions. I would need real workload traces, prices and hardware tests before sizing a deployment.

## Traffic and resource model

- I generate exactly two requests per second for 60 seconds, multiplied by three from second 20 through the end of second 39. For a rate of R in a second, arrival i occurs at floor(1,000 × (i + U) / R) ms into that second, starting at i = 0. Each U comes from [the seeded generator](../../js/lab-ui.js). The next draw sets job effort to 0.9 + 0.2 × U. Every policy gets the same schedule and efforts.
- I observe the system to 90 seconds. Ties resolve in order of completion, availability change, arrivals and dispatch. One worker processes one synchronous batch at a time. It takes the oldest waiting requests immediately, up to the smaller of batch size and concurrency. A queue can grow even when some cache slots are available.
- Self-hosted work waits in a first-in, first-out queue. Active requests on a failed worker are lost. When the final worker will return, the queue waits for it. If no local worker can ever serve a request, it fails explicitly. Each failed request belongs to exactly one group. The export counts interrupted losses as `lost`, initial or permanent worker unavailability as `noWorker`, and lack of memory as `noMemory`. Only interrupted requests can be retried. A queued request that fails when the last worker stops has never started.
- Hybrid limits total active and waiting local requests to online workers × concurrency. It sends excess arrivals and work above the reduced limit to the hosted path. During an outage, interrupted requests restart there. Each retry keeps its original request ID and arrival time. I discard partial output and count first-token time for the final delivery attempt. The hosted path has no queue limit or outage in this scenario.
- The chart samples cumulative counts once per simulated second. Peak waiting comes from all event times, so it can exceed a sampled peak. Each arrival has exactly one final state. Completed + failed + queued + running equals all arrivals. The last two states make up work in flight. There is no hidden timeout at the observation boundary.

## Time and memory assumptions

For batch size N I use the slowest effort in the batch. I scale processing time by the model size in billions divided by eight. This deliberately simplified relationship has no measured hardware calibration.

| Time component | Local | Hosted |
| --- | --- | --- |
| Fixed overhead | 20 ms | 120 ms |
| Input processing | 1,000 × input tokens / 4,000 × (1 + 0.42 × (N − 1)) ms | 1,000 × input tokens / 5,000 ms |
| Decode per output token | 1,000 / 80 × (1 + 0.16 × (N − 1)) ms | 1,000 / 95 ms |

Service time is overhead plus effort × size factor × (input processing + decode time). I round up to the next whole millisecond. First-token service time uses a single decode step. Both latency metrics include waiting time since arrival. I compute the 50th and 95th percentiles by sorting successful deliveries and taking one-based rank ceil(fraction × count). With no successes both percentiles are undefined.

Each worker needs a full local copy. The memory estimate uses decimal billions of parameters and binary GiB (2³⁰ bytes).

- Weight bytes = parameters × 4/8 × 1.12. The extra 12% is hypothetical packing and metadata overhead.
- Cache bytes = 2 × layers × 8 key-value heads × 128 dimensions × 2 bytes × (input + output tokens) × concurrency. The first factor counts keys and values. Each cache element uses 16 bits. The 3, 8, 13, 32 and 70 billion parameter examples use 24, 32, 40, 64 and 80 layers respectively. These are example architectures.
- I reserve 2 GiB for runtime allocations and subtract the total from per-worker memory. Negative headroom disables local execution. This model assumes separate worker memory, no sharding and no shared prefix cache. Memory fit alone cannot establish throughput.

## Cost and utilization

I use $1.20 per worker-hour, $1.20 per million input tokens and $4.00 per million output tokens as editable examples. I charge each configured local worker for all 90 seconds even during an outage. Hosted requests reserve the full token cost at admission, including unfinished work. I use integer units of $0.00000001 internally. The budget is a condition tested after simulation.

- Cost per successful request divides total projected spend by successful requests. Throughput divides successful deliveries or their output tokens by 90 seconds. Completion and within-target fractions use all arrivals.
- Worker utilization divides busy worker time, including interrupted and unfinished batches, by online worker time. Idle time after the last arrival counts. No online capacity gives an undefined utilization.
- Break-even volume is the first whole number of identical hosted requests costing at least the fixed self-hosted reservation. I divide the unrounded crossing by the 60 seconds of demand for average requests per second. This price-only crossing assumes the same work can be served. It ignores failure penalties, throughput limits, operational labor, storage, transfers, taxes and billing minimums. If the hosted unit price is zero, there are no local workers or the model cannot fit, the comparison has no usable crossing. If workers are free and the hosted price is positive, the two costs are equal at zero requests. A positive crossing below 0.001 requests per second is displayed as a bound so rounding cannot turn it into zero.

Run `node --test _tools/inference.test.mjs` with Node 24. The [tests](../inference.test.mjs) include a one-token timing example, hand-calculated memory and price checks, an idle case, permanent worker loss, recovery, saturation, invalid controls, deterministic replay and the public trace format.
