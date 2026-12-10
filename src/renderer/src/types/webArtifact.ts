import type { FetchedWebContent, WebContentFormat } from '@shared/webContent'

export type WebArtifact = {
  id: string
  topicId: string
  requestedUrl: string
  finalUrl: string
  title: string
  content: string
  contentFormat: WebContentFormat
  contentHash: string
  fetchedAt: number
  createdAt: number
  updatedAt: number
  discovery: FetchedWebContent['discovery']
}
