# ADR 0001: Assistant execution lifecycle and runtime-neutral event boundary

Date: 2026-12-13
Status: Accepted for the AI SDK 7 migration branch

## Context

The v1 assistant streaming pipeline grew organically around Vercel AI SDK stream parts:

1. `streamText` emits AI SDK `TextStreamPart` events.
2. `AiSdkToChunkAdapter` translates them into omcc `Chunk` objects.
3. `StreamProcessingService` dispatches those chunks to callback handlers.
4. The callbacks and `BlockManager` mutate Redux message blocks and persist those blocks.
5. React renderers reverse-engineer execution structure from block type order and transient statuses.

This creates several problems tracked in #34, #35, and #36:

- There is no explicit execution, step, or segment lifecycle model.
- `finish-step` with `tool-calls` is represented by creating an `UNKNOWN` content block, even though it is really a boundary between model steps.
- Empty text blocks are protocol placeholders but are difficult to distinguish from user-visible answer text.
- Stable identity across thinking/tool rounds depends on placeholder mutation behavior rather than an explicit contract.
- The renderer needs knowledge of provider stream sequencing to decide how to group execution details.
- `upsertBlockReference` historically prepended thinking blocks, so persisted block order was not canonical chronological order.
- Most runtime-facing types and tests are coupled directly to AI SDK object shapes, making a future runtime migration expensive.

Issue #35 is addressed separately for the v1 line by making new block references append-only. That fix is necessary but not sufficient: it gives chronological block order without explaining the lifecycle that produced the order.

References used for this design:

- AG-UI 1.0 lifecycle/event families: explicit run/step boundaries, message/tool/reasoning streaming events, and terminal run outcomes.
- Pi `pi-agent-core` event flow: nested `agent`, `turn`, `message`, streaming update, tool-result, and terminal events; Pi durable's rule that durable state should be committed before UI-visible output where possible.
- Upstream Cherry Studio v2: explicit stream lifecycle strategy, execution/attempt identity, terminal listener phases, and renderer projection of ordered message parts.
- Vercel AI SDK 7 migration guide: `fullStream` becomes `stream`, `onChunk` receives every stream part, result shapes become all-steps by default, and lifecycle callback names change.

## Decision

Introduce an SDK-neutral assistant execution event contract at the boundary between provider runtime adapters and omcc state materialization. The AI SDK remains the first runtime implementation, but provider stream objects must not leak past that adapter into execution-state logic.

The contract is inspired by AG-UI and Pi, but is intentionally smaller and tailored to omcc's existing block-based UI.

### Core model

An **assistant execution** is one attempt to produce one assistant message.

- `executionId`: unique identity for this execution attempt. Regeneration or retry creates a new execution id even when it writes to the same assistant message row.
- `messageId`: the assistant message being materialized.
- `topicId`: the containing topic.
- `attemptId`: optional monotonically increasing retry/attempt number when available.
- `stepId`: one model invocation/step inside the execution. Multi-round tool use normally contains multiple steps.
- `segmentId`: one user-visible execution-detail segment. A segment groups related reasoning, tool calls, citations, and transient progress state until a substantive answer/progress text boundary or terminal event.

These identities are semantic, not database ids. In the first implementation they may be synthesized at runtime; they still must be stable for the lifetime of the execution.

### Event ordering

Every runtime adapter emits ordered events. Each event carries:

- `executionId`, `messageId`, and `topicId`
- a monotonically increasing `sequence` assigned once at the adapter ingress boundary
- optional `stepId` / `segmentId` when applicable

`sequence` is the canonical ordering for live execution state. It is not a wall-clock timestamp and must not be inferred from block creation times. For the current block persistence model, the corresponding durable invariant is append-only `message.blocks` order for new events.

Historical messages are not migrated. Readers must tolerate both legacy orders and the new append-only order. Presentation may derive grouping from stored order, but must not assume that legacy blocks can be perfectly reconstructed into the original stream order.

### Event families

The canonical contract has five families.

1. **Execution lifecycle**
   - `execution-started`
   - `step-started`
   - `step-finished`
   - `execution-finished`
   - `execution-aborted`
   - `execution-error`

2. **Text content**
   - `text-started`
   - `text-delta`
   - `text-finished`

3. **Reasoning content**
   - `reasoning-started`
   - `reasoning-delta`
   - `reasoning-finished`

4. **Tool execution**
   - `tool-call-started`
   - `tool-input-delta`
   - `tool-input-finished`
   - `tool-execution-started`
   - `tool-output-available`
   - `tool-error`

5. **Artifacts and side data**
   - citation/source events
   - file/image/video events
   - compaction or conversation-control events as they are needed

