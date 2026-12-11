import {
  WEB_FIND_IN_PAGE_TOOL_NAME,
  WEB_OPEN_TOOL_NAME,
  WEB_READ_MORE_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME
} from '@renderer/aiCore/tools/webResearchToolNames'
import { useSettings } from '@renderer/hooks/useSettings'
import type { MCPToolResponseStatus } from '@renderer/types'
import type {
  CitationMessageBlock,
  MessageBlock,
  ThinkingMessageBlock,
  ToolMessageBlock
} from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import type { TFunction } from 'i18next'
import {
  BookOpen,
  Brain,
  ChevronRight,
  FileEdit,
  FileText,
  Globe,
  Link2,
  LoaderCircle,
  Search,
  Terminal,
  TextSearch,
  TriangleAlert,
  Wrench,
  X
} from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { keyframes } from 'styled-components'

import Markdown from '../../Markdown/Markdown'
import { ToolArgsTable } from '../Tools/shared/ArgsTable'
import { truncateOutput } from '../Tools/shared/truncateOutput'
import CitationBlock from './CitationBlock'
import { ThinkingTimeSeconds } from './thinkingTime'

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, any> {
  return isRecord(value) ? value : {}
}

function compactText(value: unknown, maxLength = 96): string {
  if (typeof value !== 'string') return ''
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (!normalized) return ''
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength).trimEnd()}…` : normalized
}

function plainText(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[#>*+\-\s]+/gm, '')
    .replace(/[`*_~]/g, '')
}

function compactPlainText(value: unknown, maxLength = 96): string {
  return typeof value === 'string' ? compactText(plainText(value), maxLength) : ''
}

function hostnameOf(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  try {
    return new URL(value).hostname.replace(/^www\./, '')
  } catch {
    return compactText(value, 48)
  }
}

function firstEvidenceText(output: Record<string, any>): string {
  if (!Array.isArray(output.evidence)) return ''
  const first = output.evidence.find((item) => isRecord(item) && typeof item.text === 'string' && item.text.trim())
  return compactPlainText(first?.text, 150)
}

function resultHosts(output: Record<string, any>): string[] {
  if (!Array.isArray(output.results)) return []
  const hosts: string[] = []
  for (const result of output.results) {
    if (!isRecord(result)) continue
    const host = compactText(result.hostname, 40) || hostnameOf(result.url)
    if (host && !hosts.includes(host)) hosts.push(host)
    if (hosts.length >= 3) break
  }
  return hosts
}

function indexEntryTitles(output: Record<string, any>): string[] {
  if (!Array.isArray(output.indexEntries)) return []
  return output.indexEntries
    .map((entry) => (isRecord(entry) ? compactText(entry.title, 36) : ''))
    .filter(Boolean)
    .slice(0, 3)
}

function joinMeta(parts: Array<string | undefined>): string {
  return parts.filter(Boolean).join(' · ')
}

function formatCount(t: TFunction, key: string, count: number): string {
  return t(key, { count })
}

type ActivityDescription = {
  title: string
  meta?: string
  icon: React.ReactNode
  category: ExecutionToolCategory
}

export type ExecutionToolCategory = 'search' | 'read' | 'run' | 'write' | 'fetch' | 'tool'

export function executionResponseStatus(block: ToolMessageBlock): MCPToolResponseStatus | undefined {
  const status = block.metadata?.rawMcpToolResponse?.status
  if (status) return status

  if (block.status === MessageBlockStatus.SUCCESS) return 'done'
  if (block.status === MessageBlockStatus.ERROR) return 'error'
  if (block.status === MessageBlockStatus.PAUSED) return 'cancelled'
  return undefined
}

export function artifactTitlesFrom(blocks: MessageBlock[]): Map<string, string> {
  const titles = new Map<string, string>()

  for (const block of blocks) {
    if (block.type !== MessageBlockType.TOOL) continue
    const output = asRecord(block.metadata?.rawMcpToolResponse?.response)
    const artifactId = typeof output.artifactId === 'string' ? output.artifactId : ''
    const source = asRecord(output.source)
    const title = compactText(output.title, 80) || compactText(source.title, 80)
    if (artifactId && title && !titles.has(artifactId)) {
      titles.set(artifactId, title)
    }
  }

  return titles
}

