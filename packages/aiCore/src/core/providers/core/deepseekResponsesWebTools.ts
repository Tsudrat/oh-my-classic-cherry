import type {
  JSONValue,
  LanguageModelV4,
  LanguageModelV4Content,
  LanguageModelV4Source,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolResult
} from '@ai-sdk/provider'
import type { FetchFunction } from '@ai-sdk/provider-utils'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function isResponsesRequest(input: RequestInfo | URL): boolean {
  try {
    return new URL(requestUrl(input)).pathname.endsWith('/responses')
  } catch {
    return false
  }
}

/**
 * @ai-sdk/deepseek exposes DeepSeek's OpenAI-shaped `web_search` tool. On
 * deepseek-flash the documented rich web tool is instead declared as
 * `deepseek_web_search`; deepseek-v4-pro keeps the standard `web_search`
 * declaration. The two declarations occupy the same slot in omcc, so rewrite
 * only the flash wire type while leaving other Responses/chat requests untouched.
 */
export function createDeepSeekResponsesWebToolsFetch(baseFetch: FetchFunction = globalThis.fetch): FetchFunction {
  return async (input, init) => {
    if (!init || typeof init.body !== 'string' || !isResponsesRequest(input)) {
      return baseFetch(input, init)
    }

    let body: unknown
    try {
      body = JSON.parse(init.body)
    } catch {
      return baseFetch(input, init)
    }

    if (!isRecord(body) || !Array.isArray(body.tools)) {
      return baseFetch(input, init)
    }

    let rewritten = false
    const useRichWebTools = body.model === 'deepseek-flash'
    const tools = body.tools.map((tool) => {
      if (!isRecord(tool) || tool.type !== 'web_search' || !useRichWebTools) return tool
      rewritten = true
      return { type: 'deepseek_web_search' }
    })

    if (!rewritten) {
      return baseFetch(input, init)
    }

    return baseFetch(input, {
      ...init,
      body: JSON.stringify({ ...body, tools })
    })
  }
}

function providerWebSearchCall(
  part: LanguageModelV4Content | LanguageModelV4StreamPart
): Record<string, unknown> | undefined {
  if (part.type !== 'tool-call') return undefined
  const metadata = part.providerMetadata?.deepseek
  if (!isRecord(metadata)) return undefined
  const webSearchCall = metadata.webSearchCall
  return isRecord(webSearchCall) ? webSearchCall : undefined
}

function appendMetadata(metadata: Record<string, JSONValue>, source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (typeof source[key] === 'string') {
      metadata[key] = source[key]
    }
  }
}

function isWebSourceUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function sourcePartsFromToolResult(
  part: LanguageModelV4ToolResult,
  webSearchCall: Record<string, unknown> | undefined,
  seenUrls = new Set<string>()
): LanguageModelV4Source[] {
  const result = isRecord(part.result) ? part.result : undefined
  const action = result && isRecord(result.action) ? result.action : undefined
  const rawSources = action?.sources
  const output: LanguageModelV4Source[] = []

  if (Array.isArray(rawSources)) {
    for (const rawSource of rawSources) {
      if (!isRecord(rawSource) || typeof rawSource.url !== 'string' || !isWebSourceUrl(rawSource.url)) continue
      if (seenUrls.has(rawSource.url)) continue
      const metadata: Record<string, JSONValue> = {}
      appendMetadata(metadata, rawSource, ['snippet', 'site_name', 'site_icon', 'published_at', 'image_url'])
      output.push({
        type: 'source',
        sourceType: 'url',
        id: `${part.toolCallId}:${output.length}`,
        url: rawSource.url,
        ...(typeof rawSource.title === 'string' ? { title: rawSource.title } : {}),
        ...(Object.keys(metadata).length > 0 ? { providerMetadata: { deepseek: metadata } } : {})
      })
      seenUrls.add(rawSource.url)
    }
  }

  const page = webSearchCall && isRecord(webSearchCall.page) ? webSearchCall.page : undefined
  if (page && typeof page.url === 'string' && isWebSourceUrl(page.url) && !seenUrls.has(page.url)) {
    const metadata: Record<string, JSONValue> = {}
    appendMetadata(metadata, page, ['published_at'])
    output.push({
      type: 'source',
      sourceType: 'url',
      id: `${part.toolCallId}:${output.length}`,
      url: page.url,
      ...(typeof page.title === 'string' ? { title: page.title } : {}),
      ...(Object.keys(metadata).length > 0 ? { providerMetadata: { deepseek: metadata } } : {})
    })
    seenUrls.add(page.url)
  }

  return output
}

function expandGeneratedContent(content: LanguageModelV4Content[]): LanguageModelV4Content[] {
  const webSearchCalls = new Map<string, Record<string, unknown>>()
  for (const part of content) {
    const webSearchCall = providerWebSearchCall(part)
    if (part.type === 'tool-call' && webSearchCall) {
      webSearchCalls.set(part.toolCallId, webSearchCall)
    }
  }

  const expanded: LanguageModelV4Content[] = []
  const seenUrls = new Set<string>()
  for (const part of content) {
    expanded.push(part)
    if (part.type === 'tool-result') {
      expanded.push(...sourcePartsFromToolResult(part, webSearchCalls.get(part.toolCallId), seenUrls))
    }
  }
  return expanded
}

function createSourceExpansionTransform(): TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart> {
  const webSearchCalls = new Map<string, Record<string, unknown>>()
  const seenUrls = new Set<string>()

  return new TransformStream({
    transform(part, controller) {
      const webSearchCall = providerWebSearchCall(part)
      if (part.type === 'tool-call' && webSearchCall) {
        webSearchCalls.set(part.toolCallId, webSearchCall)
      }

      controller.enqueue(part)

      if (part.type === 'tool-result') {
        for (const source of sourcePartsFromToolResult(part, webSearchCalls.get(part.toolCallId), seenUrls)) {
          controller.enqueue(source)
        }
        webSearchCalls.delete(part.toolCallId)
      }
    }
  })
}

/**
 * DeepSeek returns displayable web results in `web_search_call.action.sources`
 * and opened pages in the item's `page` extension field. The upstream SDK keeps
 * them inside provider-executed tool output but does not emit AI SDK source
 * parts; surface them here so omcc's normal citation/search-result UI can use
 * them without special-casing DeepSeek.
 */
export function wrapDeepSeekResponsesWebSearchModel(model: LanguageModelV4): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    async doGenerate(options) {
      const result = await model.doGenerate(options)
      return {
        ...result,
        content: expandGeneratedContent(result.content)
      }
    },
    async doStream(options) {
      const result = await model.doStream(options)
      return {
        ...result,
        stream: result.stream.pipeThrough(createSourceExpansionTransform())
      }
    }
  }
}
