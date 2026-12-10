import { loggerService } from '@logger'
import { Readability } from '@mozilla/readability'
import type { FetchedWebContent } from '@shared/webContent'
import { JSDOM } from 'jsdom'
import TurndownService from 'turndown'

import { fetchRemoteText, type RemoteTextResponse } from '../utils/remoteFetch'

const logger = loggerService.withContext('WebContentService')

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MAX_RESPONSE_BYTES = 1024 * 1024

const turndownService = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced'
})

type ExtractedHtml = {
  title: string
  markdown: string
  alternateMarkdownUrl?: string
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

function normalizeText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

function extractMarkdownAlternate(document: Document, baseUrl: string): string | undefined {
  for (const link of Array.from(document.querySelectorAll('link[rel][href][type]'))) {
    const rel = link.getAttribute('rel')?.toLowerCase().split(/\s+/) ?? []
    const type = link.getAttribute('type')?.toLowerCase() ?? ''
    const href = link.getAttribute('href')
    if (!href || (!rel.includes('alternate') && !rel.includes('describedby'))) continue
    if (!type.includes('text/markdown') && !type.includes('text/x-markdown')) continue

    try {
      return new URL(href, baseUrl).toString()
    } catch {
      return undefined
    }
  }

  return undefined
}

function extractHtml(html: string, url: string): ExtractedHtml {
  const dom = new JSDOM(html, { url })
  try {
    const document = dom.window.document
    const alternateMarkdownUrl = extractMarkdownAlternate(document, url)
    const article = new Readability(document).parse()
    const contentHtml = article?.content || document.body?.innerHTML || html
    const markdown = normalizeText(turndownService.turndown(contentHtml))

    return {
      title: article?.title || document.title || url,
      markdown,
      alternateMarkdownUrl
    }
  } finally {
    dom.window.close()
  }
}

function buildResult(
  requestedUrl: string,
  response: RemoteTextResponse,
  title: string,
  content: string,
  contentFormat: FetchedWebContent['contentFormat'],
  discovery: FetchedWebContent['discovery']
): FetchedWebContent {
  return {
    requestedUrl,
    finalUrl: response.url,
    title: title.trim() || response.url,
    content: normalizeText(content),
    contentFormat,
    fetchedAt: Date.now(),
    discovery
  }
}

async function fetchRemotePage(url: string): Promise<RemoteTextResponse> {
  return fetchRemoteText(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/markdown, text/x-markdown;q=0.95, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1'
    },
    timeoutMs: 30000,
    maxBytes: MAX_RESPONSE_BYTES,
    maxRedirects: 5
  })
}

/**
 * Fetch a remote page in the main process and return a compact readable form.
 * Agent-friendly markdown representations win over HTML readability extraction.
 */
export async function fetchWebPageContent(rawUrl: string): Promise<FetchedWebContent> {
  const response = await fetchRemotePage(rawUrl)
  const contentType = response.contentType
  const body = response.text

  if (isMarkdownContentType(contentType) || (hasMarkdownPath(response.url) && isPlainTextContentType(contentType))) {
    return buildResult(rawUrl, response, response.url, body, 'markdown', 'direct-markdown')
  }

  if (!isHtmlContentType(contentType) && isPlainTextContentType(contentType)) {
    return buildResult(rawUrl, response, response.url, body, 'text', 'plain-text')
  }

  const extracted = extractHtml(body, response.url)

  if (extracted.alternateMarkdownUrl && extracted.alternateMarkdownUrl !== response.url) {
    try {
      const alternateResponse = await fetchRemotePage(extracted.alternateMarkdownUrl)
      if (
        isMarkdownContentType(alternateResponse.contentType) ||
        isPlainTextContentType(alternateResponse.contentType) ||
        hasMarkdownPath(alternateResponse.url)
      ) {
        return buildResult(
          rawUrl,
          alternateResponse,
          extracted.title,
          alternateResponse.text,
          'markdown',
          'alternate-markdown'
        )
      }
    } catch (error) {
      logger.warn('markdown alternate fetch failed; falling back to HTML extraction', {
        url: extracted.alternateMarkdownUrl,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return buildResult(rawUrl, response, extracted.title, extracted.markdown, 'markdown', 'html-readability')
}