function describeWebResearchActivity(
  block: ToolMessageBlock,
  artifactTitles: Map<string, string>,
  t: TFunction
): ActivityDescription | null {
  const toolResponse = block.metadata?.rawMcpToolResponse
  if (!toolResponse) return null

  const input = asRecord(toolResponse.arguments)
  const output = asRecord(toolResponse.response)
  const isDone = executionResponseStatus(block) === 'done'
  if (toolResponse.tool.name === WEB_SEARCH_TOOL_NAME) {
    const query = compactText(input.query, 100)
    const resultCount = Array.isArray(output.results) ? output.results.length : 0
    const hosts = resultHosts(output)
    return {
      category: 'search',
      icon: <Search size={13} />,
      title: isDone
        ? t('message.websearch.timeline_search_done', { query })
        : t('message.websearch.timeline_search_running', { query }),
      meta: isDone
        ? joinMeta([
            formatCount(t, 'message.websearch.timeline_result_count', resultCount),
            hosts.length ? hosts.join(', ') : undefined
          ])
        : undefined
    }
  }

  if (toolResponse.tool.name === WEB_OPEN_TOOL_NAME) {
    const source = asRecord(output.source)
    const target =
      compactText(source.title, 72) || hostnameOf(input.url) || t('message.websearch.timeline_unknown_page')
    const host = compactText(source.hostname, 40) || hostnameOf(source.url) || hostnameOf(input.url)
    const entries = indexEntryTitles(output)
    const entryCount = Array.isArray(output.indexEntries) ? output.indexEntries.length : 0
    const preview = firstEvidenceText(output) || compactPlainText(source.displaySnippet, 150)

    return {
      category: 'read',
      icon: <BookOpen size={13} />,
      title: isDone
        ? t('message.websearch.timeline_open_done', { target })
        : t('message.websearch.timeline_open_running', { target }),
      meta: isDone
        ? entryCount > 0
          ? joinMeta([
              host,
              formatCount(t, 'message.websearch.timeline_link_count', entryCount),
              entries.length ? entries.join(', ') : undefined
            ])
          : joinMeta([host, preview])
        : undefined
    }
  }

  const artifactId = compactText(input.artifactId, 80)
  const rememberedTitle = artifactId ? artifactTitles.get(artifactId) : undefined
  const outputTitle = compactText(output.title, 72)
  const target = outputTitle || rememberedTitle || t('message.websearch.timeline_unknown_page')

  if (toolResponse.tool.name === WEB_READ_MORE_TOOL_NAME) {
    return {
      category: 'read',
      icon: <FileText size={13} />,
      title: isDone
        ? t('message.websearch.timeline_read_done', { target })
        : t('message.websearch.timeline_read_running', { target }),
      meta: isDone ? firstEvidenceText(output) : undefined
    }
  }

  if (toolResponse.tool.name === WEB_FIND_IN_PAGE_TOOL_NAME) {
    const query = compactText(input.query, 72)
    const exactMatchCount = typeof output.exactMatchCount === 'number' ? output.exactMatchCount : 0
    const matchSummary =
      exactMatchCount > 0 ? formatCount(t, 'message.websearch.timeline_match_count', exactMatchCount) : undefined
    return {
      category: 'read',
      icon: <TextSearch size={13} />,
      title: isDone
        ? t('message.websearch.timeline_find_done', { query, target })
        : t('message.websearch.timeline_find_running', { query, target }),
      meta: isDone ? joinMeta([matchSummary, firstEvidenceText(output)]) : undefined
    }
  }

  return null
}

function firstString(input: Record<string, any>, keys: string[]): string {
  for (const key of keys) {
    const value = compactText(input[key], 96)
    if (value) return value
  }
  return ''
}

function normalizeBuiltinToolName(toolName: string): string {
  return toolName.startsWith('builtin_') ? toolName.slice('builtin_'.length) : toolName
}

