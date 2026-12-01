import { Lexer } from 'marked'

const TARGET_SEGMENT_LENGTH = 1_200

interface LexedBlock {
  raw: string
  type: string
}

export interface StableMarkdownSegment {
  key: string
  content: string
}

const countUnescaped = (text: string, needle: string) => {
  let count = 0
  let index = 0
  while ((index = text.indexOf(needle, index)) !== -1) {
    let slashCount = 0
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor--) slashCount++
    if (slashCount % 2 === 0) count++
    index += needle.length
  }
  return count
}

const hasOpenDisplayMath = (text: string) => countUnescaped(text, '$$') % 2 === 1

const hasBlockLevelHtml = (markdown: string) => /(?:^|\n)[ \t]{0,3}<\/?[A-Za-z][^>\n]*>/.test(markdown)

const hasFootnoteSyntax = (markdown: string) => markdown.includes('[^')

const hasLinkReferenceDefinition = (markdown: string) => /(?:^|\n)[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S/.test(markdown)

/**
 * Lexes one piece of markdown into top-level block units whose concatenation
 * is exactly the input. Space tokens are attached to the preceding block, and
 * display-math-looking regions are merged because marked does not understand
 * remark-math's $$ containers.
 */
const lexBlockUnits = (markdown: string): LexedBlock[] => {
  if (!markdown) return []

  const lexer = new Lexer({ gfm: true })
  const tokens = lexer.blockTokens(markdown)
  const blocks: LexedBlock[] = []

  for (const token of tokens) {
    const raw = token.raw || ''
    if (!raw) continue

    if (token.type === 'space') {
      if (blocks.length === 0) blocks.push({ raw, type: 'space' })
      else blocks[blocks.length - 1].raw += raw
      continue
    }

    if (blocks.length === 1 && blocks[0].type === 'space') {
      blocks[0] = { raw: blocks[0].raw + raw, type: token.type }
    } else {
      blocks.push({ raw, type: token.type })
    }
  }

  const mathMerged: LexedBlock[] = []
  for (const block of blocks) {
    const previous = mathMerged[mathMerged.length - 1]
    if (previous && hasOpenDisplayMath(previous.raw)) {
      previous.raw += block.raw
    } else {
      mathMerged.push({ ...block })
    }
  }

  return mathMerged.map((block) => block.raw).join('') === markdown ? mathMerged : [{ raw: markdown, type: 'text' }]
}

/**
 * Creates a stateful append-only markdown segmenter.
 *
 * Once rendered content has been assigned to a segment, later appends never
 * move it to an earlier or later segment. A segment is closed only at a lexer
 * block boundary after it reaches the target size; the already displayed part
 * stays in the same keyed segment, while newly arriving content continues in a
 * new tail segment. This avoids remounting complex markdown children (notably
 * code views) just because the growing document crossed a segment threshold.
 *
 * This is a rendering optimization, not a Markdown parser replacement. Inputs
 * with cross-block constructs conservatively use one segment.
 */
export function createMarkdownSegmenter() {
  let source = ''
  let segments: StableMarkdownSegment[] = []
  let nextId = 0
  let singleSegment = false

  const createSegment = (content = ''): StableMarkdownSegment => ({
    key: `markdown-segment-${nextId++}`,
    content
  })

  const reset = () => {
    source = ''
    segments = [createSegment()]
    singleSegment = false
  }

  const splitTail = () => {
    for (let guard = 0; guard < 1_000; guard++) {
      const tail = segments[segments.length - 1]
      if (!tail?.content) return

      const units = lexBlockUnits(tail.content)
      if (units.length < 2) return

      let splitEnd = 0
      let offset = 0
      for (let index = 0; index < units.length - 1; index++) {
        offset += units[index].raw.length
        if (offset >= TARGET_SEGMENT_LENGTH) {
          splitEnd = offset
          break
        }
      }

      if (!splitEnd) return

      const head = tail.content.slice(0, splitEnd)
      const rest = tail.content.slice(splitEnd)
      if (!head || !rest || head + rest !== tail.content) return

      segments[segments.length - 1] = { key: tail.key, content: head }
      segments.push(createSegment(rest))
    }
  }

  const update = (markdown: string): StableMarkdownSegment[] => {
    if (segments.length === 0 || !markdown.startsWith(source)) {
      reset()
    }

    if (hasFootnoteSyntax(markdown) || hasBlockLevelHtml(markdown) || hasLinkReferenceDefinition(markdown)) {
      if (!singleSegment) {
        const key = segments.length === 1 ? segments[0].key : createSegment().key
        segments = [{ key, content: markdown }]
        singleSegment = true
      } else {
        segments = [{ key: segments[0].key, content: markdown }]
      }
      source = markdown
      return segments
    }

    const delta = markdown.slice(source.length)
    if (delta) {
      const tail = segments[segments.length - 1]
      segments[segments.length - 1] = { key: tail.key, content: tail.content + delta }
      splitTail()
    }

    source = markdown
    return segments
  }

  reset()

  return { update }
}

/**
 * Stateless convenience wrapper used by tests and non-streaming callers. The
 * streaming renderer should prefer createMarkdownSegmenter so segment keys and
 * boundaries remain append-stable across incremental updates.
 */
export function splitMarkdownBlocks(markdown: string): string[] {
  const segmenter = createMarkdownSegmenter()
  return segmenter.update(markdown).map((segment) => segment.content)
}
