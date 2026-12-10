import { describe, expect, it } from 'vitest'

import { chunkWebContent, findInWebContent, readWebContentRange, selectWebEvidence } from '../webEvidence'

describe('webEvidence', () => {
  it('chunks content with source offsets that reconstruct chunk text', () => {
    const content = `${'intro paragraph. '.repeat(80)}\n\n${'details paragraph. '.repeat(100)}`
    const chunks = chunkWebContent(content, 500)

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(content.slice(chunk.start, chunk.end)).toBe(chunk.text)
    }
  })

  it('selects query-relevant evidence instead of always returning the beginning', () => {
    const content = [
      'This introduction talks about unrelated release notes and product marketing.',
      'TypeScript 5.9 introduces import defer, minimal module resolution, and expandable hovers.',
      'The final section is unrelated closing material.'
    ].join('\n\n')

    const evidence = selectWebEvidence(content, 'What is new in TypeScript 5.9?', { chunkChars: 100 })

    expect(evidence.length).toBeGreaterThan(0)
    expect(evidence.some((snippet) => snippet.text.includes('import defer'))).toBe(true)
  })

  it('finds exact matches with surrounding context and stable offsets', () => {
    const content = `alpha\n\n${'x'.repeat(600)}needle in the middle${'y'.repeat(600)}\n\nomega`
    const [match] = findInWebContent(content, 'needle in the middle', { contextChars: 80 })

    expect(match.text).toContain('needle in the middle')
    expect(content.slice(match.start, match.end)).toBe(match.text)
  })

  it('reads bounded ranges from artifact content', () => {
    const content = '0123456789abcdef'
    const range = readWebContentRange(content, 4, 5)

    expect(range).toMatchObject({ text: '45678', start: 4, end: 9 })
  })
})
