/**
 * ModelListService - Unified model listing service
 * Uses Strategy Registry pattern for provider-specific model fetching
 */

import {
  createJsonErrorResponseHandler,
  createJsonResponseHandler,
  getFromApi as aiSdkGetFromApi,
  postJsonToApi,
  zodSchema
} from '@ai-sdk/provider-utils'
import { loggerService } from '@logger'
import { COPILOT_DEFAULT_HEADERS } from '@renderer/aiCore/provider/constants'
import store from '@renderer/store'
import type { EndpointType, Model, ModelType, Provider } from '@renderer/types'
import { SystemProviderIds } from '@renderer/types'
import { formatApiHost, getDefaultGroupName, withoutTrailingSlash } from '@renderer/utils'
import {
  getCloudflareAiBaseUrl,
  getCloudflareModelGroup,
  isCloudflareDecisionModelId,
  isCloudflareExtractionModelId,
  parseCloudflareAccountId
} from '@renderer/utils/cloudflare'
import { isGeminiProvider, isOllamaProvider, isVertexProvider } from '@renderer/utils/provider'
import { defaultAppHeaders } from '@shared/utils'
import * as z from 'zod'

import {
  createVertexModelListRequest,
  DEFAULT_VERTEX_MODEL_PUBLISHERS,
  getVertexModelId,
  getVertexModelPublisher,
  isSupportedVertexPublisherModel
} from './listModels/vertex'
import {
  AIHubMixModelsResponseSchema,
  AnthropicModelsResponseSchema,
  CloudflareCatalogResponseSchema,
  type CloudflareWorkersModelSchema,
  CloudflareWorkersModelsResponseSchema,
  DeepSeekModelsResponseSchema,
  GeminiModelsResponseSchema,
  GitHubModelsResponseSchema,
  NewApiModelsResponseSchema,
  OllamaShowResponseSchema,
  OllamaTagsResponseSchema,
  OpenAIModelsResponseSchema,
  OVMSConfigResponseSchema,
  TogetherModelsResponseSchema,
  VercelGatewayModelsResponseSchema,
  VertexPublisherModelsResponseSchema
} from './schemas'

const logger = loggerService.withContext('ModelListService')

// === Types ===

type ModelFetcher = {
  match: (provider: Provider) => boolean
  fetch: (provider: Provider, signal?: AbortSignal) => Promise<Model[]>
}

function parseContextWindow(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

// === API Layer ===

const ApiErrorSchema = z.object({
  error: z
    .object({
      message: z.string().optional(),
      code: z.string().optional()
    })
    .optional(),
  message: z.string().optional()
})

type ApiError = z.infer<typeof ApiErrorSchema>

async function getFromApi<T>({
  url,
  headers,
  responseSchema,
  abortSignal
}: {
  url: string
  headers?: Record<string, string>
  responseSchema: z.ZodType<T>
  abortSignal?: AbortSignal
}): Promise<T> {
  const { value } = await aiSdkGetFromApi({
    url,
    headers,
    successfulResponseHandler: createJsonResponseHandler(zodSchema(responseSchema)),
    failedResponseHandler: createJsonErrorResponseHandler({
      errorSchema: zodSchema(ApiErrorSchema),
      errorToMessage: (error: ApiError) => error.error?.message || error.message || 'Unknown error'
    }),
    abortSignal
  })

  return value
}

// === Helpers ===

function getApiKey(provider: Provider): string {
  const keys = provider.apiKey.split(',').map((key) => key.trim())
  const keyName = `provider:${provider.id}:last_used_key`

  if (keys.length === 1) {
    return keys[0]
  }

  const lastUsedKey = window.keyv.get(keyName)
  if (!lastUsedKey) {
    window.keyv.set(keyName, keys[0])
    return keys[0]
  }

  const currentIndex = keys.indexOf(lastUsedKey)
  const nextIndex = (currentIndex + 1) % keys.length
  const nextKey = keys[nextIndex]
  window.keyv.set(keyName, nextKey)

  return nextKey
}

function defaultHeaders(provider: Provider): Record<string, string> {
  const apiKey = getApiKey(provider)
  return {
    ...defaultAppHeaders(),
    ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'X-Api-Key': apiKey } : {}),
    ...provider.extra_headers
  }
}

