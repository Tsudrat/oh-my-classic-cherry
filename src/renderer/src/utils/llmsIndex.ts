import { extractQueryTerms } from './webEvidence'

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

const LLMS_ENTRY_NOTE_MAX_CHARS = 160
const MAX_SAME_TITLE_ENTRIES = 2

function clipNote(text: string): string {
  return text.length <= LLMS_ENTRY_NOTE_MAX_CHARS ? text : `${text.slice(0, LLMS_ENTRY_NOTE_MAX_CHARS).trimEnd()}…`
}

export function formatLlmsIndexEntry(entry: LlmsIndexEntry): string {
  const note = entry.note ? `: ${clipNote(entry.note)}` : ''
  const section = entry.section ? ` (section: ${entry.section})` : ''
  return `- [${entry.title}](${entry.url})${note}${section}`
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countTermOccurrences(text: string, term: string): number {
  const normalizedTerm = term.toLowerCase()
  if (!normalizedTerm) return 0

  const normalizedText = text.toLowerCase()
  const isLatinLike = /^[\p{L}\p{N}_]+$/u.test(normalizedTerm) && !/[\u3400-\u9fff\uf900-\ufaff]/u.test(normalizedTerm)
  if (isLatinLike) {
    const prefix = normalizedTerm.length >= 4 ? '[\\p{L}\\p{N}_]{0,5}' : ''
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_])${escapeRegExp(normalizedTerm)}${prefix}(?=$|[^\\p{L}\\p{N}_])`,
      'giu'
    )
    return Array.from(normalizedText.matchAll(pattern)).length
  }

  let count = 0
  let index = normalizedText.indexOf(normalizedTerm)
  while (index !== -1) {
    count += 1
    index = normalizedText.indexOf(normalizedTerm, index + normalizedTerm.length)
  }
  return count
}

type LlmsScoredEntry = {
  entry: LlmsIndexEntry
  index: number
  rawScore: number
  score: number
  termScores: Map<string, number>
}

function scoreLlmsEntries(entries: LlmsIndexEntry[], terms: string[]): LlmsScoredEntry[] {
  const documentFrequency = new Map<string, number>()
  for (const term of terms) {
    const frequency = entries.filter((entry) =>
      countTermOccurrences(`${entry.title}\n${entry.note ?? ''}\n${entry.section ?? ''}\n${entry.url}`, term)
    ).length
    documentFrequency.set(term, frequency)
  }

  const scored = entries.map((entry, index) => {
    let rawScore = 0
    const termScores = new Map<string, number>()
    const fields: Array<[string, number]> = [
      [entry.title, 6],
      [entry.note ?? '', 2.5],
      [entry.url, 1.2],
      [entry.section ?? '', 0.5]
    ]

    for (const term of terms) {
      const frequency = documentFrequency.get(term) ?? 0
      const inverseDocumentFrequency = Math.log(1 + (entries.length - frequency + 0.5) / (frequency + 0.5))
      let termScore = 0

      for (const [text, weight] of fields) {
        const count = countTermOccurrences(text, term)
        if (count > 0) {
          termScore += weight * ((count * 2.2) / (count + 1.2))
        }
      }
      const weightedTermScore = termScore * inverseDocumentFrequency
      if (weightedTermScore > 0) termScores.set(term, weightedTermScore)
      rawScore += weightedTermScore
    }

    return { entry, index, rawScore, score: rawScore, termScores }
  })

  const maxRawScore = Math.max(...scored.map((item) => item.rawScore), 1)
  for (const item of scored) {
    const retrievalScore = item.rawScore / maxRawScore
    const curationScore = 1 - item.index / Math.max(entries.length, 1)
    item.score = 0.65 * retrievalScore + 0.35 * curationScore
    for (const [term, termScore] of item.termScores) {
      item.termScores.set(term, (termScore / maxRawScore) * 0.65)
    }
  }

  return scored
}

function capRepeatedTitles(scored: LlmsScoredEntry[]): LlmsScoredEntry[] {
  const titleCounts = new Map<string, number>()
  return scored.filter((item) => {
    const key = item.entry.title.trim().toLowerCase()
    const count = titleCounts.get(key) ?? 0
    if (count >= MAX_SAME_TITLE_ENTRIES) return false
    titleCounts.set(key, count + 1)
    return true
  })
}

function selectDiverseEntries(candidates: LlmsScoredEntry[], maxEntries: number): LlmsScoredEntry[] {
  const selected: LlmsScoredEntry[] = []
  const coveredTerms = new Map<string, number>()

  while (selected.length < maxEntries) {
    let best: LlmsScoredEntry | undefined
    let bestAdjustedScore = 0

    for (const candidate of candidates) {
      if (selected.includes(candidate)) continue

      let adjustedScore = candidate.score
      for (const [term, termScore] of candidate.termScores) {
        const coveredCount = coveredTerms.get(term) ?? 0
        if (coveredCount > 0) {
          adjustedScore -= termScore * (coveredCount >= 2 ? 0.55 : 0.35)
        }
      }

      if (adjustedScore > bestAdjustedScore) {
        best = candidate
        bestAdjustedScore = adjustedScore
      }
    }

    if (!best) break
    selected.push(best)
    for (const term of best.termScores.keys()) {
      coveredTerms.set(term, (coveredTerms.get(term) ?? 0) + 1)
    }
  }

  return selected.sort((a, b) => b.score - a.score || a.index - b.index)
}

export function selectLlmsIndexEntries(
  content: string,
  sourceUrl: string,
  question: string,
  options: { maxEntries?: number; maxChars?: number } = {}
): LlmsIndexEntry[] {
  const entries = parseLlmsIndexEntries(content, sourceUrl)
  if (entries.length === 0) return []

  const { terms } = extractQueryTerms(question)
  const scored = scoreLlmsEntries(entries, terms)
  const positive = capRepeatedTitles(
    scored.filter((item) => item.rawScore > 0).sort((a, b) => b.score - a.score || a.index - b.index)
  )

  const maxEntries = options.maxEntries ?? 8
  const maxChars = options.maxChars ?? 1800
  const ranked =
    positive.length > 0 ? selectDiverseEntries(positive, maxEntries * 3) : scored.sort((a, b) => a.index - b.index)
  const ordered = ranked.map((item) => item.entry)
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
