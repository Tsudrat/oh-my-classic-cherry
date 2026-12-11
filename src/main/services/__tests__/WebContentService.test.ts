import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetchRemoteText } = vi.hoisted(() => ({
  mockFetchRemoteText: vi.fn()
}))

vi.mock('../../utils/remoteFetch', () => ({
  fetchRemoteText: mockFetchRemoteText
}))

import { fetchWebPageContent } from '../WebContentService'
import { componentHeavyDocumentHtml } from './fixtures/componentHeavyDocument'

function response(url: string, text: string, contentType: string, headers: Record<string, string> = {}) {
  return { url, text, contentType, headers }
}

function htmlPage(url: string, head = '') {
  return response(
    url,
    `<html><head><title>Article</title>${head}</head><body><article><h1>Article</h1><p>Readable body with enough text for extraction.</p></article></body></html>`,
    'text/html'
  )
}

function mockPages(pages: Record<string, ReturnType<typeof response> | Error>) {
  mockFetchRemoteText.mockImplementation((url: string) => {
    const page = pages[url]
    if (page instanceof Error) return Promise.reject(page)
    if (page) return Promise.resolve(page)
    return Promise.reject(new Error(`unexpected fetch: ${url}`))
  })
}

function fetchedUrls(): string[] {
  return mockFetchRemoteText.mock.calls.map(([url]) => url)
}

