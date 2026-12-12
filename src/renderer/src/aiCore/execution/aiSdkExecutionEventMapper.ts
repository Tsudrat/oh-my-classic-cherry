import { formatErrorMessage } from '@renderer/utils/error'
import type {
  AssistantExecutionEvent,
  AssistantExecutionEventContext,
  AssistantExecutionEventWithoutContext
} from '@shared/execution'
import { AISDKError, type TextStreamPart, type ToolSet } from 'ai'

/**
 * Stateful AI SDK stream-part → canonical execution-event mapper.
 *
 * This is the only streaming module that should understand AI SDK stream-part
 * shapes. It assigns canonical sequence numbers in ingress order and
 * synthesizes missing execution/step boundaries for providers that emit only a
 * subset of the AI SDK lifecycle events.
 */
export class AiSdkExecutionEventMapper {
  private sequence = 0
  private stepCounter = 0
  private currentStepId?: string
  private executionStarted = false
  private streamingToolInputIds = new Set<string>()

  constructor(private readonly context: AssistantExecutionEventContext) {}

  map(part: TextStreamPart<ToolSet>): AssistantExecutionEvent[] {
    const events: AssistantExecutionEvent[] = []
    this.ensureExecutionStarted(events)

    switch (part.type) {
      case 'start':
        break
      case 'start-step':
        this.startStep(events)
        break
      case 'finish-step':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'step-finished',
            stepId: this.currentStepId!,
            finishReason: part.finishReason,
            usage: part.usage,
            providerMetadata: part.providerMetadata
          })
        )
        this.currentStepId = undefined
        break
      case 'finish':
        if (this.currentStepId) {
          events.push(
            this.event({
              type: 'step-finished',
              stepId: this.currentStepId,
              finishReason: part.finishReason
            })
          )
          this.currentStepId = undefined
        }
        events.push(
          this.event({
            type: 'execution-finished',
            finishReason: part.finishReason,
            usage: part.totalUsage,
            providerMetadata: { aiSdk: { rawFinishReason: part.rawFinishReason } }
          })
        )
        break
      case 'abort':
        events.push(
          this.event({
            type: 'execution-aborted',
            reason: part.reason
          })
        )
        break
      case 'error':
        events.push(
          this.event({
            type: 'execution-error',
            error: {
              name: part.error instanceof Error ? part.error.name : undefined,
              message: formatErrorMessage(part.error),
              cause: part.error
            },
            providerMetadata: { aiSdk: { isAISDKError: AISDKError.isInstance(part.error) } }
          })
        )
        break
      case 'text-start':
        this.ensureStep(events)
        events.push(this.event({ type: 'text-started', contentId: part.id, providerMetadata: part.providerMetadata }))
        break
      case 'text-delta':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'text-delta',
            contentId: part.id,
            delta: part.text,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'text-end':
        this.ensureStep(events)
        events.push(this.event({ type: 'text-finished', contentId: part.id, providerMetadata: part.providerMetadata }))
        break
      case 'reasoning-start':
        this.ensureStep(events)
        events.push(
          this.event({ type: 'reasoning-started', contentId: part.id, providerMetadata: part.providerMetadata })
        )
        break
      case 'reasoning-delta':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'reasoning-delta',
            contentId: part.id,
            delta: part.text,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'reasoning-end':
        this.ensureStep(events)
        events.push(
          this.event({ type: 'reasoning-finished', contentId: part.id, providerMetadata: part.providerMetadata })
        )
        break
      case 'tool-input-start':
        this.ensureStep(events)
        this.streamingToolInputIds.add(part.id)
        events.push(
          this.event({
            type: 'tool-call-started',
            toolCallId: part.id,
            toolName: part.toolName,
            providerExecuted: part.providerExecuted,
            inputStreaming: true,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'tool-input-delta':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'tool-input-delta',
            toolCallId: part.id,
            delta: part.delta,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'tool-input-end':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'tool-input-finished',
            toolCallId: part.id,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'tool-call': {
        this.ensureStep(events)
        if (!this.streamingToolInputIds.has(part.toolCallId)) {
          events.push(
            this.event({
              type: 'tool-call-started',
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              providerExecuted: part.providerExecuted,
              providerMetadata: part.providerMetadata
            })
          )
        }
        this.streamingToolInputIds.delete(part.toolCallId)
        events.push(
          this.event({
            type: 'tool-execution-started',
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            providerExecuted: part.providerExecuted,
            providerMetadata: part.providerMetadata
          })
        )
        break
      }
      case 'tool-result':
        this.ensureStep(events)
        this.streamingToolInputIds.delete(part.toolCallId)
        events.push(
          this.event({
            type: 'tool-output-available',
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            output: part.output,
            providerExecuted: part.providerExecuted,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'tool-error':
        this.ensureStep(events)
        this.streamingToolInputIds.delete(part.toolCallId)
        events.push(
          this.event({
            type: 'tool-error',
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            error: {
              name: part.error instanceof Error ? part.error.name : undefined,
              message: formatErrorMessage(part.error),
              cause: part.error
            },
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'source':
        this.ensureStep(events)
        if (part.sourceType === 'url') {
          events.push(
            this.event({
              type: 'citation-available',
              citationId: part.id,
              title: part.title,
              url: part.url,
              providerMetadata: part.providerMetadata
            })
          )
        }
        break
      case 'file':
      case 'reasoning-file':
        this.ensureStep(events)
        events.push(
          this.event({
            type: 'file-available',
            mediaType: part.file.mediaType,
            data: part.file,
            providerMetadata: part.providerMetadata
          })
        )
        break
      case 'ping':
        break
      case 'raw':
        events.push(this.event({ type: 'raw-provider-event', event: part.rawValue }))
        break
      default:
        events.push(this.event({ type: 'raw-provider-event', event: part }))
        break
    }

    return events
  }

  private ensureExecutionStarted(events: AssistantExecutionEvent[]) {
    if (this.executionStarted) return
    this.executionStarted = true
    events.push(
      this.event({
        type: 'execution-started',
        attemptId: this.context.attemptId
      })
    )
  }

  private startStep(events: AssistantExecutionEvent[]) {
    if (this.currentStepId) return
    this.stepCounter += 1
    this.currentStepId = `step-${this.stepCounter}`
    events.push(
      this.event({
        type: 'step-started',
        stepId: this.currentStepId
      })
    )
  }

  private ensureStep(events: AssistantExecutionEvent[]) {
    this.startStep(events)
  }

  private event<T extends AssistantExecutionEventWithoutContext>(event: T): AssistantExecutionEvent {
    this.sequence += 1
    return {
      executionId: this.context.executionId,
      messageId: this.context.messageId,
      topicId: this.context.topicId,
      sequence: this.sequence,
      stepId: this.currentStepId,
      ...event
    }
  }
}
