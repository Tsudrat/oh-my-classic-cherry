import { describe, expect, it } from 'vitest'

import { createMarkdownSegmenter, splitMarkdownBlocks } from '../markdownBlocks'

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

describe('createMarkdownSegmenter', () => {
  it('keeps segment keys stable while markdown is appended', () => {
    const markdown = repeatToLength(richUnit, 5_500)
    const segmenter = createMarkdownSegmenter()
    let text = ''
    const snapshots: ReturnType<typeof segmenter.update>[] = []

    for (let index = 0; index < markdown.length; index += 97) {
      text = markdown.slice(0, Math.min(markdown.length, index + 97))
      snapshots.push(segmenter.update(text).map((segment) => ({ ...segment })))
    }

    const finalSegments = snapshots[snapshots.length - 1]
    expect(finalSegments.length).toBeGreaterThan(3)
    expect(finalSegments.map((segment) => segment.content).join('')).toBe(markdown)

    const finalKeys = finalSegments.map((segment) => segment.key)
    expect(new Set(finalKeys).size).toBe(finalKeys.length)
    expect(finalKeys[0]).toBe(snapshots[0][0].key)

    for (const key of finalKeys.slice(0, -1)) {
      const firstAppearance = snapshots.findIndex((snapshot) => snapshot.some((segment) => segment.key === key))
      expect(firstAppearance).toBeGreaterThanOrEqual(0)
      for (const snapshot of snapshots.slice(firstAppearance)) {
        expect(snapshot.some((segment) => segment.key === key)).toBe(true)
      }
    }
  })

  it('does not move a growing code block when the following block starts', () => {
    const prefix = `${'para **bold** '.repeat(20)}\n\n`
    const code = `\`\`\`ts\n${'const x = 1\n'.repeat(200)}\`\`\`\n\n`
    const suffix = 'afterward'
    const segmenter = createMarkdownSegmenter()

    segmenter.update(prefix)
    const whileStreaming = segmenter.update(prefix + code.slice(0, 1_000)).map((segment) => ({ ...segment }))
    const afterSuffixStarts = segmenter.update(prefix + code + suffix).map((segment) => ({ ...segment }))

    expect(whileStreaming).toHaveLength(1)
    expect(afterSuffixStarts).toHaveLength(2)
    expect(afterSuffixStarts[0].key).toBe(whileStreaming[0].key)
    expect(afterSuffixStarts[0].content).toBe(prefix + code)
    expect(afterSuffixStarts[1].content).toBe(suffix)
  })

  it('resets segmentation when content is not append-only', () => {
    const segmenter = createMarkdownSegmenter()
    const initial = segmenter.update('before\n\n').map((segment) => ({ ...segment }))
    const replacement = segmenter.update('replacement').map((segment) => ({ ...segment }))

    expect(replacement).toHaveLength(1)
    expect(replacement[0].content).toBe('replacement')
    expect(replacement[0].key).not.toBe(initial[0].key)
  })
})
