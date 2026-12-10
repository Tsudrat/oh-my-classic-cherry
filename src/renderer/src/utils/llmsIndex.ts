import { extractQueryTerms, scoreChunk } from './webEvidence'

export type LlmsIndexEntry = {
  title: string
  url: string
  note?: string
  section?: string
  start: number
  end: number
}

function resolveUrl(url: string, baseUrl: string): string | undefined {
  try {
    const resolved = new URL(url, baseUrl)
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return undefined
    return resolved.toString()
  } catch {
    return undefined
  }
}

function indexBaseUrl(content: string, fallbackUrl: string): string {
  const configured = content.match(/^Base URL:\s*(\S+)\s*$/im)?.[1]
  if (!configured) return fallbackUrl

  try {
    const url = new URL(configured, fallbackUrl)
    if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`
    return url.toString()
  } catch {
    return fallbackUrl
  }
}

export function parseLlmsIndexEntries(content: string, sourceUrl: string): LlmsIndexEntry[] {
  const entries: LlmsIndexEntry[] = []
  const baseUrl = indexBaseUrl(content, sourceUrl)
  let section: string | undefined
  let offset = 0

  for (const line of content.split('\n')) {
    const lineStart = offset
    offset += line.length + 1

    const sectionMatch = line.match(/^##\s+(.+)\s*$/)
    if (sectionMatch) {
      section = sectionMatch[1].trim()
      continue
    }

    const entryMatch = line.match(/^\s*-\s+\[([^\]]+)\]\(([^)\s]+)\)\s*(?::\s*(.*))?$/)
    if (!entryMatch) continue

    const url = resolveUrl(entryMatch[2], baseUrl)
    if (!url) continue

    entries.push({
      title: entryMatch[1].trim(),
      url,
      note: entryMatch[3]?.trim() || undefined,
      section,
      start: lineStart,
      end: lineStart + line.length
    })
  }

  return entries
}

export function formatLlmsIndexEntry(entry: LlmsIndexEntry): string {
  const note = entry.note ? `: ${entry.note}` : ''
  const section = entry.section ? ` (section: ${entry.section})` : ''
  return `- [${entry.title}](${entry.url})${note}${section}`
}

export function selectLlmsIndexEntries(
  content: string,
  sourceUrl: string,
  question: string,
  options: { maxEntries?: number; maxChars?: number } = {}
): LlmsIndexEntry[] {
  const entries = parseLlmsIndexEntries(content, sourceUrl)
  if (entries.length === 0) return []

  const { terms, phrase } = extractQueryTerms(question)
  const scored = entries.map((entry, index) => ({
    entry,
    index,
    score: scoreChunk(`${entry.title}\n${entry.note ?? ''}\n${entry.section ?? ''}\n${entry.url}`, terms, phrase)
  }))
  const positive = scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
  const ordered = (positive.length > 0 ? positive : scored.sort((a, b) => a.index - b.index)).map((item) => item.entry)

  const maxEntries = options.maxEntries ?? 8
  const maxChars = options.maxChars ?? 1800
  const selected: LlmsIndexEntry[] = []
  let usedChars = 0

  for (const entry of ordered) {
    if (selected.length >= maxEntries) break
    const formattedLength = formatLlmsIndexEntry(entry).length
    if (selected.length > 0 && usedChars + formattedLength > maxChars) break
    selected.push(entry)
    usedChars += formattedLength
  }

  return selected
}
