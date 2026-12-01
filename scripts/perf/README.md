# Streaming rendering performance plan

This directory contains lightweight harnesses for measuring the v1 chat streaming pipeline. They are intentionally approximate: the goal is an Amdahl-style ordering of bottlenecks and repeatable before/after comparisons, not profiler-grade attribution.

## Harnesses

- `streaming-pipeline-bench.tsx` — offline scaling benchmark for markdown preprocessing, `react-markdown` rendering, grapheme segmentation, queue copying, serialization, and reducer-like updates. It excludes real DOM commit, layout, paint, and IndexedDB backend behavior.
- `electron-stream-profile.mjs` — production/development Electron CDP harness. It injects deterministic streaming message blocks through `window.store`, samples `Performance.getMetrics`, long tasks, RAF gaps, timer lag, memory, and CPU profiles.
- `repeat-electron-stream-profile.mjs` — repeat wrapper around the Electron harness. It reloads the renderer between runs and writes median/min/max aggregates; the underlying harness forces GC before each scenario and checks a visible plain-text terminator in the rendered output.

## Baseline used for optimization

Production build, 10k-character rich-markdown fixture, 5s stream window plus drain time, direct Redux injection:

| Scenario | ScriptDuration | TaskDuration | RAF gap p95 | Timer lag p95 | Long-task total |
|---|---:|---:|---:|---:|---:|
| idle baseline | 0.05s | 0.39s | 16.7ms | 0.1ms | 0s |
| single stream | 6.97s | 8.58s | 116.8ms | 190.3ms | 4.41s |
| three concurrent streams | 20.93s | 24.24s | 400.0ms | 1202.0ms | 21.87s |

Interpretation: markdown/React object generation dominates; layout/style is only about 3–5% of task time, Redux is below 1%, and raw IndexedDB writes are much smaller than rendering. Parser-only replacement is therefore insufficient unless it also reduces repeated React tree generation.

## Optimization targets

These targets are deliberately aggressive but plausible. They use the same deterministic production-build harness unless noted.

1. **Responsiveness under concurrency:** three concurrent 10k rich streams should reach RAF gap p95 ≤ 50ms and timer lag p95 ≤ 100ms.
2. **Main-thread work:** single 10k rich stream ScriptDuration ≤ 1.75s (about 4× better than baseline); three concurrent streams ≤ 5.25s under the same relative target.
3. **Scaling:** total streaming render work should become close to linear in final output length rather than quadratic. As a practical checkpoint, the 50k/10k cost ratio should be ≤ 7.5×, then ≤ 6× after block-level caching.
4. **Memory:** reduce peak JS heap growth for the 10k rich scenarios by at least 50% from the baseline shape.
5. **Behavioral invariant:** streaming text remains continuously visible. Do not replace incomplete fenced code or other content with placeholders solely for performance; omcc intentionally diverges from upstream v1 on that tradeoff.

## Batch plan

Each batch should be a separate commit or PR layer, followed by the same measurements. Keep behavior-visible changes isolated from pure performance changes.

1. **Harness hardening and baseline freeze**
   - Make final-content detection deterministic.
   - Record 10k/50k scaling data where practical.
   - Keep raw artifacts outside git and summarize results in `RESULTS.md`.
2. **Pure smooth-stream correctness/performance fixes**
   - Keep callbacks stable across renders so the RAF loop is not torn down by each markdown state update.
   - Avoid repeated whole-queue array copies during enqueue/dequeue.
   - Preserve the current visual cadence as closely as practical.
3. **Adaptive markdown commit coalescing**
   - Continue consuming and displaying stream text continuously, but commit expensive markdown React state at a cadence that adapts to output length/backlog.
   - Flush promptly at stream completion.
   - This is a mild behavior-visible change and must be isolated in its own commit.
4. **Block-level markdown memoization prototype**
   - Freeze stable top-level markdown blocks and render only the mutable tail, using a conservative splitter or a Streamdown-inspired implementation.
   - Preserve omcc's custom components/plugins, including math, links, tables, images, SVG, and raw HTML handling.
   - Compare against the current full-document render and against Streamdown behavior where useful.
5. **Subscription and state fan-out reduction**
   - Narrow message-block selectors so unrelated blocks/messages do not rerender during concurrent streams.
   - Separate UI update cadence from persistence cadence only after the render pipeline is understood.
6. **Optional UI/UX-positive experiments**
   - Long-history `content-visibility`/virtualization improvements.
   - Streamdown or Comark feature-flag prototypes if the in-place memoization ceiling is insufficient.
   - Pretext-inspired measurement/virtualization only if long-history layout becomes a measured bottleneck.

## Measurement protocol

For every batch:

1. Build or run the production Electron app in the same way as the baseline.
2. Run `electron-stream-profile.mjs` with the same `LENGTH`, `STREAM_MS`, `UPDATE_MS`, and `DRAIN_MS` values.
3. Record at least `single-rich` and `triple-rich`; add `single-plain`, `single-code`, and scaling runs when relevant.
4. Compare ScriptDuration, RAF p95, timer lag p95, long-task total, heap delta, and qualitative output correctness.
5. Commit measurement summaries separately from implementation changes when practical.

The numbers are synthetic and should guide relative improvement. Real provider traffic, long histories, reasoning blocks, tool blocks, and user input can shift the distribution, so inspect regressions rather than treating one scalar as the only goal.
