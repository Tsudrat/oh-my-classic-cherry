import { Readability } from '@mozilla/readability'
import type { FetchedWebContent, WebAgentResource, WebRepresentationMode } from '@shared/webContent'
import matter from 'gray-matter'
import { JSDOM } from 'jsdom'
import TurndownService from 'turndown'

import { fetchRemoteText, type RemoteTextResponse } from '../utils/remoteFetch'

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MAX_RESPONSE_BYTES = 1024 * 1024
const LLMS_PROBE_MAX_BYTES = 256 * 1024
const LLMS_PROBE_TIMEOUT_MS = 8000

const turndownService = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced'
})

type ExtractedHtml = {
  title: string
  markdown: string
  alternateMarkdownUrl?: string
  agentResources: WebAgentResource[]
}

type HeaderLinkDiscovery = {
  alternateMarkdownUrl?: string
  agentResources: WebAgentResource[]
}

function isMarkdownContentType(contentType: string | undefined): boolean {
  const normalized = contentType?.toLowerCase() ?? ''
  return normalized.includes('text/markdown') || normalized.includes('text/x-markdown')
}

function isPlainTextContentType(contentType: string | undefined): boolean {
  return contentType?.toLowerCase().includes('text/plain') ?? false
}

function isHtmlContentType(contentType: string | undefined): boolean {
  const normalized = contentType?.toLowerCase() ?? ''
  return normalized.includes('text/html') || normalized.includes('application/xhtml+xml')
}

function hasMarkdownPath(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.md')
  } catch {
    return false
  }
}

function hasLlmsIndexPath(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('/llms.txt')
  } catch {
    return false
  }
}

function hasLlmsFullPath(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('/llms-full.txt')
  } catch {
    return false
  }
}

function normalizeText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

function stripMarkdownInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .trim()
}

