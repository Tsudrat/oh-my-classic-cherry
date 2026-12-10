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

  it('balances rare terms, curated order, and duplicate titles', () => {
    const workersIndex = `# Workers

## Getting started
- [Dashboard](workers/get-started/dashboard/index.md): Create and deploy a Cloudflare Worker using the dashboard
- [CLI](workers/get-started/guide/index.md): Set up and deploy your first Cloudflare Worker using Wrangler

## Static assets
- [Worker script](workers/static-assets/routing/worker-script/index.md): How a Worker script influences asset routing
- [Migrate from Vercel](workers/static-assets/migration-guides/vercel-to-workers/index.md): Move Vercel KV and apps to Cloudflare Workers

## Deployments
- [Deployments and version skew](workers/versions-and-deployments/version-skew/index.md): Understand asset mismatches during deployment changes
- [Deployment management](workers/versions-and-deployments/deployment-management/index.md): Control how versions are deployed

## Runtime APIs
- [KV](kv/api/index.md): Global key-value data storage

## Testing
- [KV](workers/testing/miniflare/storage/kv/index.md)

## Wrangler
- [KV](workers/wrangler/commands/kv/index.md): Wrangler commands for managing Workers KV namespaces
`

    const entries = selectLlmsIndexEntries(workersIndex, 'https://example.com/workers/llms.txt', 'deploy worker kv')
    const titles = entries.map((entry) => entry.title)

    expect(titles).toContain('CLI')
    expect(titles).toContain('Dashboard')
    expect(titles).toContain('KV')
    expect(titles.filter((title) => title === 'KV').length).toBeLessThanOrEqual(2)
  })
})
