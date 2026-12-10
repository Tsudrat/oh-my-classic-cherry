import { loggerService } from '@logger'
import { WEB_RESEARCH_TOOL_NAMES } from '@renderer/aiCore/tools/webResearchToolNames'
import {
  extractWebResearchCitationSources,
  type WebResearchCitationSource
} from '@renderer/aiCore/tools/WebResearchTools'
import { BUILTIN_WEB_SEARCH_TOOL_NAME } from '@renderer/aiCore/tools/WebSearchTool'
import { capMcpToolResponseForStorage } from '@renderer/aiCore/utils/mcp'
import type { AppDispatch } from '@renderer/store'
import store from '@renderer/store'
import type { MCPToolResponse, NormalToolResponse } from '@renderer/types'
import { WEB_SEARCH_SOURCE } from '@renderer/types'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { createCitationBlock, createToolBlock } from '@renderer/utils/messageUtils/create'
import { isPlainObject } from 'lodash'

import type { BlockManager } from '../BlockManager'

const logger = loggerService.withContext('ToolCallbacks')

type ToolResponse = MCPToolResponse | NormalToolResponse

interface ToolCallbacksDependencies {
  blockManager: BlockManager
  assistantMsgId: string
  dispatch: AppDispatch
}

export const createToolCallbacks = (deps: ToolCallbacksDependencies) => {
  const { blockManager, assistantMsgId } = deps

  // 内部维护的状态
  const toolCallIdToBlockIdMap = new Map<string, string>()
  let toolBlockId: string | null = null
  let citationBlockId: string | null = null
  const webResearchCitations = new Map<string, WebResearchCitationSource>()

  return {
    onToolCallPending: (toolResponse: ToolResponse) => {
      logger.debug('onToolCallPending', toolResponse)

      if (blockManager.hasInitialPlaceholder) {
        const changes = {
          type: MessageBlockType.TOOL,
          status: MessageBlockStatus.PENDING,
          toolName: toolResponse.tool.name,
          metadata: { rawMcpToolResponse: toolResponse }
        }
        toolBlockId = blockManager.initialPlaceholderBlockId!
        blockManager.smartBlockUpdate(toolBlockId, changes, MessageBlockType.TOOL)
        toolCallIdToBlockIdMap.set(toolResponse.id, toolBlockId)
      } else if (toolResponse.status === 'pending') {
        const toolBlock = createToolBlock(assistantMsgId, toolResponse.id, {
          toolName: toolResponse.tool.name,
          status: MessageBlockStatus.PENDING,
          metadata: { rawMcpToolResponse: toolResponse }
        })
        toolBlockId = toolBlock.id
        void blockManager.handleBlockTransition(toolBlock, MessageBlockType.TOOL)
        toolCallIdToBlockIdMap.set(toolResponse.id, toolBlock.id)
      } else {
        logger.warn(
          `[onToolCallPending] Received unhandled tool status: ${toolResponse.status} for ID: ${toolResponse.id}`
        )
      }
    },

    onToolArgumentStreaming: (toolResponse: ToolResponse) => {
      // Find or create the tool block for streaming updates
      let existingBlockId = toolCallIdToBlockIdMap.get(toolResponse.id)

      if (!existingBlockId) {
        // Create a new tool block if one doesn't exist yet
        if (blockManager.hasInitialPlaceholder) {
          const changes = {
            type: MessageBlockType.TOOL,
            status: MessageBlockStatus.PENDING,
            toolName: toolResponse.tool.name,
            metadata: { rawMcpToolResponse: toolResponse }
          }
          toolBlockId = blockManager.initialPlaceholderBlockId!
          blockManager.smartBlockUpdate(toolBlockId, changes, MessageBlockType.TOOL)
          toolCallIdToBlockIdMap.set(toolResponse.id, toolBlockId)
          existingBlockId = toolBlockId
        } else {
          const toolBlock = createToolBlock(assistantMsgId, toolResponse.id, {
            toolName: toolResponse.tool.name,
            status: MessageBlockStatus.PENDING,
            metadata: { rawMcpToolResponse: toolResponse }
          })
          toolBlockId = toolBlock.id
          void blockManager.handleBlockTransition(toolBlock, MessageBlockType.TOOL)
          toolCallIdToBlockIdMap.set(toolResponse.id, toolBlock.id)
          existingBlockId = toolBlock.id
        }
      }

      // Update the tool block with streaming arguments
      const changes: Partial<ToolMessageBlock> = {
        status: MessageBlockStatus.PENDING,
        metadata: { rawMcpToolResponse: toolResponse }
      }

      blockManager.smartBlockUpdate(existingBlockId, changes, MessageBlockType.TOOL)
    },

    onToolCallComplete: (toolResponse: ToolResponse) => {
      const state = store.getState()
      const existingBlockId = toolCallIdToBlockIdMap.get(toolResponse.id)
      toolCallIdToBlockIdMap.delete(toolResponse.id)

      if (toolResponse.status === 'done' || toolResponse.status === 'error' || toolResponse.status === 'cancelled') {
        if (!existingBlockId) {
          logger.error(
            `[onToolCallComplete] No existing block found for completed/error tool call ID: ${toolResponse.id}. Cannot update.`
          )
          return
        }

        const finalStatus =
          toolResponse.status === 'done' || toolResponse.status === 'cancelled'
            ? MessageBlockStatus.SUCCESS
            : MessageBlockStatus.ERROR

        const existingBlock = state.messageBlocks.entities[existingBlockId] as ToolMessageBlock | undefined

        const existingResponse = existingBlock?.metadata?.rawMcpToolResponse
        const storedResponse =
          toolResponse.tool.type === 'mcp' ? capMcpToolResponseForStorage(toolResponse.response) : toolResponse.response
        const responseForStorage = { ...toolResponse, response: storedResponse }
        // Merge order: toolResponse.arguments (base) -> existingResponse?.arguments
        const mergedArguments = Object.assign(
          {},
          isPlainObject(toolResponse.arguments) ? toolResponse.arguments : null,
          isPlainObject(existingResponse?.arguments) ? existingResponse?.arguments : null
        )

        const mergedToolResponse: MCPToolResponse | NormalToolResponse = {
          ...(existingResponse ?? responseForStorage),
          ...responseForStorage,
          arguments: mergedArguments,
          partialArguments: undefined // Strip redundant streaming buffer to free memory
        }

        const changes: Partial<ToolMessageBlock> = {
          content: storedResponse,
          status: finalStatus,
          metadata: { rawMcpToolResponse: mergedToolResponse }
        }

        if (finalStatus === MessageBlockStatus.ERROR) {
          changes.error = {
            message: `Tool execution failed/error`,
            details: storedResponse,
            name: null,
            stack: null
          }
        }
        blockManager.smartBlockUpdate(existingBlockId, changes, MessageBlockType.TOOL, true)

        if (
          WEB_RESEARCH_TOOL_NAMES.has(toolResponse.tool.name) &&
          toolResponse.tool.type !== 'provider' &&
          toolResponse.response
        ) {
          const newSources = extractWebResearchCitationSources(toolResponse.response)

          for (const source of newSources) {
            const key = source.requestedUrl || source.url || source.citationId
            const existing = webResearchCitations.get(key)
            webResearchCitations.set(key, {
              ...existing,
              ...source,
              citationId: existing?.citationId || source.citationId,
              citationIds: Array.from(
                new Set(
                  [
                    existing?.citationId,
                    source.citationId,
                    ...(existing?.citationIds ?? []),
                    ...(source.citationIds ?? [])
                  ].filter(Boolean)
                )
              ) as string[],
              artifactId: source.artifactId || existing?.artifactId,
              contentUrl: source.contentUrl || existing?.contentUrl,
              discovery: source.discovery || existing?.discovery,
              agentResources: source.agentResources || existing?.agentResources,
              evidence:
                source.evidence && source.evidence.length >= (existing?.evidence?.length ?? 0)
                  ? source.evidence
                  : existing?.evidence || source.evidence,
              displaySnippet: source.displaySnippet || existing?.displaySnippet
            })
          }

          if (webResearchCitations.size > 0) {
            const results = Array.from(webResearchCitations.values()).map((source) => ({
              title: source.title,
              content: source.evidence || source.displaySnippet || '',
              url: source.url,
              displaySnippet: source.displaySnippet,
              evidence: source.evidence,
              citationId: source.citationId,
              citationIds: source.citationIds,
              artifactId: source.artifactId,
              contentUrl: source.contentUrl,
              discovery: source.discovery,
              agentResources: source.agentResources
            }))
            const citationPayload = {
              response: {
                results: { query: 'web-research', results },
                source: WEB_SEARCH_SOURCE.WEBSEARCH
              },
              status: MessageBlockStatus.SUCCESS
            }

            if (!citationBlockId) {
              const citationBlock = createCitationBlock(assistantMsgId, citationPayload)
              citationBlockId = citationBlock.id
              void blockManager.handleBlockTransition(citationBlock, MessageBlockType.CITATION)
            } else {
              blockManager.smartBlockUpdate(citationBlockId, citationPayload, MessageBlockType.CITATION, true)
            }
          }
        }

        // Handle citation block creation for legacy web search results
        if (toolResponse.tool.name === BUILTIN_WEB_SEARCH_TOOL_NAME && toolResponse.response) {
          const citationBlock = createCitationBlock(
            assistantMsgId,
            {
              response: { results: toolResponse.response, source: WEB_SEARCH_SOURCE.WEBSEARCH }
            },
            {
              status: MessageBlockStatus.SUCCESS
            }
          )
          citationBlockId = citationBlock.id
          void blockManager.handleBlockTransition(citationBlock, MessageBlockType.CITATION)
        }
        if (toolResponse.tool.name === 'builtin_knowledge_search' && toolResponse.response) {
          const citationBlock = createCitationBlock(
            assistantMsgId,
            { knowledge: toolResponse.response },
            {
              status: MessageBlockStatus.SUCCESS
            }
          )
          citationBlockId = citationBlock.id
          void blockManager.handleBlockTransition(citationBlock, MessageBlockType.CITATION)
        }
      } else {
        logger.warn(
          `[onToolCallComplete] Received unhandled tool status: ${toolResponse.status} for ID: ${toolResponse.id}`
        )
      }

      toolBlockId = null
    },

    // 暴露给 textCallbacks 使用的方法
    getCitationBlockId: () => citationBlockId
  }
}
