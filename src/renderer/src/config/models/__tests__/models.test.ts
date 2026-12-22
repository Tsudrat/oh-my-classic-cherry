import {
  isImageEnhancementModel,
  isQwenReasoningModel,
  isSupportedThinkingTokenQwenModel,
  isVisionModel
} from '@renderer/config/models'
import { SYSTEM_MODELS } from '@renderer/config/models/default'
import { isQwen35to39Model } from '@renderer/config/models/qwen'
import type { Model } from '@renderer/types'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@renderer/store/llm', () => ({
  initialState: {}
}))

vi.mock('@renderer/store', () => ({
  default: {
    getState: () => ({
      llm: {
        settings: {}
      }
    })
  }
}))

const getProviderByModelMock = vi.fn()
const isEmbeddingModelMock = vi.fn()
const isRerankModelMock = vi.fn()

vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: (...args: any[]) => getProviderByModelMock(...args),
  getAssistantSettings: vi.fn(),
  getDefaultAssistant: vi.fn().mockReturnValue({
    id: 'default',
    name: 'Default Assistant',
    prompt: '',
    settings: {}
  })
}))

vi.mock('@renderer/config/models/embedding', () => ({
  isEmbeddingModel: (...args: any[]) => isEmbeddingModelMock(...args),
  isRerankModel: (...args: any[]) => isRerankModelMock(...args)
}))

beforeEach(() => {
  vi.clearAllMocks()
  getProviderByModelMock.mockReturnValue({ type: 'openai-response' } as any)
  isEmbeddingModelMock.mockReturnValue(false)
  isRerankModelMock.mockReturnValue(false)
})

