import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { OpenAIResponsesLanguageModel } from '@ai-sdk/openai/internal'
import type {
  EmbeddingModelV4,
  ImageModelV4,
  LanguageModelV4,
  ProviderV4,
  SpeechModelV4,
  TranscriptionModelV4
} from '@ai-sdk/provider'
import {
  CLOUDFLARE_DEFAULT_GATEWAY_ID,
  CLOUDFLARE_GATEWAY_ID_HEADER,
  isCloudflareOpenAIResponsesModelId
} from '@renderer/utils/cloudflare'
import {
  type CloudflareEmbeddingModelId,
  type CloudflareImageModelId,
  type CloudflareLanguageModelId,
  type CloudflareSpeechModelId,
  type CloudflareTranscriptionModelId,
  createAI
} from 'agents/models/ai-sdk'

export interface CloudflareProviderSettings {
  accountId?: string
  apiToken?: string
  gatewayId?: string
  headers?: Record<string, string>
}

export interface CloudflareProvider extends ProviderV4 {
  (modelId: string): LanguageModelV4
  languageModel(modelId: string): LanguageModelV4
  embeddingModel(modelId: string): EmbeddingModelV4
  imageModel(modelId: string): ImageModelV4
  speechModel(modelId: string): SpeechModelV4
  transcriptionModel(modelId: string): TranscriptionModelV4
}

const CLOUDFLARE_VENDOR_PLACEHOLDER_KEY = 'cloudflare'

function asCloudflareLanguageModelId(modelId: string): CloudflareLanguageModelId {
  return modelId as CloudflareLanguageModelId
}

export function isCloudflareAnthropicModelId(modelId: string): boolean {
  return modelId.toLowerCase().startsWith('anthropic/claude')
}

export function isCloudflareGeminiModelId(modelId: string): boolean {
  return modelId.toLowerCase().startsWith('google/gemini')
}

export function toCloudflareAnthropicNativeModelId(modelId: string): string {
  return modelId.slice('anthropic/'.length).replace(/\.(?=\d)/g, '-')
}

export function toCloudflareGeminiNativeModelId(modelId: string): string {
  return modelId.slice('google/'.length)
}

export function toCloudflareOpenAINativeModelId(modelId: string): string {
  return modelId.slice('openai/'.length)
}

function getCloudflareAiRunUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run`
}

function unwrapCloudflareApiResult(payload: unknown): unknown {
  if (
    payload !== null &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    'success' in payload &&
    'result' in payload
  ) {
    return (payload as { result?: unknown }).result
  }
  return payload
}

const CLOUDFLARE_GENERATE_CONTENT_INPUT_FIELDS = [
  'contents',
  'systemInstruction',
  'generationConfig',
  'safetySettings',
  'tools',
  'toolConfig'
] as const

function buildCloudflareGenerateContentRunInput(body: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  for (const field of CLOUDFLARE_GENERATE_CONTENT_INPUT_FIELDS) {
    if (body[field] !== undefined) {
      input[field] = body[field]
    }
  }

  const generationConfig = input.generationConfig
  if (generationConfig !== null && typeof generationConfig === 'object' && !Array.isArray(generationConfig)) {
    const thinkingConfig = (generationConfig as Record<string, unknown>).thinkingConfig
    if (thinkingConfig !== null && typeof thinkingConfig === 'object' && !Array.isArray(thinkingConfig)) {
      const thinkingLevel = (thinkingConfig as Record<string, unknown>).thinkingLevel
      if (typeof thinkingLevel === 'string') {
        input.generationConfig = {
          ...generationConfig,
          thinkingConfig: { ...thinkingConfig, thinkingLevel: thinkingLevel.toLowerCase() }
        }
      }
    }
  }

  return input
}

function cloudflareRestHeaders(
  options: Required<Pick<CloudflareProviderSettings, 'accountId' | 'apiToken' | 'gatewayId'>> &
    Pick<CloudflareProviderSettings, 'headers'>,
  base?: Headers
): Headers {
  const headers = new Headers(options.headers)
  if (options.gatewayId) {
    headers.set('cf-aig-gateway-id', options.gatewayId)
  }
  if (base) {
    base.forEach((value, name) => headers.set(name, value))
  }
  headers.delete('content-length')
  headers.delete('x-api-key')
  headers.delete('x-goog-api-key')
  headers.delete('cf-aig-authorization')
  headers.delete('authorization')
  headers.set('content-type', 'application/json')
  headers.set('authorization', `Bearer ${options.apiToken}`)
  return headers
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function scalarMetadata(value: unknown): Record<string, string | number | boolean | null> | undefined {
  if (!isRecord(value)) return undefined
  const metadata: Record<string, string | number | boolean | null> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === null || typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      metadata[key] = entry
    }
  }
  return Object.keys(metadata).length > 0 ? metadata : undefined
}

function latin1JsonStringify(value: unknown): string {
  const json = JSON.stringify(value)
  let output = ''
  for (let index = 0; index < json.length; index++) {
    const code = json.charCodeAt(index)
    output += code > 0xff ? `\\u${code.toString(16).padStart(4, '0')}` : json[index]
  }
  return output
}

function stringHeaders(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const headers: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') headers[key] = entry
  }
  return headers
}

const CLOUDFLARE_FLAT_GATEWAY_KEYS = [
  'byokAlias',
  'cacheKey',
  'cacheTtl',
  'collectLog',
  'eventId',
  'id',
  'metadata',
  'requestTimeoutMs',
  'retries',
  'skipCache',
  'zdr'
] as const

function cloudflareGatewayOverrideHeaders(providerOptions: unknown): Record<string, string> {
  const bag = isRecord(providerOptions) && isRecord(providerOptions.cloudflare) ? providerOptions.cloudflare : undefined
  if (!bag) return {}

  const rawGateway = bag.gateway
  const gateway: Record<string, unknown> =
    typeof rawGateway === 'string' ? { id: rawGateway } : isRecord(rawGateway) ? { ...rawGateway } : {}
  for (const key of CLOUDFLARE_FLAT_GATEWAY_KEYS) {
    if (bag[key] !== undefined) gateway[key] = bag[key]
  }

  const headers: Record<string, string> = {}
  if (typeof gateway.id === 'string') headers['cf-aig-gateway-id'] = gateway.id
  if (typeof gateway.cacheTtl === 'number') headers['cf-aig-cache-ttl'] = String(gateway.cacheTtl)
  if (typeof gateway.skipCache === 'boolean') headers['cf-aig-skip-cache'] = String(gateway.skipCache)
  if (typeof gateway.cacheKey === 'string') headers['cf-aig-cache-key'] = gateway.cacheKey
  const metadata = scalarMetadata(gateway.metadata)
  if (metadata) headers['cf-aig-metadata'] = latin1JsonStringify(metadata)
  if (typeof gateway.collectLog === 'boolean') headers['cf-aig-collect-log'] = String(gateway.collectLog)
  if (typeof gateway.eventId === 'string') headers['cf-aig-event-id'] = gateway.eventId
  if (typeof gateway.requestTimeoutMs === 'number') headers['cf-aig-request-timeout'] = String(gateway.requestTimeoutMs)

  if (isRecord(gateway.retries)) {
    if (typeof gateway.retries.maxAttempts === 'number') {
      headers['cf-aig-max-attempts'] = String(gateway.retries.maxAttempts)
    }
    if (typeof gateway.retries.retryDelayMs === 'number') {
      headers['cf-aig-retry-delay'] = String(gateway.retries.retryDelayMs)
    }
    if (typeof gateway.retries.backoff === 'string') headers['cf-aig-backoff'] = gateway.retries.backoff
  }

  if (typeof gateway.byokAlias === 'string') headers['cf-aig-byok-alias'] = gateway.byokAlias
  if (typeof gateway.zdr === 'boolean') headers['cf-aig-zdr'] = String(gateway.zdr)

  return { ...headers, ...stringHeaders(bag.headers) }
}

type CloudflareLanguageModelCallOptions = Parameters<LanguageModelV4['doGenerate']>[0]

function withCloudflareGatewayOverrides<T extends CloudflareLanguageModelCallOptions>(options: T): T {
  const overrideHeaders = cloudflareGatewayOverrideHeaders(options.providerOptions)
  if (Object.keys(overrideHeaders).length === 0) return options
  return {
    ...options,
    headers: { ...overrideHeaders, ...options.headers }
  }
}

function wrapCloudflareGatewayOverrideModel(model: LanguageModelV4): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(withCloudflareGatewayOverrides(options)),
    doStream: (options) => model.doStream(withCloudflareGatewayOverrides(options))
  }
}

function jsonResponse(value: unknown, response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('content-type', 'application/json')
  headers.delete('content-length')
  return new Response(JSON.stringify(value), {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

function generateContentEventStreamResponse(value: unknown, response: Response): Response {
  const chunks = Array.isArray(value) ? value : [value]
  const headers = new Headers(response.headers)
  headers.set('content-type', 'text/event-stream')
  headers.delete('content-length')
  return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''), {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

function getCloudflareMessagesUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/messages`
}

