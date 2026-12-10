import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetchRemoteText } = vi.hoisted(() => ({
  mockFetchRemoteText: vi.fn()
}))

vi.mock('../../utils/remoteFetch', () => ({
  fetchRemoteText: mockFetchRemoteText
}))

import { fetchWebPageContent } from '../WebContentService'

function response(url: string, text: string, contentType: string) {
  return { url, text, contentType }
}

describe('WebContentService', () => {
  beforeEach(() => {
    mockFetchRemoteText.mockReset()
  })

  it('uses direct markdown responses without readability extraction', async () => {
    mockFetchRemoteText.mockResolvedValueOnce(
      response('https://example.com/doc.md', '# Hello\n\nContent', 'text/plain')
    )

    const result = await fetchWebPageContent('https://example.com/doc.md')

    expect(result).toMatchObject({
      finalUrl: 'https://example.com/doc.md',
      content: '# Hello\n\nContent',
      contentFormat: 'markdown',
      discovery: 'direct-markdown'
    })
  })

  it('prefers a discovered markdown alternate over HTML extraction', async () => {
    mockFetchRemoteText
      .mockResolvedValueOnce(
        response(
          'https://example.com/article',
          '<html><head><title>Article</title><link rel="alternate" type="text/markdown" href="/article.md"></head><body><article><h1>Article</h1><p>HTML body</p></article></body></html>',
          'text/html'
        )
      )
      .mockResolvedValueOnce(response('https://example.com/article.md', '# Article\n\nMarkdown body', 'text/markdown'))

    const result = await fetchWebPageContent('https://example.com/article')

    expect(mockFetchRemoteText).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({
      finalUrl: 'https://example.com/article.md',
      title: 'Article',
      content: '# Article\n\nMarkdown body',
      discovery: 'alternate-markdown'
    })
  })

  it('falls back to readable HTML extraction', async () => {
    mockFetchRemoteText.mockResolvedValueOnce(
      response(
        'https://example.com/article',
        '<html><head><title>Article</title></head><body><article><h1>Article</h1><p>Readable body with enough text for extraction.</p></article></body></html>',
        'text/html'
      )
    )

    const result = await fetchWebPageContent('https://example.com/article')

    expect(result.discovery).toBe('html-readability')
    expect(result.contentFormat).toBe('markdown')
    expect(result.content).toContain('Readable body')
  })
})
