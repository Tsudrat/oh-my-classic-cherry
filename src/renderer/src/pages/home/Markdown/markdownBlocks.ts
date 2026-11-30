import { Lexer } from 'marked'

const TARGET_SEGMENT_LENGTH = 1_200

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

/**
 * Splits markdown at lexer-identified top-level block boundaries and groups
 * small adjacent blocks into bounded segments. Concatenating the returned
 * segments always reproduces the input exactly; if that invariant or lexer
 * state is uncertain, the input is returned as one conservative segment.
 *
 * This is a rendering optimization, not a Markdown parser replacement. The
 * boundaries only decide where independent ReactMarkdown instances can be
 * memoized while the append-only tail keeps changing.
 */
export function splitMarkdownBlocks(markdown: string): string[] {
  if (!markdown || hasFootnoteSyntax(markdown) || hasBlockLevelHtml(markdown)) {
    return [markdown]
  }

  const lexer = new Lexer({ gfm: true })
  const tokens = lexer.blockTokens(markdown)

  // Link reference definitions can affect links in earlier blocks, so those
  // documents cannot safely be rendered as independent segments.
  if (Object.keys(lexer.tokens.links ?? {}).length > 0) {
    return [markdown]
  }

  const blocks: string[] = []
  for (const token of tokens) {
    const raw = token.raw || ''
    if (!raw) continue

    if (token.type === 'space') {
      if (blocks.length === 0) blocks.push(raw)
      else blocks[blocks.length - 1] += raw
      continue
    }

    if (blocks.length > 0 && /^\s+$/.test(blocks[blocks.length - 1])) {
      blocks[blocks.length - 1] += raw
    } else {
      blocks.push(raw)
    }
  }

  // Display math may contain blank lines. marked does not know remark-math's
  // $$ containers, so conservatively merge following blocks while a segment
  // has an odd number of unescaped $$ delimiters.
  const mathMerged: string[] = []
  for (const block of blocks) {
    if (mathMerged.length > 0 && hasOpenDisplayMath(mathMerged[mathMerged.length - 1])) {
      mathMerged[mathMerged.length - 1] += block
    } else {
      mathMerged.push(block)
    }
  }

  const segments: string[] = []
  let current = ''
  for (const block of mathMerged) {
    if (current && current.length + block.length > TARGET_SEGMENT_LENGTH) {
      segments.push(current)
      current = block
    } else {
      current += block
    }
  }
  if (current) segments.push(current)

  const result = segments.length > 0 ? segments : [markdown]
  return result.join('') === markdown ? result : [markdown]
}
