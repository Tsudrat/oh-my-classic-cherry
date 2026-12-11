import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockSearch,
  mockGetWebSearchProvider,
  mockIsWebSearchEnabled,
  mockCreateWebArtifactId,
  mockFetchAndSaveWebArtifact,
  mockSelectArtifactEvidence,
  mockGetWebArtifact,
  mockReadArtifactRange,
  mockFindInArtifact
} = vi.hoisted(() => ({
  mockSearch: vi.fn(),
  mockGetWebSearchProvider: vi.fn(),
  mockIsWebSearchEnabled: vi.fn(),
  mockCreateWebArtifactId: vi.fn(),
  mockFetchAndSaveWebArtifact: vi.fn(),
  mockSelectArtifactEvidence: vi.fn(),
  mockGetWebArtifact: vi.fn(),
  mockReadArtifactRange: vi.fn(),
  mockFindInArtifact: vi.fn()
}))

vi.mock('@renderer/services/WebSearchService', () => ({
  default: {
    getWebSearchProvider: mockGetWebSearchProvider,
    isWebSearchEnabled: mockIsWebSearchEnabled,
    search: mockSearch
  }
}))

vi.mock('@renderer/services/WebArtifactService', () => ({
  createWebArtifactId: mockCreateWebArtifactId,
  fetchAndSaveWebArtifact: mockFetchAndSaveWebArtifact,
  selectArtifactEvidence: mockSelectArtifactEvidence,
  getWebArtifact: mockGetWebArtifact,
  readArtifactRange: mockReadArtifactRange,
  findInArtifact: mockFindInArtifact
}))

import { createWebResearchTools, extractWebResearchCitationSources } from '../WebResearchTools'

