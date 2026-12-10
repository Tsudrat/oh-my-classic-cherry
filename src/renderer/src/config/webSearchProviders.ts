import type { WebSearchProvider, WebSearchProviderId } from '@renderer/types'

export const SUPPORTED_WEB_SEARCH_PROVIDER_IDS = new Set<WebSearchProviderId>([
  'zhipu',
  'tavily',
  'exa',
  'deepseek',
  'jina'
])

type WebSearchProviderConfig = {
  websites: {
    official: string
    apiKey?: string
  }
}

export const WEB_SEARCH_PROVIDER_CONFIG: Record<WebSearchProviderId, WebSearchProviderConfig> = {
  zhipu: {
    websites: {
      official: 'https://docs.bigmodel.cn/cn/guide/tools/web-search',
      apiKey: 'https://zhipuaishengchan.datasink.sensorsdata.cn/t/yv'
    }
  },
  tavily: {
    websites: {
      official: 'https://tavily.com',
      apiKey: 'https://app.tavily.com/home'
    }
  },
  searxng: {
    websites: {
      official: 'https://docs.searxng.org'
    }
  },
  exa: {
    websites: {
      official: 'https://exa.ai',
      apiKey: 'https://dashboard.exa.ai/api-keys'
    }
  },
  'exa-mcp': {
    websites: {
      official: 'https://exa.ai'
    }
  },
  bocha: {
    websites: {
      official: 'https://bochaai.com',
      apiKey: 'https://open.bochaai.com/overview'
    }
  },
  'local-google': {
    websites: {
      official: 'https://www.google.com'
    }
  },
  'local-bing': {
    websites: {
      official: 'https://www.bing.com'
    }
  },
  'local-baidu': {
    websites: {
      official: 'https://www.baidu.com'
    }
  },
  querit: {
    websites: {
      official: 'https://querit.ai',
      apiKey: 'https://www.querit.ai/en/dashboard/api-keys'
    }
  },
  deepseek: {
    websites: {
      official: 'https://api-docs.deepseek.com/guides/search',
      apiKey: 'https://platform.deepseek.com/api_keys'
    }
  },
  jina: {
    websites: {
      official: 'https://jina.ai/reader',
      apiKey: 'https://jina.ai/api-dashboard/key-manager'
    }
  }
}

export const WEB_SEARCH_PROVIDERS: WebSearchProvider[] = [
  {
    id: 'zhipu',
    name: 'Zhipu',
    apiHost: 'https://open.bigmodel.cn/api/paas/v4/web_search',
    apiKey: ''
  },
  {
    id: 'tavily',
    name: 'Tavily',
    apiHost: 'https://api.tavily.com',
    apiKey: ''
  },
  {
    id: 'exa',
    name: 'Exa',
    apiHost: 'https://api.exa.ai',
    apiKey: ''
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    apiHost: 'https://api.deepseek.com/v1/tools/search',
    apiKey: ''
  },
  {
    id: 'jina',
    name: 'Jina',
    apiHost: 'https://s.jina.ai',
    apiKey: ''
  }
] as const