function defaultGroup(modelId: string, provider: Provider): string {
  if (provider.isSystem === false) {
    return getDefaultGroupName(modelId, provider.id)
  }

  const parts = modelId.split('/')
  return parts.length > 1 ? parts[0] : provider.id
}

function toModel(id: string, provider: Provider, extra?: Partial<Model>): Model {
  const model = {
    id,
    name: extra?.name || id,
    provider: provider.id,
    group: extra?.group || defaultGroup(id, provider),
    ...extra
  }
  if (model.contextWindow === undefined) {
    delete model.contextWindow
  }
  return model
}

function dedup<T>(items: T[], getId: (item: T) => string | undefined): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const id = getId(item)?.trim()
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function pickPreferredString(values: Array<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.length > 0) {
        return trimmed
      }
    }
  }
  return undefined
}

type OllamaMetadata = {
  capabilities: ModelType[]
}

function readOllamaCapabilities(capabilities: string[] | undefined): ModelType[] {
  const nativeToModelType: Record<string, ModelType> = {
    vision: 'vision',
    tools: 'function_calling',
    thinking: 'reasoning',
    embedding: 'embedding'
  }
  return (capabilities ?? []).flatMap((capability) => {
    const modelType = nativeToModelType[capability]
    return modelType ? [modelType] : []
  })
}

async function fetchOllamaMetadata(
  baseUrl: string,
  provider: Provider,
  model: string,
  signal?: AbortSignal
): Promise<OllamaMetadata> {
  try {
    const { value } = await postJsonToApi({
      url: `${baseUrl}/api/show`,
      headers: defaultHeaders(provider),
      body: { model },
      successfulResponseHandler: createJsonResponseHandler(zodSchema(OllamaShowResponseSchema)),
      failedResponseHandler: createJsonErrorResponseHandler({
        errorSchema: zodSchema(ApiErrorSchema),
        errorToMessage: (error: ApiError) => error.error?.message || error.message || 'Unknown error'
      }),
      abortSignal: signal
    })
    return { capabilities: readOllamaCapabilities(value.capabilities) }
  } catch (error) {
    logger.warn('Failed to inspect Ollama model metadata', { model, error })
    return { capabilities: [] }
  }
}

export async function probeOllamaModel(provider: Provider, model: string, signal?: AbortSignal): Promise<void> {
  const baseUrl = withoutTrailingSlash(provider.apiHost)
    .replace(/\/v1$/, '')
    .replace(/\/api$/, '')
  await postJsonToApi({
    url: `${baseUrl}/api/show`,
    headers: defaultHeaders(provider),
    body: { model },
    successfulResponseHandler: createJsonResponseHandler(zodSchema(OllamaShowResponseSchema)),
    failedResponseHandler: createJsonErrorResponseHandler({
      errorSchema: zodSchema(ApiErrorSchema),
      errorToMessage: (error: ApiError) => error.error?.message || error.message || 'Unknown error'
    }),
    abortSignal: signal
  })
}

// === Fetchers ===

const ollamaFetcher: ModelFetcher = {
  match: (p) => isOllamaProvider(p),
  fetch: async (provider, signal) => {
    const baseUrl = withoutTrailingSlash(provider.apiHost)
      .replace(/\/v1$/, '')
      .replace(/\/api$/, '')
    const response = await getFromApi({
      url: `${baseUrl}/api/tags`,
      headers: defaultHeaders(provider),
      responseSchema: OllamaTagsResponseSchema,
      abortSignal: signal
    })
    const models = dedup(response.models, (m) => m.name)
    const metadata = await Promise.all(
      models.map((model) => fetchOllamaMetadata(baseUrl, provider, model.name, signal))
    )
    return models.map((model, index) =>
      toModel(model.name, provider, {
        owned_by: 'ollama',
        ...((metadata[index].capabilities.length > 0 || model.capabilities?.includes('thinking')) && {
          providerCapabilities: Array.from(
            new Set([
              ...metadata[index].capabilities,
              ...(model.capabilities?.includes('thinking') ? (['reasoning'] as const) : [])
            ])
          )
        })
      })
    )
  }
}

