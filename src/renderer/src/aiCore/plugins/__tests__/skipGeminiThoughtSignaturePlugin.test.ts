import type { Assistant, Model, Provider } from '@renderer/types'
import type { LanguageModelMiddleware } from 'ai'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/hooks/useSettings', () => ({ getEnableDeveloperMode: () => false }))

const { buildPlugins } = await import('../PluginBuilder')
const { createSkipGeminiThoughtSignaturePlugin } = await import('../skipGeminiThoughtSignaturePlugin')

function resolveMiddleware(): LanguageModelMiddleware {
  const plugin = createSkipGeminiThoughtSignaturePlugin()
  const context: { middlewares: LanguageModelMiddleware[] } = { middlewares: [] }
  void plugin.configureContext?.(context as never)
  return context.middlewares[0]
}

function buildPluginNames(modelId: string): string[] {
  const provider = {
    id: 'custom-gateway',
    type: 'openai',
    name: 'Custom Gateway',
    apiKey: '',
    apiHost: 'https://example.com'
  } as Provider
  const model = { id: modelId, name: modelId, provider: 'custom-gateway', group: 'gemini' } as Model
  const assistant = { id: 'assistant', name: 'Assistant', settings: {} } as Assistant

  return buildPlugins({
    provider,
    model,
    config: {
      assistant,
      streamOutput: true,
      enableReasoning: true,
      isPromptToolUse: false,
      isSupportedToolUse: true,
      enableWebSearch: false,
      enableGenerateImage: false,
      enableUrlContext: false
    }
  }).map((plugin) => plugin.name)
}

describe('createSkipGeminiThoughtSignaturePlugin', () => {
  it('injects the sentinel signature into tool-call parts without one', async () => {
    const middleware = resolveMiddleware()
    const toolCallPart = {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'fetch',
      input: '{}'
    }
    const params = {
      type: 'generate',
      prompt: [{ role: 'assistant', content: [toolCallPart] }]
    }

    const result = await middleware.transformParams?.({ params } as never)

    const part = (result as typeof params).prompt[0].content[0] as typeof toolCallPart & {
      providerOptions: Record<string, { extra_content?: { google?: { thought_signature?: string } } }>
    }
    expect(part.providerOptions.openaiCompatible.extra_content?.google?.thought_signature).toBe(
      'skip_thought_signature_validator'
    )
  })

  it('preserves a real signature captured under a custom provider namespace', async () => {
    const middleware = resolveMiddleware()
    const toolCallPart = {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'fetch',
      input: '{}',
      providerOptions: {
        'custom-gateway': { thoughtSignature: 'real-signature' }
      }
    }
    const params = {
      type: 'generate',
      prompt: [{ role: 'assistant', content: [toolCallPart] }]
    }

    const result = await middleware.transformParams?.({ params } as never)

    const part = (result as typeof params).prompt[0].content[0]
    expect(part.providerOptions['custom-gateway'].thoughtSignature).toBe('real-signature')
    expect(part.providerOptions).not.toHaveProperty('openaiCompatible')
  })

  it('preserves a real signature captured under the google namespace', async () => {
    const middleware = resolveMiddleware()
    const toolCallPart = {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'fetch',
      input: '{}',
      providerOptions: {
        google: { thoughtSignature: 'real-signature' }
      }
    }
    const params = {
      type: 'generate',
      prompt: [{ role: 'assistant', content: [toolCallPart] }]
    }

    const result = await middleware.transformParams?.({ params } as never)

    const part = (result as typeof params).prompt[0].content[0]
    expect(part.providerOptions).not.toHaveProperty('openaiCompatible')
  })
})

describe('buildPlugins gemini thought signature gating', () => {
  it.each(['gemini-3-pro-preview', 'gemini-4-hydrogen', 'gemini-4.1-hydrogen-preview', 'gemini-helium'])(
    'enables the sentinel plugin for %s',
    (modelId) => {
      expect(buildPluginNames(modelId)).toContain('skipGeminiThoughtSignature')
    }
  )

  it.each(['gpt-5.2', 'claude-sonnet-4-5'])('does not enable the sentinel plugin for %s', (modelId) => {
    expect(buildPluginNames(modelId)).not.toContain('skipGeminiThoughtSignature')
  })
})
