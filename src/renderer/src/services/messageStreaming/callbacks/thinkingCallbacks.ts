import { loggerService } from '@logger'
import type { MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { createThinkingBlock } from '@renderer/utils/messageUtils/create'

import type { BlockManager } from '../BlockManager'

const logger = loggerService.withContext('ThinkingCallbacks')
interface ThinkingCallbacksDependencies {
  blockManager: BlockManager
  assistantMsgId: string
}

export const createThinkingCallbacks = (deps: ThinkingCallbacksDependencies) => {
  const { blockManager, assistantMsgId } = deps

  // 内部维护的状态
  let thinkingBlockId: string | null = null
  let thinking_millsec_now: number = 0
  // OpenAI Responses (and some other providers) stream reasoning summaries as
  // multiple consecutive parts, each with its own reasoning-start/end. Merging
  // them into one block requires carrying the earlier segments' content and time.
  let segmentBaseContent = ''
  let accumulatedMillsec = 0
  let completedSegment: { id: string; content: string; millsec: number } | null = null

  const joinSegments = (base: string, addition: string) => {
    if (!base) return addition
    if (!addition) return base
    return `${base}\n\n${addition}`
  }

  const elapsedMillsec = () =>
    accumulatedMillsec + (thinking_millsec_now > 0 ? performance.now() - thinking_millsec_now : 0)

  return {
    // 获取当前思考时间（用于停止回复时保留思考时间）
    getCurrentThinkingInfo: () => ({
      blockId: thinkingBlockId,
      millsec: elapsedMillsec()
    }),

    onThinkingStart: async () => {
      // Set the start time immediately before any async operations to prevent a race condition
      // where onThinkingChunk fires while handleBlockTransition is still awaiting, causing
      // thinking_millsec to be computed as `performance.now() - 0` (a huge value).
      thinking_millsec_now = performance.now()

      // Resume the just-completed thinking block when nothing but thinking has
      // happened since (lastBlockType is still THINKING): consecutive reasoning
      // parts are sections of one continuous reasoning, not separate blocks.
      if (
        completedSegment &&
        !blockManager.hasInitialPlaceholder &&
        blockManager.lastBlockType === MessageBlockType.THINKING
      ) {
        thinkingBlockId = completedSegment.id
        segmentBaseContent = completedSegment.content
        accumulatedMillsec = completedSegment.millsec
        completedSegment = null
        blockManager.smartBlockUpdate(
          thinkingBlockId,
          { status: MessageBlockStatus.STREAMING },
          MessageBlockType.THINKING
        )
        return
      }

      completedSegment = null
      segmentBaseContent = ''
      accumulatedMillsec = 0

      if (blockManager.hasInitialPlaceholder) {
        const changes: Partial<MessageBlock> = {
          type: MessageBlockType.THINKING,
          content: '',
          status: MessageBlockStatus.STREAMING,
          thinking_millsec: 0
        }
        thinkingBlockId = blockManager.initialPlaceholderBlockId!
        blockManager.smartBlockUpdate(thinkingBlockId, changes, MessageBlockType.THINKING, true)
      } else if (!thinkingBlockId) {
        const newBlock = createThinkingBlock(assistantMsgId, '', {
          status: MessageBlockStatus.STREAMING,
          thinking_millsec: 0
        })
        thinkingBlockId = newBlock.id
        await blockManager.handleBlockTransition(newBlock, MessageBlockType.THINKING)
      }
    },

    onThinkingChunk: async (text: string) => {
      if (thinkingBlockId) {
        const blockChanges: Partial<MessageBlock> = {
          content: joinSegments(segmentBaseContent, text),
          status: MessageBlockStatus.STREAMING,
          thinking_millsec: elapsedMillsec()
        }
        blockManager.smartBlockUpdate(thinkingBlockId, blockChanges, MessageBlockType.THINKING)
      }
    },

    onThinkingComplete: (finalText: string) => {
      if (thinkingBlockId) {
        const content = joinSegments(segmentBaseContent, finalText)
        const millsec = elapsedMillsec()
        const changes: Partial<MessageBlock> = {
          content,
          status: MessageBlockStatus.SUCCESS,
          thinking_millsec: millsec
        }
        const completedId = thinkingBlockId
        blockManager.smartBlockUpdate(completedId, changes, MessageBlockType.THINKING, true)
        // Remember the segment so a directly following reasoning part can resume it.
        completedSegment = { id: completedId, content, millsec }
        thinkingBlockId = null
        thinking_millsec_now = 0
        segmentBaseContent = ''
        accumulatedMillsec = 0
      } else {
        logger.warn(
          `[onThinkingComplete] Received thinking.complete but last block was not THINKING (was ${blockManager.lastBlockType}) or lastBlockId is null.`
        )
      }
    }
  }
}
