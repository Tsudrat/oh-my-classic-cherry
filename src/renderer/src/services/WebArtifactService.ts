import { db } from '@renderer/databases'
import type { WebArtifact } from '@renderer/types/webArtifact'
import {
  findInWebContent,
  readWebContentRange,
  selectWebEvidence,
  type WebEvidenceSnippet
} from '@renderer/utils/webEvidence'
import type { FetchedWebContent } from '@shared/webContent'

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

export async function saveFetchedWebArtifact(topicId: string, fetched: FetchedWebContent): Promise<WebArtifact> {
  const id = await createWebArtifactId(topicId, fetched.finalUrl)
  const contentHash = await sha256Hex(fetched.content)
  const existing = await db.web_artifacts.get(id)
  const now = Date.now()

  const artifact: WebArtifact = {
    id,
    topicId,
    requestedUrl: fetched.requestedUrl,
    finalUrl: fetched.finalUrl,
    title: fetched.title,
    content: fetched.content,
    contentFormat: fetched.contentFormat,
    contentHash,
    fetchedAt: fetched.fetchedAt,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing?.contentHash === contentHash ? existing.updatedAt : now,
    discovery: fetched.discovery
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

async function fetchWithJinaFallback(url: string): Promise<FetchedWebContent | undefined> {
  const apiKey = await getConfiguredJinaApiKey()
  if (!apiKey) return undefined
  return fetchJinaReaderWebContent(url, apiKey)
}

export async function fetchAndSaveWebArtifact(topicId: string, url: string): Promise<WebArtifact> {
  let fetched: FetchedWebContent

  try {
    fetched = await window.api.webContent.fetch(url)
  } catch (error) {
    if (!canFallbackToJina(error)) throw error
    try {
      const fallback = await fetchWithJinaFallback(url)
      if (!fallback) throw error
      fetched = fallback
    } catch {
      throw error
    }
  }

  if (fetched.content.length < 120) {
    try {
      fetched = (await fetchWithJinaFallback(url)) ?? fetched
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
  return db.web_artifacts.where('[topicId+finalUrl]').equals([topicId, url]).first()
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
