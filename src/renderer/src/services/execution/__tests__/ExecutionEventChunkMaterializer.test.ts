import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { describe, expect, it } from 'vitest'

import { ExecutionEventChunkMaterializer } from '../ExecutionEventChunkMaterializer'

describe('ExecutionEventChunkMaterializer', () => {
  it('preserves detailed AI SDK usage in the materialized response', () => {
    const chunks: Chunk[] = []
    const materializer = new ExecutionEventChunkMaterializer((chunk) => chunks.push(chunk))

    materializer.emit({
      type: 'execution-finished',
      executionId: 'execution-1',
      messageId: 'message-1',
      topicId: 'topic-1',
      sequence: 1,
      finishReason: 'stop',
      usage: {
        inputTokens: 100,
        outputTokens: 30,
        totalTokens: 130,
        inputTokenDetails: {
          noCacheTokens: 70,
          cacheReadTokens: 20,
          cacheWriteTokens: 10
        },
        outputTokenDetails: {
          textTokens: 18,
          reasoningTokens: 12
        }
      }
    })

    const complete = chunks.find((chunk) => chunk.type === ChunkType.LLM_RESPONSE_COMPLETE)
    expect(complete?.response?.usage).toMatchObject({
      prompt_tokens: 100,
      completion_tokens: 30,
      total_tokens: 130,
      cache_write_tokens: 10,
      prompt_tokens_details: {
        cached_tokens: 20
      },
      completion_tokens_details: {
        reasoning_tokens: 12
      }
    })
  })

  it('falls back to input plus output when total usage is absent', () => {
    const chunks: Chunk[] = []
    const materializer = new ExecutionEventChunkMaterializer((chunk) => chunks.push(chunk))

    materializer.emit({
      type: 'execution-finished',
      executionId: 'execution-1',
      messageId: 'message-1',
      topicId: 'topic-1',
      sequence: 1,
      finishReason: 'stop',
      usage: {
        inputTokens: 7,
        outputTokens: 5
      }
    })

    const complete = chunks.find((chunk) => chunk.type === ChunkType.LLM_RESPONSE_COMPLETE)
    expect(complete?.response?.usage?.total_tokens).toBe(12)
  })
})
