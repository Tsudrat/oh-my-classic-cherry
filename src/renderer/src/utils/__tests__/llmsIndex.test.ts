import { describe, expect, it } from 'vitest'

import { parseLlmsIndexEntries, selectLlmsIndexEntries } from '../llmsIndex'

const INDEX = `# Example Docs

> Example documentation for agents.

Base URL: https://example.com/docs/

## Getting started
- [Install](install.md): setup commands and package installation
- [Quick start](quickstart.md): build a first app

## Reference
- [API](../api.md): complete API surface
- Plain text without a link
- [Unsafe](javascript:alert(1)): must be ignored
`

describe('llmsIndex', () => {
  it('parses sections, markdown links, notes, and relative URLs', () => {
    const entries = parseLlmsIndexEntries(INDEX, 'https://example.com/docs/llms.txt')

    expect(entries).toHaveLength(3)
    expect(entries[0]).toMatchObject({
      title: 'Install',
      url: 'https://example.com/docs/install.md',
      note: 'setup commands and package installation',
      section: 'Getting started'
    })
    expect(entries[1]).toMatchObject({
      title: 'Quick start',
      url: 'https://example.com/docs/quickstart.md',
      section: 'Getting started'
    })
    expect(entries[2]).toMatchObject({
      title: 'API',
      url: 'https://example.com/api.md',
      note: 'complete API surface',
      section: 'Reference'
    })
    expect(entries[0].start).toBeLessThan(entries[0].end)
    expect(entries[0].end).toBeLessThan(entries[1].start)
  })

  it('selects query-relevant entries instead of returning the whole index', () => {
    const entries = selectLlmsIndexEntries(INDEX, 'https://example.com/docs/llms.txt', 'how do I install packages')

    expect(entries.length).toBeGreaterThan(0)
    expect(entries[0].title).toBe('Install')
    expect(entries.map((entry) => entry.title)).not.toContain('Plain text without a link')
  })

  it('honors entry and character budgets', () => {
    const entries = selectLlmsIndexEntries(INDEX, 'https://example.com/docs/llms.txt', '', {
      maxEntries: 2,
      maxChars: 80
    })

    expect(entries).toHaveLength(1)
  })
})
