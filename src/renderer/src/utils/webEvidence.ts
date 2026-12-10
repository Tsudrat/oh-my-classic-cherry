export type WebEvidenceSnippet = {
  text: string
  start: number
  end: number
  score: number
}

export type WebContentChunk = Omit<WebEvidenceSnippet, 'score'>

const DEFAULT_CHUNK_CHARS = 1200
const DEFAULT_MAX_EVIDENCE_CHARS = 3200
const DEFAULT_MAX_SNIPPETS = 5

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function chunkWebContent(content: string, targetChars = DEFAULT_CHUNK_CHARS): WebContentChunk[] {
  if (!content) return []

  const chunks: WebContentChunk[] = []
  let chunkStart = 0

  const flush = (end: number) => {
    const start = chunkStart
    const text = content.slice(start, end).trim()
    if (!text) {
      chunkStart = end
      return
    }

    const leadingWhitespace = content.slice(start, end).length - content.slice(start, end).trimStart().length
    const trimmedStart = start + leadingWhitespace
    chunks.push({ text, start: trimmedStart, end: trimmedStart + text.length })
    chunkStart = end
  }

  const paragraphPattern = /\n\s*\n/g
  let paragraphStart = 0
  let match: RegExpExecArray | null

  while ((match = paragraphPattern.exec(content)) !== null) {
    const paragraphEnd = match.index + match[0].length
    let cursor = paragraphStart

    while (cursor < paragraphEnd) {
      const hardEnd = Math.min(cursor + targetChars, paragraphEnd)
      if (hardEnd - chunkStart >= targetChars) {
        flush(hardEnd)
      }
      cursor = hardEnd
    }

    if (paragraphEnd - chunkStart >= targetChars) {
      flush(paragraphEnd)
    }

    paragraphStart = paragraphEnd
  }

  if (chunkStart < content.length) {
    let cursor = Math.max(paragraphStart, chunkStart)
    while (cursor < content.length) {
      const hardEnd = Math.min(cursor + targetChars, content.length)
      if (hardEnd - chunkStart >= targetChars || hardEnd === content.length) {
        flush(hardEnd)
      }
      cursor = hardEnd
    }
  }

  return chunks
}

export function extractQueryTerms(question: string): { terms: string[]; phrase?: string } {
  const normalized = question.toLowerCase().trim()
  const terms = new Set<string>()

  for (const match of normalized.matchAll(/[\p{L}\p{N}_]{2,}/gu)) {
    const term = match[0]
    if (!/[\u3400-\u9fff]/u.test(term)) {
      terms.add(term)
    }
  }

  for (const match of normalized.matchAll(/[\u3400-\u9fff]{2,}/gu)) {
    const run = match[0]
    if (run.length <= 6) terms.add(run)
    for (let index = 0; index < run.length - 1; index += 1) {
      terms.add(run.slice(index, index + 2))
    }
  }

  return {
    terms: Array.from(terms).slice(0, 40),
    phrase: normalized.length >= 8 ? normalized : undefined
  }
}

export function scoreChunk(text: string, terms: string[], phrase?: string): number {
  const lower = text.toLowerCase()
  let score = 0

  if (phrase && lower.includes(phrase)) {
    score += 8
  }

  for (const term of terms) {
    let index = lower.indexOf(term)
    if (index === -1) continue

    const weight = term.length >= 4 ? 2 : 1
    score += weight
    while (index !== -1) {
      index = lower.indexOf(term, index + term.length)
      if (index !== -1) score += weight * 0.25
    }
  }

  return score
}

export function selectWebEvidence(
  content: string,
  question: string,
  options: { maxChars?: number; maxSnippets?: number; chunkChars?: number } = {}
): WebEvidenceSnippet[] {
  const chunks = chunkWebContent(content, options.chunkChars)
  if (chunks.length === 0) return []

  const { terms, phrase } = extractQueryTerms(question)
  const scored = chunks
    .map((chunk) => ({ ...chunk, score: scoreChunk(chunk.text, terms, phrase) }))
    .sort((a, b) => b.score - a.score || a.start - b.start)

  const maxChars = options.maxChars ?? DEFAULT_MAX_EVIDENCE_CHARS
  const maxSnippets = options.maxSnippets ?? DEFAULT_MAX_SNIPPETS
  const selected: WebEvidenceSnippet[] = []
  let usedChars = 0

  for (const chunk of scored) {
    if (selected.length >= maxSnippets) break
    if (selected.length > 0 && chunk.score <= 0) break
    if (usedChars + chunk.text.length > maxChars) {
      const remaining = maxChars - usedChars
      if (remaining < 240) break
      const text = chunk.text.slice(0, remaining).trimEnd()
      if (text) {
        selected.push({ ...chunk, text, end: chunk.start + text.length })
      }
      break
    }

    selected.push(chunk)
    usedChars += chunk.text.length
  }

  if (selected.length === 0) {
    const first = chunks[0]
    selected.push({
      ...first,
      text: first.text.slice(0, maxChars),
      end: first.start + Math.min(first.text.length, maxChars),
      score: 0
    })
  }

  return selected.sort((a, b) => a.start - b.start)
}

export function readWebContentRange(content: string, start: number, length = 2400): WebEvidenceSnippet {
  const safeStart = clamp(Math.floor(start), 0, Math.max(content.length - 1, 0))
  const safeLength = clamp(Math.floor(length), 1, 6000)
  const end = Math.min(content.length, safeStart + safeLength)

  return {
    text: content.slice(safeStart, end),
    start: safeStart,
    end,
    score: 0
  }
}

export function findInWebContent(
  content: string,
  query: string,
  options: { contextChars?: number; maxResults?: number } = {}
): WebEvidenceSnippet[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const contextChars = options.contextChars ?? 450
  const maxResults = options.maxResults ?? 5
  const lower = content.toLowerCase()
  const results: WebEvidenceSnippet[] = []
  let index = lower.indexOf(needle)

  while (index !== -1 && results.length < maxResults) {
    const start = clamp(index - contextChars, 0, content.length)
    const end = clamp(index + needle.length + contextChars, 0, content.length)
    results.push({ text: content.slice(start, end), start, end, score: 1 })
    index = lower.indexOf(needle, index + needle.length)
  }

  if (results.length > 0) return results

  return selectWebEvidence(content, query, { maxSnippets: maxResults })
}
