export type WebContentFormat = 'markdown' | 'text'

export type WebRepresentationMode = 'auto' | 'original'

export type WebContentDiscovery =
  | 'direct-markdown'
  | 'content-negotiation'
  | 'alternate-markdown'
  | 'md-variant'
  | 'html-readability'
  | 'plain-text'
  | 'jina-reader'

export type WebAgentResource = {
  type: 'llms-index' | 'llms-full'
  url: string
  source: 'http-link' | 'html-link' | 'probe' | 'x-llms-txt'
}

export type FetchedWebContent = {
  requestedUrl: string
  pageUrl: string
  contentUrl: string
  title: string
  content: string
  contentFormat: WebContentFormat
  fetchedAt: number
  discovery: WebContentDiscovery
  representationMode: WebRepresentationMode
  agentResources?: WebAgentResource[]
}
