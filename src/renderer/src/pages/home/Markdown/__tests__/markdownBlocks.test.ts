import { describe, expect, it } from 'vitest'

import { splitMarkdownBlocks } from '../markdownBlocks'

const richUnit =
  '\n\n## 标题 Heading\n\n- 列表项目 **bold** 和 *italic*\n- [链接](https://example.com) 与 `inline code`\n\n> 引用一段内容，包含 **格式**。\n\n| A | B | C |\n|---|---:|---|\n| 1 | 2 | 3 |\n\n```ts\nconst x: number = 42\n```\n'

const repeatToLength = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length)

describe('splitMarkdownBlocks', () => {
  it('returns small documents as one segment', () => {
    expect(splitMarkdownBlocks('# hello\n\nworld')).toEqual(['# hello\n\nworld'])
    expect(splitMarkdownBlocks('')).toEqual([''])
  })

  it('splits long documents while preserving the exact input', () => {
    const markdown = repeatToLength(richUnit, 8_000)
    const segments = splitMarkdownBlocks(markdown)

    expect(segments.length).toBeGreaterThan(3)
    expect(segments.join('')).toBe(markdown)
    expect(segments.every((segment) => segment.length <= 1_200 || segment.includes('```'))).toBe(true)
  })

  it('keeps leading segments stable when markdown is appended', () => {
    const shortMarkdown = repeatToLength(richUnit, 4_000)
    const longMarkdown = repeatToLength(richUnit, 8_000)
    const shortSegments = splitMarkdownBlocks(shortMarkdown)
    const longSegments = splitMarkdownBlocks(longMarkdown)

    expect(longSegments.slice(0, shortSegments.length - 1)).toEqual(shortSegments.slice(0, -1))
  })

  it('merges display math across blank lines', () => {
    const markdown = `before\n\n$$\na+b\n\n$$\n\nafter`
    const segments = splitMarkdownBlocks(markdown)

    expect(segments.join('')).toBe(markdown)
    expect(segments.some((segment) => segment.includes('$$\na+b\n\n$$'))).toBe(true)
  })

  it('falls back to one segment for cross-block link references', () => {
    const markdown = '[ref]: https://example.com\n\nuse [link][ref]\n\n'.repeat(100)
    expect(splitMarkdownBlocks(markdown)).toEqual([markdown])
  })

  it('falls back to one segment for block-level html', () => {
    const markdown = '<div>\nraw html\n</div>\n\n'.repeat(100)
    expect(splitMarkdownBlocks(markdown)).toEqual([markdown])
  })
})
