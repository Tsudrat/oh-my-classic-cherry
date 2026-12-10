import type { FetchedWebContent, WebAgentResource, WebContentFormat, WebRepresentationMode } from '@shared/webContent'

export type WebArtifactKind = 'page' | 'llms-index'

export type WebArtifact = {
  id: string
  topicId: string
  requestedUrl: string
  pageUrl: string
  contentUrl: string
  title: string
  content: string
  contentFormat: WebContentFormat
  contentHash: string
  fetchedAt: number
  createdAt: number
  updatedAt: number
  discovery: FetchedWebContent['discovery']
  representationMode: WebRepresentationMode
  agentResources?: WebAgentResource[]
  kind: WebArtifactKind
}
