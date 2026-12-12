import type { StreamTextParams } from '@renderer/types/aiCoreTypes'
import { describe, expect, it } from 'vitest'

import { normalizePromptInstructions } from '../promptInstructions'

describe('normalizePromptInstructions', () => {
  it('moves deprecated system input to instructions', () => {
    const params = {
      system: 'Be concise',
      messages: [{ role: 'user' as const, content: 'hello' }]
    } as StreamTextParams

    normalizePromptInstructions(params)

    expect(params.system).toBeUndefined()
    expect(params.instructions).toBe('Be concise')
    expect(params.messages).toEqual([{ role: 'user', content: 'hello' }])
  })

  it('hoists system messages into instructions without changing their order', () => {
    const params = {
      instructions: 'Primary prompt',
      messages: [
        { role: 'system' as const, content: 'fileid://reference' },
        { role: 'user' as const, content: 'read this file' },
        { role: 'system' as const, content: 'Additional instruction' }
      ]
    } as StreamTextParams

    normalizePromptInstructions(params)

    expect(params.instructions).toEqual([
      { role: 'system', content: 'Primary prompt' },
      { role: 'system', content: 'fileid://reference' },
      { role: 'system', content: 'Additional instruction' }
    ])
    expect(params.messages).toEqual([{ role: 'user', content: 'read this file' }])
  })

  it('lets explicit instructions win when both instruction forms are present', () => {
    const params = {
      system: 'Legacy prompt',
      instructions: 'Canonical prompt',
      messages: [{ role: 'user' as const, content: 'hello' }]
    } as StreamTextParams

    normalizePromptInstructions(params)

    expect(params.system).toBeUndefined()
    expect(params.instructions).toBe('Canonical prompt')
  })

  it('preserves provider options on hoisted system messages', () => {
    const providerOptions = { anthropic: { cacheControl: { type: 'ephemeral' } } }
    const params = {
      messages: [
        { role: 'system' as const, content: 'cache me', providerOptions },
        { role: 'user' as const, content: 'hello' }
      ]
    } as StreamTextParams

    normalizePromptInstructions(params)

    expect(params.instructions).toEqual([{ role: 'system', content: 'cache me', providerOptions }])
  })
})
