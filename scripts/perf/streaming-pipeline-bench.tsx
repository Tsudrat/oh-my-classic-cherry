import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import remarkAlert from 'remark-github-blockquote-alert'
import remarkMath from 'remark-math'

import rehypeHeadingIds from '../../src/renderer/src/pages/home/Markdown/plugins/rehypeHeadingIds'
import remarkDisableConstructs from '../../src/renderer/src/pages/home/Markdown/plugins/remarkDisableConstructs'
import { processLatexBrackets } from '../../src/renderer/src/utils/markdown'

type ContentKind = 'plain' | 'rich' | 'code' | 'math'

const segmenter = new Intl.Segmenter(['en-US', 'zh-CN', 'ja-JP'])

function repeatToLength(unit: string, length: number): string {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
}

function fixture(kind: ContentKind, length: number): string {
  if (kind === 'plain') {
    return repeatToLength('这是一段用于测试的连续中文文本。This is plain streaming text. ', length)
  }
  if (kind === 'code') {
    const unit =
      '\n\n```ts\nexport function example(input: number): number {\n  const value = input * 2 + Math.random()\n  return value\n}\n```\n\n一些解释文字 **加粗** 和 `inline code`。\n'
    return repeatToLength(unit, length)
  }
  if (kind === 'math') {
    const unit = '\n\n数学公式：\\[x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}\\]，还有内联 \\(e^{i\\pi}+1=0\\)。\n'
    return repeatToLength(unit, length)
  }
  const unit =
    '\n\n## 标题 Heading\n\n- 列表项目 **bold** 和 *italic*\n- [链接](https://example.com) 与 `inline code`\n\n> 引用一段内容，包含 **格式**。\n\n| A | B | C |\n|---|---:|---|\n| 1 | 2 | 3 |\n\n```ts\nconst x: number = 42\n```\n'
  return repeatToLength(unit, length)
}

function removeSvgEmptyLines(text: string): string {
  const svgPattern = /(<svg[\s\S]*?<\/svg>)/g
  return text.replace(svgPattern, (svgMatch) =>
    svgMatch
      .split('\n')
      .filter((line) => line.trim() !== '')
      .join('\n')
  )
}

function preprocess(text: string): string {
  return removeSvgEmptyLines(processLatexBrackets(text))
}

function markdownPlugins(math: boolean) {
  const remarkPlugins = [
    [remarkGfm, { singleTilde: false }] as any,
    [remarkAlert] as any,
    remarkCjkFriendly as any,
    remarkDisableConstructs(['codeIndented']) as any
  ]
  const rehypePlugins: any[] = [[rehypeHeadingIds, { prefix: 'bench-block' }] as any]
  if (math) {
    remarkPlugins.push([remarkMath, { singleDollarTextMath: true }] as any)
    rehypePlugins.push(rehypeKatex as any)
  }
  return { remarkPlugins, rehypePlugins }
}

function renderMarkdown(text: string, math: boolean): number {
  const processed = preprocess(text)
  const { remarkPlugins, rehypePlugins } = markdownPlugins(math)
  if (/<(style|p|div|span|table|svg|details|summary)/i.test(processed)) {
    rehypePlugins.unshift(rehypeRaw as any)
  }
  const html = renderToStaticMarkup(
    React.createElement(ReactMarkdown, {
      remarkPlugins,
      rehypePlugins,
      disallowedElements: ['iframe', 'script'],
      children: processed
    })
  )
  return html.length
}

function timeOnce(fn: () => void): number {
  const start = performance.now()
  fn()
  return performance.now() - start
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function measure(fn: () => void, repeats = 5): { medianMs: number; minMs: number; maxMs: number } {
  fn()
  const samples: number[] = []
  for (let i = 0; i < repeats; i++) samples.push(timeOnce(fn))
  return { medianMs: median(samples), minMs: Math.min(...samples), maxMs: Math.max(...samples) }
}

function measureStreamTotal(text: string, math: boolean, stepChars: number): { medianMs: number; renders: number } {
  const prefixes: string[] = []
  for (let n = stepChars; n < text.length; n += stepChars) prefixes.push(text.slice(0, n))
  prefixes.push(text)
  let sink = 0
  const result = measure(() => {
    for (const prefix of prefixes) sink += renderMarkdown(prefix, math)
  }, 3)
  void sink
  return { medianMs: result.medianMs, renders: prefixes.length }
}

function measureSegmentation(text: string, chunkSize: number) {
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(i, i + chunkSize))
  return measure(() => {
    let count = 0
    for (const chunk of chunks) count += Array.from(segmenter.segment(chunk)).length
    if (count < 0) throw new Error('unreachable')
  })
}