describe('WebResearchTools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetWebSearchProvider.mockReturnValue({ id: 'tavily', name: 'Tavily' })
    mockIsWebSearchEnabled.mockReturnValue(true)
    mockCreateWebArtifactId.mockImplementation(async (_topicId: string, url: string) => `wa_${url.length}`)
    mockSelectArtifactEvidence.mockReturnValue([{ text: 'selected evidence', start: 0, end: 17 }])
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

  it('passes representation override and preserves markdown representation metadata', async () => {
    mockFetchAndSaveWebArtifact.mockResolvedValue({
      id: 'artifact-1',
      topicId: 'topic-1',
      requestedUrl: 'https://example.com/docs/page.html',
      pageUrl: 'https://example.com/docs/page.html',
      contentUrl: 'https://example.com/docs/page.md',
      title: 'Page',
      content: '# Page',
      contentFormat: 'markdown',
      contentHash: 'hash',
      fetchedAt: 1,
      createdAt: 1,
      updatedAt: 1,
      discovery: 'md-variant',
      representationMode: 'original',
      agentResources: [{ type: 'llms-index', url: 'https://example.com/docs/llms.txt', source: 'probe' }],
      kind: 'page'
    })

    const tools = createWebResearchTools('tavily', 'topic-1')
    const output = await (tools.web_open.execute as any)({
      url: 'https://example.com/docs/page.html',
      question: 'what does this page say?',
      representation: 'original'
    })

    expect(mockFetchAndSaveWebArtifact).toHaveBeenCalledWith(
      'topic-1',
      'https://example.com/docs/page.html',
      'original'
    )
    expect(output.citationId).toBe('artifact-1')
    expect(output.source).toMatchObject({
      citationId: 'artifact-1',
      url: 'https://example.com/docs/page.html',
      contentUrl: 'https://example.com/docs/page.md',
      discovery: 'md-variant'
    })
    expect(output.source.citationIds).toEqual(expect.arrayContaining(['artifact-1', 'wa_34']))
    expect(extractWebResearchCitationSources(output)).toEqual([
      expect.objectContaining({
        url: 'https://example.com/docs/page.html',
        contentUrl: 'https://example.com/docs/page.md',
        discovery: 'md-variant',
        agentResources: [{ type: 'llms-index', url: 'https://example.com/docs/llms.txt', source: 'probe' }]
      })
    ])
  })

  it('selects relevant links when opening a llms.txt index artifact', async () => {
    mockFetchAndSaveWebArtifact.mockResolvedValue({
      id: 'artifact-llms',
      topicId: 'topic-1',
      requestedUrl: 'https://example.com/docs/llms.txt',
      pageUrl: 'https://example.com/docs/llms.txt',
      contentUrl: 'https://example.com/docs/llms.txt',
      title: 'llms.txt',
      content:
        '# Docs\n\n## Guide\n- [Install](install.md): setup commands\n- [Reference](reference.md): API reference\n',
      contentFormat: 'markdown',
      contentHash: 'hash',
      fetchedAt: 1,
      createdAt: 1,
      updatedAt: 1,
      discovery: 'direct-markdown',
      representationMode: 'auto',
      kind: 'llms-index'
    })

    const tools = createWebResearchTools('tavily', 'topic-1')
    const output = await (tools.web_open.execute as any)({
      url: 'https://example.com/docs/llms.txt',
      question: 'how do I install it?'
    })

    expect(output.kind).toBe('llms-index')
    expect(output.indexEntries.length).toBeGreaterThan(0)
    expect(output.indexEntries[0]).toMatchObject({
      title: 'Install',
      url: 'https://example.com/docs/install.md'
    })

    const modelOutput = (tools.web_open.toModelOutput as any)({ output })
    expect(modelOutput.value[0].text).toContain('Relevant links:')
    expect(modelOutput.value[0].text).toContain('- [Install](https://example.com/docs/install.md)')
  })

  it('returns navigation metadata for artifact ranges', async () => {
    mockGetWebArtifact.mockResolvedValue({
      id: 'artifact-1',
      title: 'Page',
      pageUrl: 'https://example.com/page',
      requestedUrl: 'https://example.com/page',
      content: 'x'.repeat(1000)
    })
    mockReadArtifactRange.mockReturnValue({ text: 'excerpt', start: 100, end: 300, score: 0 })

    const tools = createWebResearchTools('tavily', 'topic-1')
    const output = await (tools.web_read_more.execute as any)({ artifactId: 'artifact-1', start: 100, length: 200 })

    expect(output).toMatchObject({
      citationId: 'artifact-1',
      start: 100,
      end: 300,
      nextStart: 300,
      hasMore: true,
      contentLength: 1000
    })

    const modelOutput = (tools.web_read_more.toModelOutput as any)({ output })
    expect(modelOutput.value[0].text).toContain('100-300 of 1000 chars')
    expect(modelOutput.value[0].text).toContain('start=300')
  })

  it('reports exact find counts and truncation separately from fallback passages', async () => {
    mockGetWebArtifact.mockResolvedValue({
      id: 'artifact-1',
      title: 'Page',
      pageUrl: 'https://example.com/page',
      requestedUrl: 'https://example.com/page',
      content: 'alpha one alpha two alpha three'
    })
    mockFindInArtifact.mockReturnValue([
      { text: 'alpha one', start: 0, end: 9, score: 1 },
      { text: 'alpha two', start: 10, end: 19, score: 1 }
    ])

    const tools = createWebResearchTools('tavily', 'topic-1')
    const output = await (tools.web_find_in_page.execute as any)({ artifactId: 'artifact-1', query: 'alpha' })

    expect(output).toMatchObject({
      exactMatchCount: 3,
      shownEvidenceCount: 2,
      matchesTruncated: true,
      usedRelevantPassages: false
    })

    const modelOutput = (tools.web_find_in_page.toModelOutput as any)({ output })
    expect(modelOutput.value[0].text).toContain('Found 3 matches')
    expect(modelOutput.value[0].text).toContain('showing 2')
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
