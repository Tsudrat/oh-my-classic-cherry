import type { MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

import { groupExecutionBlocks } from '../executionGrouping'

function block(id: string, type: MessageBlockType): MessageBlock {
  return {
    id,
    messageId: 'message-1',
    type,
    status: MessageBlockStatus.SUCCESS,
    createdAt: new Date().toISOString()
  } as MessageBlock
}

describe('groupExecutionBlocks', () => {
  it('groups interleaved thinking, tools, and citations before final output', () => {
    const tool1 = block('tool-1', MessageBlockType.TOOL)
    const thought = block('thought-1', MessageBlockType.THINKING)
    const citation = block('citation-1', MessageBlockType.CITATION)
    const tool2 = block('tool-2', MessageBlockType.TOOL)
    const answer = block('answer', MessageBlockType.MAIN_TEXT)

    const grouped = groupExecutionBlocks([tool1, thought, citation, tool2, answer])

    expect(grouped).toHaveLength(2)
    expect(Array.isArray(grouped[0])).toBe(true)
    expect((grouped[0] as MessageBlock[]).map((item) => item.id)).toEqual([
      'tool-1',
      'thought-1',
      'citation-1',
      'tool-2'
    ])
    expect(grouped[1]).toBe(answer)
  })

  it('groups execution details while work is still running', () => {
    const tool = block('tool-1', MessageBlockType.TOOL)
    const thought = block('thought-1', MessageBlockType.THINKING)

    const grouped = groupExecutionBlocks([tool, thought])

    expect(grouped).toHaveLength(1)
    expect(Array.isArray(grouped[0])).toBe(true)
    expect((grouped[0] as MessageBlock[]).map((item) => item.id)).toEqual(['tool-1', 'thought-1'])
  })

  it('keeps substantive output artifacts outside execution activities', () => {
    const tool1 = block('tool-1', MessageBlockType.TOOL)
    const image = block('image-1', MessageBlockType.IMAGE)
    const tool2 = block('tool-2', MessageBlockType.TOOL)

    const grouped = groupExecutionBlocks([tool1, image, tool2])

    expect(grouped).toHaveLength(3)
    expect((grouped[0] as MessageBlock[]).map((item) => item.id)).toEqual(['tool-1'])
    expect(grouped[1]).toBe(image)
    expect((grouped[2] as MessageBlock[]).map((item) => item.id)).toEqual(['tool-2'])
  })
})
