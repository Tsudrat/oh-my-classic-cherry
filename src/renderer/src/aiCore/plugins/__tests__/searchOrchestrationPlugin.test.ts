import type { Assistant, Model } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetchGenerate, mockGetProviderByModel, mockCreateWebResearchTools } = vi.hoisted(() => ({
  mockFetchGenerate: vi.fn(),
  mockGetProviderByModel: vi.fn(),
  mockCreateWebResearchTools: vi.fn()
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn()
    })
  }
}))

vi.mock('@renderer/services/ApiService', () => ({
  fetchGenerate: mockFetchGenerate
}))

vi.mock('@renderer/services/AssistantService', () => ({
  getDefaultModel: vi.fn(),
  getProviderByModel: mockGetProviderByModel
}))

vi.mock('@renderer/store', () => ({
  default: {
    getState: vi.fn(() => ({}))
  }
}))

vi.mock('@renderer/store/memory', () => ({
  selectCurrentUserId: vi.fn(),
  selectGlobalMemoryEnabled: vi.fn(() => false),
  selectMemoryConfig: vi.fn()
}))

vi.mock('../../../services/MemoryProcessor', () => ({
  MemoryProcessor: class {}
}))

vi.mock('../../tools/KnowledgeSearchTool', () => ({
  knowledgeSearchTool: vi.fn(() => ({}))
}))

vi.mock('../../tools/MemorySearchTool', () => ({
  memorySearchTool: vi.fn()
}))

vi.mock('../../tools/WebResearchTools', () => ({
  createWebResearchTools: mockCreateWebResearchTools
}))

import { fetchGenerate } from '@renderer/services/ApiService'

import { searchOrchestrationPlugin } from '../searchOrchestrationPlugin'

const model = { id: 'test-model', provider: 'provider', name: 'Test Model', group: 'test' } as Model

function createContext(messages: Array<{ role: string; content: string }>) {
  return {
    requestId: 'request-id',
    originalParams: { messages }
  } as never
}

describe('searchOrchestrationPlugin', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchGenerate.mockResolvedValue('')
    mockGetProviderByModel.mockReturnValue({ id: 'provider', apiKey: 'test-key' })
    mockCreateWebResearchTools.mockReturnValue({ web_search: { description: 'mock search tool' } })
  })

  it('adds iterative web research tools directly without running web intent analysis', async () => {
    const assistant = {
      id: 'assistant',
      name: 'Test Assistant',
      prompt: '',
      topics: [],
      type: 'assistant',
      model,
      webSearchProviderId: 'tavily'
    } as Assistant
    const plugin = searchOrchestrationPlugin(assistant, 'topic-id')

    await plugin.onRequestStart?.(
      createContext([
        { role: 'assistant', content: 'previous answer' },
        { role: 'user', content: 'current question' }
      ])
    )

    expect(fetchGenerate).not.toHaveBeenCalled()

    const params = { messages: [], tools: {} } as never
    const result = await plugin.transformParams?.(params, { requestId: 'request-id' } as never)

    expect(mockCreateWebResearchTools).toHaveBeenCalledWith('tavily', 'topic-id')
    expect(result).toMatchObject({ tools: { web_search: { description: 'mock search tool' } } })
  })

  it('keeps knowledge intent analysis when knowledge recognition is enabled', async () => {
    const assistant = {
      id: 'assistant',
      name: 'Test Assistant',
      prompt: '',
      topics: [],
      type: 'assistant',
      model,
      knowledgeRecognition: 'on',
      knowledge_bases: [{ id: 'knowledge-base' }]
    } as unknown as Assistant
    const plugin = searchOrchestrationPlugin(assistant, 'topic-id')

    await plugin.onRequestStart?.(
      createContext([
        { role: 'assistant', content: 'previous answer' },
        { role: 'user', content: 'current question' }
      ])
    )

    expect(fetchGenerate).toHaveBeenCalledOnce()
    expect(mockFetchGenerate.mock.calls[0][0].content).toContain('current question')
  })
})