function getCloudflareOpenAINativeBaseUrl(accountId: string, gatewayId: string): string {
  return `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(accountId)}/${encodeURIComponent(gatewayId)}/openai`
}

function getCloudflareHeaderValue(options: CloudflareLanguageModelCallOptions, name: string): string | undefined {
  const entry = Object.entries(options.headers ?? {}).find(([key]) => key.toLowerCase() === name)
  return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

function withoutCloudflareHeader<T extends CloudflareLanguageModelCallOptions>(options: T, name: string): T {
  if (!options.headers) return options
  return {
    ...options,
    headers: Object.fromEntries(Object.entries(options.headers).filter(([key]) => key.toLowerCase() !== name))
  }
}

/**
 * Runs a catalog Claude model through Cloudflare's Anthropic-compatible REST
 * endpoint. Unlike the provider-native gateway path, this endpoint uses the
 * catalog id and Cloudflare-held billing credentials directly, while keeping
 * Anthropic's native Messages stream (including thinking blocks) intact.
 */
function createCloudflareAnthropicMessagesFetch(
  catalogModelId: string,
  options: Required<Pick<CloudflareProviderSettings, 'accountId' | 'apiToken' | 'gatewayId'>> &
    Pick<CloudflareProviderSettings, 'headers'>
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init)
    const body = (await request.json()) as Record<string, unknown>
    const headers = new Headers(request.headers)
    headers.delete('x-api-key')
    headers.delete('authorization')

    return globalThis.fetch(getCloudflareMessagesUrl(options.accountId), {
      method: 'POST',
      headers: cloudflareRestHeaders(options, headers),
      body: JSON.stringify({ ...body, model: catalogModelId }),
      signal: request.signal
    })
  }
}

/**
 * Runs a catalog Gemini model through Cloudflare's universal `/ai/run` API in
 * Google's native Generate Content format. The provider-native
 * `google-ai-studio` route is not the catalog's preferred serving path, and
 * silently falling back to chat completions loses Gemini's structured thought
 * parts. `/ai/run` is the Cloudflare-native route that preserves them. The
 * REST API does not stream `/run` responses incrementally, so a streaming
 * SDK call is adapted from the completed JSON response when needed.
 */
function createCloudflareGeminiRunFetch(
  catalogModelId: string,
  options: Required<Pick<CloudflareProviderSettings, 'accountId' | 'apiToken' | 'gatewayId'>> &
    Pick<CloudflareProviderSettings, 'headers'>
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init)
    const stream = request.url.includes(':streamGenerateContent')
    const body = (await request.json()) as Record<string, unknown>
    const headers = new Headers(request.headers)
    headers.set('accept', 'application/json')
    const response = await globalThis.fetch(getCloudflareAiRunUrl(options.accountId), {
      method: 'POST',
      headers: cloudflareRestHeaders(options, headers),
      body: JSON.stringify({
        model: catalogModelId,
        input: buildCloudflareGenerateContentRunInput(body)
      }),
      signal: request.signal
    })

    if (!response.ok || response.body === null) return response

    if (!stream) {
      return jsonResponse(unwrapCloudflareApiResult(await response.json()), response)
    }

    if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
      return response
    }

    return generateContentEventStreamResponse(unwrapCloudflareApiResult(await response.json()), response)
  }
}

/**
 * Cloudflare AI Gateway provider.
 *
 * Other catalog ids run through Cloudflare's chat-completions compatibility
 * layer. Claude uses Cloudflare's Anthropic-compatible `/ai/v1/messages`
 * endpoint, and Gemini uses the universal `/ai/run` API in Google's native
 * Generate Content format. OpenAI reasoning models use the provider-native
 * OpenAI Responses gateway endpoint because it preserves the exact Responses
 * schema; that path expects the native OpenAI model id and authenticates
 * gateway access with `cf-aig-authorization` while still supporting BYOK or
 * Unified Billing credentials.
 */