export function executionToolCategory(toolName: string): ExecutionToolCategory {
  const normalized = normalizeBuiltinToolName(toolName)
  if (
    normalized === WEB_SEARCH_TOOL_NAME ||
    normalized === 'web_search' ||
    normalized === 'web_search_preview' ||
    normalized === 'knowledge_search' ||
    normalized === 'memory_search' ||
    normalized === 'Search' ||
    normalized === 'WebSearch' ||
    normalized === 'Grep' ||
    normalized === 'Glob'
  ) {
    return 'search'
  }
  if (
    normalized === WEB_OPEN_TOOL_NAME ||
    normalized === WEB_READ_MORE_TOOL_NAME ||
    normalized === WEB_FIND_IN_PAGE_TOOL_NAME ||
    normalized === 'Read'
  ) {
    return 'read'
  }
  if (normalized === 'WebFetch' || normalized === 'web_fetch' || normalized === 'fetch') return 'fetch'
  if (normalized === 'Bash' || normalized === 'PowerShell' || normalized === 'BashOutput') return 'run'
  if (normalized === 'Write' || normalized === 'Edit' || normalized === 'MultiEdit' || normalized === 'NotebookEdit') {
    return 'write'
  }

  const lowerName = normalized.toLowerCase()
  if (lowerName.includes('search') || lowerName.includes('grep') || lowerName.includes('glob')) return 'search'
  if (
    lowerName.includes('read') ||
    lowerName.includes('open') ||
    lowerName.includes('get') ||
    lowerName.includes('list') ||
    lowerName.includes('view')
  ) {
    return 'read'
  }
  if (
    lowerName.includes('fetch') ||
    lowerName.includes('download') ||
    lowerName.includes('browser') ||
    lowerName.includes('navigate')
  ) {
    return 'fetch'
  }
  if (
    lowerName.includes('write') ||
    lowerName.includes('edit') ||
    lowerName.includes('create') ||
    lowerName.includes('update') ||
    lowerName.includes('delete') ||
    lowerName.includes('remove') ||
    lowerName.includes('save')
  ) {
    return 'write'
  }
  if (lowerName.includes('run') || lowerName.includes('exec') || lowerName.includes('command')) return 'run'
  return 'tool'
}

function categoryIcon(category: ExecutionToolCategory): React.ReactNode {
  switch (category) {
    case 'search':
      return <Search size={13} />
    case 'read':
      return <BookOpen size={13} />
    case 'run':
      return <Terminal size={13} />
    case 'write':
      return <FileEdit size={13} />
    case 'fetch':
      return <Globe size={13} />
    default:
      return <Wrench size={13} />
  }
}

function targetForTool(input: unknown, toolName: string): string {
  if (typeof input === 'string') return compactText(input, 96)

  const explicitTarget = firstString(asRecord(input), [
    'query',
    'url',
    'file_path',
    'path',
    'pattern',
    'command',
    'description',
    'skill',
    'prompt'
  ])
  if (explicitTarget) return explicitTarget

  if (normalizeBuiltinToolName(toolName) === 'Task') {
    return firstString(asRecord(input), ['subagent_type'])
  }

  return ''
}

