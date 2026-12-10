export type WebContentFormat = 'markdown' | 'text'

export type FetchedWebContent = {
  requestedUrl: string
  finalUrl: string
  title: string
  content: string
  contentFormat: WebContentFormat
  fetchedAt: number
  discovery: 'direct-markdown' | 'alternate-markdown' | 'html-readability' | 'plain-text' | 'jina-reader'
}
