import type { MessageBlock, ThinkingMessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

export const isExecutionDetailBlock = (block: MessageBlock): block is ThinkingMessageBlock | ToolMessageBlock => {
  return block.type === MessageBlockType.THINKING || block.type === MessageBlockType.TOOL
}

const isHardBoundaryBlock = (block: MessageBlock): boolean => {
  if (block.type === MessageBlockType.MAIN_TEXT) {
    return block.content.trim().length > 0
  }

  return (
    block.type === MessageBlockType.IMAGE ||
    block.type === MessageBlockType.FILE ||
    block.type === MessageBlockType.VIDEO ||
    block.type === MessageBlockType.ERROR ||
    block.type === MessageBlockType.TRANSLATION ||
    block.type === MessageBlockType.COMPACT ||
    block.type === MessageBlockType.CODE
  )
}

const isEmptyMainTextBlock = (block: MessageBlock): boolean => {
  return block.type === MessageBlockType.MAIN_TEXT && block.content.trim().length === 0
}

function groupExecutionSegment(segment: MessageBlock[]): (MessageBlock[] | MessageBlock)[] {
  const firstExecutionIndex = segment.findIndex(isExecutionDetailBlock)
  const lastExecutionIndex = segment.findLastIndex(isExecutionDetailBlock)

  if (firstExecutionIndex === -1 || lastExecutionIndex === -1) {
    return segment
  }

  let executionEndIndex = lastExecutionIndex + 1
  while (
    executionEndIndex < segment.length &&
    (segment[executionEndIndex].type === MessageBlockType.CITATION ||
      segment[executionEndIndex].type === MessageBlockType.UNKNOWN ||
      isEmptyMainTextBlock(segment[executionEndIndex]))
  ) {
    executionEndIndex += 1
  }

  return [
    ...segment.slice(0, firstExecutionIndex),
    segment.slice(firstExecutionIndex, executionEndIndex),
    ...segment.slice(executionEndIndex)
  ]
}

/**
 * Group one assistant turn's execution details as early as they appear.
 *
 * Thinking/tool blocks form the activity backbone. Citation blocks and transient
 * unknown placeholders remain attached to that activity, while substantive text
 * and artifact output form boundaries outside it.
 */
export const groupExecutionBlocks = (blocks: MessageBlock[]): (MessageBlock[] | MessageBlock)[] => {
  const result: (MessageBlock[] | MessageBlock)[] = []
  let softSegment: MessageBlock[] = []

  const flushSoftSegment = () => {
    if (softSegment.length === 0) return
    result.push(...groupExecutionSegment(softSegment))
    softSegment = []
  }

  for (const block of blocks) {
    if (isHardBoundaryBlock(block)) {
      flushSoftSegment()
      result.push(block)
    } else {
      softSegment.push(block)
    }
  }

  flushSoftSegment()
  return result
}
