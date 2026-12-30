# How much work does a matched interval hide?

**29 December 2026 · MSL-1 · recorded offline evaluation**
[Rules](PROTOCOL.md) · [Channel inventory](../../data/research/manifest.json) · [Frozen calibration](../../data/research/calibration.json) · [All measurements](../../data/research/results.json) · [Reproduction](README.md)

I count two things separately. Did an alert start inside the interval? How many individual readings did the checks actually flag? A detector can alert continuously before an interval begins and never give a reviewer a fresh signal when the interval starts.

## Post-freeze check of the paper’s sample count

On December 29, 2026, after freezing MSL-1, I checked the archived forecast and smoothed error shapes in the May 19, 2018 run. Each of the 27 labeled MSL channels has 260 fewer forecasts than test readings. That accounts for the number in [Table 1](https://arxiv.org/abs/1802.04431v3) exactly. The archive contains 73,729 − 27 × 260 = 66,709 predictions. The run log lists a 250-sample history and 10 predictions.

MSL-1 counts the last point of each 50-reading window, leaving 73,729 − 27 × 49 = 72,406 endpoints. The [shape check](archive_counts.py) reads only headers after verifying the pinned archive. It explains the difference in denominators. It cannot recover which of the 36 intervals shared any of the 19 incident reports. The frozen protocol and all scores are unchanged.

## Published streams

I used the supplied training streams as unlabeled references. The test arrays had 73,729 rows. The first 49 in each channel supplied history, leaving 72,406 eligible readings, 7,766 of them marked. The three-check workflow matched 28 of 36 intervals. It also started 406 unmatched alert episodes, or 5.61 per 1,000 eligible readings. The median delay among matches was 17 samples.

| Method on the same 27 channels | Marked alerts | Other alerts | Queued | Intervals matched | Unmatched episodes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Review workflow | 2,006 | 17,093 | 9,072 | 28/36 | 406 |
| Without evidence verification | 2,006 | 17,093 | 5,394 | 28/36 | 406 |
| Without the level check | 1,254 | 8,450 | 17,225 | 14/36 | 911 |
| Without the change check | 1,089 | 13,627 | 13,230 | 15/36 | 251 |
| Without the isolation forest | 867 | 8,444 | 18,658 | 20/36 | 835 |
| Isolation forest alone | 2,223 | 16,770 | 0 | 22/36 | 344 |

The full workflow had 10.5% precision and 25.8% automatic alert recall. It sent 12.5% of eligible endpoints to review. Removing the evidence check moved 3,678 decisions from review to automatic clearance. Of those, 1,056 were marked. That change had no effect on alert counts because verification only blocks automatic clears. I cannot infer how often people would resolve those cases correctly.

Try two [recorded decisions](../../data/research/cases.json) on C-1. At endpoint 550, every check was quiet. The third reference was 6.96 units away in standardized feature space, beyond the validation limit of 5.80. That stopped an automatic clear at a marked endpoint. At 2,155 the third distance was 2.41. The verifier accepted the clear even though the endpoint was marked. All three neighbors in each example came from unlabeled history.

## Held-out channels

I trained on F, M and T, calibrated on D and S, and evaluated C and P. The six held-out channel records supplied 22,612 eligible endpoints with 1,010 marked. The workflow matched all nine intervals. The seeded dummy also matched all nine. Frequent alerts make this possible even with little discrimination.

| Method on the same six channels | Precision | Alert recall | Queued | Intervals matched | Unmatched episodes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Review workflow | 8.1% | 58.9% | 14,594 | 9/9 | 689 |
| Random forest | 8.4% | 41.1% | 0 | 5/9 | 207 |
| Logistic regression | 4.6% | 100% | 0 | 0/9 | 8 |
| RBF support vector machine | 100% | 3.4% | 0 | 2/9 | 0 |
| Stratified dummy | 4.2% | 11.2% | 0 | 9/9 | 2,411 |

The workflow's median matched delay was nine samples. It produced 30.47 unmatched episodes per 1,000 readings and queued 64.5% of eligible endpoints. Logistic regression alerted on 22,181 readings, including all 1,010 marked ones. Its eight alert runs began outside the labeled intervals. The support vector machine issued only 34 alerts and missed 976 marked readings. I would look at all three costs before choosing a detector.

## How far the conclusions travel

P-10 and P-14 have byte-identical test files with different labels and different published training arrays. Omitting P-14 changes the published workflow's precision to 14.0% and leaves 28 matches across 35 intervals. On held-out channels the same exclusion leaves eight matches in eight intervals and reduces the queue to 9,583 of 16,561 eligible endpoints.

The [paper](https://arxiv.org/abs/1802.04431v3) reports 19 distinct incident reports for the 36 MSL intervals. The CSV has no incident IDs. The release used test extrema in preprocessing and has [known scaling issues](https://github.com/khundman/telemanom/issues/23). These results describe this benchmark and these rules. They cannot establish performance on future incidents or identify a physical fault.
