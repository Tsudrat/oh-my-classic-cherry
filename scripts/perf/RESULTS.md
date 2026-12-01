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

## 2026-12-01 batch 3 — block-level markdown memoization

Commit: `f25931e5a` (`perf(chat): memoize stable markdown segments`)

The markdown document is now split at lexer-identified top-level block boundaries, small adjacent blocks are grouped into bounded segments, and stable segments are memoized so streaming updates re-render only the mutable tail plus occasional boundary transitions. Heading ids are assigned in document order after render so outline behavior does not depend on per-segment parser state.

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta |
|---|---:|---:|---:|---:|---:|---:|
| single rich 10k | 2.21s | 3.51s | 16.8ms | 86.3ms | 1.24s | +85.6MB |
| triple rich 10k | 4.13s | 7.51s | 33.4ms | 219.4ms | 2.73s | -19.4MB |
| single rich 50k | 14.94s | 28.09s | 50.0ms | 97.4ms | 13.96s | +55.2MB |

Against the original 10k baseline, this is about 3.2× better for single-stream script time and 5.1× better for triple-stream script time. The triple-stream script-time and RAF targets are now met; single-stream script time is close to the 1.75s target, while triple-stream timer lag still needs work. The 50k/10k script-time ratio is about 6.8×, meeting the first ≤7.5× scaling checkpoint but not yet the ≤6× goal. The 50k wall time still exceeds the 33s input/drain window, meaning some rendering backlog remains at long lengths.

## 2026-12-01 batch 4 — subscription isolation and code-viewer micro-optimizations

Commits: `2c7536fae` (`perf(chat): isolate message block subscriptions`), `23cd4b46b` (`perf(chat): reduce code viewer layout work`)

Message block rendering now subscribes to only the blocks belonging to that message and uses shallow equality to ignore unrelated streaming updates. Language-extension lookup is memoized, and fixed-height unwrapped code lines no longer request per-row virtualizer measurement.

Single-run results were noisy and should not be treated as a regression or improvement verdict yet: single rich 10k measured 2.39s script / 16.8ms RAF p95 / 182.6ms timer lag p95; triple rich 10k measured 7.21s / 50.0ms / 634.9ms; single rich 50k measured 19.47s / 33.3ms / 64.3ms. Repeat triple runs after the subscription change ranged from 5.16s to 7.86s script time, with timer lag from 82.7ms to 466.6ms. Remaining profiles are dominated by remount-related code-viewer layout/scroll work and Ant Design style-cache insertion rather than Markdown parsing itself.

A follow-up experiment increasing the markdown segment target from 1,200 to 4,000 characters was clearly worse (triple rich 10k: 11.05s script, 21.1s wall; single rich 50k: 40.22s script, 78.5s wall), so it was reverted. This suggests boundary-remount reduction does not compensate for the larger mutable tail; future segmentation work should preserve stable append-only boundaries rather than merely enlarging segments.

## 2026-12-01 batch 5 — stable append-only segmentation and repeat measurements

Commits: `b5607b597` (`perf(chat): keep markdown segment boundaries stable`), `5a5641746` (`perf(chat): skip redundant code viewer scroll writes`), `3198da98c` (`perf(chat): avoid virtualizing small code blocks`), `e483aa86e` (`fix(chat): keep streaming code highlight current`), `5bb3b0e71` (`perf(chat): freeze smaller markdown segments`), `fc751fc92` (`test(perf): stabilize repeated stream measurements`)

Markdown segment boundaries are now append-stable: once displayed content is assigned to a keyed segment, later streamed content does not move it across a boundary or remount complex children such as code views. Small code blocks bypass virtualizer layout/scroll observation because their fixed overhead exceeded the virtualization benefit in the rich-stream fixture. Streaming highlighting keeps progressive updates but now consumes the latest content instead of running stale queued highlights. The segment target was reduced to 300 characters after comparing larger targets; this lowers mutable-tail work while still grouping small adjacent blocks.

The repeat harness reloads the renderer between runs, forces GC before each scenario, and uses a visible plain-text terminator so final-render detection is not confused by intentionally incomplete Markdown syntax.

Final repeated 10k measurements, production Electron build, 3 repeats each; values are medians:

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta | Wall time | Final text rendered |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| single rich 10k | 1.613s | 3.846s | 16.8ms | 43.8ms | 0.234s | +23.9MB | 9.410s | yes |
| triple rich 10k | 3.352s | 8.498s | 83.4ms | 87.5ms | 1.942s | +77.2MB | 10.907s | yes |

Final 50k scaling checkpoint, same harness, one run:

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total | JS heap delta | Wall time | Final text rendered |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| single rich 50k | 6.431s | 20.377s | 33.4ms | 50.1ms | 1.862s | +92.2MB | 36.126s | yes |

Against the original baseline, single-stream script time improved about 4.3× and triple-stream script time about 6.2×. The single/triple script-time targets and the triple timer-lag target are met. Triple RAF p95 improved from 400ms to 83.4ms but still misses the aggressive ≤50ms target. The 50k/10k script-time ratio is about 4.0×, better than the ≤6× scaling target; wall time still exceeds the 33s input-plus-drain window by about 3s, so a small long-document backlog remains.

Memory is improved in the single-stream shape, but the original baseline did not force GC before measurement, so the old heap numbers are not directly comparable and the heap target should be treated as unproven rather than met. Remaining named costs are dominated by browser/native work, GC, Ant Design style-cache insertion, React context propagation, and heading DOM scans; Markdown parsing itself is no longer the visible critical-path bottleneck in these profiles.

Phase conclusion: this is a valid checkpoint for the current optimization phase. The largest Markdown reparse/remount costs have been removed without adopting the placeholder-first behavior that omcc intentionally rejects. The main remaining quantitative gap is triple-stream RAF p95; likely next-phase candidates are style-generation reduction, context fan-out reduction, heading-id scan avoidance, and longer-history/virtualization work rather than further parser replacement.
