import { describe, expect, it } from 'vitest'

import { extensionRegistry } from '../index'

describe('xAI chat compatibility', () => {
  it('keeps the base xai provider on the chat completions endpoint', async () => {
    let requestUrl = ''
    let requestBody: Record<string, unknown> = {}

    const provider = await extensionRegistry.createProvider('xai', {
      apiKey: `test-${crypto.randomUUID()}`,
      fetch: async (input, init) => {
        requestUrl = String(input)
        requestBody = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ error: { message: 'captured' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      }
    })

    const model = provider.languageModel('grok-4')
    expect(model.provider).toBe('xai.chat')

    await expect(
      model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        maxOutputTokens: 64,
        providerOptions: { xai: { reasoningEffort: 'high' } }
      })
    ).rejects.toBeDefined()

    expect(requestUrl).toBe('https://api.x.ai/v1/chat/completions')
    expect(requestBody.reasoning_effort).toBe('high')
  })

  it('keeps xai-responses on the responses endpoint', async () => {
    const provider = await extensionRegistry.createProvider('xai-responses', { apiKey: `test-${crypto.randomUUID()}` })
    const resolver = extensionRegistry.getModelResolver('xai-responses')

    expect(resolver?.(provider, 'grok-4').provider).toBe('xai.responses')
  })
})
