/**
 * Runtime-neutral assistant execution events.
 *
 * These types intentionally do not import AI SDK, TanStack AI, Pi, or provider
 * types. Runtime adapters translate provider-native streams into this contract;
 * state materialization and renderers consume only these semantic events.
 */

export type ExecutionEventMetadata = Record<string, unknown>

export interface ExecutionUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  inputTokenDetails?: {
    noCacheTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
  outputTokenDetails?: {
    textTokens?: number
    reasoningTokens?: number
  }
}

export interface AssistantExecutionEventBase {
  /** Unique identity for one assistant execution attempt. */
  executionId: string
  /** Assistant message this execution materializes. */
  messageId: string
  /** Topic containing the assistant message. */
  topicId: string
  /** Monotonic ordering assigned once at the runtime ingress boundary. */
  sequence: number
  /** Model invocation/step inside this execution, when known. */
  stepId?: string
  /** User-visible execution-detail segment, when known. */
  segmentId?: string
  /** Runtime-specific data, namespaced by provider/runtime. */
  providerMetadata?: ExecutionEventMetadata
}

export interface ExecutionStartedEvent extends AssistantExecutionEventBase {
  type: 'execution-started'
  attemptId?: number
}

export interface StepStartedEvent extends AssistantExecutionEventBase {
  type: 'step-started'
  stepId: string
}

export interface StepFinishedEvent extends AssistantExecutionEventBase {
  type: 'step-finished'
  stepId: string
  finishReason?: string
  usage?: ExecutionUsage
}

export type ExecutionTerminalStatus = 'success' | 'aborted' | 'error'

export interface ExecutionFinishedEvent extends AssistantExecutionEventBase {
  type: 'execution-finished'
  finishReason?: string
  usage?: ExecutionUsage
}

export interface ExecutionAbortedEvent extends AssistantExecutionEventBase {
  type: 'execution-aborted'
  reason?: string
}

export interface ExecutionErrorEvent extends AssistantExecutionEventBase {
  type: 'execution-error'
  error: {
    name?: string
    message: string
    retryable?: boolean
    cause?: unknown
  }
}

export interface TextStartedEvent extends AssistantExecutionEventBase {
  type: 'text-started'
  contentId: string
}

export interface TextDeltaEvent extends AssistantExecutionEventBase {
  type: 'text-delta'
  contentId: string
  delta: string
}

export interface TextFinishedEvent extends AssistantExecutionEventBase {
  type: 'text-finished'
  contentId: string
  text?: string
}

export interface ReasoningStartedEvent extends AssistantExecutionEventBase {
  type: 'reasoning-started'
  contentId: string
}

export interface ReasoningDeltaEvent extends AssistantExecutionEventBase {
  type: 'reasoning-delta'
  contentId: string
  delta: string
}

export interface ReasoningFinishedEvent extends AssistantExecutionEventBase {
  type: 'reasoning-finished'
  contentId: string
  text?: string
}

export interface ToolCallStartedEvent extends AssistantExecutionEventBase {
  type: 'tool-call-started'
  toolCallId: string
  toolName: string
  providerExecuted?: boolean
  /** True when the runtime will stream tool input deltas for this call. */
  inputStreaming?: boolean
}

export interface ToolInputDeltaEvent extends AssistantExecutionEventBase {
  type: 'tool-input-delta'
  toolCallId: string
  delta: string
}

export interface ToolInputFinishedEvent extends AssistantExecutionEventBase {
  type: 'tool-input-finished'
  toolCallId: string
  input?: unknown
}

export interface ToolExecutionStartedEvent extends AssistantExecutionEventBase {
  type: 'tool-execution-started'
  toolCallId: string
  toolName: string
  input?: unknown
  providerExecuted?: boolean
}

export interface ToolOutputAvailableEvent extends AssistantExecutionEventBase {
  type: 'tool-output-available'
  toolCallId: string
  toolName: string
  input?: unknown
  output: unknown
  providerExecuted?: boolean
}

export interface ToolErrorEvent extends AssistantExecutionEventBase {
  type: 'tool-error'
  toolCallId: string
  toolName?: string
  input?: unknown
  error: {
    name?: string
    message: string
    cause?: unknown
  }
}

export interface CitationAvailableEvent extends AssistantExecutionEventBase {
  type: 'citation-available'
  citationId?: string
  title?: string
  url?: string
  content?: string
  source?: string
  toolCallId?: string
}

export interface FileAvailableEvent extends AssistantExecutionEventBase {
  type: 'file-available'
  fileId?: string
  mediaType: string
  data?: unknown
  url?: string
}

export interface RawProviderEvent extends AssistantExecutionEventBase {
  type: 'raw-provider-event'
  event: unknown
}

export type AssistantExecutionEvent =
  | ExecutionStartedEvent
  | StepStartedEvent
  | StepFinishedEvent
  | ExecutionFinishedEvent
  | ExecutionAbortedEvent
  | ExecutionErrorEvent
  | TextStartedEvent
  | TextDeltaEvent
  | TextFinishedEvent
  | ReasoningStartedEvent
  | ReasoningDeltaEvent
  | ReasoningFinishedEvent
  | ToolCallStartedEvent
  | ToolInputDeltaEvent
  | ToolInputFinishedEvent
  | ToolExecutionStartedEvent
  | ToolOutputAvailableEvent
  | ToolErrorEvent
  | CitationAvailableEvent
  | FileAvailableEvent
  | RawProviderEvent

export type AssistantExecutionEventType = AssistantExecutionEvent['type']

export interface AssistantExecutionEventContext {
  executionId: string
  messageId: string
  topicId: string
  attemptId?: number
}

export type AssistantExecutionEventWithoutContext<T extends AssistantExecutionEvent = AssistantExecutionEvent> =
  T extends unknown ? Omit<T, 'executionId' | 'messageId' | 'topicId' | 'sequence'> : never