function firstMarkdownHeading(content: string): string | undefined {
  const match = content.match(/^#\s+(.+?)\s*#*\s*$/m)
  return match ? stripMarkdownInline(match[1]) : undefined
}

function stripLeadingMarkdownBoilerplate(content: string): string {
  const blocks = content.replace(/\r\n/g, '\n').split(/\n{2,}/)
  let index = 0

  while (index < blocks.length) {
    const block = blocks[index].trim()
    if (!block) {
      index += 1
      continue
    }
    if (/^\[skip to content\]\(#[^)]+\)$/i.test(block)) {
      index += 1
      continue
    }
    if (/^>/m.test(block) && /documentation index/i.test(block) && /llms\.txt/i.test(block)) {
      index += 1
      continue
    }
    break
  }

  return blocks.slice(index).join('\n\n')
}

function parseMarkdownRepresentation(markdown: string, fallbackTitle: string): { title: string; content: string } {
  let content = markdown
  let frontmatterTitle: string | undefined

  if (/^\uFEFF?---[ \t]*\r?\n/.test(markdown)) {
    try {
      const parsed = matter(markdown)
      content = parsed.content
      if (typeof parsed.data?.title === 'string' && parsed.data.title.trim()) {
        frontmatterTitle = parsed.data.title.trim()
      }
    } catch {
      content = markdown.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
    }
  }

  content = stripLeadingMarkdownBoilerplate(content)
  return {
    title: frontmatterTitle || firstMarkdownHeading(content) || fallbackTitle,
    content
  }
}

function resolveUrl(url: string, baseUrl: string): string | undefined {
  try {
    const resolved = new URL(url, baseUrl)
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return undefined
    return resolved.toString()
  } catch {
    return undefined
  }
}

function splitLinkHeader(value: string): string[] {
  const parts: string[] = []
  let current = ''
  let inQuotes = false
  let inAngleBrackets = false

  for (const char of value) {
    if (char === '"' && !inAngleBrackets) inQuotes = !inQuotes
    if (char === '<' && !inQuotes) inAngleBrackets = true
    if (char === '>' && !inQuotes) inAngleBrackets = false

    if (char === ',' && !inQuotes && !inAngleBrackets) {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }

  if (current) parts.push(current)
  return parts
}

function parseLinkHeader(value: string | undefined): Array<{ url: string; rel: string[]; type?: string }> {
  if (!value) return []

  const links: Array<{ url: string; rel: string[]; type?: string }> = []
  for (const part of splitLinkHeader(value)) {
    const match = part.trim().match(/^<([^>]+)>(.*)$/)
    if (!match) continue

    const params = new Map<string, string>()
    for (const paramMatch of match[2].matchAll(/;\s*([^=;\s]+)(?:=("[^"]*"|[^;]*))?/g)) {
      const rawValue = paramMatch[2]?.trim() ?? ''
      params.set(paramMatch[1].toLowerCase(), rawValue.replace(/^"|"$/g, ''))
    }

    links.push({
      url: match[1],
      rel: (params.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean),
      type: params.get('type')?.toLowerCase()
    })
  }

  return links
}

function dedupeAgentResources(resources: WebAgentResource[]): WebAgentResource[] {
  const seen = new Set<string>()
  return resources.filter((resource) => {
    const key = `${resource.type}\n${resource.url}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function extractHeaderLinkDiscovery(response: RemoteTextResponse): HeaderLinkDiscovery {
  const resources: WebAgentResource[] = []
  let alternateMarkdownUrl: string | undefined

  for (const link of parseLinkHeader(response.headers?.link)) {
    const resolvedUrl = resolveUrl(link.url, response.url)
    if (!resolvedUrl) continue

    if (link.rel.includes('alternate') && link.type && isMarkdownContentType(link.type)) {
      alternateMarkdownUrl ??= resolvedUrl
    }
    if ((link.rel.includes('describedby') || link.rel.includes('llms-txt')) && hasLlmsIndexPath(resolvedUrl)) {
      resources.push({ type: 'llms-index', url: resolvedUrl, source: 'http-link' })
    }
    if (link.rel.includes('llms-full-txt') && hasLlmsFullPath(resolvedUrl)) {
      resources.push({ type: 'llms-full', url: resolvedUrl, source: 'http-link' })
    }
  }

  const xLlmsTxt = response.headers?.['x-llms-txt']
  if (xLlmsTxt) {
    const resolvedUrl = resolveUrl(xLlmsTxt.trim(), response.url)
    if (resolvedUrl) {
      resources.push({ type: 'llms-index', url: resolvedUrl, source: 'x-llms-txt' })
    }
  }

  return { alternateMarkdownUrl, agentResources: dedupeAgentResources(resources) }
}

function extractHtmlLinkRelations(document: Document, baseUrl: string): HeaderLinkDiscovery {
  const resources: WebAgentResource[] = []
  let alternateMarkdownUrl: string | undefined

  for (const link of Array.from(document.querySelectorAll('link[rel][href]'))) {
    const rel = link.getAttribute('rel')?.toLowerCase().split(/\s+/) ?? []
    const type = link.getAttribute('type')?.toLowerCase() ?? ''
    const href = link.getAttribute('href')
    if (!href) continue

    const resolvedUrl = resolveUrl(href, baseUrl)
    if (!resolvedUrl) continue

    if (rel.includes('alternate') && (type.includes('text/markdown') || type.includes('text/x-markdown'))) {
      alternateMarkdownUrl ??= resolvedUrl
    }
    if ((rel.includes('describedby') || rel.includes('llms-txt')) && hasLlmsIndexPath(resolvedUrl)) {
      resources.push({ type: 'llms-index', url: resolvedUrl, source: 'html-link' })
    }
    if (rel.includes('llms-full-txt') && hasLlmsFullPath(resolvedUrl)) {
      resources.push({ type: 'llms-full', url: resolvedUrl, source: 'html-link' })
    }
  }

  return { alternateMarkdownUrl, agentResources: dedupeAgentResources(resources) }
}

type SemanticContentExtraction = {
  html: string
  text: string
  headings: string[]
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function semanticElementScore(element: Element): number {
  const textLength = normalizeWhitespace(element.textContent ?? '').length
  if (textLength < 240) return 0

  const headingCount = element.querySelectorAll('h1, h2, h3, h4, h5, h6').length
  const paragraphCount = element.querySelectorAll('p').length
  const listCount = element.querySelectorAll('li').length
  if (headingCount === 0 && paragraphCount < 2 && listCount < 3) return 0

  const tagName = element.tagName.toLowerCase()
  const semanticWeight = tagName === 'article' ? 2 : tagName === 'main' ? 2 : 1
  return (
    semanticWeight + Math.min(headingCount, 8) * 0.5 + Math.min(paragraphCount, 8) * 0.25 + Math.min(listCount, 8) * 0.1
  )
}

function withAbsoluteUrls(element: Element, baseUrl: string): string {
  const clone = element.cloneNode(true) as Element
  for (const link of Array.from(clone.querySelectorAll('a[href]'))) {
    const href = link.getAttribute('href')
    if (!href || href.startsWith('#')) continue
    const resolved = resolveUrl(href, baseUrl)
    if (resolved) link.setAttribute('href', resolved)
  }
  for (const image of Array.from(clone.querySelectorAll('img[src]'))) {
    const src = image.getAttribute('src')
    if (!src) continue
    const resolved = resolveUrl(src, baseUrl)
    if (resolved) image.setAttribute('src', resolved)
  }
  return clone.innerHTML
}

function extractSemanticContent(document: Document, baseUrl: string): SemanticContentExtraction | undefined {
  const candidates = Array.from(document.querySelectorAll('article, main, [role="main"], #main-content'))
  const scored = candidates
    .map((element) => ({ element, score: semanticElementScore(element) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)

  const best = scored[0]?.element
  if (!best) return undefined

  return {
    html: withAbsoluteUrls(best, baseUrl),
    text: normalizeWhitespace(best.textContent ?? ''),
    headings: Array.from(best.querySelectorAll('h2, h3, h4, h5, h6'))
      .map((heading) => normalizeWhitespace(heading.textContent ?? '').toLowerCase())
      .filter((heading) => heading.length >= 3 && heading.length <= 120)
      .slice(0, 16)
  }
}

function textFromHtml(html: string): string {
  if (!html) return ''
  const fragment = JSDOM.fragment(html)
  return normalizeWhitespace(fragment.textContent ?? '')
}

function shouldPreferSemanticContent(
  semantic: SemanticContentExtraction | undefined,
  readabilityHtml: string | undefined
): boolean {
  if (!semantic || !readabilityHtml) return false
  if (semantic.headings.length < 2) return false

  const readabilityText = textFromHtml(readabilityHtml).toLowerCase()
  if (!readabilityText) return true

  const missingHeadings = semantic.headings.filter((heading) => !readabilityText.includes(heading))
  const missingMostStructure = missingHeadings.length / semantic.headings.length >= 0.5
  if (missingMostStructure) return true

  return semantic.headings.length >= 4 && missingHeadings.length >= 2
}

function removeFeedbackWidgets(document: Document): void {
  const feedbackPattern =
    /^(was this helpful\??|did this page help you\??|did you find this helpful\??|rate this page)/i

  for (const element of Array.from(document.querySelectorAll('div, section'))) {
    const text = normalizeWhitespace(element.textContent ?? '')
    if (text.length >= 300 || !feedbackPattern.test(text)) continue
    if (element.querySelector('button, form, input, select, textarea, a')) {
      element.remove()
    }
  }
}

function extractHtml(html: string, url: string): ExtractedHtml {
  const dom = new JSDOM(html, { url })
  try {
    const document = dom.window.document
    const linkDiscovery = extractHtmlLinkRelations(document, url)
    document
      .querySelectorAll('footer, nav, aside, script, style, noscript, template')
      .forEach((element) => element.remove())
    removeFeedbackWidgets(document)
    document.querySelectorAll('button, input, select, textarea, form').forEach((element) => element.remove())
    document.querySelectorAll('a[href^="#"]').forEach((element) => {
      if (!normalizeWhitespace(element.textContent ?? '')) element.remove()
    })

    const semanticContent = extractSemanticContent(document, url)
    const article = new Readability(document.cloneNode(true) as Document).parse()
    const readabilityHtml = article?.content ?? undefined
    const contentHtml = shouldPreferSemanticContent(semanticContent, readabilityHtml)
      ? semanticContent!.html
      : readabilityHtml || semanticContent?.html || document.body?.innerHTML || html
    const markdown = normalizeText(turndownService.turndown(contentHtml))

    return {
      title: article?.title || document.title || url,
      markdown,
      alternateMarkdownUrl: linkDiscovery.alternateMarkdownUrl,
      agentResources: linkDiscovery.agentResources
    }
  } finally {
    dom.window.close()
  }
}

function buildResult(options: {
  requestedUrl: string
  pageUrl: string
  response: RemoteTextResponse
  title: string
  content: string
  contentFormat: FetchedWebContent['contentFormat']
  discovery: FetchedWebContent['discovery']
  representationMode: WebRepresentationMode
  agentResources?: WebAgentResource[]
}): FetchedWebContent {
  return {
    requestedUrl: options.requestedUrl,
    pageUrl: options.pageUrl,
    contentUrl: options.response.url,
    title: options.title.trim() || options.response.url,
    content: normalizeText(options.content),
    contentFormat: options.contentFormat,
    fetchedAt: Date.now(),
    discovery: options.discovery,
    representationMode: options.representationMode,
    agentResources: options.agentResources
  }
}

function acceptHeader(representationMode: WebRepresentationMode): string {
  if (representationMode === 'original') {
    return 'text/html, application/xhtml+xml;q=0.9, text/plain;q=0.2, */*;q=0.1'
  }

  return 'text/markdown, text/x-markdown;q=0.95, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1'
}

async function fetchRemotePage(
  url: string,
  representationMode: WebRepresentationMode,
  options: { maxBytes?: number; timeoutMs?: number } = {}
): Promise<RemoteTextResponse> {
  return fetchRemoteText(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: acceptHeader(representationMode)
    },
    timeoutMs: options.timeoutMs ?? 30000,
    maxBytes: options.maxBytes ?? MAX_RESPONSE_BYTES,
    maxRedirects: 5
  })
}

function replacePath(url: string, pathname: string, options: { preserveSearch?: boolean } = {}): string {
  const parsed = new URL(url)
  parsed.pathname = pathname
  if (options.preserveSearch === false) parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

function markdownVariantUrls(url: string): string[] {
  try {
    const parsed = new URL(url)
    const pathname = parsed.pathname
    if (pathname.toLowerCase().endsWith('.md')) return []

    const candidates: string[] = []
    if (pathname.endsWith('/')) {
      const trimmed = pathname.replace(/\/+$/, '')
      if (trimmed) candidates.push(replacePath(url, `${trimmed}.md`))
      candidates.push(replacePath(url, `${pathname}index.md`))
    } else {
      const extensionMatch = pathname.match(/\.[A-Za-z0-9]{1,12}$/)
      if (extensionMatch) {
        candidates.push(replacePath(url, `${pathname.slice(0, -extensionMatch[0].length)}.md`))
      } else {
        candidates.push(replacePath(url, `${pathname}.md`))
      }
    }

    return Array.from(new Set(candidates)).slice(0, 2)
  } catch {
    return []
  }
}

function isUsableMarkdownResponse(response: RemoteTextResponse): boolean {
  if (isHtmlContentType(response.contentType)) return false
  return (
    isMarkdownContentType(response.contentType) ||
    isPlainTextContentType(response.contentType) ||
    hasMarkdownPath(response.url)
  )
}

function llmsProbeCandidates(pageUrl: string): string[] {
  try {
    const parsed = new URL(pageUrl)
    if (hasLlmsIndexPath(pageUrl)) return []

    const segments = parsed.pathname.split('/').filter(Boolean)
    const candidates: string[] = []
    const currentDirectory = parsed.pathname.replace(/[^/]*$/, '')
    if (currentDirectory && currentDirectory !== '/') {
      candidates.push(replacePath(pageUrl, `${currentDirectory}llms.txt`, { preserveSearch: false }))
    }
    if (segments[0]) {
      candidates.push(replacePath(pageUrl, `/${segments[0]}/llms.txt`, { preserveSearch: false }))
    }
    candidates.push(replacePath(pageUrl, '/llms.txt', { preserveSearch: false }))

    return Array.from(new Set(candidates)).slice(0, 3)
  } catch {
    return []
  }
}

function looksLikeLlmsIndex(response: RemoteTextResponse): boolean {
  if (isHtmlContentType(response.contentType)) return false
  return /^\uFEFF?#\s+/.test(response.text.trimStart())
}

const LLMS_PROBE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const llmsProbeCache = new Map<string, { expiresAt: number; promise: Promise<boolean> }>()

async function probeLlmsCandidate(url: string): Promise<boolean> {
  const cached = llmsProbeCache.get(url)
  if (cached && cached.expiresAt > Date.now()) return cached.promise
  if (cached) llmsProbeCache.delete(url)

  const promise = fetchRemotePage(url, 'auto', {
    maxBytes: LLMS_PROBE_MAX_BYTES,
    timeoutMs: LLMS_PROBE_TIMEOUT_MS
  })
    .then((response) => looksLikeLlmsIndex(response))
    .catch(() => false)

  llmsProbeCache.set(url, { expiresAt: Date.now() + LLMS_PROBE_CACHE_TTL_MS, promise })
  return promise
}

async function probeLlmsResources(pageUrl: string): Promise<WebAgentResource[]> {
  const candidates = llmsProbeCandidates(pageUrl)
  if (candidates.length === 0) return []

  const results = await Promise.all(candidates.map((candidate) => probeLlmsCandidate(candidate)))
  const index = results.findIndex(Boolean)
  if (index === -1) return []

  return [{ type: 'llms-index', url: candidates[index], source: 'probe' }]
}

async function completeAgentResources(pageUrl: string, resources: WebAgentResource[]): Promise<WebAgentResource[]> {
  const deduped = dedupeAgentResources(resources)
  if (deduped.some((resource) => resource.type === 'llms-index')) return deduped

  const probed = await probeLlmsResources(pageUrl)
  return dedupeAgentResources([...deduped, ...probed])
}

const MARKDOWN_VARIANT_NEGATIVE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const markdownVariantNegativeCache = new Map<string, number>()

function isNegativeCachedMarkdownVariant(url: string): boolean {
  const expiresAt = markdownVariantNegativeCache.get(url)
  if (!expiresAt) return false
  if (expiresAt > Date.now()) return true
  markdownVariantNegativeCache.delete(url)
  return false
}

async function fetchMarkdownRepresentation(
  candidateUrl: string,
  representationMode: WebRepresentationMode
): Promise<RemoteTextResponse | undefined> {
  try {
    const response = await fetchRemotePage(candidateUrl, representationMode)
    return isUsableMarkdownResponse(response) ? response : undefined
  } catch {
    return undefined
  }
}

/**
 * Fetch a remote page in the main process and return a compact readable form.
 * Agent-friendly markdown representations win over HTML readability extraction.
 */
export async function fetchWebPageContent(
  rawUrl: string,
  options: { representation?: WebRepresentationMode } = {}
): Promise<FetchedWebContent> {
  const representationMode = options.representation ?? 'auto'
  const response = await fetchRemotePage(rawUrl, representationMode)
  const contentType = response.contentType
  const body = response.text
  const headerDiscovery = extractHeaderLinkDiscovery(response)

  const buildWithResources = async (
    pageUrl: string,
    contentResponse: RemoteTextResponse,
    title: string,
    content: string,
    contentFormat: FetchedWebContent['contentFormat'],
    discovery: FetchedWebContent['discovery'],
    extraResources: WebAgentResource[] = []
  ) => {
    const agentResources = await completeAgentResources(pageUrl, [...headerDiscovery.agentResources, ...extraResources])
    return buildResult({
      requestedUrl: rawUrl,
      pageUrl,
      response: contentResponse,
      title,
      content,
      contentFormat,
      discovery,
      representationMode,
      agentResources
    })
  }

  if (isMarkdownContentType(contentType) || (hasMarkdownPath(response.url) && isPlainTextContentType(contentType))) {
    const markdown = parseMarkdownRepresentation(body, response.url)
    return buildWithResources(
      response.url,
      response,
      markdown.title,
      markdown.content,
      'markdown',
      hasMarkdownPath(response.url) ? 'direct-markdown' : 'content-negotiation'
    )
  }

  if (!isHtmlContentType(contentType) && isPlainTextContentType(contentType)) {
    return buildWithResources(
      response.url,
      response,
      firstMarkdownHeading(body) || response.url,
      body,
      'text',
      'plain-text'
    )
  }

  const extracted = extractHtml(body, response.url)
  const htmlResources = extracted.agentResources

  if (representationMode === 'auto') {
    const representationCandidates = [
      ...(headerDiscovery.alternateMarkdownUrl
        ? [{ url: headerDiscovery.alternateMarkdownUrl, discovery: 'alternate-markdown' as const }]
        : []),
      ...(extracted.alternateMarkdownUrl && extracted.alternateMarkdownUrl !== headerDiscovery.alternateMarkdownUrl
        ? [{ url: extracted.alternateMarkdownUrl, discovery: 'alternate-markdown' as const }]
        : []),
      ...markdownVariantUrls(response.url).map((url) => ({ url, discovery: 'md-variant' as const }))
    ].filter((candidate) => candidate.url !== response.url)

    for (const candidate of representationCandidates) {
      if (candidate.discovery === 'md-variant' && isNegativeCachedMarkdownVariant(candidate.url)) continue

      const markdownResponse = await fetchMarkdownRepresentation(candidate.url, representationMode)
      if (!markdownResponse) {
        if (candidate.discovery === 'md-variant') {
          markdownVariantNegativeCache.set(candidate.url, Date.now() + MARKDOWN_VARIANT_NEGATIVE_CACHE_TTL_MS)
        }
        continue
      }

      const markdown = parseMarkdownRepresentation(markdownResponse.text, extracted.title)
      return buildWithResources(
        response.url,
        markdownResponse,
        markdown.title,
        markdown.content,
        'markdown',
        candidate.discovery,
        htmlResources
      )
    }
  }

  return buildWithResources(
    response.url,
    response,
    extracted.title,
    extracted.markdown,
    'markdown',
    'html-readability',
    htmlResources
  )
}