describe('WebContentService', () => {
  beforeEach(() => {
    mockFetchRemoteText.mockReset()
  })

  it('uses direct markdown responses without readability extraction', async () => {
    mockPages({
      'https://direct.example/doc.md': response('https://direct.example/doc.md', '# Hello\n\nContent', 'text/plain')
    })

    const result = await fetchWebPageContent('https://direct.example/doc.md')

    expect(result).toMatchObject({
      pageUrl: 'https://direct.example/doc.md',
      contentUrl: 'https://direct.example/doc.md',
      title: 'Hello',
      content: '# Hello\n\nContent',
      contentFormat: 'markdown',
      discovery: 'direct-markdown',
      representationMode: 'auto'
    })
  })

  it('strips markdown frontmatter and leading documentation boilerplate', async () => {
    mockPages({
      'https://frontmatter.example/docs/page': response(
        'https://frontmatter.example/docs/page',
        `---
agent:
  instructions: "Use the site search API instead of crawling pages."
  endpoint: "https://frontmatter.example/search?q={query}"
description: Metadata description
title: Document Title
image: https://frontmatter.example/og.png
---

[Skip to content](#main-content)

> Documentation Index
> Fetch the complete documentation index at: https://frontmatter.example/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Document Title

Actual document body.`,
        'text/markdown'
      )
    })

    const result = await fetchWebPageContent('https://frontmatter.example/docs/page')

    expect(result.title).toBe('Document Title')
    expect(result.content).toBe('# Document Title\n\nActual document body.')
    expect(result.content).not.toContain('instructions')
    expect(result.content).not.toContain('Skip to content')
    expect(result.content).not.toContain('Documentation Index')
  })

  it('uses the first heading as the title for markdown-like plain text', async () => {
    mockPages({
      'https://plain.example/llms.txt': response(
        'https://plain.example/llms.txt',
        '# Example Docs\n\n## Guides\n- [Start](start.md): Getting started\n',
        'text/plain'
      )
    })

    const result = await fetchWebPageContent('https://plain.example/llms.txt')

    expect(result.title).toBe('Example Docs')
    expect(result.contentFormat).toBe('text')
  })

  it('marks markdown served at the original URL as content negotiation', async () => {
    mockPages({
      'https://negotiated.example/docs/page': response(
        'https://negotiated.example/docs/page',
        '# Negotiated\n\nMarkdown body',
        'text/markdown'
      )
    })

    const result = await fetchWebPageContent('https://negotiated.example/docs/page')

    expect(result.discovery).toBe('content-negotiation')
    expect(result.pageUrl).toBe('https://negotiated.example/docs/page')
    expect(result.contentUrl).toBe('https://negotiated.example/docs/page')
  })

  it('prefers a discovered markdown alternate over HTML extraction', async () => {
    mockPages({
      'https://alternate.example/article': htmlPage(
        'https://alternate.example/article',
        '<link rel="alternate" type="text/markdown" href="/article.md">'
      ),
      'https://alternate.example/article.md': response(
        'https://alternate.example/article.md',
        '# Article\n\nMarkdown body',
        'text/markdown'
      )
    })

    const result = await fetchWebPageContent('https://alternate.example/article')

    expect(result).toMatchObject({
      pageUrl: 'https://alternate.example/article',
      contentUrl: 'https://alternate.example/article.md',
      title: 'Article',
      content: '# Article\n\nMarkdown body',
      discovery: 'alternate-markdown'
    })
  })

  it('probes same-origin markdown variants before HTML extraction', async () => {
    mockPages({
      'https://variant.example/docs/page.html': htmlPage('https://variant.example/docs/page.html'),
      'https://variant.example/docs/page.md': response(
        'https://variant.example/docs/page.md',
        '# Variant\n\nMarkdown body',
        'text/markdown'
      )
    })

    const result = await fetchWebPageContent('https://variant.example/docs/page.html')

    expect(result).toMatchObject({
      pageUrl: 'https://variant.example/docs/page.html',
      contentUrl: 'https://variant.example/docs/page.md',
      discovery: 'md-variant',
      content: '# Variant\n\nMarkdown body'
    })
  })

  it('representation original bypasses markdown variants', async () => {
    mockPages({
      'https://original.example/docs/page.html': htmlPage('https://original.example/docs/page.html'),
      'https://original.example/docs/page.md': response(
        'https://original.example/docs/page.md',
        '# Variant\n\nMarkdown body',
        'text/markdown'
      )
    })

    const result = await fetchWebPageContent('https://original.example/docs/page.html', { representation: 'original' })

    expect(result).toMatchObject({
      pageUrl: 'https://original.example/docs/page.html',
      contentUrl: 'https://original.example/docs/page.html',
      discovery: 'html-readability',
      representationMode: 'original'
    })
    expect(fetchedUrls()).not.toContain('https://original.example/docs/page.md')
  })

  it('negative-caches missing markdown variants', async () => {
    mockPages({
      'https://negative.example/article': htmlPage('https://negative.example/article')
    })

    await fetchWebPageContent('https://negative.example/article')
    const variantCalls = fetchedUrls().filter((url) => url === 'https://negative.example/article.md').length
    await fetchWebPageContent('https://negative.example/article')

    expect(variantCalls).toBe(1)
    expect(fetchedUrls().filter((url) => url === 'https://negative.example/article.md')).toHaveLength(1)
  })

  it('falls back to readable HTML extraction', async () => {
    mockPages({
      'https://readable.example/article': htmlPage('https://readable.example/article')
    })

    const result = await fetchWebPageContent('https://readable.example/article')

    expect(result.discovery).toBe('html-readability')
    expect(result.contentFormat).toBe('markdown')
    expect(result.content).toContain('Readable body')
  })

  it('does not let footer content displace the main document content', async () => {
    mockPages({
      'https://docs.example/guide': response(
        'https://docs.example/guide',
        `<html><head><title>Guide</title></head><body><main><h1>Guide</h1><p>Main documentation introduction and setup instructions for the guide.</p><ul><li><a href="/start">Getting started</a></li><li><a href="/reference">Reference</a></li></ul></main><footer><section><h3>Customize</h3><p>Site colors and font settings.</p><h3>Popular pages</h3><ul><li><a href="/popular">Popular documentation pages with many repeated navigation links</a></li></ul></section></footer></body></html>`,
        'text/html'
      )
    })

    const result = await fetchWebPageContent('https://docs.example/guide')

    expect(result.content).toContain('Main documentation introduction')
    expect(result.content).not.toContain('Site colors and font settings')
  })

  it('falls back to semantic main content when readability drops component sections', async () => {
    const fixture = componentHeavyDocumentHtml
    mockPages({
      'https://components.example/docs/': response('https://components.example/docs/', fixture, 'text/html')
    })

    const result = await fetchWebPageContent('https://components.example/docs/', { representation: 'original' })

    expect(result.content).toContain('Front-end applications')
    expect(result.content).toContain('Background jobs')
    expect(result.content).toContain('Durable Objects')
    expect(result.content).toContain('Browser Run')
    expect(result.content).not.toContain('Was this helpful?')
    expect(result.content).toContain('https://components.example/workers/static-assets/')
  })

  it('discovers markdown and llms resources from HTTP Link headers', async () => {
    const linkHeader =
      '</article.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby", </llms-full.txt>; rel="llms-full-txt"'
    mockPages({
      'https://headers.example/article': htmlPage('https://headers.example/article'),
      'https://headers.example/article.md': response(
        'https://headers.example/article.md',
        '# Article\n\nMarkdown body',
        'text/markdown'
      )
    })
    mockFetchRemoteText.mockImplementation((url: string) => {
      if (url === 'https://headers.example/article') {
        const page = htmlPage('https://headers.example/article')
        return Promise.resolve({ ...page, headers: { link: linkHeader } })
      }
      if (url === 'https://headers.example/article.md') {
        return Promise.resolve(response(url, '# Article\n\nMarkdown body', 'text/markdown'))
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`))
    })

    const result = await fetchWebPageContent('https://headers.example/article')

    expect(result.discovery).toBe('alternate-markdown')
    expect(result.agentResources).toEqual([
      { type: 'llms-index', url: 'https://headers.example/llms.txt', source: 'http-link' },
      { type: 'llms-full', url: 'https://headers.example/llms-full.txt', source: 'http-link' }
    ])
  })

  it('probes conventional llms.txt locations and prefers the most specific index', async () => {
    const validIndex = '# Docs\n\n## Docs\n- [Page](page.md): Page docs\n'
    mockPages({
      'https://probe.example/docs/ai/page': htmlPage('https://probe.example/docs/ai/page'),
      'https://probe.example/docs/ai/llms.txt': new Error('not found'),
      'https://probe.example/docs/llms.txt': response('https://probe.example/docs/llms.txt', validIndex, 'text/plain'),
      'https://probe.example/llms.txt': response('https://probe.example/llms.txt', validIndex, 'text/plain')
    })

    const result = await fetchWebPageContent('https://probe.example/docs/ai/page')

    expect(result.agentResources).toEqual([
      { type: 'llms-index', url: 'https://probe.example/docs/llms.txt', source: 'probe' }
    ])
  })

  it('uses X-Llms-Txt without probing conventional locations', async () => {
    mockPages({
      'https://xheader.example/docs/page': {
        ...htmlPage('https://xheader.example/docs/page'),
        headers: { 'x-llms-txt': '/docs/llms.txt' }
      }
    })

    const result = await fetchWebPageContent('https://xheader.example/docs/page')

    expect(result.agentResources).toEqual([
      { type: 'llms-index', url: 'https://xheader.example/docs/llms.txt', source: 'x-llms-txt' }
    ])
    expect(fetchedUrls().filter((url) => url.endsWith('/llms.txt'))).toHaveLength(0)
  })
})
