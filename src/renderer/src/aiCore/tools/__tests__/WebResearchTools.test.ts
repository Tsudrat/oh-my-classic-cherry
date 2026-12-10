import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSearch, mockGetWebSearchProvider, mockIsWebSearchEnabled, mockCreateWebArtifactId } = vi.hoisted(() => ({
  mockSearch: vi.fn(),
  mockGetWebSearchProvider: vi.fn(),
  mockIsWebSearchEnabled: vi.fn(),
  mockCreateWebArtifactId: vi.fn()
}))

vi.mock('@renderer/services/WebSearchService', () => ({
  default: {
    getWebSearchProvider: mockGetWebSearchProvider,
    isWebSearchEnabled: mockIsWebSearchEnabled,
    search: mockSearch
  }
}))

vi.mock('@renderer/services/WebArtifactService', () => ({
  createWebArtifactId: mockCreateWebArtifactId
}))

import { createWebResearchTools, extractWebResearchCitationSources } from '../WebResearchTools'

describe('WebResearchTools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetWebSearchProvider.mockReturnValue({ id: 'tavily', name: 'Tavily' })
    mockIsWebSearchEnabled.mockReturnValue(true)
    mockCreateWebArtifactId.mockImplementation(async (_topicId: string, url: string) => `wa_${url.length}`)
  })

  it('returns compact search candidates with stable citation ids', async () => {
    mockSearch.mockResolvedValue({
      results: [
        {
          title: 'Result',
          url: 'https://example.com/result',
          content: 'x'.repeat(2000),
          displaySnippet: 'short snippet',
          evidence: 'e'.repeat(2000),
          score: 0.9
        }
      ]
    })

    const tools = createWebResearchTools('tavily', 'topic-1')
    const output = await (tools.web_search.execute as any)({ query: 'test query' })

    expect(mockCreateWebArtifactId).toHaveBeenCalledWith('topic-1', 'https://example.com/result')
    expect(output.results).toHaveLength(1)
    expect(output.results[0]).toMatchObject({
      citationId: 'wa_26',
      displaySnippet: 'short snippet',
      score: 0.9
    })
    expect(output.results[0].evidence.length).toBeLessThanOrEqual(801)
    expect(extractWebResearchCitationSources(output)).toEqual([
      expect.objectContaining({
        citationId: 'wa_26',
        url: 'https://example.com/result',
        displaySnippet: 'short snippet'
      })
    ])
  })

  it('extracts evidence from open and artifact-reading outputs', () => {
    expect(
      extractWebResearchCitationSources({
        artifactId: 'artifact-1',
        source: {
          citationId: 'wa_open',
          title: 'Opened page',
          url: 'https://example.com/page'
        },
        evidence: [{ text: 'first evidence', start: 0, end: 14 }]
      })
    ).toEqual([
      expect.objectContaining({
        citationId: 'wa_open',
        artifactId: 'artifact-1',
        evidence: 'first evidence'
      })
    ])

    expect(
      extractWebResearchCitationSources({
        artifactId: 'artifact-1',
        citationId: 'artifact-1',
        title: 'Opened page',
        url: 'https://example.com/page',
        evidence: [{ text: 'range evidence', start: 20, end: 34 }]
      })
    ).toEqual([
      expect.objectContaining({
        citationId: 'artifact-1',
        evidence: 'range evidence'
      })
    ])
  })
})
