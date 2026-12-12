/**
 * AI SDK stream adapter.
 *
 * Runtime-specific stream parts are first converted into canonical assistant
 * execution events, then materialized into the legacy chunk pipeline. Keep AI
 * SDK semantics out of Redux callbacks and renderers.
 */

import type { MCPTool } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { uuid } from '@renderer/utils'
import { isAbortError } from '@renderer/utils/error'
import type { IdleTimeoutHandle } from '@renderer/utils/IdleTimeoutController'
import type { AssistantExecutionEvent, AssistantExecutionEventContext } from '@shared/execution'
import type { TextStreamPart, ToolSet } from 'ai'

import { ExecutionEventChunkMaterializer } from '../../services/execution/ExecutionEventChunkMaterializer'
import { AiSdkExecutionEventMapper } from '../execution/aiSdkExecutionEventMapper'

export interface AiSdkToChunkAdapterOptions {
  onChunk: (chunk: Chunk) => void
  mcpTools?: MCPTool[]
  accumulate?: boolean
  enableWebSearch?: boolean
  providerId?: string
  idleTimeout?: IdleTimeoutHandle
  executionContext?: AssistantExecutionEventContext
  onExecutionEvent?: (event: AssistantExecutionEvent) => void
}

export class AiSdkToChunkAdapter {
  private readonly eventMapper: AiSdkExecutionEventMapper
  private readonly materializer: ExecutionEventChunkMaterializer
  private readonly idleTimeout?: IdleTimeoutHandle
  private readonly onExecutionEvent?: (event: AssistantExecutionEvent) => void

  constructor(options: AiSdkToChunkAdapterOptions) {
    this.idleTimeout = options.idleTimeout
    this.onExecutionEvent = options.onExecutionEvent
    this.eventMapper = new AiSdkExecutionEventMapper(
      options.executionContext ?? {
        executionId: `execution-${uuid()}`,
        messageId: 'unknown-message',
        topicId: 'unknown-topic'
      }
    )
    this.materializer = new ExecutionEventChunkMaterializer(
      options.onChunk,
      options.mcpTools,
      options.accumulate,
      options.enableWebSearch,
      options.providerId
    )
  }

  /**
   * Process an AI SDK streaming result and return its final text.
   */
  async processStream(aiSdkResult: any): Promise<string> {
    // AI SDK 7 names the full event stream `stream`; AI SDK 6 calls it
    // `fullStream`. Accept both while the migration is in progress.
    const stream = aiSdkResult.stream ?? aiSdkResult.fullStream
    if (stream) {
      await this.readFullStream(stream)
    }

    try {
      return await aiSdkResult.text
    } catch (error: any) {
      // The text promise rejects when no steps completed (e.g. abort during thinking).
      // The abort was already handled via the terminal stream event above.
      if (isAbortError(error)) {
        return ''
      }
      throw error
    }
  }

  private async readFullStream(fullStream: ReadableStream<TextStreamPart<ToolSet>>) {
    const reader = fullStream.getReader()

    try {
      while (true) {
        const { done, value } = await reader.read()
        this.idleTimeout?.reset()

        if (done) {
          this.materializer.flush()
          break
        }

        for (const event of this.eventMapper.map(value)) {
          this.onExecutionEvent?.(event)
          this.materializer.emit(event)
        }
      }
    } finally {
      reader.releaseLock()
      this.materializer.cleanup()
      this.idleTimeout?.cleanup()
    }
  }
}

export default AiSdkToChunkAdapter
