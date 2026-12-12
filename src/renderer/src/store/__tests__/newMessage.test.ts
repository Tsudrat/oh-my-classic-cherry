import { messagesSlice } from '@renderer/store/newMessage'
import type { Message } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

const message: Message = {
  id: 'message-1',
  assistantId: 'assistant-1',
  role: 'assistant',
  topicId: 'topic-1',
  blocks: [],
  status: AssistantMessageStatus.PENDING,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const addReference = (state: ReturnType<typeof messagesSlice.reducer>, blockId: string) =>
  messagesSlice.reducer(
    state,
    messagesSlice.actions.upsertBlockReference({
      messageId: message.id,
      blockId,
      status: MessageBlockStatus.STREAMING
    })
  )

describe('newMessages upsertBlockReference', () => {
  it('keeps block references in chronological append order for every block type', () => {
    let state = messagesSlice.reducer(
      undefined,
      messagesSlice.actions.addMessage({ topicId: message.topicId, message })
    )

    state = addReference(state, 'main-text-1')
    state = addReference(state, 'thinking-1')
    state = addReference(state, 'tool-1')
    state = addReference(state, 'thinking-2')

    expect(state.entities[message.id]?.blocks).toEqual(['main-text-1', 'thinking-1', 'tool-1', 'thinking-2'])
  })

  it('does not move an existing block reference when the block is updated', () => {
    let state = messagesSlice.reducer(
      undefined,
      messagesSlice.actions.addMessage({ topicId: message.topicId, message })
    )

    state = addReference(state, 'thinking-1')
    state = addReference(state, 'tool-1')
    state = addReference(state, 'thinking-1')

    expect(state.entities[message.id]?.blocks).toEqual(['thinking-1', 'tool-1'])
  })
})
