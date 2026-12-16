import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4StreamPart
} from '@ai-sdk/provider'
import { describe, expect, it, vi } from 'vitest'

import {
  createDeepSeekResponsesWebToolsFetch,
  wrapDeepSeekResponsesWebSearchModel
} from '../core/deepseekResponsesWebTools'

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 }
}

function webSearchParts(): LanguageModelV4Content[] {
  const item = {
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
          snippet: 'DeepSeek V4.1 update',
          site_name: 'Example',
          site_icon: 'https://cdn.deepseek.com/site-icons/example.com',
          published_at: '2026-01-02T03:04:05+00:00'
        },
        {
          type: 'url',
          url: 'https://example.com/news',
          title: 'Duplicate Example News'
        },
        {
          type: 'url',
          url: 'file:///etc/passwd',
          title: 'Local File'
        },
        {
          type: 'url',
          url: 'not a url',
          title: 'Invalid URL'
        }
      ]
    }
  }

  return [
    {
      type: 'tool-call',
      toolCallId: item.id,
      toolName: 'deepseek_web_search',
      input: '{}',
      providerExecuted: true,
      providerMetadata: { deepseek: { webSearchCall: item } }
    },
    {
      type: 'tool-result',
      toolCallId: item.id,
      toolName: 'deepseek_web_search',
      result: { status: item.status, action: item.action }
    }
  ]
}

function createBaseModel(content: LanguageModelV4Content[]): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: 'deepseek.responses',
    modelId: 'deepseek-flash',
    supportedUrls: {},
    async doGenerate() {
      return {
        content,
        finishReason: { unified: 'stop', raw: 'completed' },
        usage,
        warnings: []
      }
    },
    async doStream() {
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            for (const part of content) controller.enqueue(part as LanguageModelV4StreamPart)
            controller.close()
          }
        })
      }
    }
  }
}

function createFetchMock() {
  return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('{}'))
}

describe('createDeepSeekResponsesWebToolsFetch', () => {
  it('rewrites upstream web_search declarations to deepseek_web_search on Responses requests', async () => {
    const baseFetch = createFetchMock()
    const fetch = createDeepSeekResponsesWebToolsFetch(baseFetch)
    const body = JSON.stringify({
      model: 'deepseek-flash',
      tools: [{ type: 'web_search' }, { type: 'function', name: 'local_tool' }]
    })

    await fetch('https://api.deepseek.com/responses', { method: 'POST', body })

    const rewrittenBody = JSON.parse(vi.mocked(baseFetch).mock.calls[0][1]?.body as string)
    expect(rewrittenBody.tools).toEqual([{ type: 'deepseek_web_search' }, { type: 'function', name: 'local_tool' }])
  })

  it('keeps the standard web_search declaration for deepseek-v4-pro', async () => {
    const baseFetch = createFetchMock()
    const fetch = createDeepSeekResponsesWebToolsFetch(baseFetch)
    const body = JSON.stringify({ model: 'deepseek-v4-pro', tools: [{ type: 'web_search' }] })

    await fetch('https://api.deepseek.com/responses', { method: 'POST', body })

    expect(vi.mocked(baseFetch).mock.calls[0][1]?.body).toBe(body)
  })

  it('leaves non-Responses requests unchanged', async () => {
    const baseFetch = createFetchMock()
    const fetch = createDeepSeekResponsesWebToolsFetch(baseFetch)
    const body = JSON.stringify({ tools: [{ type: 'web_search' }] })

    await fetch('https://api.deepseek.com/v1/chat/completions', { method: 'POST', body })

    expect(vi.mocked(baseFetch).mock.calls[0][1]?.body).toBe(body)
  })
})

describe('wrapDeepSeekResponsesWebSearchModel', () => {
  it('expands DeepSeek action sources into AI SDK source content', async () => {
    const model = wrapDeepSeekResponsesWebSearchModel(createBaseModel(webSearchParts()))
    const result = await model.doGenerate({} as LanguageModelV4CallOptions)
    const sources = result.content.filter((part) => part.type === 'source')

    expect(sources).toEqual([
      expect.objectContaining({
        sourceType: 'url',
        url: 'https://example.com/news',
        title: 'Example News',
        providerMetadata: {
          deepseek: expect.objectContaining({ snippet: 'DeepSeek V4.1 update', site_name: 'Example' })
        }
      })
    ])
  })

  it('deduplicates repeated URLs across multiple web search calls', async () => {
    const makeParts = (id: string): LanguageModelV4Content[] => {
      const item = {
        type: 'web_search_call',
        id,
        status: 'completed',
        kind: 'search',
        action: {
          type: 'search',
          queries: ['DeepSeek'],
          sources: [{ type: 'url', url: 'https://example.com/news', title: 'Example News' }]
        },
        page: { url: 'https://example.com/page', title: 'Example Page' }
      }
      return [
        {
          type: 'tool-call',
          toolCallId: id,
          toolName: 'deepseek_web_search',
          input: '{}',
          providerExecuted: true,
          providerMetadata: { deepseek: { webSearchCall: item } }
        },
        {
          type: 'tool-result',
          toolCallId: id,
          toolName: 'deepseek_web_search',
          result: { status: item.status, action: item.action }
        }
      ]
    }
    const model = wrapDeepSeekResponsesWebSearchModel(
      createBaseModel([...makeParts('srvtoolu_first'), ...makeParts('srvtoolu_second')])
    )

    const result = await model.doGenerate({} as LanguageModelV4CallOptions)

    const sources = result.content.filter((part) => part.type === 'source')
    expect(sources).toHaveLength(2)
    expect(sources).toEqual([
      expect.objectContaining({ url: 'https://example.com/news' }),
      expect.objectContaining({ url: 'https://example.com/page' })
    ])
  })

  it('inserts source parts into streams after provider-executed web search results', async () => {
    const model = wrapDeepSeekResponsesWebSearchModel(createBaseModel(webSearchParts()))
    const { stream } = await model.doStream({} as LanguageModelV4CallOptions)
    const parts: LanguageModelV4StreamPart[] = []

    for await (const part of stream) {
      parts.push(part)
    }

    expect(parts.map((part) => part.type)).toEqual(['tool-call', 'tool-result', 'source'])
    expect(parts[2]).toEqual(
      expect.objectContaining({ sourceType: 'url', url: 'https://example.com/news', title: 'Example News' })
    )
  })

  it('expands opened pages preserved in web_search_call metadata', async () => {
    const item = {
      type: 'web_search_call',
      id: 'srvtoolu_page',
      status: 'completed',
      kind: 'deep_search',
      action: { type: 'open_page', url: 'https://example.com/page' },
      page: { url: 'https://example.com/page', title: 'Example Page', published_at: '2026-01-02T03:04:05+00:00' },
      signature: 'signature-to-preserve'
    }
    const model = wrapDeepSeekResponsesWebSearchModel(
      createBaseModel([
        {
          type: 'tool-call',
          toolCallId: item.id,
          toolName: 'deepseek_web_search',
          input: '{}',
          providerExecuted: true,
          providerMetadata: { deepseek: { webSearchCall: item } }
        },
        {
          type: 'tool-result',
          toolCallId: item.id,
          toolName: 'deepseek_web_search',
          result: { status: item.status, action: item.action }
        }
      ])
    )

    const result = await model.doGenerate({} as LanguageModelV4CallOptions)

    expect(result.content.filter((part) => part.type === 'source')).toEqual([
      expect.objectContaining({ sourceType: 'url', url: 'https://example.com/page', title: 'Example Page' })
    ])
  })
})
