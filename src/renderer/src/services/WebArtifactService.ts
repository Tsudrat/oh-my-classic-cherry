import { db } from '@renderer/databases'
import type { WebArtifact } from '@renderer/types/webArtifact'
import {
  findInWebContent,
  readWebContentRange,
  selectWebEvidence,
  type WebEvidenceSnippet
} from '@renderer/utils/webEvidence'
import type { FetchedWebContent, WebRepresentationMode } from '@shared/webContent'

import { fetchJinaReaderWebContent } from './JinaReaderService'

async function sha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(input))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index))
    hash = (hash * prime) & 0xffffffffffffffffn
  }
  return hash.toString(16).padStart(16, '0')
}

export async function createWebArtifactId(topicId: string, url: string): Promise<string> {
  const hash = await sha256Hex(`${topicId}\n${url}`)
  return `wa_${hash.slice(0, 20)}`
}

async function createWebArtifactStorageId(
  topicId: string,
  url: string,
  representationMode: WebRepresentationMode
): Promise<string> {
  return createWebArtifactId(topicId, `${representationMode}\n${url}`)
}

function artifactKind(contentUrl: string): 'page' | 'llms-index' {
  try {
    return new URL(contentUrl).pathname.toLowerCase().endsWith('/llms.txt') ? 'llms-index' : 'page'
  } catch {
    return 'page'
  }
}

export async function saveFetchedWebArtifact(topicId: string, fetched: FetchedWebContent): Promise<WebArtifact> {
  const id = await createWebArtifactStorageId(topicId, fetched.requestedUrl, fetched.representationMode)
  const contentHash = await sha256Hex(fetched.content)
  const existing = await db.web_artifacts.get(id)
  const now = Date.now()

  const artifact: WebArtifact = {
    id,
    topicId,
    requestedUrl: fetched.requestedUrl,
    pageUrl: fetched.pageUrl,
    contentUrl: fetched.contentUrl,
    title: fetched.title,
    content: fetched.content,
    contentFormat: fetched.contentFormat,
    contentHash,
    fetchedAt: fetched.fetchedAt,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing?.contentHash === contentHash ? existing.updatedAt : now,
    discovery: fetched.discovery,
    representationMode: fetched.representationMode,
    agentResources: fetched.agentResources,
    kind: artifactKind(fetched.contentUrl)
  }

  await db.web_artifacts.put(artifact)
  return artifact
}

function canFallbackToJina(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return !/unsafe|invalid url|private|local/i.test(message)
}

async function getConfiguredJinaApiKey(): Promise<string | undefined> {
  const { default: store } = await import('@renderer/store')
  const provider = store.getState().websearch.providers.find((provider) => provider.id === 'jina')
  return provider?.apiKey?.trim() || undefined
}

async function fetchWithJinaFallback(
  url: string,
  representationMode: WebRepresentationMode
): Promise<FetchedWebContent | undefined> {
  const apiKey = await getConfiguredJinaApiKey()
  if (!apiKey) return undefined
  return fetchJinaReaderWebContent(url, apiKey, representationMode)
}

export async function fetchAndSaveWebArtifact(
  topicId: string,
  url: string,
  representationMode: WebRepresentationMode = 'auto'
): Promise<WebArtifact> {
  let fetched: FetchedWebContent

  try {
    fetched = await window.api.webContent.fetch(url, representationMode)
  } catch (error) {
    if (!canFallbackToJina(error)) throw error
    try {
      const fallback = await fetchWithJinaFallback(url, representationMode)
      if (!fallback) throw error
      fetched = fallback
    } catch {
      throw error
    }
  }

  if (fetched.content.length < 120) {
    try {
      fetched = (await fetchWithJinaFallback(url, representationMode)) ?? fetched
    } catch {
      // Keep the direct extraction when the fallback is unavailable.
    }
  }

  return saveFetchedWebArtifact(topicId, fetched)
}

export async function getWebArtifact(id: string): Promise<WebArtifact | undefined> {
  return db.web_artifacts.get(id)
}

export async function getWebArtifactByUrl(topicId: string, url: string): Promise<WebArtifact | undefined> {
  return db.web_artifacts.where('[topicId+contentUrl]').equals([topicId, url]).first()
}

export function selectArtifactEvidence(
  artifact: WebArtifact,
  question: string,
  options?: { maxChars?: number; maxSnippets?: number }
): WebEvidenceSnippet[] {
  return selectWebEvidence(artifact.content, question, options)
}

export function readArtifactRange(artifact: WebArtifact, start: number, length?: number): WebEvidenceSnippet {
  return readWebContentRange(artifact.content, start, length)
}

export function findInArtifact(
  artifact: WebArtifact,
  query: string,
  options?: { contextChars?: number; maxResults?: number }
): WebEvidenceSnippet[] {
  return findInWebContent(artifact.content, query, options)
}
