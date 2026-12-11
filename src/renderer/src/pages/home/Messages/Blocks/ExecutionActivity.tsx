import { WEB_RESEARCH_TOOL_NAMES, WEB_SEARCH_TOOL_NAME } from '@renderer/aiCore/tools/webResearchToolNames'
import { useSettings } from '@renderer/hooks/useSettings'
import type { MCPToolResponseStatus } from '@renderer/types'
import type { MessageBlock, ThinkingMessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { isToolPending, onToolPendingChange } from '@renderer/utils/userConfirmation'
import { Collapse, type CollapseProps } from 'antd'
import { Brain, ChevronRight, Search, TriangleAlert, Wrench } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { useToolApproval } from '../Tools/hooks/useToolApproval'
import { getEffectiveStatus } from '../Tools/MessageAgentTools/GenericTools'
import ToolApprovalActionsComponent from '../Tools/ToolApprovalActions'
import {
  artifactTitlesFrom,
  describeExecutionToolActivity,
  ExecutionRunningHeader,
  ExecutionTimeline,
  executionToolCategory
} from './ExecutionTimeline'

const Container = styled.div`
  width: 100%;
  max-width: 100%;
  margin-bottom: 10px;

  > .ant-collapse {
    background: transparent;
    border: none;
    width: 100%;

    > .ant-collapse-item {
      border: none !important;
      width: 100%;

      > .ant-collapse-header {
        box-sizing: border-box !important;
        height: 38px !important;
        min-height: 38px !important;
        padding: 0 !important;
        background: var(--color-background);
        border: 0.5px solid var(--color-border);
        border-radius: 10px !important;
        display: flex !important;
        align-items: center !important;

        .ant-collapse-expand-icon {
          width: 40px;
          height: 38px !important;
          padding: 0 !important;
          margin-inline-start: 0 !important;
          display: flex !important;
          align-items: center;
          justify-content: center;
        }

        .ant-collapse-header-text {
          height: 38px !important;
          min-width: 0;
          display: flex !important;
          align-items: center !important;
          flex: 1 !important;
        }
      }

      > .ant-collapse-content {
        border: none;
        background: transparent;
        width: 100%;

        > .ant-collapse-content-box {
          padding: 8px 0 0 10px !important;
          width: 100%;
        }
      }
    }
  }
`

const GroupHeader = styled.div`
  display: flex;
  align-items: center;
  height: 38px;
  width: 100%;
  font-size: 13px;
  font-weight: 500;
  min-width: 0;

  .tool-icon {
    color: var(--color-text-2);
    width: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .tool-count {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--color-text-1);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const ScrollableTimeline = styled.div<{ $allCompleted: boolean }>`
  max-height: ${(props) => (props.$allCompleted ? 'none' : '320px')};
  overflow-y: ${(props) => (props.$allCompleted ? 'visible' : 'auto')};
  width: 100%;
`

const AnimatedHeaderWrapper = styled(motion.div)`
  display: block;
  width: 100%;
  min-width: 0;
`

const HeaderWithActions = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  justify-content: space-between;
  padding-right: 8px;
`

const HeaderStatusLine = styled.div<{ $warning?: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  min-width: 0;
  color: ${({ $warning }) => ($warning ? 'var(--color-status-warning, #faad14)' : 'var(--color-text-1)')};
  font-size: 13px;
  font-weight: 500;

  svg {
    flex-shrink: 0;
    margin-left: 10px;
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const ExpandIcon = styled(ChevronRight)<{ $isActive?: boolean }>`
  transition: transform 0.2s;
  transform: ${({ $isActive }) => ($isActive ? 'rotate(90deg)' : 'rotate(0deg)')};
`

interface Props {
  blocks: MessageBlock[]
}

function isCompletedStatus(status: MCPToolResponseStatus | undefined): boolean {
  return status === 'done' || status === 'error' || status === 'cancelled'
}

function isCompletedBlockStatus(status: MessageBlockStatus): boolean {
  return (
    status === MessageBlockStatus.SUCCESS || status === MessageBlockStatus.ERROR || status === MessageBlockStatus.PAUSED
  )
}

export function isCompletedExecutionToolBlock(block: ToolMessageBlock): boolean {
  const responseStatus = block.metadata?.rawMcpToolResponse?.status

  if (responseStatus) {
    return isCompletedStatus(responseStatus)
  }

  return isCompletedBlockStatus(block.status)
}

function getBlockIsWaiting(block: ToolMessageBlock): boolean {
  const toolResponse = block.metadata?.rawMcpToolResponse
  if (!toolResponse || toolResponse.status !== 'pending') return false
  return isToolPending(toolResponse.id)
}

function getBlockEffectiveStatus(block: ToolMessageBlock) {
  const toolResponse = block.metadata?.rawMcpToolResponse
  return getEffectiveStatus(toolResponse?.status, getBlockIsWaiting(block))
}

const headerVariants = {
  enter: { x: 20, opacity: 0 },
  center: { x: 0, opacity: 1, transition: { duration: 0.2, ease: 'easeOut' as const } },
  exit: { x: -20, opacity: 0, transition: { duration: 0.15 } }
}

function isWebResearchTool(block: ToolMessageBlock): boolean {
  const toolName = block.metadata?.rawMcpToolResponse?.tool.name
  return !!toolName && WEB_RESEARCH_TOOL_NAMES.has(toolName)
}

function countOpenedWebPages(toolBlocks: ToolMessageBlock[]): number {
  const urls = new Set<string>()

  for (const block of toolBlocks) {
    const toolName = block.metadata?.rawMcpToolResponse?.tool.name
    if (toolName === WEB_SEARCH_TOOL_NAME) continue

    const response = block.metadata?.rawMcpToolResponse?.response
    if (!response || typeof response !== 'object') continue

    const output = response as {
      source?: { url?: unknown }
      url?: unknown
    }
    const url =
      typeof output.source?.url === 'string' ? output.source.url : typeof output.url === 'string' ? output.url : ''
    if (url) urls.add(url)
  }

  return urls.size
}

function countSearchResults(toolBlocks: ToolMessageBlock[]): number {
  const urls = new Set<string>()

  for (const block of toolBlocks) {
    if (block.metadata?.rawMcpToolResponse?.tool.name !== WEB_SEARCH_TOOL_NAME) continue
    const response = block.metadata?.rawMcpToolResponse?.response
    if (!response || typeof response !== 'object') continue

    const results = (response as { results?: Array<{ url?: unknown }> }).results
    for (const result of Array.isArray(results) ? results : []) {
      if (typeof result.url === 'string' && result.url) urls.add(result.url)
    }
  }

  return urls.size
}

function activityCounts(
  blocks: MessageBlock[]
): Record<'search' | 'read' | 'run' | 'write' | 'fetch' | 'tool', number> {
  const counts = { search: 0, read: 0, run: 0, write: 0, fetch: 0, tool: 0 }

  for (const block of blocks) {
    if (block.type !== MessageBlockType.TOOL) continue
    const toolName = block.metadata?.rawMcpToolResponse?.tool.name || ''
    counts[executionToolCategory(toolName)] += 1
  }

  return counts
}

function useExecutionSummary(blocks: MessageBlock[]): string {
  const { t } = useTranslation()

  return useMemo(() => {
    const toolBlocks = blocks.filter((block): block is ToolMessageBlock => block.type === MessageBlockType.TOOL)
    const thinkingCount = blocks.filter((block) => block.type === MessageBlockType.THINKING).length
    const allWebResearch = toolBlocks.length > 0 && toolBlocks.every(isWebResearchTool)

    if (allWebResearch) {
      const openedWebPageCount = countOpenedWebPages(toolBlocks)
      const searchResultCount = countSearchResults(toolBlocks)
      const hasWebSearch = toolBlocks.some(
        (block) => block.metadata?.rawMcpToolResponse?.tool.name === WEB_SEARCH_TOOL_NAME
      )
      if (hasWebSearch) {
        if (openedWebPageCount > 0) {
          return t('message.websearch.research_complete_with_pages', { count: openedWebPageCount })
        }
        if (searchResultCount > 0) {
          return t('message.websearch.research_complete_search_results', { count: searchResultCount })
        }
        return t('message.websearch.research_complete_search_only')
      }
      return t('message.websearch.research_complete_pages', { count: Math.max(1, openedWebPageCount) })
    }

    const counts = activityCounts(blocks)
    const parts: string[] = []
    if (counts.search > 0) parts.push(t('message.execution.summary_search', { count: counts.search }))
    if (counts.read > 0) parts.push(t('message.execution.summary_read', { count: counts.read }))
    if (counts.fetch > 0) parts.push(t('message.execution.summary_fetch', { count: counts.fetch }))
    if (counts.run > 0) parts.push(t('message.execution.summary_run', { count: counts.run }))
    if (counts.write > 0) parts.push(t('message.execution.summary_write', { count: counts.write }))
    if (counts.tool > 0) parts.push(t('message.execution.summary_tool', { count: counts.tool }))
    if (thinkingCount > 0) parts.push(t('message.execution.summary_thought', { count: thinkingCount }))

    return parts.slice(0, 3).join(' · ') || t('message.execution.summary_empty')
  }, [blocks, t])
}

const WaitingExecutionHeader = React.memo(({ block, blocks }: { block: ToolMessageBlock; blocks: MessageBlock[] }) => {
  const approval = useToolApproval(block)
  const { t } = useTranslation()
  const artifactTitles = useMemo(() => artifactTitlesFrom(blocks), [blocks])
  const activity = describeExecutionToolActivity(block, artifactTitles, t)

  return (
    <HeaderWithActions>
      <HeaderStatusLine $warning>
        <TriangleAlert size={14} />
        <span>{activity.title}</span>
      </HeaderStatusLine>
      {(approval.isWaiting || approval.isExecuting) && <ToolApprovalActionsComponent {...approval} compact />}
    </HeaderWithActions>
  )
})
WaitingExecutionHeader.displayName = 'WaitingExecutionHeader'

interface ExecutionHeaderContentProps {
  blocks: MessageBlock[]
  allCompleted: boolean
}

const ExecutionHeaderContent = React.memo(({ blocks, allCompleted }: ExecutionHeaderContentProps) => {
  const { t } = useTranslation()
  const toolBlocks = blocks.filter((block): block is ToolMessageBlock => block.type === MessageBlockType.TOOL)
  const thinkingBlocks = blocks.filter(
    (block): block is ThinkingMessageBlock => block.type === MessageBlockType.THINKING
  )
  const summary = useExecutionSummary(blocks)
  const webResearchGroup = toolBlocks.length > 0 && toolBlocks.every(isWebResearchTool)

  if (allCompleted) {
    const Icon = toolBlocks.length === 0 ? Brain : webResearchGroup ? Search : Wrench
    return (
      <GroupHeader>
        <Icon size={14} className="tool-icon" />
        <span className="tool-count">{summary}</span>
      </GroupHeader>
    )
  }

  const waitingBlocks = toolBlocks.filter((block) => getBlockEffectiveStatus(block) === 'waiting')
  const lastWaitingBlock = waitingBlocks[waitingBlocks.length - 1]
  if (lastWaitingBlock) {
    return (
      <AnimatePresence mode="wait">
        <AnimatedHeaderWrapper
          key={lastWaitingBlock.id}
          variants={headerVariants}
          initial="enter"
          animate="center"
          exit="exit">
          <WaitingExecutionHeader block={lastWaitingBlock} blocks={blocks} />
        </AnimatedHeaderWrapper>
      </AnimatePresence>
    )
  }

  const runningBlocks = toolBlocks.filter((block) => {
    const status = getBlockEffectiveStatus(block)
    return status === 'invoking' || status === 'streaming'
  })
  const lastRunningBlock = runningBlocks[runningBlocks.length - 1]
  if (lastRunningBlock) {
    return (
      <AnimatePresence mode="wait">
        <AnimatedHeaderWrapper
          key={lastRunningBlock.id}
          variants={headerVariants}
          initial="enter"
          animate="center"
          exit="exit">
          <ExecutionRunningHeader block={lastRunningBlock} blocks={blocks} />
        </AnimatedHeaderWrapper>
      </AnimatePresence>
    )
  }

  if (thinkingBlocks.some((block) => block.status === MessageBlockStatus.STREAMING)) {
    return (
      <HeaderStatusLine>
        <Brain size={14} />
        <span>{t('message.execution.thinking')}</span>
      </HeaderStatusLine>
    )
  }

  const Icon = toolBlocks.length === 0 ? Brain : webResearchGroup ? Search : Wrench
  return (
    <GroupHeader>
      <Icon size={14} className="tool-icon" />
      <span className="tool-count">{summary}</span>
    </GroupHeader>
  )
})
ExecutionHeaderContent.displayName = 'ExecutionHeaderContent'

const ExecutionActivity: React.FC<Props> = ({ blocks }) => {
  const { thoughtAutoCollapse } = useSettings()
  const [, forcePendingUpdate] = useReducer((value: number) => value + 1, 0)

  useEffect(() => {
    return onToolPendingChange(() => forcePendingUpdate())
  }, [])
  const toolBlocks = useMemo(
    () => blocks.filter((block): block is ToolMessageBlock => block.type === MessageBlockType.TOOL),
    [blocks]
  )
  const hasOnlyThinking = toolBlocks.length === 0
  const [activeKey, setActiveKey] = useState<string[]>(() =>
    hasOnlyThinking && !thoughtAutoCollapse ? ['execution-activity'] : []
  )
  const scrollRef = useRef<HTMLDivElement>(null)
  const wasAllCompletedRef = useRef(false)

  const allCompleted = useMemo(() => {
    const toolsCompleted = toolBlocks.every(isCompletedExecutionToolBlock)
    const thinkingCompleted = blocks.every(
      (block) => block.type !== MessageBlockType.THINKING || isCompletedBlockStatus(block.status)
    )
    return toolsCompleted && thinkingCompleted
  }, [blocks, toolBlocks])

  const currentRunningBlock = useMemo(() => {
    return toolBlocks.find((block) => !isCompletedExecutionToolBlock(block))
  }, [toolBlocks])

  useEffect(() => {
    if (activeKey.includes('execution-activity') && currentRunningBlock && scrollRef.current) {
      const element = scrollRef.current.querySelector(`[data-block-id="${currentRunningBlock.id}"]`)
      element?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    }
  }, [activeKey, currentRunningBlock])

  useEffect(() => {
    if (allCompleted && !wasAllCompletedRef.current && !hasOnlyThinking) {
      setActiveKey([])
    }

    wasAllCompletedRef.current = allCompleted
  }, [allCompleted, hasOnlyThinking])

  const handleChange = (keys: string | string[]) => {
    const keyArray = Array.isArray(keys) ? keys : [keys]
    setActiveKey(keyArray)
  }

  const items: CollapseProps['items'] = useMemo(() => {
    return [
      {
        key: 'execution-activity',
        label: <ExecutionHeaderContent blocks={blocks} allCompleted={allCompleted} />,
        children: (
          <ScrollableTimeline ref={scrollRef} $allCompleted={allCompleted}>
            <ExecutionTimeline blocks={blocks} expandThinkingContent={hasOnlyThinking && !thoughtAutoCollapse} />
          </ScrollableTimeline>
        )
      }
    ]
  }, [blocks, allCompleted, hasOnlyThinking, thoughtAutoCollapse])

  return (
    <Container>
      <Collapse
        ghost
        size="small"
        expandIconPosition="end"
        activeKey={activeKey}
        onChange={handleChange}
        items={items}
        expandIcon={({ isActive }) => (
          <ExpandIcon $isActive={isActive} size={18} color="var(--color-text-3)" strokeWidth={1.5} />
        )}
      />
    </Container>
  )
}

export default React.memo(ExecutionActivity)