Events are semantic facts. They are not one-to-one mirrors of AI SDK `TextStreamPart` types. A provider runtime may synthesize omitted boundary events when the provider protocol implies them.

### Response and segment boundaries

A provider step boundary is not itself user-visible content.

- AI SDK `start-step` maps to `step-started`.
- AI SDK `finish-step` maps to `step-finished` with its finish reason and usage/provider metadata.
- `finish-step` with `tool-calls` must not create a durable `UNKNOWN` content block. At most, the materializer may derive an ephemeral waiting state while the next step has not started.
- A new substantive non-empty text segment closes the active execution-detail segment and becomes user-visible answer/progress content.
- An empty text stream does not close an execution-detail segment by itself.
- Reasoning or tool activity after substantive text starts a new execution-detail segment.
- Citations produced by web-research tool output belong to the execution-detail segment active when the tool output arrived. Citation blocks may aggregate citation state, but aggregation must not move their canonical position.

### Placeholder policy

`UNKNOWN` blocks are compatibility placeholders, not canonical lifecycle facts.

During the incremental migration they may still be materialized because the existing renderer expects a block while no concrete content has arrived. New code must treat them as ephemeral waiting state:

- they may be transformed into the first concrete text/reasoning/tool block;
- they must not represent `finish-step`;
- they must disappear before terminal success if concrete content exists;
- they must not be required to understand execution grouping.

The long-term target is to remove persisted `UNKNOWN` assistant content blocks and render waiting state from execution status instead.

### Materialization and rendering

Runtime events are consumed by an execution materializer. The materializer owns the mapping from canonical events to the current Redux/Dexie block model.

The renderer consumes materialized execution state and block order. It must not reverse-engineer provider-specific rules such as AI SDK finish reasons, provider tool-call shape, or stream-part ordering. Existing `executionGrouping` may remain as a compatibility projection during migration, but lifecycle-aware state becomes the source of truth for new rendering behavior.

Persistence remains block-based in the first migration phase. A future phase may persist canonical execution events or AI SDK-style message parts, but that is explicitly out of scope for this branch.

### Runtime adapter responsibilities

A runtime adapter (AI SDK 7 first, potentially TanStack AI later) must:

1. accept provider/runtime-native stream events;
2. assign canonical event sequence numbers in ingress order;
3. synthesize missing execution/step/content boundary events when semantics are implied;
4. preserve provider-specific metadata in namespaced metadata fields rather than changing the canonical event shape;
5. expose terminal success, abort, and error outcomes explicitly;
6. never require the renderer or Redux layer to import provider runtime stream types.

Provider client creation, model options, and middleware may remain runtime-specific in `packages/aiCore` or provider configuration. Execution state materialization must not be runtime-specific.

## AI SDK 7 migration consequences

AI SDK 7 makes this boundary more important, not less:

- `streamText` `fullStream` is renamed to `stream`.
- `onChunk` receives every stream part, including lifecycle and terminal parts, so handlers must discriminate by type.
- result-level usage/content fields become all-steps by default; final-step-only behavior must use `finalStep` explicitly.
- lifecycle callbacks are renamed (`onFinish` → `onEnd`, `onStepFinish` → `onStepEnd`, and related start callbacks).
- top-level `system` moves to `instructions` for generation/streaming calls.
- usage token details move into nested input/output detail objects.
- stream response helpers become stateless top-level helpers.
- packages are ESM-only.

The migration should absorb these changes in the AI SDK adapter/provider layer. It must not scatter v7 type names or lifecycle semantics through the block callbacks and renderer.

## Phased implementation

1. **Regression net (done on the v1 PR branch)**
   - Add integration coverage for representative stream lifecycles.
   - Make new block references append-only.

2. **Canonical contract**
   - Add runtime-neutral execution event types under `packages/shared/execution`.
   - Document the mapping from AI SDK stream parts to canonical events.
   - Keep the existing chunk pipeline as a compatibility materialization target initially.

3. **AI SDK 7 adapter migration**
   - Upgrade AI SDK dependencies.
   - Rename `fullStream` consumption to `stream` and adapt callback/result/usage/API renames.
   - Convert AI SDK stream parts to canonical events before compatibility materialization.
   - Preserve existing user-visible behavior unless the ADR explicitly changes placeholder semantics.

4. **Incremental materializer migration**
   - Move block mutation decisions out of provider-shaped callbacks into lifecycle-aware materialization.
   - Remove `finish-step`-driven `UNKNOWN` creation once the renderer no longer depends on it.
   - Keep historical message rendering compatible.

5. **Runtime replaceability validation**
   - Write a small design validation or spike showing what a TanStack AI adapter would need to implement: emit the same canonical events, no renderer changes.
   - Do not adopt TanStack AI in this branch.

