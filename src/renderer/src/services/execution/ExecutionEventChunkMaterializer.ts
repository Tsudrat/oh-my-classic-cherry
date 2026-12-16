import { loggerService } from '@logger'
import { ToolCallChunkHandler } from '@renderer/aiCore/chunk/handleToolCallChunk'
import type { AISDKWebSearchResult, MCPTool, WebSearchResults, WebSearchSource } from '@renderer/types'
import { WEB_SEARCH_SOURCE } from '@renderer/types'
import type { Chunk, ProviderMetadata } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { FinishReasonError } from '@renderer/types/finish-reason-error'
import { ProviderSpecificError } from '@renderer/types/provider-specific-error'
import { convertLinks, flushLinkConverterBuffer } from '@renderer/utils/linkConverter'
import type {
  AssistantExecutionEvent,
  ExecutionFinishedEvent,
  ExecutionUsage,
  StepFinishedEvent
} from '@shared/execution'

const logger = loggerService.withContext('ExecutionEventChunkMaterializer')

/**
 * Finish reasons that represent a clean completion: the model finished on its own
 * ('stop') or stopped to call tools ('tool-calls'). Any other reason means the
 * response was cut short and is surfaced as an error chunk. See #16072.
 */
const NORMAL_FINISH_REASONS = new Set(['stop', 'tool-calls'])

interface MaterializerState {
  text: string
  reasoningContent: string
  webSearchResults: AISDKWebSearchResult[]
  reasoningId: string
  providerMetadata: ProviderMetadata | undefined
}

/**
 * Compatibility materializer from canonical execution events to the existing
 * chunk callback pipeline.
 *
 * This class deliberately consumes runtime-neutral events. It is the migration
 * bridge that lets Redux/UI behavior stay stable while provider-specific stream
 * handling moves behind the execution event boundary.
 */
export class ExecutionEventChunkMaterializer {
  private readonly toolCallHandler: ToolCallChunkHandler
  private readonly final: MaterializerState = {
    text: '',
    reasoningContent: '',
    webSearchResults: [],
    reasoningId: '',
    providerMetadata: undefined
  }

  private isFirstChunk = true
  private responseStartTimestamp: number | null = null
  private firstTokenTimestamp: number | null = null
  private hasEmittedError = false
  private lastStepUsage?: ExecutionUsage

  constructor(
    private readonly onChunk: (chunk: Chunk) => void,
    mcpTools: MCPTool[] = [],
    private readonly accumulate?: boolean,
    private readonly enableWebSearch = false,
    private readonly providerId?: string
  ) {
    this.toolCallHandler = new ToolCallChunkHandler(onChunk, mcpTools)
  }

  emit(event: AssistantExecutionEvent) {
    logger.silly(`Execution event type: ${event.type}`, event)

    switch (event.type) {
      case 'execution-started':
        this.responseStartTimestamp = Date.now()
        this.firstTokenTimestamp = null
        this.isFirstChunk = true
        this.hasEmittedError = false
        break
      case 'step-started':
        break
      case 'step-finished':
        this.handleStepFinished(event)
        break
      case 'execution-finished':
        this.handleExecutionFinished(event)
        break
      case 'execution-aborted':
        this.hasEmittedError = true
        this.onChunk({
          type: ChunkType.ERROR,
          error: new DOMException('Request was aborted', 'AbortError')
        })
        break
      case 'execution-error': {
        this.hasEmittedError = true
        const originalError = event.error.cause
        const isRuntimeError = (event.providerMetadata?.aiSdk as { isAISDKError?: boolean } | undefined)?.isAISDKError
        this.onChunk({
          type: ChunkType.ERROR,
          error:
            isRuntimeError && originalError instanceof Error
              ? originalError
              : new ProviderSpecificError({
                  message: event.error.message,
                  provider: 'unknown',
                  cause: originalError
                })
        })
        break
      }
      case 'text-started':
        this.emitThinkingCompleteIfNeeded()
        this.onChunk({ type: ChunkType.TEXT_START })
        break
      case 'text-delta':
        this.handleTextDelta(event.delta, event.providerMetadata)
        break
      case 'text-finished':
        this.onChunk({
          type: ChunkType.TEXT_COMPLETE,
          text: (event.providerMetadata?.text as { value?: string } | undefined)?.value ?? this.final.text ?? '',
          providerMetadata: this.final.providerMetadata
        })
        this.final.text = ''
        this.final.providerMetadata = undefined
        break
      case 'reasoning-started':
        this.final.reasoningId = event.contentId
        this.onChunk({ type: ChunkType.THINKING_START })
        break
      case 'reasoning-delta':
        this.final.reasoningContent += event.delta || ''
        if (event.delta) {
          this.markFirstTokenIfNeeded()
        }
        this.onChunk({
          type: ChunkType.THINKING_DELTA,
          text: this.final.reasoningContent || ''
        })
        break
      case 'reasoning-finished':
        this.emitThinkingCompleteIfNeeded()
        break
      case 'tool-call-started':
        if (event.inputStreaming) {
          this.toolCallHandler.handleToolInputStart(event)
        }
        break
      case 'tool-input-delta':
        this.toolCallHandler.handleToolInputDelta(event)
        break
      case 'tool-input-finished':
        this.toolCallHandler.handleToolInputEnd(event)
        break
      case 'tool-execution-started':
        this.toolCallHandler.handleToolCall(event)
        break
      case 'tool-output-available':
        this.toolCallHandler.handleToolResult(event)
        break
      case 'tool-error':
        this.toolCallHandler.handleToolError(event)
        break
      case 'citation-available':
        if (event.url) {
          this.final.webSearchResults.push({
            id: event.citationId || event.url,
            url: event.url,
            title: event.title,
            providerMetadata: event.providerMetadata
          } as AISDKWebSearchResult)
        }
        break
      case 'file-available': {
        const file = event.data as { mediaType?: string; base64?: string } | undefined
        if (file?.mediaType && file.base64) {
          this.onChunk({
            type: ChunkType.IMAGE_COMPLETE,
            image: {
              type: 'base64',
              images: [`data:${file.mediaType};base64,${file.base64}`]
            }
          })
        }
        break
      }
      case 'raw-provider-event':
        this.onChunk({
          type: ChunkType.RAW,
          content: event.event
        })
        break
    }
  }