function describeGenericToolActivity(block: ToolMessageBlock, t: TFunction): ActivityDescription {
  const toolResponse = block.metadata?.rawMcpToolResponse
  const toolName = toolResponse?.tool.name || block.toolName || 'tool'
  const normalizedName = normalizeBuiltinToolName(toolName)
  const input = toolResponse?.arguments ?? block.arguments
  const output = asRecord(toolResponse?.response)
  const category = executionToolCategory(toolName)
  const target = targetForTool(input, toolName)
  const serverName = compactText((toolResponse?.tool as { serverName?: unknown } | undefined)?.serverName, 40)
  const fallbackToolLabel = serverName ? `${serverName}: ${normalizedName}` : normalizedName
  const status = executionResponseStatus(block)
  const isDone = status === 'done'

  const displayTarget = target || (category === 'tool' ? fallbackToolLabel : normalizedName)
  const actionParams = {
    target: displayTarget,
    tool: fallbackToolLabel
  }
  let title: string
  if (category === 'search') {
    if (status === 'error') title = t('message.execution.action_search_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_search_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_search_done', actionParams)
    else title = t('message.execution.action_search_running', actionParams)
  } else if (category === 'read') {
    if (status === 'error') title = t('message.execution.action_read_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_read_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_read_done', actionParams)
    else title = t('message.execution.action_read_running', actionParams)
  } else if (category === 'run') {
    if (status === 'error') title = t('message.execution.action_run_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_run_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_run_done', actionParams)
    else title = t('message.execution.action_run_running', actionParams)
  } else if (category === 'write') {
    if (status === 'error') title = t('message.execution.action_write_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_write_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_write_done', actionParams)
    else title = t('message.execution.action_write_running', actionParams)
  } else if (category === 'fetch') {
    if (status === 'error') title = t('message.execution.action_fetch_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_fetch_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_fetch_done', actionParams)
    else title = t('message.execution.action_fetch_running', actionParams)
  } else {
    if (status === 'error') title = t('message.execution.action_tool_error', actionParams)
    else if (status === 'cancelled') title = t('message.execution.action_tool_cancelled', actionParams)
    else if (isDone) title = t('message.execution.action_tool_done', actionParams)
    else title = t('message.execution.action_tool_running', actionParams)
  }

  const resultCount = Array.isArray(output.results) ? output.results.length : 0
  const meta = isDone
    ? joinMeta([
        resultCount > 0 ? formatCount(t, 'message.websearch.timeline_result_count', resultCount) : undefined,
        compactText(output.content, 140)
      ])
    : undefined

  return {
    category,
    icon: categoryIcon(category),
    title,
    meta
  }
}

export function describeExecutionToolActivity(
  block: ToolMessageBlock,
  artifactTitles: Map<string, string>,
  t: TFunction
): ActivityDescription {
  const status = executionResponseStatus(block)
  if (status === 'error' || status === 'cancelled') {
    return describeGenericToolActivity(block, t)
  }

  return describeWebResearchActivity(block, artifactTitles, t) ?? describeGenericToolActivity(block, t)
}

function isTrivialThinkingBlock(block: ThinkingMessageBlock): boolean {
  return block.status !== MessageBlockStatus.STREAMING && (block.thinking_millsec || 0) < 1000
}

function thinkingPreview(block: ThinkingMessageBlock): string {
  const lines = (block.content || '')
    .split('\n')
    .map((line) => compactText(line, 140))
    .filter(Boolean)
  if (lines.length === 0) return ''
  return block.status === MessageBlockStatus.STREAMING ? lines[lines.length - 1] : lines[0]
}

const THINKING_AUTO_COLLAPSE_DELAY_MS = 1000