export function createCloudflare(options: CloudflareProviderSettings = {}): CloudflareProvider {
  const cloudflare = createAI({
    accountId: options.accountId ?? '',
    apiToken: options.apiToken ?? '',
    id: options.gatewayId
  })

  const modelOptions = options.headers ? { headers: options.headers } : undefined

  const createCatalogModel = (modelId: string): LanguageModelV4 =>
    cloudflare(asCloudflareLanguageModelId(modelId), modelOptions)

  const createAnthropicCatalogModel = (modelId: string): LanguageModelV4 =>
    wrapCloudflareGatewayOverrideModel(
      createAnthropic({
        authToken: options.apiToken ?? '',
        fetch: createCloudflareAnthropicMessagesFetch(modelId, {
          accountId: options.accountId ?? '',
          apiToken: options.apiToken ?? '',
          gatewayId: options.gatewayId ?? '',
          headers: options.headers
        })
      })(toCloudflareAnthropicNativeModelId(modelId))
    )

  const createGeminiCatalogModel = (modelId: string): LanguageModelV4 =>
    wrapCloudflareGatewayOverrideModel(
      createGoogleGenerativeAI({
        apiKey: CLOUDFLARE_VENDOR_PLACEHOLDER_KEY,
        fetch: createCloudflareGeminiRunFetch(modelId, {
          accountId: options.accountId ?? '',
          apiToken: options.apiToken ?? '',
          gatewayId: options.gatewayId ?? '',
          headers: options.headers
        })
      })(toCloudflareGeminiNativeModelId(modelId))
    )

  const createOpenAICatalogModel = (modelId: string): LanguageModelV4 => {
    const nativeModelId = toCloudflareOpenAINativeModelId(modelId)
    const defaultGatewayId = options.gatewayId || CLOUDFLARE_DEFAULT_GATEWAY_ID
    const createNativeModel = (gatewayId: string) =>
      new OpenAIResponsesLanguageModel(nativeModelId, {
        provider: 'openai.responses',
        url: ({ path }) => `${getCloudflareOpenAINativeBaseUrl(options.accountId ?? '', gatewayId)}${path}`,
        headers: () => ({
          ...options.headers,
          'cf-aig-authorization': `Bearer ${options.apiToken ?? ''}`
        })
      })
    const defaultModel = createNativeModel(defaultGatewayId)
    const nativeModelForCall = (callOptions: CloudflareLanguageModelCallOptions) => {
      const gatewayId = getCloudflareHeaderValue(callOptions, CLOUDFLARE_GATEWAY_ID_HEADER)?.trim() || defaultGatewayId
      return gatewayId === defaultGatewayId ? defaultModel : createNativeModel(gatewayId)
    }
    const withoutGatewaySelector = <T extends CloudflareLanguageModelCallOptions>(callOptions: T): T =>
      withoutCloudflareHeader(callOptions, CLOUDFLARE_GATEWAY_ID_HEADER)

    return wrapCloudflareGatewayOverrideModel({
      specificationVersion: 'v4',
      provider: defaultModel.provider,
      modelId: defaultModel.modelId,
      supportedUrls: defaultModel.supportedUrls,
      doGenerate: (callOptions) => nativeModelForCall(callOptions).doGenerate(withoutGatewaySelector(callOptions)),
      doStream: (callOptions) => nativeModelForCall(callOptions).doStream(withoutGatewaySelector(callOptions))
    })
  }

  const createChatModel = (modelId: string): LanguageModelV4 => {
    if (isCloudflareAnthropicModelId(modelId)) {
      return createAnthropicCatalogModel(modelId)
    }

    if (isCloudflareGeminiModelId(modelId)) {
      return createGeminiCatalogModel(modelId)
    }

    if (isCloudflareOpenAIResponsesModelId(modelId)) {
      return createOpenAICatalogModel(modelId)
    }

    return createCatalogModel(modelId)
  }

  const provider = (modelId: string) => createChatModel(modelId)
  provider.specificationVersion = 'v4' as const
  provider.languageModel = createChatModel
  provider.embeddingModel = (modelId: string) => cloudflare.embeddingModel(modelId as CloudflareEmbeddingModelId)
  provider.imageModel = (modelId: string) => cloudflare.imageModel(modelId as CloudflareImageModelId)
  provider.speechModel = (modelId: string) => cloudflare.speechModel(modelId as CloudflareSpeechModelId)
  provider.transcriptionModel = (modelId: string) =>
    cloudflare.transcriptionModel(modelId as CloudflareTranscriptionModelId)

  return provider
}
