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

function geminiSse(parts: Array<Record<string, unknown>>) {
  return `data: ${JSON.stringify({
    candidates: [{ content: { role: 'model', parts }, index: 0, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
  })}\n\n`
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

function chatCompletionSse() {
  const chunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`
  return (
    chunk({
      id: 'x',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'google/gemini-3-flash',
      choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: 'think' }, finish_reason: null }]
    }) +
    chunk({
      id: 'x',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'google/gemini-3-flash',
      choices: [{ index: 0, delta: { content: 'hi' }, finish_reason: null }]
    }) +
    chunk({
      id: 'x',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'google/gemini-3-flash',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
    }) +
    'data: [DONE]\n\n'
  )
}

describe('cloudflare provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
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
    expect(calls[0].url).toBe('https://gateway.ai.cloudflare.com/v1/acct/gw/anthropic/v1/messages')
    expect(headersOf(calls[0].init)['cf-aig-authorization']).toBe('Bearer token')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.model).toBe('claude-opus-4-8')
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'think')).toBe(true)
  })

  it('routes Gemini catalog ids through native generate content and keeps thoughts as reasoning', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(geminiSse([{ text: 'thinking', thought: true }, { text: 'hi' }]), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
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
    expect(calls[0].url).toBe(
      'https://gateway.ai.cloudflare.com/v1/acct/gw/google-ai-studio/v1beta/models/gemini-3-flash:streamGenerateContent?alt=sse'
    )
    expect(headersOf(calls[0].init)['cf-aig-authorization']).toBe('Bearer token')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.generationConfig.thinkingConfig).toEqual({ includeThoughts: true })
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'thinking')).toBe(true)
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

  it('falls back to catalog chat completions before output and preserves reasoning content', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: 'forbidden' }), {
          status: 403,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(chatCompletionSse(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const provider = createCloudflare({ accountId: 'acct', apiToken: 'token', gatewayId: 'gw' })
    const model = provider.languageModel('google/gemini-3-flash')
    const result = await model.doStream({ prompt })
    const chunks = await readStream(result.stream)

    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('/google-ai-studio/')
    expect(calls[1].url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/ai/v1/chat/completions')
    expect(headersOf(calls[1].init)['cf-aig-gateway-id']).toBe('gw')
    const fallbackBody = JSON.parse(String(calls[1].init?.body))
    expect(fallbackBody.model).toBe('google/gemini-3-flash')
    expect(chunks.some((chunk) => chunk.type === 'reasoning-delta' && chunk.delta === 'think')).toBe(true)
  })
})