## Consequences

Positive:

- Stream lifecycle regressions become testable at a semantic boundary rather than through implementation accidents.
- `message.blocks` order and renderer grouping have a shared chronological contract.
- AI SDK 7 upgrade risk is concentrated in the provider adapter layer.
- A future TanStack AI migration becomes an adapter/runtime replacement project rather than a renderer/state rewrite.
- Explicit terminal states make abort/error behavior easier to reason about.

Costs and limitations:

- During migration there will temporarily be two adjacent representations: canonical execution events and legacy chunks/blocks.
- Existing persisted messages cannot be perfectly reordered or re-segmented.
- The current execution still runs in the renderer process; moving runtime execution to the main process remains a separate architectural decision.
- The design does not adopt AG-UI wholesale because omcc is a desktop chat application with an existing block persistence model, not a remote agent UI protocol client.

## Runtime replaceability validation

Validated on 2026-12-13 against the public type surface of `@tanstack/ai` 1.13.1. Its chat stream is an AG-UI event union, which confirms that the canonical contract is aligned with a realistic replacement runtime rather than only with AI SDK.

| Canonical execution event | TanStack AI / AG-UI source | Adapter work required |
| --- | --- | --- |
| `execution-started` | `RUN_STARTED` | Attach omcc `executionId`, `messageId`, `topicId`, and `attemptId` from call context; AG-UI `threadId`/`runId` belong in provider metadata. |
| `execution-finished` | `RUN_FINISHED` | Normalize `finishReason` and aggregate TanStack `usage` into canonical usage. |
| `execution-error` / `execution-aborted` | `RUN_ERROR`, run outcome/abort control | Preserve provider error type, retry data, and request id in namespaced metadata. |
| `step-started` / `step-finished` | `STEP_STARTED` / `STEP_FINISHED` | Treat AG-UI steps as candidate model-invocation steps; synthesize stable step ids when only generic step names exist. |
| `text-started` / `text-delta` / `text-finished` | `TEXT_MESSAGE_START` / `TEXT_MESSAGE_CONTENT` / `TEXT_MESSAGE_END` | Copy AG-UI message id to canonical `contentId`; keep omcc assistant `messageId` in the envelope. |
| `reasoning-started` / `reasoning-delta` / `reasoning-finished` | `REASONING_MESSAGE_START` / `REASONING_MESSAGE_CONTENT` / `REASONING_MESSAGE_END` | Collapse the outer `REASONING_START`/`REASONING_END` pair into the same content lifecycle; preserve encrypted reasoning separately if ever needed. |
| `tool-call-started` | `TOOL_CALL_START` | Mark `inputStreaming` when argument deltas follow. |
| `tool-input-delta` / `tool-input-finished` | `TOOL_CALL_ARGS` / `TOOL_CALL_END` | Carry parsed input from `TOOL_CALL_END` when present. |
| `tool-execution-started` | no direct AG-UI equivalent | Synthesize after input completion, as the AI SDK adapter already does for non-streaming `tool-call` events. |
| `tool-output-available` / `tool-error` | `TOOL_CALL_RESULT` or tool failure outcome | Preserve provider-executed versus client-executed provenance in metadata. |
| `raw-provider-event` | `RAW` | Direct mapping. |
| `citation-available` / `file-available` | no stable first-class stream event in the inspected API | Keep these as omcc canonical extensions; extract them from provider metadata, custom events, or tool output. |

The important validation result is negative as well as positive: TanStack AI would not require a different execution-state model for current omcc chat streaming. The replacement adapter would still need runtime-specific work for provider options, tool orchestration, citation extraction, file artifacts, and usage normalization, but those concerns already sit outside the canonical consumer.

Current gaps that must be resolved before actually adopting TanStack AI:

- Human-in-the-loop approval/interrupt events are not canonical yet; they remain an open lifecycle question.
- TanStack/AG-UI subagent events have no omcc equivalent and should remain metadata or unsupported until omcc has a nested-agent product requirement.
- AG-UI snapshot/state events are transport/replay concepts, not execution facts; the adapter should not turn them into durable blocks.
- Citation and generated-file stream semantics remain runtime-specific extraction problems even though their canonical downstream representation is stable.

## Open questions

- Whether canonical execution events should eventually be persisted for replay/audit, or remain ephemeral with block materialization as the only durable representation.
- Whether long-running local agent work should move to a Pi-like durable runtime or a Cherry-v2-like main-process stream manager.
- How approval/interrupt events should be represented when omcc expands human-in-the-loop tool execution.
- Whether citations should remain aggregated mutable blocks or become immutable citation events with renderer aggregation.