const CompactThinkingRow: React.FC<{ block: ThinkingMessageBlock; defaultExpanded?: boolean }> = ({
  block,
  defaultExpanded = false
}) => {
  const { thoughtAutoCollapse } = useSettings()
  const isStreaming = block.status === MessageBlockStatus.STREAMING
  const [expanded, setExpanded] = useState(defaultExpanded || isStreaming)
  const wasStreamingRef = useRef(false)
  const autoExpandedRef = useRef(false)
  const autoCollapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const preview = thinkingPreview(block)

  const clearAutoCollapseTimer = useCallback(() => {
    if (autoCollapseTimerRef.current !== null) {
      clearTimeout(autoCollapseTimerRef.current)
      autoCollapseTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (isStreaming && !wasStreamingRef.current) {
      clearAutoCollapseTimer()
      autoExpandedRef.current = true
      setExpanded(true)
    }

    if (!isStreaming && wasStreamingRef.current) {
      if (autoExpandedRef.current && thoughtAutoCollapse) {
        autoCollapseTimerRef.current = setTimeout(() => {
          autoExpandedRef.current = false
          autoCollapseTimerRef.current = null
          setExpanded(false)
        }, THINKING_AUTO_COLLAPSE_DELAY_MS)
      } else {
        autoExpandedRef.current = false
      }
    }

    wasStreamingRef.current = isStreaming
  }, [clearAutoCollapseTimer, isStreaming, thoughtAutoCollapse])

  useEffect(() => clearAutoCollapseTimer, [clearAutoCollapseTimer])

  const toggleExpanded = () => {
    clearAutoCollapseTimer()
    autoExpandedRef.current = false
    setExpanded((value) => !value)
  }

  return (
    <TimelineItem data-block-id={block.id}>
      <TimelineIcon $active={isStreaming}>
        <Brain size={13} />
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow type="button" onClick={toggleExpanded} $expanded={expanded}>
          <TimelineTitle>
            <ThinkingTimeSeconds blockThinkingTime={block.thinking_millsec} isThinking={isStreaming} />
          </TimelineTitle>
          <ChevronRight size={13} className="timeline-chevron" />
        </ExpandableRow>
        {!expanded && preview && <TimelineMeta>{preview}</TimelineMeta>}
        {expanded && (
          <InlineDetail>
            <Markdown block={block} />
          </InlineDetail>
        )}
      </TimelineBody>
    </TimelineItem>
  )
}

const TrivialThinkingRow: React.FC<{ blocks: ThinkingMessageBlock[]; defaultExpanded?: boolean }> = ({
  blocks,
  defaultExpanded = false
}) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(defaultExpanded)

  return (
    <TimelineItem>
      <TimelineIcon>
        <Brain size={13} />
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow type="button" onClick={() => setExpanded((value) => !value)} $expanded={expanded}>
          <TimelineTitle>{t('message.execution.brief_thoughts', { count: blocks.length })}</TimelineTitle>
          <ChevronRight size={13} className="timeline-chevron" />
        </ExpandableRow>
        {expanded && (
          <InlineDetail>
            {blocks.map((block) => (
              <Markdown key={block.id} block={block} />
            ))}
          </InlineDetail>
        )}
      </TimelineBody>
    </TimelineItem>
  )
}

function responseText(response: unknown): string {
  if (response === undefined || response === null) return ''
  if (typeof response === 'string') return response

  if (isRecord(response)) {
    const content = response.content
    if (Array.isArray(content)) {
      const text = content
        .map((item) => (isRecord(item) && item.type === 'text' && typeof item.text === 'string' ? item.text : ''))
        .filter(Boolean)
        .join('\n\n')
      if (text) return text
    }
    if (typeof response.text === 'string') return response.text
    if (typeof response.error === 'string') return response.error
  }

  try {
    return JSON.stringify(response, null, 2)
  } catch {
    return String(response)
  }
}

function evidenceDetailItems(output: Record<string, any>): Array<{ id: string; text: string; meta?: string }> {
  if (!Array.isArray(output.evidence)) return []
  return output.evidence
    .filter((item) => isRecord(item) && typeof item.text === 'string' && item.text.trim())
    .slice(0, 4)
    .map((item, index) => ({
      id: `evidence-${index}`,
      text: compactPlainText(item.text, 420)
    }))
}

const WebResearchToolDetail: React.FC<{ block: ToolMessageBlock }> = ({ block }) => {
  const toolResponse = block.metadata?.rawMcpToolResponse
  const output = asRecord(toolResponse?.response)
  const toolName = toolResponse?.tool.name

  if (toolName === WEB_SEARCH_TOOL_NAME && Array.isArray(output.results)) {
    return (
      <InlineDetail>
        <DetailList>
          {output.results.slice(0, 8).map((result, index) => {
            if (!isRecord(result)) return null
            const title = compactText(result.title, 110)
            const host = compactText(result.hostname, 48) || hostnameOf(result.url)
            const snippet = compactPlainText(result.displaySnippet || result.evidence, 240)
            return (
              <DetailItem key={`${result.url ?? index}`}>
                <DetailItemTitle>{title || host}</DetailItemTitle>
                {host && <DetailItemMeta>{host}</DetailItemMeta>}
                {snippet && <DetailItemText>{snippet}</DetailItemText>}
              </DetailItem>
            )
          })}
        </DetailList>
      </InlineDetail>
    )
  }

  if (toolName === WEB_OPEN_TOOL_NAME && Array.isArray(output.indexEntries) && output.indexEntries.length > 0) {
    return (
      <InlineDetail>
        <DetailList>
          {output.indexEntries.slice(0, 8).map((entry, index) => {
            if (!isRecord(entry)) return null
            const title = compactText(entry.title, 110)
            const description = compactPlainText(entry.description, 220)
            const url = compactText(entry.url, 120)
            return (
              <DetailItem key={`${entry.url ?? index}`}>
                <DetailItemTitle>{title || url}</DetailItemTitle>
                {url && <DetailItemMeta>{url}</DetailItemMeta>}
                {description && <DetailItemText>{description}</DetailItemText>}
              </DetailItem>
            )
          })}
        </DetailList>
      </InlineDetail>
    )
  }

  const evidenceItems = evidenceDetailItems(output)
  if (evidenceItems.length > 0) {
    return (
      <InlineDetail>
        <DetailList>
          {evidenceItems.map((item) => (
            <DetailItem key={item.id}>
              {item.meta && <DetailItemMeta>{item.meta}</DetailItemMeta>}
              <DetailItemText>{item.text}</DetailItemText>
            </DetailItem>
          ))}
        </DetailList>
      </InlineDetail>
    )
  }

  return null
}