const geminiFetcher: ModelFetcher = {
  match: (p) => isGeminiProvider(p),
  fetch: async (provider, signal) => {
    let baseUrl = withoutTrailingSlash(provider.apiHost)
    baseUrl = baseUrl.replace(/\/v1(beta)?$/, '')
    const searchParams = new URLSearchParams({ key: getApiKey(provider) })
    const response = await getFromApi({
      url: `${baseUrl}/v1beta/models?${searchParams.toString()}`,
      headers: { ...defaultAppHeaders(), ...provider.extra_headers },
      responseSchema: GeminiModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.models, (m) => m.name).map((m) => {
      const id = m.name.startsWith('models/') ? m.name.slice(7) : m.name
      return toModel(id, provider, {
        name: m.displayName || id,
        description: m.description,
        contextWindow: m.inputTokenLimit
      })
    })
  }
}

const anthropicFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.anthropic,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(provider.apiHost)
    const apiKey = getApiKey(provider)
    const headers = {
      ...defaultAppHeaders(),
      ...(apiKey ? { 'x-api-key': apiKey } : {}),
      'anthropic-version': '2023-06-01',
      ...provider.extra_headers
    }
    const models: z.infer<typeof AnthropicModelsResponseSchema>['data'] = []
    let afterId: string | undefined
    const seenCursors = new Set<string>()

    do {
      const searchParams = new URLSearchParams({ limit: '1000' })
      if (afterId) searchParams.set('after_id', afterId)
      const response = await getFromApi({
        url: `${baseUrl}/models?${searchParams.toString()}`,
        headers,
        responseSchema: AnthropicModelsResponseSchema,
        abortSignal: signal
      })
      models.push(...response.data)
      const nextAfterId = response.has_more && response.last_id ? response.last_id : undefined
      if (nextAfterId && seenCursors.has(nextAfterId)) {
        logger.warn('Stopping Anthropic model pagination due to repeated cursor', {
          providerId: provider.id,
          cursor: nextAfterId
        })
        break
      }
      if (nextAfterId) seenCursors.add(nextAfterId)
      afterId = nextAfterId
    } while (afterId)

    return dedup(models, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.display_name || m.id,
        owned_by: 'anthropic'
      })
    )
  }
}

const vertexFetcher: ModelFetcher = {
  match: (p) => isVertexProvider(p),
  fetch: async (provider, signal) => {
    const request = await createVertexModelListRequest(provider)

    if (!request) {
      return []
    }

    const publisherModelGroups = await Promise.all(
      DEFAULT_VERTEX_MODEL_PUBLISHERS.map(async (publisher) => {
        try {
          const publisherModels: z.infer<typeof VertexPublisherModelsResponseSchema>['publisherModels'] = []
          let pageToken: string | undefined
          const seenTokens = new Set<string>()

          do {
            const searchParams = new URLSearchParams({
              pageSize: '100',
              listAllVersions: 'true'
            })

            if (pageToken) {
              searchParams.set('pageToken', pageToken)
            }

            const response = await getFromApi({
              url: `${request.baseUrl}/v1beta1/publishers/${publisher}/models?${searchParams.toString()}`,
              headers: request.headers,
              responseSchema: VertexPublisherModelsResponseSchema,
              abortSignal: signal
            })

            publisherModels.push(...response.publisherModels)
            const nextToken = response.nextPageToken
            if (nextToken && seenTokens.has(nextToken)) {
              logger.warn('Stopping Vertex model pagination due to repeated cursor', {
                providerId: provider.id,
                publisher,
                cursor: nextToken
              })
              break
            }
            if (nextToken) seenTokens.add(nextToken)
            pageToken = nextToken
          } while (pageToken)

          return publisherModels
        } catch (error) {
          logger.warn('Skipping Vertex publisher model listing after request failure', {
            providerId: provider.id,
            publisher,
            error: error instanceof Error ? error.message : String(error)
          })
          return []
        }
      })
    )

    const publisherModels = publisherModelGroups.flat()

    const listedModels = dedup(publisherModels, (model) => model.name).map((model) => {
      const id = getVertexModelId(model.name)
      const ownedBy = getVertexModelPublisher(model.name)

      return toModel(id, provider, {
        name: pickPreferredString([model.displayName, id]) || id,
        description: model.description,
        owned_by: ownedBy
      })
    })

    const filteredModels = listedModels.filter((model) => isSupportedVertexPublisherModel(model.id))

    if (filteredModels.length !== listedModels.length) {
      logger.info('Filtered unsupported Vertex publisher models from model list', {
        providerId: provider.id,
        filteredCount: listedModels.length - filteredModels.length,
        returnedCount: filteredModels.length
      })
    }

    return filteredModels
  }
}

const githubFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.github,
  fetch: async (provider, signal) => {
    const [catalogResponse, v1Response] = await Promise.all([
      getFromApi({
        url: 'https://models.github.ai/catalog/models',
        headers: defaultHeaders(provider),
        responseSchema: GitHubModelsResponseSchema,
        abortSignal: signal
      }),
      getFromApi({
        url: 'https://models.github.ai/v1/models',
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }).catch(() => ({ data: [] as { id: string; owned_by?: string }[] }))
    ])
    const catalogModels = catalogResponse.map((m) =>
      toModel(m.id, provider, {
        name: m.name || m.id,
        description: pickPreferredString([m.summary, m.description]),
        owned_by: m.publisher
      })
    )
    const v1Models = v1Response.data.map((m) => toModel(m.id, provider, { owned_by: m.owned_by }))
    return dedup([...catalogModels, ...v1Models], (m) => m.id)
  }
}

const copilotFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.copilot,
  fetch: async (provider, signal) => {
    const headers = {
      ...COPILOT_DEFAULT_HEADERS,
      ...store.getState().copilot.defaultHeaders,
      ...provider.extra_headers
    }
    const { token } = await window.api.copilot.getToken(headers)
    const response = await getFromApi({
      url: `${withoutTrailingSlash(provider.apiHost)}/models`,
      headers: {
        ...headers,
        Authorization: `Bearer ${token}`
      },
      responseSchema: OpenAIModelsResponseSchema,
      abortSignal: signal
    })

    const filtered = response.data.filter((m) => {
      const modelId = m.id.toLowerCase()
      const policyState = (m as { policy?: { state?: string } }).policy?.state
      return (
        policyState !== 'disabled' &&
        !/^accounts\/[^/]+\/routers\//.test(modelId) &&
        !/^(tts|whisper|speech)/.test(modelId.split('/').pop() || '')
      )
    })

    return dedup(filtered, (m) => m.id).map((m) => toModel(m.id, provider, { owned_by: m.owned_by }))
  }
}

const ovmsFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.ovms,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(withoutTrailingSlash(provider.apiHost).replace(/\/v1$/, ''), true, 'v1')
    const response = await getFromApi({
      url: `${baseUrl}/config`,
      headers: defaultHeaders(provider),
      responseSchema: OVMSConfigResponseSchema,
      abortSignal: signal
    })
    const entries = Object.entries(response).filter(([, info]) =>
      info?.model_version_status?.some((v) => v?.state === 'AVAILABLE')
    )
    return dedup(entries, ([name]) => name).map(([name]) => toModel(name, provider, { owned_by: 'ovms' }))
  }
}

const togetherFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.together,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(provider.apiHost)
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: defaultHeaders(provider),
      responseSchema: TogetherModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.display_name || m.id,
        description: m.description,
        owned_by: m.organization,
        contextWindow: m.context_length
      })
    )
  }
}

const newApiFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds['new-api'] || p.type === 'new-api' || p.id === SystemProviderIds.cherryin,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(provider.apiHost)
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: defaultHeaders(provider),
      responseSchema: NewApiModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.data, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        owned_by: m.owned_by,
        supported_endpoint_types: m.supported_endpoint_types as EndpointType[] | undefined
      })
    )
  }
}

const openRouterFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.openrouter,
  fetch: async (provider, signal) => {
    const [modelsResponse, embedModelsResponse] = await Promise.all([
      getFromApi({
        url: 'https://openrouter.ai/api/v1/models',
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }),
      getFromApi({
        url: 'https://openrouter.ai/api/v1/embeddings/models',
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }).catch(() => ({ data: [] }))
    ])
    const all = [...modelsResponse.data, ...embedModelsResponse.data]
    return dedup(all, (m) => m.id).map((m) =>
      toModel(m.id, provider, { owned_by: m.owned_by, contextWindow: parseContextWindow(m.context_length) })
    )
  }
}

const ppioFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.ppio,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(provider.apiHost)
    const [chat, embed, reranker] = await Promise.all([
      getFromApi({
        url: `${baseUrl}/models`,
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }),
      getFromApi({
        url: `${baseUrl}/models?model_type=embedding`,
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }).catch(() => ({ data: [] })),
      getFromApi({
        url: `${baseUrl}/models?model_type=reranker`,
        headers: defaultHeaders(provider),
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal
      }).catch(() => ({ data: [] }))
    ])
    const all = [...chat.data, ...embed.data, ...reranker.data]
    return dedup(all, (m) => m.id).map((m) =>
      toModel(m.id, provider, { owned_by: m.owned_by, contextWindow: parseContextWindow(m.context_length) })
    )
  }
}

const aiHubMixFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.aihubmix,
  fetch: async (provider, signal) => {
    const response = await getFromApi({
      url: `${withoutTrailingSlash(provider.apiHost).replace(/\/v1$/, '')}/api/v1/models`,
      headers: defaultHeaders(provider),
      responseSchema: AIHubMixModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.data, (m) => m.model_id).map((m) =>
      toModel(m.model_id, provider, {
        name: m.model_name || m.model_id,
        description: m.desc,
        contextWindow: m.context_length || undefined
      })
    )
  }
}

const gatewayFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.gateway,
  fetch: async (provider, signal) => {
    const response = await getFromApi({
      url: `https://ai-gateway.vercel.sh/v3/ai/config`,
      headers: {
        ...defaultHeaders(provider),
        'ai-gateway-protocol-version': '0.0.1'
      },
      responseSchema: VercelGatewayModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.models, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.name || m.id,
        description: m.description,
        owned_by: m.specification?.provider
      })
    )
  }
}

function getCloudflareTokenPricing(pricing: Record<string, number> | null | undefined): Model['pricing'] | undefined {
  if (!pricing) return undefined

  const entries = Object.entries(pricing)
  const input = entries.find(([key]) => key.toLowerCase().startsWith('input tokens'))?.[1]
  const output = entries.find(([key]) => key.toLowerCase().startsWith('output tokens'))?.[1]
  if (typeof input !== 'number' || typeof output !== 'number') return undefined

  return {
    input_per_million_tokens: input,
    output_per_million_tokens: output,
    currencySymbol: '$'
  }
}

function isCloudflareNonChatModelId(modelId: string): boolean {
  return isCloudflareDecisionModelId(modelId) || isCloudflareExtractionModelId(modelId)
}

function isCloudflareOpenAIResponsesModelId(modelId: string): boolean {
  const normalized = modelId.toLowerCase()
  return (
    normalized.startsWith('openai/gpt') || normalized.startsWith('openai/chatgpt') || /^openai\/o\d/.test(normalized)
  )
}

type CloudflareWorkersModel = z.infer<typeof CloudflareWorkersModelSchema>
type CloudflareMarketplaceModality = NonNullable<CloudflareWorkersModel['input_modalities']>[number]

function getCloudflareMarketplaceTokenPricing(model: CloudflareWorkersModel): Model['pricing'] | undefined {
  const costPerMillion = (modality: CloudflareMarketplaceModality, type: 'prompt' | 'completion') => {
    const price = modality.pricing?.find((entry) => entry.type === type && entry.unit === 'token')
    const cost = Number(price?.cost_usd)
    return Number.isFinite(cost) ? Number((cost * 1_000_000).toFixed(6)) : undefined
  }

  const inputModality = model.input_modalities?.find((modality) => modality.type === 'text')
  const outputModality = model.output_modalities?.find((modality) => modality.type === 'text')
  const input = inputModality ? costPerMillion(inputModality, 'prompt') : undefined
  const output = outputModality ? costPerMillion(outputModality, 'completion') : undefined
  if (input === undefined || output === undefined) return undefined

  return {
    input_per_million_tokens: input,
    output_per_million_tokens: output,
    currencySymbol: '$'
  }
}