  flush() {
    if (!this.enableWebSearch) return

    const remainingText = flushLinkConverterBuffer()
    if (remainingText) {
      this.markFirstTokenIfNeeded()
      this.onChunk({
        type: ChunkType.TEXT_DELTA,
        text: remainingText
      })
    }
  }

  cleanup() {
    this.resetTimingState()
  }

  private handleTextDelta(delta: string, providerMetadata: ProviderMetadata | undefined) {
    const processedText = delta || ''
    let finalText: string

    if (this.enableWebSearch) {
      const result = convertLinks(processedText, this.isFirstChunk)

      if (this.isFirstChunk) {
        this.isFirstChunk = false
      }

      if (result.hasBufferedContent) {
        finalText = result.text
      } else {
        finalText = result.text || processedText
      }
    } else {
      finalText = processedText
    }

    if (this.accumulate) {
      this.final.text += finalText
    } else {
      this.final.text = finalText
    }

    const newSignature = providerMetadata?.google?.thoughtSignature
    if (newSignature) {
      this.final.providerMetadata = {
        ...this.final.providerMetadata,
        google: {
          ...this.final.providerMetadata?.google,
          thoughtSignature: newSignature
        }
      }
    }

    if (finalText) {
      this.markFirstTokenIfNeeded()
      this.onChunk({
        type: ChunkType.TEXT_DELTA,
        text: this.accumulate ? this.final.text : finalText,
        providerMetadata: this.final.providerMetadata
      })
    }
  }

  private handleStepFinished(event: StepFinishedEvent) {
    if (event.usage) {
      this.lastStepUsage = event.usage
    }

    const providerMetadata = event.providerMetadata

    const googleMetadata = providerMetadata?.google as { groundingMetadata?: WebSearchResults } | undefined
    if (googleMetadata?.groundingMetadata) {
      this.onChunk({
        type: ChunkType.LLM_WEB_SEARCH_COMPLETE,
        llm_web_search: {
          results: googleMetadata.groundingMetadata,
          source: WEB_SEARCH_SOURCE.GEMINI
        }
      })
    } else if (this.final.webSearchResults.length) {
      const providerName: string | undefined = Object.keys(providerMetadata || {})[0] || this.providerId
      const sourceMap: Record<string, WebSearchSource> = {
        [WEB_SEARCH_SOURCE.OPENAI]: WEB_SEARCH_SOURCE.OPENAI_RESPONSE,
        [WEB_SEARCH_SOURCE.ANTHROPIC]: WEB_SEARCH_SOURCE.ANTHROPIC,
        [WEB_SEARCH_SOURCE.OPENROUTER]: WEB_SEARCH_SOURCE.OPENROUTER,
        [WEB_SEARCH_SOURCE.GEMINI]: WEB_SEARCH_SOURCE.GEMINI,
        [WEB_SEARCH_SOURCE.QWEN]: WEB_SEARCH_SOURCE.QWEN,
        [WEB_SEARCH_SOURCE.HUNYUAN]: WEB_SEARCH_SOURCE.HUNYUAN,
        [WEB_SEARCH_SOURCE.ZHIPU]: WEB_SEARCH_SOURCE.ZHIPU,
        [WEB_SEARCH_SOURCE.GROK]: WEB_SEARCH_SOURCE.GROK,
        xai: WEB_SEARCH_SOURCE.GROK,
        [WEB_SEARCH_SOURCE.WEBSEARCH]: WEB_SEARCH_SOURCE.WEBSEARCH
      }
      const source = (providerName && sourceMap[providerName]) || WEB_SEARCH_SOURCE.AISDK

      this.onChunk({
        type: ChunkType.LLM_WEB_SEARCH_COMPLETE,
        llm_web_search: {
          results: this.final.webSearchResults,
          source
        }
      })
    }

    if (event.finishReason === 'tool-calls') {
      this.onChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
    }

    this.final.webSearchResults = []
  }

