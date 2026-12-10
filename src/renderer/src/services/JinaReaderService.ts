import { loggerService } from '@logger'
import type { FetchedWebContent, WebRepresentationMode } from '@shared/webContent'

const logger = loggerService.withContext('JinaReaderService')

const JINA_READER_BASE_URL = 'https://r.jina.ai'
const JINA_READER_TIMEOUT_MS = 30000
const JINA_READER_MAX_CHARS = 1024 * 1024

function extractTitle(markdown: string, fallback: string): string {
  const titleLine = markdown.match(/^Title:\s*(.+)$/im)?.[1]?.trim()
  if (titleLine) return titleLine

  const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim()
  return heading || fallback
}

/** Fetch a page through Jina Reader. This is only used as an explicit provider-configured fallback. */
export async function fetchJinaReaderWebContent(
  url: string,
  apiKey: string,
  representationMode: WebRepresentationMode = 'auto'
): Promise<FetchedWebContent> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), JINA_READER_TIMEOUT_MS)

  try {
    const response = await fetch(`${JINA_READER_BASE_URL}/${url}`, {
      headers: {
        Accept: 'text/markdown, text/plain;q=0.8',
        Authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal
    })

    if (!response.ok) {
      throw new Error(`Jina Reader HTTP ${response.status}`)
    }

    const content = (await response.text()).slice(0, JINA_READER_MAX_CHARS).trim()
    if (!content) {
      throw new Error('Jina Reader returned empty content')
    }

    return {
      requestedUrl: url,
      pageUrl: url,
      contentUrl: url,
      title: extractTitle(content, url),
      content,
      contentFormat: 'markdown',
      fetchedAt: Date.now(),
      discovery: 'jina-reader',
      representationMode
    }
  } catch (error) {
    logger.warn('Jina Reader fallback failed', { url, error: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
