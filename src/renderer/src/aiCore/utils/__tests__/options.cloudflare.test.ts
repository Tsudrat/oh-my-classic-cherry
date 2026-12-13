import type { Assistant, Model, Provider } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

import { buildProviderOptions } from '../options'

vi.mock('@renderer/services/AssistantService', () => ({
  getAssistantSettings: vi.fn(() => ({ maxTokens: 4096 })),
  getDefaultAssistant: vi.fn(() => ({ id: 'default', name: 'Default', prompt: '', settings: {} })),
  getProviderByModel: vi.fn((model: Model) => ({
    id: model.provider,
    name: model.provider,
    type: 'openai',
    apiKey: '',
    apiHost: ''
  }))
}))

vi.mock('@renderer/services/ProviderService', () => ({
  getProviderById: vi.fn()
}))

vi.mock('@renderer/hooks/useSettings', () => ({
  getStoreSetting: vi.fn(() => ({}))
}))

vi.mock('@renderer/store/settings', () => ({
  default: (state = { settings: {} }) => state
}))

const globalWindow = window as any
globalWindow.api = globalWindow.api || {}
globalWindow.api.getAppInfo = globalWindow.api.getAppInfo || vi.fn(async () => ({ notesPath: '' }))

const cloudflareProvider = {
  id: 'cloudflare',
  name: 'Cloudflare',
  type: 'openai',
  apiKey: 'test-key',
  apiHost: 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1',
  isSystem: true,
  models: []
} as Provider

function cloudflareModel(id: string): Model {
  return { id, name: id, provider: 'cloudflare', group: 'cloudflare' }
}

const assistant = {
  id: 'assistant',
  name: 'Assistant',
  settings: { reasoning_effort: 'high' }
} as Assistant

const capabilities = { enableReasoning: true, enableWebSearch: false, enableGenerateImage: false }

describe('Cloudflare provider options integration', () => {
  it('builds native adaptive Anthropic thinking options for Claude catalog models', () => {
    const result = buildProviderOptions(
      assistant,
      cloudflareModel('anthropic/claude-opus-4.8'),
      cloudflareProvider,
      capabilities
    )

    expect(result.providerOptions.anthropic).toMatchObject({
      thinking: { type: 'adaptive', display: 'summarized' },
      effort: 'high'
    })
    expect(result.providerOptions).toHaveProperty('cloudflare')
  })

  it('builds native Gemini thinking options for Gemini catalog models', () => {
    const result = buildProviderOptions(
      assistant,
      cloudflareModel('google/gemini-3-flash'),
      cloudflareProvider,
      capabilities
    )

    expect(result.providerOptions.google).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingLevel: 'high' }
    })
    expect(result.providerOptions).toHaveProperty('cloudflare')
  })
})
