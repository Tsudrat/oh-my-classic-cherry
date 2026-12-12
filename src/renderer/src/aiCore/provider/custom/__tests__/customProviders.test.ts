import { describe, expect, it } from 'vitest'

import { createAihubmix } from '../aihubmix-provider'
import { createDashScope } from '../dashscope-provider'
import { createGitHubCopilotOpenAICompatible } from '../github-copilot-provider'
import { createNewApi } from '../newapi-provider'

describe('custom provider construction', () => {
  it('constructs v4 language models for first-party custom providers', () => {
    const providers = [
      createDashScope({ apiKey: 'test' }),
      createNewApi({ apiKey: 'test', baseURL: 'https://example.com/v1' }),
      createAihubmix({ apiKey: 'test' }),
      createGitHubCopilotOpenAICompatible({ apiKey: 'test' })
    ]

    for (const provider of providers) {
      expect(provider.specificationVersion).toBe('v4')
      expect(provider.languageModel('test-model').specificationVersion).toBe('v4')
    }
  })

  it('routes GitHub Copilot GPT-5 models to responses and other models to chat', () => {
    const provider = createGitHubCopilotOpenAICompatible({ apiKey: 'test' })

    expect(provider.languageModel('gpt-5.1').provider).toBe('githubcopilot.responses')
    expect(provider.languageModel('claude-sonnet-4').provider).toBe('githubcopilot.chat')
  })
})
