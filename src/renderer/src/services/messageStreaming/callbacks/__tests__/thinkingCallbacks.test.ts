import type { MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn()
    })
  }
}))

const { createThinkingCallbacks } = await import('../thinkingCallbacks')

function createMockBlockManager() {
  const updates: Array<{
    blockId: string
    changes: Record<string, any>
    type: MessageBlockType
    isComplete?: boolean
  }> = []
  const transitions: MessageBlock[] = []
  let lastBlockType: MessageBlockType | null = null

  return {
    updates,
    transitions,
    setLastBlockType: (type: MessageBlockType | null) => {
      lastBlockType = type
    },
    manager: {
      hasInitialPlaceholder: false,
      initialPlaceholderBlockId: null,
      get lastBlockType() {
        return lastBlockType
      },
      smartBlockUpdate: vi.fn(
        (blockId: string, changes: Record<string, any>, type: MessageBlockType, isComplete = false) => {
          updates.push({ blockId, changes, type, isComplete })
          lastBlockType = type
        }
      ),
      handleBlockTransition: vi.fn(async (block: MessageBlock, type: MessageBlockType) => {
        transitions.push(block)
        lastBlockType = type
      })
    } as never
  }
}

describe('thinkingCallbacks reasoning segment merging', () => {
  it('creates a single block for one reasoning part', async () => {
    const { manager, updates, transitions } = createMockBlockManager()
    const callbacks = createThinkingCallbacks({ blockManager: manager, assistantMsgId: 'msg-1' })

    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('part one')
    callbacks.onThinkingComplete('part one')

    expect(transitions).toHaveLength(1)
    const completion = updates.find((u) => u.isComplete)
    expect(completion?.changes.content).toBe('part one')
    expect(completion?.changes.status).toBe(MessageBlockStatus.SUCCESS)
  })

  it('merges consecutive reasoning parts into one block', async () => {
    const { manager, updates, transitions } = createMockBlockManager()
    const callbacks = createThinkingCallbacks({ blockManager: manager, assistantMsgId: 'msg-1' })

    // First reasoning part
    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('first section')
    callbacks.onThinkingComplete('first section')
    const firstBlockId = transitions[0].id

    // Second reasoning part starts immediately — nothing intervened
    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('second section')
    callbacks.onThinkingComplete('second section')

    // No new block was created for the second part
    expect(transitions).toHaveLength(1)

    const completions = updates.filter((u) => u.isComplete)
    const finalCompletion = completions[completions.length - 1]
    expect(finalCompletion.blockId).toBe(firstBlockId)
    expect(finalCompletion.changes.content).toBe('first section\n\nsecond section')
  })

  it('accumulates thinking time across merged segments', async () => {
    const { manager } = createMockBlockManager()
    const callbacks = createThinkingCallbacks({ blockManager: manager, assistantMsgId: 'msg-1' })

    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('one')
    callbacks.onThinkingComplete('one')
    const firstMillsec = callbacks.getCurrentThinkingInfo().millsec

    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('two')
    const resumedMillsec = callbacks.getCurrentThinkingInfo().millsec

    expect(resumedMillsec).toBeGreaterThanOrEqual(firstMillsec)
  })

  it('does not merge when other content intervened between parts', async () => {
    const { manager, updates, transitions, setLastBlockType } = createMockBlockManager()
    const callbacks = createThinkingCallbacks({ blockManager: manager, assistantMsgId: 'msg-1' })

    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('first section')
    callbacks.onThinkingComplete('first section')

    // Simulate intervening main text / tool activity
    setLastBlockType(MessageBlockType.MAIN_TEXT)

    await callbacks.onThinkingStart()
    await callbacks.onThinkingChunk('second section')
    callbacks.onThinkingComplete('second section')

    // A separate block was created for the second part
    expect(transitions).toHaveLength(2)

    const completions = updates.filter((u) => u.isComplete)
    const finalCompletion = completions[completions.length - 1]
    expect(finalCompletion.blockId).toBe(transitions[1].id)
    expect(finalCompletion.changes.content).toBe('second section')
  })
})
