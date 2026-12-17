import { isCloudflareOpenAIResponsesModelId } from '@renderer/utils/cloudflare'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCloudflare } from '../cloudflare-provider'

const prompt = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }] as any

function headersOf(init?: RequestInit): Record<string, string> {
  return init?.headers instanceof Headers
    ? Object.fromEntries(init.headers.entries())
    : ((init?.headers as Record<string, string>) ?? {})
}

async function readStream(stream: ReadableStream<any>) {
  const chunks: any[] = []
  const reader = stream.getReader()
  while (true) {
    const result = await reader.read()
    if (result.done) break
    chunks.push(result.value)
  }
  return chunks
}

function geminiRunEnvelope(parts: Array<Record<string, unknown>>) {
  return JSON.stringify({
    success: true,
    result: {
      candidates: [{ content: { role: 'model', parts }, index: 0, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
    },
    errors: [],
    messages: []
  })
}

function openAIResponsesSse() {
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`
  return (
    event({ type: 'response.created', response: { id: 'resp_1', created_at: 1, model: 'gpt-5.5' } }) +
    event({
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'reasoning', id: 'rs_1', encrypted_content: null }
    }) +
    event({
      type: 'response.reasoning_summary_part.added',
      item_id: 'rs_1',
      output_index: 0,
      summary_index: 0
    }) +
    event({
      type: 'response.reasoning_summary_text.delta',
      item_id: 'rs_1',
      output_index: 0,
      summary_index: 0,
      delta: 'think'
    }) +
    event({ type: 'response.reasoning_summary_part.done', item_id: 'rs_1', output_index: 0, summary_index: 0 }) +
    event({
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'reasoning', id: 'rs_1', encrypted_content: null }
    }) +
    event({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg_1' } }) +
    event({ type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, delta: 'hi' }) +
    event({ type: 'response.output_item.done', output_index: 1, item: { type: 'message', id: 'msg_1' } }) +
    event({
      type: 'response.completed',
      response: { usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } }
    })
  )
}

function anthropicSse() {
  const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
  return (
    event('message_start', {
      type: 'message_start',
      message: {
        id: 'msg',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-4-8',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 }
      }
    }) +
    event('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' }
    }) +
    event('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'think' }
    }) +
    event('content_block_stop', { type: 'content_block_stop', index: 0 }) +
    event('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }) +
    event('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'hi' } }) +
    event('content_block_stop', { type: 'content_block_stop', index: 1 }) +
    event('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 2 }
    }) +
    event('message_stop', { type: 'message_stop' })
  )
}

describe('cloudflare provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['openai/gpt-5.5', true],
    ['openai/gpt-5.5-pro', true],
    ['openai/gpt-6-astra', true],
    ['openai/o4-mini', true],
    ['openai/gpt-4o', false],
    ['openai/gpt-5-chat', false],
    ['openai/decisions', false]
  ])('classifies %s Responses routing as %s', (modelId, expected) => {
    expect(isCloudflareOpenAIResponsesModelId(modelId)).toBe(expected)
  })

  it('routes Claude catalog ids through native Anthropic messages', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(anthropicSse(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('anthropic/claude-opus-4.8')
    const result = await model.doStream({
      prompt,
      providerOptions: { anthropic: { thinking: { type: 'adaptive', display: 'summarized' } } }
    })
    const chunks = await readStream(result.stream)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/ai/v1/messages')
    expect(headersOf(calls[0].init).authorization).toBe('Bearer token')
    expect(headersOf(calls[0].init)['cf-aig-gateway-id']).toBe('gw')
    expect(headersOf(calls[0].init)['x-api-key']).toBeUndefined()
    expect(headersOf(calls[0].init)['anthropic-version']).toBe('2023-06-01')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.model).toBe('anthropic/claude-opus-4.8')
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'think')).toBe(true)
  })

  it('routes OpenAI catalog ids through native Responses and preserves reasoning summaries', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(openAIResponsesSse(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('openai/gpt-5.5')
    const result = await model.doStream({
      prompt,
      providerOptions: { openai: { reasoningEffort: 'high', reasoningSummary: 'detailed' } }
    })
    const chunks = await readStream(result.stream)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://gateway.ai.cloudflare.com/v1/acct/gw/openai/responses')
    expect(headersOf(calls[0].init)['cf-aig-authorization']).toBe('Bearer token')
    expect(headersOf(calls[0].init).authorization).toBeUndefined()
    expect(headersOf(calls[0].init)['cf-aig-gateway-id']).toBeUndefined()
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.model).toBe('gpt-5.5')
    expect(body.reasoning).toEqual({ effort: 'high', summary: 'detailed' })
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'think')).toBe(true)
    expect(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.delta === 'hi')).toBe(true)
  })

  it('uses per-call gateway overrides in OpenAI Responses native URLs', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(openAIResponsesSse(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('openai/gpt-5.5')
    await model.doStream({
      prompt,
      providerOptions: {
        cloudflare: {
          gateway: { id: 'override-gw', cacheTtl: 60 }
        }
      }
    })

    expect(calls[0].url).toBe('https://gateway.ai.cloudflare.com/v1/acct/override-gw/openai/responses')
    const headers = headersOf(calls[0].init)
    expect(headers['cf-aig-authorization']).toBe('Bearer token')
    expect(headers['cf-aig-gateway-id']).toBeUndefined()
    expect(headers['cf-aig-cache-ttl']).toBe('60')
  })

  it('runs Gemini catalog ids through /ai/run in native generate content format', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(geminiRunEnvelope([{ text: 'thinking', thought: true }, { text: 'hi' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('google/gemini-3-flash')
    const result = await model.doStream({
      prompt,
      providerOptions: { google: { thinkingConfig: { includeThoughts: true } } }
    })
    const chunks = await readStream(result.stream)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/ai/run')
    expect(headersOf(calls[0].init).authorization).toBe('Bearer token')
    expect(headersOf(calls[0].init)['cf-aig-gateway-id']).toBe('gw')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.model).toBe('google/gemini-3-flash')
    expect(body.input.stream).toBeUndefined()
    expect(body.input.generationConfig.thinkingConfig).toEqual({ includeThoughts: true })
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'thinking')).toBe(true)
  })

  it('unwraps non-streaming Gemini /ai/run responses', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(geminiRunEnvelope([{ text: 'thinking', thought: true }, { text: 'hi' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('google/gemini-3-flash')
    const result = await model.doGenerate({
      prompt,
      providerOptions: { google: { thinkingConfig: { includeThoughts: true } } }
    })

    expect(calls).toHaveLength(1)
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.input.stream).toBeUndefined()
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'reasoning', text: 'thinking' }),
        expect.objectContaining({ type: 'text', text: 'hi' })
      ])
    )
  })

  it('applies per-call Cloudflare gateway overrides to Anthropic catalog requests', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(anthropicSse(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('anthropic/claude-opus-4.8')
    const result = await model.doStream({
      prompt,
      providerOptions: {
        cloudflare: {
          gateway: { id: 'override-gw', cacheTtl: 60 },
          skipCache: true,
          metadata: { tag: 'review', note: '中文', nested: { dropped: true } },
          retries: { maxAttempts: 2, retryDelayMs: 250, backoff: 'linear' },
          headers: { 'cf-aig-event-id': 'event-1' }
        }
      }
    })
    await readStream(result.stream)

    const headers = headersOf(calls[0].init)
    expect(headers['cf-aig-gateway-id']).toBe('override-gw')
    expect(headers['cf-aig-cache-ttl']).toBe('60')
    expect(headers['cf-aig-skip-cache']).toBe('true')
    expect(JSON.parse(headers['cf-aig-metadata'])).toEqual({ tag: 'review', note: '中文' })
    expect(headers['cf-aig-metadata']).not.toContain('中文')
    expect(headers['cf-aig-max-attempts']).toBe('2')
    expect(headers['cf-aig-retry-delay']).toBe('250')
    expect(headers['cf-aig-backoff']).toBe('linear')
    expect(headers['cf-aig-event-id']).toBe('event-1')
  })

  it('preserves per-call Cloudflare gateway overrides on Gemini /ai/run requests', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(geminiRunEnvelope([{ text: 'hi' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('google/gemini-3-flash')
    await model.doGenerate({
      prompt,
      providerOptions: { cloudflare: { gateway: 'gemini-override', skipCache: true } }
    })

    const headers = headersOf(calls[0].init)
    expect(headers['cf-aig-gateway-id']).toBe('gemini-override')
    expect(headers['cf-aig-skip-cache']).toBe('true')
    expect(headers['x-goog-api-key']).toBeUndefined()
  })

  it('serializes Cloudflare catalog reasoning and template options for Workers AI models', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(
        'data: {"id":"x","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      )
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('@cf/qwen/qwen3-30b-a3b-instruct-2507')
    const result = await model.doStream({
      prompt,
      providerOptions: {
        cloudflare: {
          reasoningEffort: 'high',
          chatTemplateKwargs: { enable_thinking: true }
        }
      }
    })
    await readStream(result.stream)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/qwen/qwen3-30b-a3b-instruct-2507'
    )
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body).toMatchObject({
      reasoning_effort: 'high',
      chat_template_kwargs: { enable_thinking: true },
      stream: true
    })
  })
})
