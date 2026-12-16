import type { DeepSeekProvider } from '@ai-sdk/deepseek'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { generateText, streamText } from 'ai'
import { describe, expect, it, vi } from 'vitest'

import { extensionRegistry } from '../index'

describe('DeepSeek provider', () => {
  it('exposes the built-in web search tool through the Responses variant', async () => {
    const resolved = await extensionRegistry.resolveToolCapability('deepseek-responses', 'webSearch')

    expect(resolved).toBeDefined()
    expect(Object.keys(resolved!.factory(resolved!.provider)({}).tools ?? {})).toEqual(['deepseek_web_search'])
  })

  it('uses deepseek_web_search on the Responses endpoint and exposes result sources', async () => {
    let requestBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).toBe(
        'https://api.deepseek.com/responses'
      )
      requestBody = JSON.parse(init?.body as string)

      return new Response(
        JSON.stringify({
          id: 'resp_test',
          created_at: 1_700_000_000,
          model: 'deepseek-flash',
          status: 'completed',
          output: [
            {
              type: 'web_search_call',
              id: 'srvtoolu_test',
              status: 'completed',
              kind: 'search',
              action: {
                type: 'search',
                queries: ['DeepSeek V4.1'],
                sources: [
                  {
                    type: 'url',
                    url: 'https://example.com/news',
                    title: 'Example News',
                    snippet: 'DeepSeek V4.1 update'
                  }
                ]
              }
            },
            {
              type: 'message',
              id: 'msg_test',
              content: [{ type: 'output_text', text: 'DeepSeek V4.1 is documented.' }]
            }
          ],
          usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 }
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })

    const provider = (await extensionRegistry.createProvider('deepseek-responses', {
      apiKey: 'deepseek-responses-test-key',
      baseURL: 'https://api.deepseek.com',
      fetch
    })) as DeepSeekProvider
    const model = extensionRegistry.getModelResolver('deepseek-responses')!(provider, 'deepseek-flash')

    const result = await generateText({
      model,
      prompt: 'What changed in DeepSeek V4.1?',
      tools: { deepseek_web_search: provider.tools.webSearch() }
    })

    expect(requestBody?.tools).toEqual([{ type: 'deepseek_web_search' }])
    expect(result.text).toBe('DeepSeek V4.1 is documented.')
    expect(result.steps[0].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'source', url: 'https://example.com/news', title: 'Example News' }),
        expect.objectContaining({
          type: 'tool-call',
          toolCallId: 'srvtoolu_test',
          providerMetadata: {
            deepseek: {
              webSearchCall: expect.objectContaining({ id: 'srvtoolu_test', kind: 'search' })
            }
          }
        })
      ])
    )
  })

  it('replays preserved web_search_call items in later Responses input', async () => {
    let requestBody: Record<string, unknown> | undefined
    const webSearchCall = {
      type: 'web_search_call',
      id: 'srvtoolu_replay',
      status: 'completed',
      kind: 'search',
      action: { type: 'search', queries: ['DeepSeek V4.1'], sources: [] },
      signature: 'signature-to-preserve'
    }
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(init?.body as string)
      return new Response(
        JSON.stringify({
          id: 'resp_replay',
          model: 'deepseek-flash',
          status: 'completed',
          output: [{ type: 'message', id: 'msg_replay', content: [{ type: 'output_text', text: 'ok' }] }],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })

    const provider = (await extensionRegistry.createProvider('deepseek-responses', {
      apiKey: 'deepseek-replay-test-key',
      baseURL: 'https://api.deepseek.com',
      fetch
    })) as DeepSeekProvider
    const model = extensionRegistry.getModelResolver('deepseek-responses')!(provider, 'deepseek-flash')

    await generateText({
      model,
      messages: [
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'srvtoolu_replay',
              toolName: 'deepseek_web_search',
              input: '{}',
              providerExecuted: true,
              providerOptions: { deepseek: { webSearchCall } }
            },
            { type: 'text', text: 'DeepSeek V4.1 is documented.' }
          ]
        },
        { role: 'user', content: [{ type: 'text', text: 'Tell me more' }] }
      ]
    })

    expect(requestBody?.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'web_search_call',
          id: 'srvtoolu_replay',
          kind: 'search',
          signature: 'signature-to-preserve'
        })
      ])
    )
  })

  it('forwards image parts as input_image on the Responses endpoint', async () => {
    let requestBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(init?.body as string)
      return new Response(
        JSON.stringify({
          id: 'resp_image',
          model: 'deepseek-flash',
          status: 'completed',
          output: [{ type: 'message', id: 'msg_image', content: [{ type: 'output_text', text: 'An image.' }] }],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })

    const provider = (await extensionRegistry.createProvider('deepseek-responses', {
      apiKey: 'deepseek-image-test-key',
      baseURL: 'https://api.deepseek.com',
      fetch
    })) as DeepSeekProvider
    const model = extensionRegistry.getModelResolver('deepseek-responses')!(provider, 'deepseek-flash')

    await generateText({
      model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this image?' },
            { type: 'file', data: new Uint8Array([104, 101, 108, 108, 111]), mediaType: 'image/png' }
          ]
        }
      ]
    })

    expect(requestBody?.input).toEqual([
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'What is in this image?' },
          { type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=' }
        ]
      }
    ])
  })

  it('maps DeepSeek reasoning provider options onto the Responses wire format', async () => {
    let requestBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(init?.body as string)
      return new Response(
        JSON.stringify({
          id: 'resp_reasoning',
          model: 'deepseek-flash',
          status: 'completed',
          output: [{ type: 'message', id: 'msg_reasoning', content: [{ type: 'output_text', text: 'ok' }] }],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })

    const provider = (await extensionRegistry.createProvider('deepseek-responses', {
      apiKey: 'deepseek-reasoning-test-key',
      baseURL: 'https://api.deepseek.com',
      fetch
    })) as DeepSeekProvider
    const model = extensionRegistry.getModelResolver('deepseek-responses')!(provider, 'deepseek-flash')

    await generateText({
      model,
      prompt: 'Answer briefly.',
      providerOptions: { deepseek: { thinking: { type: 'disabled' } } }
    })

    expect(requestBody?.reasoning).toEqual({ effort: 'none' })
  })

  it('streams provider-executed web search metadata and extracted sources', async () => {
    const webSearchItem = {
      type: 'web_search_call',
      id: 'srvtoolu_stream',
      status: 'completed',
      kind: 'search',
      action: {
        type: 'search',
        queries: ['DeepSeek V4.1'],
        sources: [
          {
            type: 'url',
            url: 'https://example.com/news',
            title: 'Example News',
            snippet: 'DeepSeek V4.1 search result'
          }
        ]
      },
      signature: 'signature-to-preserve'
    }
    const events = [
      { type: 'response.created', response: { id: 'resp_stream', model: 'deepseek-flash', status: 'in_progress' } },
      { type: 'response.output_item.done', output_index: 0, item: webSearchItem },
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: { type: 'message', id: 'msg_stream', content: [] }
      },
      { type: 'response.output_text.delta', item_id: 'msg_stream', delta: 'DeepSeek V4.1 is documented.' },
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: {
          type: 'message',
          id: 'msg_stream',
          content: [{ type: 'output_text', text: 'DeepSeek V4.1 is documented.' }]
        }
      },
      {
        type: 'response.completed',
        response: {
          id: 'resp_stream',
          model: 'deepseek-flash',
          status: 'completed',
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }
      }
    ]
    const fetch = vi.fn(
      async () =>
        new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'content-type': 'text/event-stream' }
        })
    )

    const provider = (await extensionRegistry.createProvider('deepseek-responses', {
      apiKey: 'deepseek-stream-test-key',
      baseURL: 'https://api.deepseek.com',
      fetch
    })) as DeepSeekProvider
    const model = extensionRegistry.getModelResolver('deepseek-responses')!(provider, 'deepseek-flash')
    const result = streamText({
      model,
      prompt: 'What is new in DeepSeek V4.1?',
      tools: { deepseek_web_search: provider.tools.webSearch() }
    })
    const parts = []
    for await (const part of result.fullStream) {
      parts.push(part)
    }

    expect(parts.map((part) => part.type)).toEqual(
      expect.arrayContaining(['tool-call', 'tool-result', 'source', 'text-delta', 'finish'])
    )
    expect(parts.find((part) => part.type === 'tool-call')).toEqual(
      expect.objectContaining({
        providerExecuted: true,
        providerMetadata: {
          deepseek: {
            webSearchCall: expect.objectContaining({ id: 'srvtoolu_stream', kind: 'search' })
          }
        }
      })
    )
    expect(parts.find((part) => part.type === 'source')).toEqual(
      expect.objectContaining({ sourceType: 'url', url: 'https://example.com/news', title: 'Example News' })
    )
  })

  it('forwards image parts to vision models', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string)

      expect(body.messages).toEqual([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this image?' },
            {
              type: 'image_url',
              image_url: { url: 'data:image/png;base64,aGVsbG8=' }
            }
          ]
        }
      ])

      return new Response(
        JSON.stringify({
          id: 'response-1',
          model: 'deepseek-v4-flash-vision-exp',
          choices: [{ message: { role: 'assistant', content: 'An image.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })

    await generateText({
      model: createDeepSeek({ apiKey: 'test-key', fetch })('deepseek-v4-flash-vision-exp'),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this image?' },
            { type: 'file', data: 'aGVsbG8=', mediaType: 'image/png' }
          ]
        }
      ]
    })
  })
})
