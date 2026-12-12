import { OpenAIResponsesLanguageModel } from '@ai-sdk/openai/internal'
import { OpenAICompatibleChatLanguageModel } from '@ai-sdk/openai-compatible'
import type { EmbeddingModelV4, ImageModelV4, LanguageModelV4, ProviderV4 } from '@ai-sdk/provider'
import { NoSuchModelError } from '@ai-sdk/provider'
import type { FetchFunction } from '@ai-sdk/provider-utils'
import { withoutTrailingSlash, withUserAgentSuffix } from '@ai-sdk/provider-utils'

export type GitHubCopilotModelId = string

export interface GitHubCopilotProviderSettings {
  apiKey?: string
  baseURL?: string
  name?: string
  headers?: Record<string, string>
  fetch?: FetchFunction
}

export interface GitHubCopilotProvider extends ProviderV4 {
  (modelId: GitHubCopilotModelId): LanguageModelV4
  chatModel(modelId: GitHubCopilotModelId): LanguageModelV4
  languageModel(modelId: GitHubCopilotModelId): LanguageModelV4
}

function noSuchModel(modelId: string, modelType: 'embeddingModel' | 'imageModel'): never {
  throw new NoSuchModelError({ modelId, modelType })
}

export function createGitHubCopilotOpenAICompatible(
  options: GitHubCopilotProviderSettings = {}
): GitHubCopilotProvider {
  const baseURL = withoutTrailingSlash(options.baseURL ?? 'https://api.githubcopilot.com')
  if (!baseURL) {
    throw new Error('baseURL is required')
  }

  const providerName = options.name ?? 'githubcopilot'
  const defaultHeaders = {
    ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    ...options.headers
  }
  const headers = () => withUserAgentSuffix(defaultHeaders, 'opeoginni/github-copilot-openai-compatible/0.1.0')
  const url = ({ path }: { path: string }) => `${baseURL}${path}`

  const createChatModel = (modelId: GitHubCopilotModelId): LanguageModelV4 => {
    if (modelId.startsWith('gpt-5')) {
      return new OpenAIResponsesLanguageModel(modelId, {
        provider: `${providerName}.responses`,
        headers,
        url,
        fetch: options.fetch
      })
    }

    return new OpenAICompatibleChatLanguageModel(modelId, {
      provider: `${providerName}.chat`,
      headers,
      url,
      fetch: options.fetch
    })
  }

  const provider = (modelId: GitHubCopilotModelId) => createChatModel(modelId)
  provider.specificationVersion = 'v4' as const
  provider.languageModel = createChatModel
  provider.chatModel = createChatModel
  provider.embeddingModel = (modelId: string): EmbeddingModelV4 => noSuchModel(modelId, 'embeddingModel')
  provider.imageModel = (modelId: string): ImageModelV4 => noSuchModel(modelId, 'imageModel')

  return provider
}
