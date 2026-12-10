import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { describe, expect, it } from 'vitest'

function streamResponse(chunks: Record<string, unknown>[]) {
  const sse = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`
  return new Response(sse, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  })
}

function createStreamedModel(chunks: Record<string, unknown>[]) {
  return createOpenAICompatible({
    baseURL: 'https://example.com/v1',
    apiKey: 'test',
    name: 'test',
    fetch: async () => streamResponse(chunks)
  }).chatModel('gemini-4-hydrogen')
}

async function readStream(model: ReturnType<typeof createStreamedModel>) {
  const result = await model.doStream({
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]
  })
  const reader = result.stream.getReader()
  const parts: any[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
  }
  return parts
}

function chunk(delta: Record<string, unknown>, finishReason: string | null = null) {
  return {
    id: 'chatcmpl-test',
    created: 1,
    model: 'gemini-4-hydrogen',
    choices: [{ delta, finish_reason: finishReason }]
  }
}

describe('patched @ai-sdk/openai-compatible Gemini thought routing', () => {
  it('routes Cloudflare-style thought-marked content deltas to reasoning', async () => {
    const model = createStreamedModel([
      chunk({ role: 'assistant', content: 'Thinking first', extra_content: { google: { thought: true } } }),
      chunk({ content: ' more', extra_content: { google: { thought: true } } }),
      chunk({ content: 'Visible answer', extra_content: { google: { thought_signature: 'sig' } } }, 'stop')
    ])

    const parts = await readStream(model)
    const events = parts
      .map((part) => [part.type, part.delta])
      .filter(([type]) => type !== 'stream-start' && type !== 'response-metadata' && type !== 'finish')

    expect(events).toEqual([
      ['reasoning-start', undefined],
      ['reasoning-delta', 'Thinking first'],
      ['reasoning-delta', ' more'],
      ['reasoning-end', undefined],
      ['text-start', undefined],
      ['text-delta', 'Visible answer'],
      ['text-end', undefined]
    ])
  })

  it('strips Gemini thought XML boundary markers when present', async () => {
    const model = createStreamedModel([
      chunk({ role: 'assistant', content: '<thought>Thinking', extra_content: { google: { thought: true } } }),
      chunk({ content: '</thought>Visible answer' }, 'stop')
    ])

    const parts = await readStream(model)
    const reasoningText = parts
      .filter((part) => part.type === 'reasoning-delta')
      .map((part) => part.delta)
      .join('')
    const visibleText = parts
      .filter((part) => part.type === 'text-delta')
      .map((part) => part.delta)
      .join('')

    expect(reasoningText).toBe('Thinking')
    expect(visibleText).toBe('Visible answer')
  })

  it('splits non-streaming thought-marked content into reasoning and text', async () => {
    const body = JSON.stringify({
      id: 'chatcmpl-test',
      created: 1,
      model: 'gemini-4-hydrogen',
      choices: [
        {
          message: {
            role: 'assistant',
            content: '<thought>Thinking</thought>Visible answer',
            extra_content: { google: { thought: true } }
          },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
    })
    const model = createOpenAICompatible({
      baseURL: 'https://example.com/v1',
      apiKey: 'test',
      name: 'test',
      fetch: async () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    }).chatModel('gemini-4-hydrogen')

    const result = await model.doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]
    })

    expect(result.content).toEqual([
      { type: 'reasoning', text: 'Thinking' },
      { type: 'text', text: 'Visible answer' }
    ])
  })
})