describe('Built-in model catalog', () => {
  test('includes canonical DeepSeek Responses and GLM vision models', () => {
    expect(SYSTEM_MODELS.deepseek.map((model) => model.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
    expect(SYSTEM_MODELS.zhipu.some((model) => model.id === 'glm-5.3-flash')).toBe(true)
    expect(SYSTEM_MODELS.zai.some((model) => model.id === 'glm-5.3-flash')).toBe(true)
    expect(SYSTEM_MODELS.anthropic.map((model) => model.id).slice(0, 2)).toEqual([
      'claude-opus-5-6',
      'claude-sonnet-5-6'
    ])
    expect(SYSTEM_MODELS.mistral.map((model) => model.id).slice(0, 2)).toEqual(['mistral-5-flash', 'mistral-5-nano'])
  })

  test('includes the remaining current model contracts from main', () => {
    expect(SYSTEM_MODELS.moonshot.some((model) => model.id === 'kimi-k3')).toBe(true)
    expect(SYSTEM_MODELS.zhipu.map((model) => model.id)).toEqual(expect.arrayContaining(['glm-5.2', 'glm-5.2-fast']))
    expect(SYSTEM_MODELS.zai.map((model) => model.id)).toEqual(expect.arrayContaining(['glm-5.2', 'glm-5.2-fast']))
    expect(SYSTEM_MODELS.dashscope.map((model) => model.id)).toEqual(
      expect.arrayContaining(['qwen-image-3.0', 'qwen-image-3.0-pro'])
    )
    expect(SYSTEM_MODELS.dashscope.map((model) => model.id)).toEqual(
      expect.arrayContaining(['qwen4-max', 'qwen4-35b-a3b', 'qwen3.8-max', 'qwen3.8-max-preview', 'qwen3.8-flash'])
    )
    expect(SYSTEM_MODELS.gemini.some((model) => model.id === 'gemini-helium')).toBe(true)
    expect(SYSTEM_MODELS.gemini.some((model) => model.id === 'gemini-4-neon')).toBe(true)
    expect(SYSTEM_MODELS.openai.map((model) => model.id)).toEqual(
      expect.arrayContaining(['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol'])
    )
    expect(SYSTEM_MODELS.gemini.some((model) => model.id === 'gemini-3.1-flash-image')).toBe(true)
    expect(SYSTEM_MODELS.gemini.some((model) => model.id === 'gemini-3.7-flash')).toBe(true)
    expect(SYSTEM_MODELS.grok.some((model) => model.id === 'grok-4.6')).toBe(true)
  })
})

// Suggested test cases
describe('Qwen Model Detection', () => {
  test('isQwenReasoningModel', () => {
    expect(isQwenReasoningModel({ id: 'qwen3-thinking' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen3-instruct' } as Model)).toBe(false)
    expect(isQwenReasoningModel({ id: 'qwen3-max' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen3-8b' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwq-32b' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen-plus' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen3-coder' } as Model)).toBe(false)
    // Qwen 3.5 series
    expect(isQwenReasoningModel({ id: 'qwen3.5-plus' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen3.5-plus-2026-02-15' } as Model)).toBe(true)
    expect(isQwenReasoningModel({ id: 'qwen3.5-397b-a17b' } as Model)).toBe(true)
  })

  test('isSupportedThinkingTokenQwenModel', () => {
    // dashscope variants
    // max
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-max' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-max-2026-01-23' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-max-2025-09-23' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-max-preview' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-max' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-max-latest' } as Model)).toBe(true)
    // plus
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-plus' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-plus' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-plus-latest' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-plus-2026-02-15' } as Model)).toBe(true)
    // flash
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-flash' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-flash-2026-02-23' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-flash' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-flash-2025-07-28' } as Model)).toBe(true)
    // turbo (deprecated variant in dashscope)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-turbo' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen-turbo-latest' } as Model)).toBe(true)

    // opensource variants
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-instruct' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-thinking' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-8b' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-235b-a22b-thinking-2507' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwq-32b' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3-coder' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-397b-a17b' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-thinking' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen3.5-instruct' } as Model)).toBe(false)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen4-35b-a3b' } as Model)).toBe(true)
    expect(isSupportedThinkingTokenQwenModel({ id: 'qwen/qwen4-35b-a3b:tee' } as Model)).toBe(true)
  })

  test('isVisionModel', () => {
    expect(isVisionModel({ id: 'qwen-vl-max' } as Model)).toBe(true)
    expect(isVisionModel({ id: 'qwen-omni-turbo' } as Model)).toBe(true)
  })

  test('isQwen35to39Model', () => {
    // Qwen 3.5 series
    expect(isQwen35to39Model({ id: 'qwen3.5-plus' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.5-plus-2026-02-15' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.5-flash' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.5-397b-a17b' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.5-thinking' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.5-instruct' } as Model)).toBe(true)
    // Qwen 3.6+ series (future-proof)
    expect(isQwen35to39Model({ id: 'qwen3.6-plus' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.6-flash' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.7-200b' } as Model)).toBe(true)
    expect(isQwen35to39Model({ id: 'qwen3.9-thinking' } as Model)).toBe(true)
    // Not Qwen 3.5~3.9
    expect(isQwen35to39Model({ id: 'qwen3-max' } as Model)).toBe(false)
    expect(isQwen35to39Model({ id: 'qwen3-8b' } as Model)).toBe(false)
    expect(isQwen35to39Model({ id: 'qwen-plus' } as Model)).toBe(false)
    expect(isQwen35to39Model(undefined)).toBe(false)
  })
})

describe('Vision Model Detection', () => {
  test('isVisionModel', () => {
    expect(isVisionModel({ id: 'qwen-vl-max' } as Model)).toBe(true)
    expect(isVisionModel({ id: 'qwen-omni-turbo' } as Model)).toBe(true)
  })
  test('isImageEnhancementModel', () => {
    expect(isImageEnhancementModel({ id: 'gpt-image-1' } as Model)).toBe(true)
    expect(isImageEnhancementModel({ id: 'gemini-2.5-flash-image-preview' } as Model)).toBe(true)
    expect(isImageEnhancementModel({ id: 'gemini-2.0-flash-preview-image-generation' } as Model)).toBe(true)
    expect(isImageEnhancementModel({ id: 'qwen-image-edit' } as Model)).toBe(true)
    expect(isImageEnhancementModel({ id: 'grok-2-image-latest' } as Model)).toBe(true)
  })
})