function measureQueueCopy(chunkCount: number, queuedChars: number) {
  return measure(() => {
    let queue: string[] = []
    const chars = Array.from({ length: queuedChars }, (_, i) => String.fromCharCode(97 + (i % 26)))
    for (let i = 0; i < chunkCount; i++) queue = [...queue, ...chars]
    while (queue.length) queue = queue.slice(Math.max(1, Math.floor(queue.length / 5)))
    if (queue.length < 0) throw new Error('unreachable')
  })
}

function measureSerialization(length: number) {
  const block = {
    id: 'bench-block',
    messageId: 'bench-message',
    type: 'main_text',
    createdAt: new Date(0).toISOString(),
    status: 'streaming',
    content: fixture('rich', length)
  }
  return {
    json: measure(() => JSON.stringify(block), 20),
    clone: measure(() => structuredClone(block), 20),
    bytes: Buffer.byteLength(JSON.stringify(block))
  }
}

function measureReducerLikeUpdate(length: number, blockCount: number) {
  const entities: Record<string, any> = {}
  const ids: string[] = []
  for (let i = 0; i < blockCount; i++) {
    ids.push(`block-${i}`)
    entities[`block-${i}`] = { id: `block-${i}`, content: '' }
  }
  const content = fixture('rich', length)
  return measure(() => {
    const nextEntities = { ...entities, ['block-0']: { ...entities['block-0'], content } }
    if (Object.keys(nextEntities).length !== ids.length) throw new Error('bad entities')
  }, 20)
}

async function main() {
  const lengths = [1_000, 10_000, 50_000]
  const kinds: ContentKind[] = ['plain', 'rich', 'code', 'math']
  const single: any[] = []

  for (const kind of kinds) {
    for (const length of lengths) {
      if (kind === 'math' && length === 50_000) continue
      const text = fixture(kind, length)
      const math = kind === 'math'
      const pre = measure(() => preprocess(text), 10)
      const full = measure(() => renderMarkdown(text, math), length >= 50_000 ? 3 : 5)
      const seg = measureSegmentation(text, 20)
      single.push({ kind, length, preprocessMs: pre.medianMs, markdownMs: full.medianMs, segmentationMs: seg.medianMs })
    }
  }

  const stream: any[] = []
  for (const kind of ['plain', 'rich', 'code', 'math'] as ContentKind[]) {
    const length = 10_000
    const text = fixture(kind, length)
    const result = measureStreamTotal(text, kind === 'math', 100)
    stream.push({ kind, length, stepChars: 100, renders: result.renders, totalMs: result.medianMs })
  }

  const infrastructure = {
    queueCopySmallBacklogMs: measureQueueCopy(100, 20).medianMs,
    queueCopyLargeBacklogMs: measureQueueCopy(100, 200).medianMs,
    serialization: [1_000, 10_000, 50_000].map((length) => ({ length, ...measureSerialization(length) })),
    reducerLike: [1_000, 10_000, 50_000].map((length) => ({
      length,
      blocks100Ms: measureReducerLikeUpdate(length, 100).medianMs,
      blocks1000Ms: measureReducerLikeUpdate(length, 1000).medianMs
    }))
  }

  const output = {
    meta: {
      node: process.version,
      note: 'Server-side/jsdom-free approximation of renderer JS work; excludes real DOM commit, layout, paint, IndexedDB backend, GC pauses.'
    },
    singleRender: single,
    cumulative10kBy100CharSteps: stream,
    infrastructure
  }

  console.log(JSON.stringify(output, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