  private handleExecutionFinished(event: ExecutionFinishedEvent) {
    const { finishReason } = event
    const rawFinishReason = (event.providerMetadata?.aiSdk as { rawFinishReason?: string } | undefined)?.rawFinishReason

    if (this.hasEmittedError) {
      this.resetTimingState()
      return
    }

    if (finishReason && !NORMAL_FINISH_REASONS.has(finishReason)) {
      this.hasEmittedError = true
      this.onChunk({
        type: ChunkType.ERROR,
        error: new FinishReasonError(finishReason, rawFinishReason)
      })
      this.resetTimingState()
      return
    }

    const inputDetails = event.usage?.inputTokenDetails
    const outputDetails = event.usage?.outputTokenDetails
    const inputTokens = event.usage?.inputTokens ?? 0
    const outputTokens = event.usage?.outputTokens ?? 0
    const lastStepInputTokens = this.lastStepUsage?.inputTokens
    const lastStepOutputTokens = this.lastStepUsage?.outputTokens
    const lastStepCachedTokens = this.lastStepUsage?.inputTokenDetails?.cacheReadTokens
    const usage = {
      completion_tokens: outputTokens,
      prompt_tokens: inputTokens,
      total_tokens: event.usage?.totalTokens ?? inputTokens + outputTokens,
      ...(lastStepInputTokens !== undefined ? { last_step_prompt_tokens: lastStepInputTokens } : {}),
      ...(lastStepOutputTokens !== undefined ? { last_step_completion_tokens: lastStepOutputTokens } : {}),
      ...(lastStepCachedTokens !== undefined ? { last_step_cached_tokens: lastStepCachedTokens } : {}),
      ...(inputDetails?.cacheReadTokens !== undefined || inputDetails?.cacheWriteTokens !== undefined
        ? {
            prompt_tokens_details: {
              ...(inputDetails.cacheReadTokens !== undefined ? { cached_tokens: inputDetails.cacheReadTokens } : {})
            },
            ...(inputDetails.cacheWriteTokens !== undefined
              ? { cache_write_tokens: inputDetails.cacheWriteTokens }
              : {})
          }
        : {}),
      ...(outputDetails?.reasoningTokens !== undefined
        ? {
            completion_tokens_details: {
              reasoning_tokens: outputDetails.reasoningTokens
            }
          }
        : {})
    }
    const metrics = this.buildMetrics(event.usage)
    const baseResponse = {
      text: this.final.text || '',
      reasoning_content: this.final.reasoningContent || ''
    }

    this.onChunk({
      type: ChunkType.BLOCK_COMPLETE,
      response: {
        ...baseResponse,
        usage: { ...usage },
        metrics: metrics ? { ...metrics } : undefined
      }
    })
    this.onChunk({
      type: ChunkType.LLM_RESPONSE_COMPLETE,
      response: {
        ...baseResponse,
        usage: { ...usage },
        metrics: metrics ? { ...metrics } : undefined
      }
    })
    this.resetTimingState()
  }

  private emitThinkingCompleteIfNeeded() {
    if (this.final.reasoningContent) {
      this.onChunk({
        type: ChunkType.THINKING_COMPLETE,
        text: this.final.reasoningContent
      })
      this.final.reasoningContent = ''
    }
  }

  private markFirstTokenIfNeeded() {
    if (this.firstTokenTimestamp === null && this.responseStartTimestamp !== null) {
      this.firstTokenTimestamp = Date.now()
    }
  }

  private resetTimingState() {
    this.responseStartTimestamp = null
    this.firstTokenTimestamp = null
  }

  private buildMetrics(totalUsage?: ExecutionUsage) {
    if (!totalUsage) {
      return undefined
    }

    const completionTokens = totalUsage.outputTokens ?? 0
    const now = Date.now()
    const start = this.responseStartTimestamp ?? now
    const firstToken = this.firstTokenTimestamp
    const timeFirstToken = Math.max(firstToken != null ? firstToken - start : 0, 0)
    const baseForCompletion = firstToken ?? start
    let timeCompletion = Math.max(now - baseForCompletion, 0)

    if (timeCompletion === 0 && completionTokens > 0) {
      timeCompletion = 1
    }

    return {
      completion_tokens: completionTokens,
      time_first_token_millsec: timeFirstToken,
      time_completion_millsec: timeCompletion
    }
  }
}