function getCloudflareWorkersCapabilities(model: CloudflareWorkersModel): ModelType[] | undefined {
  const capabilities: ModelType[] = []
  if (model.input_modalities?.some((modality) => modality.type === 'image')) {
    capabilities.push('vision')
  }

  const supportedParameters =
    model.output_modalities?.find((modality) => modality.type === 'text')?.supported_parameters ?? {}
  if ('tools' in supportedParameters) {
    capabilities.push('function_calling')
  }
  if ('reasoning' in supportedParameters) {
    capabilities.push('reasoning')
  }

  return capabilities.length > 0 ? capabilities : undefined
}

async function fetchCloudflareCatalogModels(provider: Provider, signal?: AbortSignal): Promise<Model[]> {
  const catalogModels: z.infer<typeof CloudflareCatalogResponseSchema>['result'] = []
  let page = 1
  let totalCount = Number.POSITIVE_INFINITY

  while (catalogModels.length < totalCount && page <= 10) {
    const searchParams = new URLSearchParams({ per_page: '100', page: String(page) })
    const response = await getFromApi({
      url: `https://api.cloudflare.com/client/v4/ai/catalog/models?${searchParams.toString()}`,
      headers: defaultHeaders(provider),
      responseSchema: CloudflareCatalogResponseSchema,
      abortSignal: signal
    })

    catalogModels.push(...response.result)
    totalCount = response.result_info?.total_count ?? catalogModels.length
    if (response.result.length === 0) break
    page += 1
  }

  return dedup(
    catalogModels.filter((model) => {
      const requestFormats = model.request_formats ?? []
      const supportsChatCompletions = requestFormats.includes('chat-completions')
      const supportsNativeAnthropic =
        model.model_id.toLowerCase().startsWith('anthropic/claude') && requestFormats.includes('anthropic-messages')
      const supportsNativeOpenAI =
        isCloudflareOpenAIResponsesModelId(model.model_id) && requestFormats.includes('responses')
      return (
        model.modality === 'text-generation' &&
        (supportsChatCompletions || supportsNativeAnthropic || supportsNativeOpenAI) &&
        !isCloudflareNonChatModelId(model.model_id)
      )
    }),
    (model) => model.model_id
  ).map((model) =>
    toModel(model.model_id, provider, {
      name: model.name || model.model_id,
      description: model.description || undefined,
      owned_by: model.author,
      group: getCloudflareModelGroup(model.model_id),
      pricing: getCloudflareTokenPricing(model.pricing),
      contextWindow: model.context_length
    })
  )
}

async function fetchCloudflareWorkersModels(provider: Provider, signal?: AbortSignal): Promise<Model[]> {
  const accountId = parseCloudflareAccountId(provider.apiHost)
  if (!accountId) return []

  const aiBaseUrl = getCloudflareAiBaseUrl(provider.apiHost)
  const workersModels: z.infer<typeof CloudflareWorkersModelSchema>[] = []
  let page = 1
  let totalCount = Number.POSITIVE_INFINITY

  while (workersModels.length < totalCount && page <= 10) {
    const searchParams = new URLSearchParams({
      task: 'Text Generation',
      format: 'openrouter',
      per_page: '100',
      page: String(page)
    })
    const response = await getFromApi({
      url: `${aiBaseUrl}/models/search?${searchParams.toString()}`,
      headers: defaultHeaders(provider),
      responseSchema: CloudflareWorkersModelsResponseSchema,
      abortSignal: signal
    })

    const pageModels = response.data ?? response.result ?? []
    workersModels.push(...pageModels)
    totalCount = response.result_info?.total_count ?? workersModels.length
    if (pageModels.length === 0) break
    page += 1
  }

  const normalizedWorkersModels = workersModels.flatMap((model) => {
    const id = model.id || model.canonical_slug || (model.name?.startsWith('@cf/') ? model.name : undefined)
    if (!id || isCloudflareNonChatModelId(id)) return []
    if (model.task && model.task.toLowerCase() !== 'text generation') return []
    return [{ ...model, id }]
  })

  return dedup(normalizedWorkersModels, (model) => model.id).map((model) =>
    toModel(model.id, provider, {
      name: model.name && !model.name.startsWith('@cf/') ? model.name : model.id,
      description: model.description || undefined,
      owned_by: model.author || model.id.split('/')[1],
      group: getCloudflareModelGroup(model.id),
      pricing: getCloudflareMarketplaceTokenPricing(model),
      providerCapabilities: getCloudflareWorkersCapabilities(model),
      contextWindow: parseContextWindow(model.context_length)
    })
  )
}

const cloudflareFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.cloudflare,
  fetch: async (provider, signal) => {
    const [catalogResult, workersResult] = await Promise.allSettled([
      fetchCloudflareCatalogModels(provider, signal),
      fetchCloudflareWorkersModels(provider, signal)
    ])

    if (catalogResult.status === 'rejected') {
      throw catalogResult.reason
    }
    if (workersResult.status === 'rejected') {
      logger.warn('Failed to list Cloudflare Workers AI models; falling back to the public catalog', {
        providerId: provider.id,
        error: workersResult.reason instanceof Error ? workersResult.reason.message : String(workersResult.reason)
      })
    }

    const catalogModels = catalogResult.value
    const workersModels = workersResult.status === 'fulfilled' ? workersResult.value : []
    return dedup([...workersModels, ...catalogModels], (model) => model.id)
  }
}

const deepseekFetcher: ModelFetcher = {
  match: (p) => p.id === SystemProviderIds.deepseek,
  fetch: async (provider, signal) => {
    // AiProvider passes an adapted provider whose host already matches the
    // runtime endpoint; formatting it again would discard exact proxy overrides.
    const baseUrl = withoutTrailingSlash(provider.apiHost)
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: defaultHeaders(provider),
      responseSchema: DeepSeekModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.data, (m) => m.id).map((m) => {
      const providerCapabilities: ModelType[] = []
      if (m.input_modalities?.includes('image')) {
        providerCapabilities.push('vision')
      }
      if (m.effort?.supported_levels.length) {
        providerCapabilities.push('reasoning')
      }
      return toModel(m.id, provider, {
        name: m.name || m.id,
        owned_by: m.owned_by,
        contextWindow: parseContextWindow(m.context_window),
        ...(providerCapabilities.length > 0 ? { providerCapabilities } : {})
      })
    })
  }
}

/** Default fallback: OpenAI-compatible /models endpoint */
const openAICompatibleFetcher: ModelFetcher = {
  match: () => true,
  fetch: async (provider, signal) => {
    const baseUrl = formatApiHost(provider.apiHost)
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: defaultHeaders(provider),
      responseSchema: OpenAIModelsResponseSchema,
      abortSignal: signal
    })
    return dedup(response.data, (m) => m.id).map((m) =>
      toModel(m.id, provider, { owned_by: m.owned_by, contextWindow: parseContextWindow(m.context_length) })
    )
  }
}

// === Registry (order matters: first match wins) ===

const fetchers: ModelFetcher[] = [
  aiHubMixFetcher,
  ollamaFetcher,
  geminiFetcher,
  anthropicFetcher,
  vertexFetcher,
  githubFetcher,
  copilotFetcher,
  ovmsFetcher,
  togetherFetcher,
  newApiFetcher,
  openRouterFetcher,
  ppioFetcher,
  gatewayFetcher,
  cloudflareFetcher,
  deepseekFetcher,
  openAICompatibleFetcher // always-match fallback, must be last
]

// === Unsupported providers (skip before registry lookup) ===

const UNSUPPORTED_PROVIDERS = new Set<string>([SystemProviderIds['aws-bedrock']])

function isUnsupported(provider: Provider): boolean {
  return UNSUPPORTED_PROVIDERS.has(provider.id) || provider.type === 'vertex-anthropic'
}

// === Public API ===

export async function listModels(provider: Provider, abortSignal?: AbortSignal): Promise<Model[]> {
  try {
    if (isUnsupported(provider)) {
      logger.warn('Provider does not support model listing via listModels', { providerId: provider.id })
      return []
    }

    const fetcher = fetchers.find((f) => f.match(provider))!
    return await fetcher.fetch(provider, abortSignal)
  } catch (error) {
    logger.error('Error listing models:', error as Error, { providerId: provider.id })
    return []
  }
}