const ToolExecutionDetail: React.FC<{ block: ToolMessageBlock }> = ({ block }) => {
  const { t } = useTranslation()
  const toolResponse = block.metadata?.rawMcpToolResponse
  const args = toolResponse?.arguments ?? block.arguments
  const rawOutput =
    executionResponseStatus(block) === 'done' || executionResponseStatus(block) === 'error'
      ? toolResponse?.response
      : undefined
  const outputText = responseText(rawOutput)
  const truncated = truncateOutput(outputText, 12000)
  const toolName = toolResponse?.tool.name
  const isWebResearchDetail =
    executionResponseStatus(block) === 'done' &&
    (toolName === WEB_SEARCH_TOOL_NAME ||
      toolName === WEB_OPEN_TOOL_NAME ||
      toolName === WEB_READ_MORE_TOOL_NAME ||
      toolName === WEB_FIND_IN_PAGE_TOOL_NAME)

  if (isWebResearchDetail) {
    return <WebResearchToolDetail block={block} />
  }

  return (
    <InlineDetail>
      {args && (typeof args !== 'object' || Object.keys(asRecord(args)).length > 0) && (
        <ToolArgsTable
          args={typeof args === 'object' ? args : { input: args }}
          title={t('message.tools.sections.input')}
          isStreaming={toolResponse?.status === 'streaming'}
        />
      )}
      {outputText && (
        <DetailSection>
          <DetailSectionTitle>{t('message.tools.sections.output')}</DetailSectionTitle>
          <DetailPre>{truncated.data}</DetailPre>
        </DetailSection>
      )}
    </InlineDetail>
  )
}

function toolStatusIcon(block: ToolMessageBlock, fallback: React.ReactNode): React.ReactNode {
  const status = executionResponseStatus(block)
  if (status === 'pending' || status === 'streaming' || status === 'invoking')
    return <LoaderCircle size={13} className="timeline-spin" />
  if (status === 'error') return <TriangleAlert size={13} />
  if (status === 'cancelled') return <X size={13} />
  return fallback
}

const ExecutionToolRow: React.FC<{ block: ToolMessageBlock; artifactTitles: Map<string, string> }> = ({
  block,
  artifactTitles
}) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const activity = describeExecutionToolActivity(block, artifactTitles, t)
  const status = executionResponseStatus(block)
  const hasDetail =
    status === 'done' ||
    status === 'error' ||
    Object.keys(asRecord(block.metadata?.rawMcpToolResponse?.arguments)).length > 0
  const isError = status === 'error'

  return (
    <TimelineItem data-block-id={block.id}>
      <TimelineIcon $active={status === 'streaming' || status === 'pending' || status === 'invoking'} $error={isError}>
        {toolStatusIcon(block, activity.icon)}
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow
          type="button"
          onClick={() => hasDetail && setExpanded((value) => !value)}
          $expanded={expanded}
          $clickable={hasDetail}>
          <TimelineTitle $error={isError}>{activity.title}</TimelineTitle>
          {hasDetail && <ChevronRight size={13} className="timeline-chevron" />}
        </ExpandableRow>
        {activity.meta && <TimelineMeta>{activity.meta}</TimelineMeta>}
        {expanded && <ToolExecutionDetail block={block} />}
      </TimelineBody>
    </TimelineItem>
  )
}

