import type { WebSearchProvider } from '@renderer/types'

import type BaseWebSearchProvider from './BaseWebSearchProvider'
import DeepSeekProvider from './DeepSeekProvider'
import ExaProvider from './ExaProvider'
import JinaProvider from './JinaProvider'
import TavilyProvider from './TavilyProvider'
import ZhipuProvider from './ZhipuProvider'

const SUPPORTED_PROVIDER_IDS = new Set(['zhipu', 'tavily', 'exa', 'deepseek', 'jina'])

export default class WebSearchProviderFactory {
  static create(provider: WebSearchProvider): BaseWebSearchProvider {
    if (!SUPPORTED_PROVIDER_IDS.has(provider.id)) {
      throw new Error(
        `Web search provider "${provider.id}" is no longer supported. Choose Tavily, Exa, DeepSeek, Jina, or Zhipu instead.`
      )
    }

    switch (provider.id) {
      case 'zhipu':
        return new ZhipuProvider(provider)
      case 'tavily':
        return new TavilyProvider(provider)
      case 'exa':
        return new ExaProvider(provider)
      case 'deepseek':
        return new DeepSeekProvider(provider)
      case 'jina':
        return new JinaProvider(provider)
      default:
        throw new Error(`Web search provider "${provider.id}" is not supported`)
    }
  }
}
