import WebSearchService from '@renderer/services/WebSearchService'
import type { WebArtifact } from '@renderer/types/webArtifact'
import { formatLlmsIndexEntry, selectLlmsIndexEntries } from '@renderer/utils/llmsIndex'
import type { WebAgentResource } from '@shared/webContent'
import { type InferToolInput, type InferToolOutput, tool } from 'ai'
import * as z from 'zod'

import {
  WEB_FIND_IN_PAGE_TOOL_NAME,
  WEB_OPEN_TOOL_NAME,
  WEB_READ_MORE_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME
} from './webResearchToolNames'

const SEARCH_RESULT_EVIDENCE_MAX_CHARS = 800
const SEARCH_TOTAL_EVIDENCE_MAX_CHARS = 3600
const SEARCH_DISPLAY_SNIPPET_MAX_CHARS = 220
const SEARCH_MAX_RETURNED_RESULTS = 10

function clip(text: string | undefined, maxChars: number): string {
  if (!text) return ''
  return text.length <= maxChars ? text : `${text.slice(0, maxChars).trimEnd()}…`
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function artifactSource(artifact: WebArtifact, citationId: string, evidenceText = '', citationAliases: string[] = []) {
  return {
    citationId,
    citationIds: Array.from(new Set([citationId, artifact.id, ...citationAliases])),
    artifactId: artifact.id,
    title: artifact.title,
    url: artifact.pageUrl,
    contentUrl: artifact.contentUrl,
    requestedUrl: artifact.requestedUrl,
    hostname: hostname(artifact.pageUrl),
    discovery: artifact.discovery,
    agentResources: artifact.agentResources,
    displaySnippet: clip(evidenceText, SEARCH_DISPLAY_SNIPPET_MAX_CHARS),
    evidence: clip(evidenceText, SEARCH_RESULT_EVIDENCE_MAX_CHARS)
  }
}

function asModelText(text: string) {
  return {
    type: 'content' as const,
    value: [{ type: 'text' as const, text }]
  }
}

function formatEvidence(evidence: Array<{ text: string; start: number; end: number }>): string {
  return evidence
    .map((item) => `<evidence start="${item.start}" end="${item.end}">\n${item.text}\n</evidence>`)
    .join('\n\n')
}

function citationInstruction(citationId: string): string {
  return `Citation: [cite:${citationId}].`
}

function representationNote(output: {
  discovery: string
  representationMode?: string
  source: { url: string; contentUrl?: string }
}): string {
  const contentUrl = output.source.contentUrl
  if (contentUrl && contentUrl !== output.source.url) {
    const label =
      output.discovery === 'md-variant'
        ? 'official Markdown variant'
        : output.discovery === 'alternate-markdown'
          ? 'official Markdown alternate'
          : 'agent-friendly Markdown representation'
    return `\nRepresentation: ${label} at ${contentUrl}. Citations still point to the original page.`
  }

  if (output.representationMode === 'original') {
    return '\nRepresentation: original HTML extraction.'
  }
  if (output.discovery === 'content-negotiation') {
    return '\nRepresentation: official Markdown served at the original URL.'
  }
  if (output.discovery === 'direct-markdown') {
    return '\nRepresentation: Markdown.'
  }
  if (output.discovery === 'html-readability') {
    return '\nRepresentation: HTML extraction.'
  }
  if (output.discovery === 'plain-text') {
    return '\nRepresentation: plain text.'
  }
  if (output.discovery === 'jina-reader') {
    return '\nRepresentation: Jina Reader extraction.'
  }
  return ''
}

function agentResourcesNote(resources: Array<{ type: string; url: string }> | undefined): string {
  if (!resources?.length) return ''

  const lines: string[] = []
  const index = resources.find((resource) => resource.type === 'llms-index')
  const full = resources.find((resource) => resource.type === 'llms-full')
  if (index) {
    lines.push(`Agent resources: llms.txt site index: ${index.url}.`)
  }
  if (full) {
    lines.push(`Agent resources: llms-full.txt bulk export: ${full.url} (potentially large).`)
  }

  return lines.length ? `\n${lines.join('\n')}` : ''
}

type WebResearchSearchResult = {
  citationId: string
  title: string
  url: string
  hostname: string
  displaySnippet: string
  evidence: string
  score?: number | string
  publishedAt?: string
}

type ArtifactEvidence = { text: string; start: number; end: number }

type WebSearchOutput = {
  query: string
  providerId: string
  results: WebResearchSearchResult[]
  omittedResultCount: number
}

type WebOpenOutput = {
  citationId: string
  artifactId: string
  question: string
  source: ReturnType<typeof artifactSource>
  evidence: ArtifactEvidence[]
  contentLength: number
  discovery: WebArtifact['discovery']
  representationMode: WebArtifact['representationMode']
  agentResources: WebArtifact['agentResources']
  kind: WebArtifact['kind']
  indexEntries: ReturnType<typeof selectLlmsIndexEntries>
}

type WebReadMoreOutput = {
  artifactId: string
  citationId: string
  title: string
  url: string
  requestedUrl?: string
  evidence: ArtifactEvidence[]
  contentLength: number
  start: number
  end: number
  nextStart: number
  hasMore: boolean
}

type WebFindInPageOutput = {
  artifactId: string
  citationId: string
  title: string
  url: string
  requestedUrl?: string
  query: string
  evidence: ArtifactEvidence[]
  contentLength: number
  exactMatchCount: number
  shownEvidenceCount: number
  matchesTruncated: boolean
  usedRelevantPassages: boolean
}

async function buildSearchResults(
  topicId: string,
  results: Array<{
    title: string
    url: string
    content: string
    displaySnippet?: string
    evidence?: string
    score?: number | string
    publishedAt?: string
  }>
): Promise<WebResearchSearchResult[]> {
  const { createWebArtifactId } = await import('@renderer/services/WebArtifactService')
  const output: WebResearchSearchResult[] = []
  let evidenceChars = 0

  for (const result of results.filter((result) => result.url).slice(0, SEARCH_MAX_RETURNED_RESULTS)) {
    const rawEvidence = result.evidence || result.content || ''
    const remainingEvidenceChars = Math.max(0, SEARCH_TOTAL_EVIDENCE_MAX_CHARS - evidenceChars)
    const evidence = clip(rawEvidence, Math.min(SEARCH_RESULT_EVIDENCE_MAX_CHARS, remainingEvidenceChars))
    evidenceChars += evidence.length

    output.push({
      citationId: await createWebArtifactId(topicId, result.url),
      title: result.title || hostname(result.url),
      url: result.url,
      hostname: hostname(result.url),
      displaySnippet: clip(result.displaySnippet || rawEvidence, SEARCH_DISPLAY_SNIPPET_MAX_CHARS),
      evidence,
      score: result.score,
      publishedAt: result.publishedAt
    })
  }

  return output
}

export const webSearchTool = (webSearchProviderId: string, topicId: string) =>
  tool<{ query: string }, WebSearchOutput, Record<string, unknown>>({
    description: `Search the web for current or external information. You may call this multiple times with refined or complementary queries. Results are compact candidates with query-relevant evidence, not full pages. Use web_open to read pages in more depth. Cite returned sources with their [cite:id] markers.`,

    inputSchema: z.object({
      query: z.string().min(1).describe('A complete, self-contained web search query')
    }),

    execute: async ({ query }) => {
      const provider = WebSearchService.getWebSearchProvider(webSearchProviderId)
      if (!provider) {
        throw new Error(`Web search provider not found: ${webSearchProviderId}`)
      }
      if (!WebSearchService.isWebSearchEnabled(provider.id)) {
        throw new Error(`Web search provider is not configured: ${provider.name}`)
      }

      const response = await WebSearchService.search(provider, query)
      const results = await buildSearchResults(topicId, response.results)

      return {
        query,
        providerId: provider.id,
        results,
        omittedResultCount: Math.max(0, response.results.length - results.length)
      }
    },

    toModelOutput: ({ output }) => {
      if (output.results.length === 0) {
        return asModelText(`No web results found for "${output.query}".`)
      }

      const sources = output.results
        .map((result, index) => {
          const evidence = result.evidence ? `\nEvidence: ${result.evidence}` : ''
          return `${index + 1}. [cite:${result.citationId}] ${result.title}\nURL: ${result.url}${evidence}`
        })
        .join('\n\n')

      return asModelText(
        `Web search results for "${output.query}" (compact evidence, not full pages). Use web_open for deeper verification.\n\n${sources}`
      )
    }
  })

export const webOpenTool = (topicId: string) =>
  tool<{ url: string; question: string; representation?: 'auto' | 'original' }, WebOpenOutput, Record<string, unknown>>(
    {
      description: `Open a web page, extract its readable content into a local artifact, and return evidence relevant to the given question. Use this after web_search when snippets are insufficient, when exact details need verification, or when the user provides a URL.`,

      inputSchema: z.object({
        url: z.url().describe('The http(s) URL to open'),
        question: z
          .string()
          .min(1)
          .describe("What you want to verify or learn from this page; use key terms in the page's language when known"),
        representation: z
          .enum(['auto', 'original'])
          .optional()
          .describe(
            "Use 'original' to force extraction from the original HTML page instead of a Markdown/text representation"
          )
      }),

      execute: async ({ url, question, representation }) => {
        const { createWebArtifactId, fetchAndSaveWebArtifact, selectArtifactEvidence } =
          await import('@renderer/services/WebArtifactService')
        const artifact = await fetchAndSaveWebArtifact(topicId, url, representation ?? 'auto')
        const urlCitationId = await createWebArtifactId(topicId, url)
        const citationId = artifact.id
        const evidence = selectArtifactEvidence(artifact, question)
        const firstEvidence = evidence[0]?.text || artifact.content.slice(0, SEARCH_RESULT_EVIDENCE_MAX_CHARS)
        const indexEntries =
          artifact.kind === 'llms-index' ? selectLlmsIndexEntries(artifact.content, artifact.contentUrl, question) : []

        return {
          citationId,
          artifactId: artifact.id,
          question,
          source: artifactSource(artifact, citationId, firstEvidence, [urlCitationId]),
          evidence,
          contentLength: artifact.content.length,
          discovery: artifact.discovery,
          representationMode: artifact.representationMode,
          agentResources: artifact.agentResources,
          kind: artifact.kind,
          indexEntries
        }
      },

      toModelOutput: ({ output }) => {
        const metadata = `${representationNote(output)}${agentResourcesNote(output.agentResources)}`
        if (output.indexEntries.length > 0) {
          const links = output.indexEntries.map((entry) => formatLlmsIndexEntry(entry)).join('\n')
          return asModelText(
            `Opened llms.txt site index "${output.source.title}".\nURL: ${output.source.url}\nArtifact: ${output.artifactId}\n${citationInstruction(output.citationId)}${metadata}\nRelevant links:\n${links}\n\nUse web_open to read linked pages.`
          )
        }

        return asModelText(
          `Opened "${output.source.title}".\nURL: ${output.source.url}\nArtifact: ${output.artifactId}\n${citationInstruction(output.citationId)}${metadata}\nContent length: ${output.contentLength} chars. Evidence tags include character offsets; use web_read_more for adjacent ranges or web_find_in_page for exact terms.\n\n${formatEvidence(output.evidence)}`
        )
      }
    }
  )

export const webReadMoreTool = () =>
  tool<{ artifactId: string; start: number; length?: number }, WebReadMoreOutput, Record<string, unknown>>({
    description: `Read another bounded range from a previously opened web artifact. Use the start/end offsets returned by web_open or web_find_in_page.`,

    inputSchema: z.object({
      artifactId: z.string().min(1),
      start: z.number().int().min(0).describe('Character offset in the artifact content'),
      length: z.number().int().min(200).max(6000).optional().describe('How many characters to read, up to 6000')
    }),

    execute: async ({ artifactId, start, length }) => {
      const { getWebArtifact, readArtifactRange } = await import('@renderer/services/WebArtifactService')
      const artifact = await getWebArtifact(artifactId)
      if (!artifact) {
        throw new Error('Artifact not found. Open the URL again with web_open.')
      }

      const excerpt = readArtifactRange(artifact, start, length)
      const contentLength = artifact.content.length

      return {
        artifactId,
        citationId: artifact.id,
        title: artifact.title,
        url: artifact.pageUrl,
        requestedUrl: artifact.requestedUrl,
        evidence: [excerpt],
        contentLength,
        start: excerpt.start,
        end: excerpt.end,
        nextStart: excerpt.end,
        hasMore: excerpt.end < contentLength
      }
    },

    toModelOutput: ({ output }) => {
      const continuation = output.hasMore
        ? `More content is available; call web_read_more with start=${output.nextStart}.`
        : 'End of artifact reached.'
      return asModelText(
        `Artifact excerpt from "${output.title}" (${output.start}-${output.end} of ${output.contentLength} chars). ${citationInstruction(output.citationId)} ${continuation}\n\n${formatEvidence(output.evidence)}`
      )
    }
  })

export const webFindInPageTool = () =>
  tool<{ artifactId: string; query: string }, WebFindInPageOutput, Record<string, unknown>>({
    description: `Find exact terms or relevant passages inside a previously opened web artifact without rereading the whole page.`,

    inputSchema: z.object({
      artifactId: z.string().min(1),
      query: z.string().min(1).describe('Exact term or short phrase to find')
    }),

    execute: async ({ artifactId, query }) => {
      const { findInArtifact, getWebArtifact } = await import('@renderer/services/WebArtifactService')
      const artifact = await getWebArtifact(artifactId)
      if (!artifact) {
        throw new Error('Artifact not found. Open the URL again with web_open.')
      }

      const evidence = findInArtifact(artifact, query)
      const needle = query.trim().toLowerCase()
      const lowerContent = artifact.content.toLowerCase()
      let exactMatchCount = 0
      let matchIndex = needle ? lowerContent.indexOf(needle) : -1
      while (matchIndex !== -1) {
        exactMatchCount += 1
        matchIndex = lowerContent.indexOf(needle, matchIndex + needle.length)
      }

      return {
        artifactId,
        citationId: artifact.id,
        title: artifact.title,
        url: artifact.pageUrl,
        requestedUrl: artifact.requestedUrl,
        query,
        evidence,
        contentLength: artifact.content.length,
        exactMatchCount,
        shownEvidenceCount: evidence.length,
        matchesTruncated: exactMatchCount > evidence.length,
        usedRelevantPassages: exactMatchCount === 0 && evidence.length > 0
      }
    },

    toModelOutput: ({ output }) => {
      if (output.evidence.length === 0) {
        return asModelText(`No matches or relevant passages for "${output.query}" in "${output.title}".`)
      }

      const summary =
        output.exactMatchCount > 0
          ? output.matchesTruncated
            ? `Found ${output.exactMatchCount} matches for "${output.query}" in "${output.title}"; showing ${output.shownEvidenceCount}.`
            : `Found ${output.exactMatchCount} matches for "${output.query}" in "${output.title}".`
          : `No exact matches for "${output.query}" in "${output.title}"; showing relevant passages.`

      return asModelText(`${summary} ${citationInstruction(output.citationId)}\n\n${formatEvidence(output.evidence)}`)
    }
  })

export const createWebResearchTools = (webSearchProviderId: string, topicId: string) => ({
  [WEB_SEARCH_TOOL_NAME]: webSearchTool(webSearchProviderId, topicId),
  [WEB_OPEN_TOOL_NAME]: webOpenTool(topicId),
  [WEB_READ_MORE_TOOL_NAME]: webReadMoreTool(),
  [WEB_FIND_IN_PAGE_TOOL_NAME]: webFindInPageTool()
})

export type WebResearchCitationSource = {
  citationId: string
  citationIds?: string[]
  artifactId?: string
  title: string
  url: string
  requestedUrl?: string
  contentUrl?: string
  hostname?: string
  discovery?: string
  agentResources?: WebAgentResource[]
  displaySnippet?: string
  evidence?: string
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null
}

function toCitationSource(value: unknown): WebResearchCitationSource | undefined {
  if (!isRecord(value) || typeof value.citationId !== 'string' || typeof value.url !== 'string') {
    return undefined
  }

  return {
    citationId: value.citationId,
    citationIds: Array.isArray(value.citationIds)
      ? value.citationIds.filter((id): id is string => typeof id === 'string')
      : undefined,
    artifactId: typeof value.artifactId === 'string' ? value.artifactId : undefined,
    title: typeof value.title === 'string' ? value.title : value.url,
    url: value.url,
    requestedUrl: typeof value.requestedUrl === 'string' ? value.requestedUrl : undefined,
    contentUrl: typeof value.contentUrl === 'string' ? value.contentUrl : undefined,
    hostname: typeof value.hostname === 'string' ? value.hostname : undefined,
    discovery: typeof value.discovery === 'string' ? value.discovery : undefined,
    agentResources: Array.isArray(value.agentResources) ? value.agentResources : undefined,
    displaySnippet: typeof value.displaySnippet === 'string' ? value.displaySnippet : undefined,
    evidence: typeof value.evidence === 'string' ? value.evidence : undefined
  }
}

/** Extract citation-bearing sources from any web research tool output. */
export function extractWebResearchCitationSources(response: unknown): WebResearchCitationSource[] {
  if (!isRecord(response)) return []

  if (Array.isArray(response.results)) {
    return response.results.map(toCitationSource).filter((source) => source !== undefined)
  }

  const directSource = toCitationSource(response.source) ?? toCitationSource(response)
  if (!directSource) return []

  const evidenceText = Array.isArray(response.evidence)
    ? response.evidence
        .map((item) => (isRecord(item) && typeof item.text === 'string' ? item.text : ''))
        .filter(Boolean)
        .join('\n')
    : undefined

  return [
    {
      ...directSource,
      artifactId:
        directSource.artifactId ?? (typeof response.artifactId === 'string' ? response.artifactId : undefined),
      requestedUrl:
        directSource.requestedUrl ?? (typeof response.requestedUrl === 'string' ? response.requestedUrl : undefined),
      evidence: directSource.evidence || evidenceText,
      displaySnippet: directSource.displaySnippet || evidenceText?.slice(0, SEARCH_DISPLAY_SNIPPET_MAX_CHARS)
    }
  ]
}

export type WebSearchToolOutput = InferToolOutput<ReturnType<typeof webSearchTool>>
export type WebSearchToolInput = InferToolInput<ReturnType<typeof webSearchTool>>
export type WebOpenToolOutput = InferToolOutput<ReturnType<typeof webOpenTool>>