function citationCount(block: CitationMessageBlock): number {
  const results = block.response?.results
  if (Array.isArray(results)) return results.length
  if (isRecord(results)) {
    const resultRecord = results as Record<string, unknown>
    if (Array.isArray(resultRecord.results)) return resultRecord.results.length
    if (Array.isArray(resultRecord.groundingChunks)) return resultRecord.groundingChunks.length
  }
  if (block.knowledge?.length) return block.knowledge.length
  if (block.memories?.length) return block.memories.length
  return 0
}

const CitationTimelineRow: React.FC<{ block: CitationMessageBlock }> = ({ block }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const count = citationCount(block)

  return (
    <TimelineItem>
      <TimelineIcon>
        <Link2 size={13} />
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow type="button" onClick={() => setExpanded((value) => !value)} $expanded={expanded}>
          <TimelineTitle>{t('message.execution.citations', { count })}</TimelineTitle>
          <ChevronRight size={13} className="timeline-chevron" />
        </ExpandableRow>
        {expanded && (
          <CitationDetail>
            <CitationBlock block={block} />
          </CitationDetail>
        )}
      </TimelineBody>
    </TimelineItem>
  )
}

type TimelineEntry =
  | { type: 'tool'; block: ToolMessageBlock }
  | { type: 'thinking'; block: ThinkingMessageBlock }
  | { type: 'trivial-thinking'; blocks: ThinkingMessageBlock[] }
  | { type: 'citation'; block: CitationMessageBlock }
  | { type: 'other'; block: MessageBlock }

function timelineEntries(blocks: MessageBlock[]): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  let trivialThinking: ThinkingMessageBlock[] = []

  const flushTrivialThinking = () => {
    if (trivialThinking.length > 0) {
      entries.push({ type: 'trivial-thinking', blocks: trivialThinking })
      trivialThinking = []
    }
  }

  for (const block of blocks) {
    if (block.type === MessageBlockType.THINKING && isTrivialThinkingBlock(block)) {
      trivialThinking.push(block)
      continue
    }

    flushTrivialThinking()

    if (block.type === MessageBlockType.TOOL) {
      entries.push({ type: 'tool', block })
    } else if (block.type === MessageBlockType.THINKING) {
      entries.push({ type: 'thinking', block })
    } else if (block.type === MessageBlockType.CITATION) {
      entries.push({ type: 'citation', block })
    } else {
      entries.push({ type: 'other', block })
    }
  }

  flushTrivialThinking()
  return entries
}

export const ExecutionTimeline: React.FC<{ blocks: MessageBlock[]; expandThinkingContent?: boolean }> = ({
  blocks,
  expandThinkingContent = false
}) => {
  const artifactTitles = useMemo(() => artifactTitlesFrom(blocks), [blocks])
  const entries = useMemo(() => timelineEntries(blocks), [blocks])

  return (
    <Timeline>
      {entries.map((entry, index) => {
        if (entry.type === 'thinking') {
          return <CompactThinkingRow key={entry.block.id} block={entry.block} defaultExpanded={expandThinkingContent} />
        }

        if (entry.type === 'trivial-thinking') {
          return (
            <TrivialThinkingRow
              key={`trivial-${entry.blocks[0]?.id ?? index}`}
              blocks={entry.blocks}
              defaultExpanded={expandThinkingContent}
            />
          )
        }

        if (entry.type === 'citation') {
          return <CitationTimelineRow key={entry.block.id} block={entry.block} />
        }

        if (entry.type === 'other') {
          return null
        }

        return <ExecutionToolRow key={entry.block.id} block={entry.block} artifactTitles={artifactTitles} />
      })}
    </Timeline>
  )
}

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

