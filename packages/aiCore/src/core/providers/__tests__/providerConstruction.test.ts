import { describe, expect, it } from 'vitest'

import { extensionRegistry } from '../index'

const providerCases = [
  { id: 'anthropic', settings: { apiKey: 'test-key' } },
  { id: 'azure', settings: { apiKey: 'test-key', baseURL: 'https://example.openai.azure.com/openai/v1' } },
  { id: 'azure-responses', settings: { apiKey: 'test-key', baseURL: 'https://example.openai.azure.com/openai/v1' } },
  { id: 'azure-anthropic', settings: { apiKey: 'test-key', baseURL: 'https://example.openai.azure.com/openai/v1' } },
  { id: 'cherryin', settings: { apiKey: 'test-key' } },
  { id: 'cherryin-chat', settings: { apiKey: 'test-key' } },
  { id: 'deepseek', settings: { apiKey: 'test-key' } },
  { id: 'deepseek-responses', settings: { apiKey: 'test-key' } },
  { id: 'google', settings: { apiKey: 'test-key' } },
  {
    id: 'openai-compatible',
    settings: { apiKey: 'test-key', baseURL: 'https://compatible.example.com/v1', name: 'compatible' }
  },
  { id: 'openai', settings: { apiKey: 'test-key' } },
  { id: 'openai-chat', settings: { apiKey: 'test-key' } },
  { id: 'openrouter', settings: { apiKey: 'test-key' } },
  { id: 'xai', settings: { apiKey: 'test-key' } },
  { id: 'xai-responses', settings: { apiKey: 'test-key' } }
] as const

describe('core provider construction', () => {
  it.each(providerCases)('constructs a v4 language model for $id', async ({ id, settings }) => {
    const provider = await extensionRegistry.createProvider(id, settings)
    const resolver = extensionRegistry.getModelResolver(id)
    const model = resolver ? resolver(provider, 'test-model') : provider.languageModel('test-model')

    expect(model.specificationVersion).toBe('v4')
    expect(model.provider).toBeTruthy()
  })
})
