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

  it('preserves final-step usage separately from cumulative tool-loop usage', () => {
    const chunks: Chunk[] = []
    const materializer = new ExecutionEventChunkMaterializer((chunk) => chunks.push(chunk))
    const baseEvent = {
      executionId: 'execution-1',
      messageId: 'message-1',
      topicId: 'topic-1'
    }

    materializer.emit({
      ...baseEvent,
      type: 'step-finished',
      stepId: 'step-1',
      sequence: 1,
      finishReason: 'tool-calls',
      usage: { inputTokens: 1000, outputTokens: 100, totalTokens: 1100 }
    })
    materializer.emit({
      ...baseEvent,
      type: 'step-finished',
      stepId: 'step-2',
      sequence: 2,
      finishReason: 'stop',
      usage: {
        inputTokens: 1200,
        outputTokens: 50,
        totalTokens: 1250,
        inputTokenDetails: { cacheReadTokens: 1100 }
      }
    })
    materializer.emit({
      ...baseEvent,
      type: 'execution-finished',
      sequence: 3,
      finishReason: 'stop',
      usage: { inputTokens: 2200, outputTokens: 150, totalTokens: 2350 }
    })

    const complete = chunks.find((chunk) => chunk.type === ChunkType.LLM_RESPONSE_COMPLETE)
    expect(complete?.response?.usage).toMatchObject({
      prompt_tokens: 2200,
      completion_tokens: 150,
      total_tokens: 2350,
      last_step_prompt_tokens: 1200,
      last_step_completion_tokens: 50,
      last_step_cached_tokens: 1100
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
