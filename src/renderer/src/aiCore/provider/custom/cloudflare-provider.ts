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

/**
 * Cloudflare AI Gateway provider.
 *
 * Other catalog ids run through Cloudflare's chat-completions compatibility
 * layer. Claude and Gemini are first routed in their native message formats
 * through the provider-native gateway path so their reasoning blocks survive;
 * the catalog id remains as a pre-output fallback for accounts whose token
 * cannot use that path.
 */
export function createCloudflare(options: CloudflareProviderSettings = {}): CloudflareProvider {
  const cloudflare = createAI({
    accountId: options.accountId ?? '',
    apiToken: options.apiToken ?? '',
    id: options.gatewayId
  })

  const anthropic = createAnthropic({ apiKey: CLOUDFLARE_VENDOR_PLACEHOLDER_KEY })
  const google = createGoogleGenerativeAI({ apiKey: CLOUDFLARE_VENDOR_PLACEHOLDER_KEY })

  const modelOptions = options.headers ? { headers: options.headers } : undefined

  const createCatalogModel = (modelId: string): LanguageModelV4 =>
    cloudflare(asCloudflareLanguageModelId(modelId), modelOptions)

  const createChatModel = (modelId: string): LanguageModelV4 => {
    if (isCloudflareAnthropicModelId(modelId)) {
      return cloudflare(anthropic(toCloudflareAnthropicNativeModelId(modelId)), {
        ...modelOptions,
        fallback: [asCloudflareLanguageModelId(modelId)]
      })
    }

    if (isCloudflareGeminiModelId(modelId)) {
      return cloudflare(google(toCloudflareGeminiNativeModelId(modelId)), {
        ...modelOptions,
        fallback: [asCloudflareLanguageModelId(modelId)]
      })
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
