import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchRedirectUrl, fetchWebContent, fetchWebContents } from '../fetch'

const webContentFetchMock = vi.fn()

global.window = {
  ...global.window,
  api: {
    ...global.window?.api,
    webContent: {
      fetch: webContentFetchMock
    }
  }
} as any

const fetchedPage = {
  requestedUrl: 'https://example.com',
  pageUrl: 'https://example.com/final',
  contentUrl: 'https://example.com/final',
  title: 'Test Article',
  content: '# Test content',
  contentFormat: 'markdown' as const,
  fetchedAt: Date.now(),
  discovery: 'html-readability' as const,
  representationMode: 'auto' as const,
  kind: 'page' as const
}

describe('fetch', () => {
  beforeEach(() => {
    webContentFetchMock.mockReset()
    webContentFetchMock.mockResolvedValue(fetchedPage)
    global.fetch = vi.fn()
  })

  describe('fetchWebContent', () => {
    it('fetches through the safe main-process web content API', async () => {
      const result = await fetchWebContent('https://example.com')

      expect(webContentFetchMock).toHaveBeenCalledWith('https://example.com')
      expect(result).toMatchObject({
        title: 'Test Article',
        url: 'https://example.com/final',
        content: '# Test content',
        evidence: '# Test content'
      })
    })

    it('rejects invalid URLs without calling IPC', async () => {
      const result = await fetchWebContent('not-a-url')

      expect(result.content).toBe('No content found')
      expect(webContentFetchMock).not.toHaveBeenCalled()
    })

    it('handles IPC failures gracefully', async () => {
      webContentFetchMock.mockRejectedValueOnce(new Error('unsafe remote url'))

      const result = await fetchWebContent('https://example.com')

      expect(result.content).toBe('No content found')
    })

    it('rethrows abort errors', async () => {
      webContentFetchMock.mockReturnValueOnce(new Promise(() => undefined))
      const controller = new AbortController()
      controller.abort()

      await expect(
        fetchWebContent('https://example.com', 'markdown', false, { signal: controller.signal })
      ).rejects.toMatchObject({ name: 'AbortError' })
    })
  })

  describe('fetchWebContents', () => {
    it('fetches multiple URLs and preserves partial failures', async () => {
      webContentFetchMock.mockResolvedValueOnce(fetchedPage).mockRejectedValueOnce(new Error('network error'))

      const results = await fetchWebContents(['https://success.com', 'https://fail.com'])

      expect(results).toHaveLength(2)
      expect(results[0].content).toBe('# Test content')
      expect(results[1].content).toBe('No content found')
    })
  })

  describe('fetchRedirectUrl', () => {
    it('returns final redirect URL', async () => {
      vi.mocked(global.fetch).mockResolvedValueOnce({
        url: 'https://redirected.com/final'
      } as any)

      const result = await fetchRedirectUrl('https://example.com')

      expect(result).toBe('https://redirected.com/final')
    })

    it('returns original URL on error', async () => {
      vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Network error'))

      const result = await fetchRedirectUrl('https://example.com')

      expect(result).toBe('https://example.com')
    })
  })
})