export const ExecutionRunningHeader: React.FC<{ block: ToolMessageBlock; blocks: MessageBlock[] }> = ({
  block,
  blocks
}) => {
  const { t } = useTranslation()
  const artifactTitles = useMemo(() => artifactTitlesFrom(blocks), [blocks])
  const activity = describeExecutionToolActivity(block, artifactTitles, t)

  return (
    <RunningHeader>
      <LoaderCircle size={14} className="running-icon" />
      <span>{activity.title || t('message.execution.working')}</span>
    </RunningHeader>
  )
}

const Timeline = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 2px 0 2px 2px;
`

const TimelineItem = styled.div`
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 6px;
  width: 100%;
  min-width: 0;
  position: relative;

  &::before {
    content: '';
    position: absolute;
    left: 11px;
    top: 22px;
    bottom: -4px;
    width: 1px;
    background: var(--color-border-soft);
  }

  &:last-child::before {
    display: none;
  }
`

const TimelineIcon = styled.div<{ $active?: boolean; $error?: boolean }>`
  width: 23px;
  height: 23px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: ${({ $active, $error }) =>
    $error ? 'var(--color-status-warning, #faad14)' : $active ? 'var(--color-primary)' : 'var(--color-text-3)'};
  background: var(--color-background);
  border: 1px solid
    ${({ $active, $error }) =>
      $error ? 'var(--color-status-warning, #faad14)' : $active ? 'var(--color-primary)' : 'var(--color-border-soft)'};
  position: relative;
  z-index: 1;
  flex-shrink: 0;

  .timeline-spin {
    animation: ${spin} 1s linear infinite;
  }
`

const TimelineBody = styled.div`
  min-width: 0;
  padding: 2px 0 8px;
`

const TimelineTitle = styled.span<{ $error?: boolean }>`
  color: ${({ $error }) => ($error ? 'var(--color-status-warning, #faad14)' : 'var(--color-text-1)')};
  font-size: 13px;
  line-height: 20px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
`

const TimelineMeta = styled.div`
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 18px;
  margin-top: 1px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
`

const ExpandableRow = styled.button<{ $expanded: boolean; $clickable?: boolean }>`
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  margin: 0;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: ${({ $clickable = true }) => ($clickable ? 'pointer' : 'default')};
  text-align: left;
  color: inherit;

  .timeline-chevron {
    color: var(--color-text-3);
    transform: ${({ $expanded }) => ($expanded ? 'rotate(90deg)' : 'rotate(0deg)')};
    transition: transform 0.15s ease;
    flex-shrink: 0;
  }
`

const InlineDetail = styled.div`
  margin-top: 6px;
  padding: 8px 0 4px 10px;
  border-left: 1px solid var(--color-border-soft);
  color: var(--color-text-2);
  font-size: 13px;
  min-width: 0;

  .markdown {
    font-size: 13px;
  }
`

const DetailList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 12px 4px 0;
`

const DetailItem = styled.div`
  min-width: 0;
`

const DetailItemTitle = styled.div`
  color: var(--color-text-1);
  font-size: 13px;
  line-height: 18px;
  overflow-wrap: anywhere;
`

const DetailItemMeta = styled.div`
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 17px;
  margin-top: 1px;
  overflow-wrap: anywhere;
`

const DetailItemText = styled.div`
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 18px;
  margin-top: 3px;
  overflow-wrap: anywhere;
`

const DetailSection = styled.div`
  border-top: 1px solid var(--color-border-soft);
  padding: 8px 12px 4px;
`

const DetailSectionTitle = styled.div`
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-3);
  text-transform: uppercase;
  margin-bottom: 6px;
`

const DetailPre = styled.pre`
  margin: 0;
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--color-text-2);
  font-family: var(--font-family-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
`

const CitationDetail = styled.div`
  margin-top: 6px;
  padding-left: 10px;
  border-left: 1px solid var(--color-border-soft);
`

const RunningHeader = styled.div`
  height: 38px;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-1);
  font-size: 13px;
  font-weight: 500;
  min-width: 0;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .running-icon {
    color: var(--color-primary);
    animation: ${spin} 1s linear infinite;
    flex-shrink: 0;
    margin-left: 10px;
  }
`
