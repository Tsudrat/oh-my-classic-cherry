import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type {
  EmbeddingModelV4,
  ImageModelV4,
  LanguageModelV4,
  ProviderV4,
  SpeechModelV4,
  TranscriptionModelV4
} from '@ai-sdk/provider'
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
  const headers = new Headers(base)
  headers.set('content-type', 'application/json')
  if (options.gatewayId) {
    headers.set('cf-aig-gateway-id', options.gatewayId)
  }
  new Headers(options.headers).forEach((value, name) => headers.set(name, value))
  headers.set('authorization', `Bearer ${options.apiToken}`)
  return headers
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
    const response = await globalThis.fetch(getCloudflareAiRunUrl(options.accountId), {
      method: 'POST',
      headers: cloudflareRestHeaders(options, new Headers({ accept: 'application/json' })),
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
 * Generate Content format. These are the catalog routes Cloudflare documents;
 * unlike provider-native gateway routing, they authenticate through the
 * Cloudflare account while preserving structured reasoning.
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
    createAnthropic({
      authToken: options.apiToken ?? '',
      fetch: createCloudflareAnthropicMessagesFetch(modelId, {
        accountId: options.accountId ?? '',
        apiToken: options.apiToken ?? '',
        gatewayId: options.gatewayId ?? '',
        headers: options.headers
      })
    })(toCloudflareAnthropicNativeModelId(modelId))

  const createGeminiCatalogModel = (modelId: string): LanguageModelV4 =>
    createGoogleGenerativeAI({
      apiKey: CLOUDFLARE_VENDOR_PLACEHOLDER_KEY,
      fetch: createCloudflareGeminiRunFetch(modelId, {
        accountId: options.accountId ?? '',
        apiToken: options.apiToken ?? '',
        gatewayId: options.gatewayId ?? '',
        headers: options.headers
      })
    })(toCloudflareGeminiNativeModelId(modelId))

  const createChatModel = (modelId: string): LanguageModelV4 => {
    if (isCloudflareAnthropicModelId(modelId)) {
      return createAnthropicCatalogModel(modelId)
    }

    if (isCloudflareGeminiModelId(modelId)) {
      return createGeminiCatalogModel(modelId)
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
