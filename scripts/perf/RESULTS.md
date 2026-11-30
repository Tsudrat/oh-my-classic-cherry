# Streaming performance results log

## 2026-11-30 baseline — before optimization batches

Commit: `bcde989a3` (`test(perf): add streaming performance harnesses`)

Harness: production Electron build + direct Redux injection, 10k-character fixtures, 5s stream window, 150ms update cadence, 4s drain window. Numbers are synthetic and primarily useful as relative before/after measurements.

| Scenario | ScriptDuration | TaskDuration | LayoutDuration | RecalcStyleDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| idle baseline | 0.05s | 0.39s | 0.002s | 0.005s | 16.7ms | 0.1ms | 0s | -7.0MB |
| single rich 10k | 6.97s | 8.58s | 0.267s | 0.166s | 116.8ms | 190.3ms | 4.41s | +193.9MB |
| triple rich 10k | 20.93s | 24.24s | 0.487s | 0.378s | 400.0ms | 1202.0ms | 21.87s | +42.0MB |

Offline renderer-pipeline approximation (server-side React static markup; excludes DOM commit/layout/paint):

| Fixture | Length | Single markdown render | 100 cumulative renders |
|---|---:|---:|---:|
| plain | 10k | 5.20ms | 201.8ms |
| rich | 10k | 55.94ms | 2305.6ms |
| code | 10k | 13.56ms | 601.4ms |
| math | 10k | 390.42ms | 20793.2ms |

Initial interpretation: repeated full-document markdown parsing plus repeated React element/style generation is the critical path. Layout/style, Redux, and IndexedDB are secondary for these scenarios.

## 2026-12-01 batch 1 — stable smooth-stream scheduling

Commit: `eae19770a` (`perf(chat): stabilize smooth stream scheduling`)

Same production Electron/CDP harness and 10k rich fixture. Plain/code runs are retained for reference but are more sensitive to scenario-order and GC noise; the primary comparison remains single/triple rich.

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta |
|---|---:|---:|---:|---:|---:|---:|
| single rich 10k | 6.52s | 8.16s | 100.0ms | 158.9ms | 3.48s | +186.7MB |
| triple rich 10k | 15.72s | 18.64s | 333.3ms | 622.0ms | 16.31s | +40.4MB |

Relative to the recorded baseline, single-stream script time improved by about 6%, triple-stream script time by about 25%, and triple-stream timer lag p95 by about 48%. This batch removes scheduling/queue overhead but does not reduce the number of expensive markdown renders, so the core bottleneck remains intact.

## 2026-12-01 batch 2 — adaptive markdown commit coalescing

Commit: `3600889a2` (`perf(chat): coalesce streaming markdown commits`)

This is the first intentionally behavior-visible batch: the stream still consumes and reveals text continuously, but expensive markdown React commits are coalesced at a length-adaptive cadence. Final stream completion still flushes immediately.

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta |
|---|---:|---:|---:|---:|---:|---:|
| single rich 10k | 3.35s | 4.48s | 49.9ms | 48.1ms | 1.50s | +153.4MB |
| triple rich 10k | 11.24s | 13.23s | 233.3ms | 472.1ms | 11.32s | +470.1MB |

Relative to the original baseline, single-stream script time is about 2.1× better and triple-stream script time about 1.9× better. Single-stream responsiveness is close to the target range, but triple-stream rendering still saturates the renderer because every commit reprocesses the whole accumulated markdown document. Heap deltas remain noisy because GC timing differs between runs.

### Batch 2 scaling checkpoint — single rich 50k

Same commit and harness, but `LENGTH=50000`, `STREAM_MS=25000`, `DRAIN_MS=8000`:

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | Wall time |
|---|---:|---:|---:|---:|---:|---:|
| single rich 50k | 106.43s | 121.53s | 516.6ms | 974.0ms | 110.41s | 126.4s |

Compared with the 10k single-rich run, 5× output length produced about 31.8× script time. This confirms that commit coalescing alone still leaves roughly quadratic cumulative work because each commit reprocesses the whole accumulated document; block-level memoization is required to approach linear scaling.
