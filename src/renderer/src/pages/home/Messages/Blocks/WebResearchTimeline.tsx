import {
  WEB_FIND_IN_PAGE_TOOL_NAME,
  WEB_OPEN_TOOL_NAME,
  WEB_READ_MORE_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME
} from '@renderer/aiCore/tools/webResearchToolNames'
import type { MessageBlock, ThinkingMessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import type { TFunction } from 'i18next'
import { BookOpen, Brain, ChevronRight, FileText, LoaderCircle, MessageSquare, Search, TextSearch } from 'lucide-react'
import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { keyframes } from 'styled-components'

import Markdown from '../../Markdown/Markdown'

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
  return compactText(first?.text, 150)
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
}

function artifactTitlesFrom(blocks: MessageBlock[]): Map<string, string> {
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
  const isDone = toolResponse.status === 'done'
  if (toolResponse.tool.name === WEB_SEARCH_TOOL_NAME) {
    const query = compactText(input.query, 100)
    const resultCount = Array.isArray(output.results) ? output.results.length : 0
    const hosts = resultHosts(output)
    return {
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
    const preview = firstEvidenceText(output) || compactText(source.displaySnippet, 150)

    return {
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
      icon: <TextSearch size={13} />,
      title: isDone
        ? t('message.websearch.timeline_find_done', { query, target })
        : t('message.websearch.timeline_find_running', { query, target }),
      meta: isDone ? joinMeta([matchSummary, firstEvidenceText(output)]) : undefined
    }
  }

  return null
}

function isTrivialThinkingBlock(block: ThinkingMessageBlock): boolean {
  return block.status !== MessageBlockStatus.STREAMING && (block.thinking_millsec || 0) < 1000
}

function thinkingSeconds(block: ThinkingMessageBlock): string {
  const millsec =
    typeof block.thinking_millsec === 'number' && Number.isFinite(block.thinking_millsec) ? block.thinking_millsec : 0
  return (Math.max(100, millsec) / 1000).toFixed(1)
}

const CompactThinkingRow: React.FC<{ block: ThinkingMessageBlock }> = ({ block }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const preview = compactText(block.content, 110)

  return (
    <TimelineItem>
      <TimelineIcon>
        <Brain size={13} />
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow type="button" onClick={() => setExpanded((value) => !value)} $expanded={expanded}>
          <TimelineTitle>
            {block.status === MessageBlockStatus.STREAMING
              ? t('message.websearch.timeline_thinking', { seconds: thinkingSeconds(block) })
              : t('message.websearch.timeline_thought', { seconds: thinkingSeconds(block) })}
          </TimelineTitle>
          <ChevronRight size={13} className="timeline-chevron" />
        </ExpandableRow>
        {!expanded && preview && <TimelineMeta>{preview}</TimelineMeta>}
        {expanded && (
          <ThoughtContent>
            <Markdown block={block} />
          </ThoughtContent>
        )}
      </TimelineBody>
    </TimelineItem>
  )
}

const TrivialThinkingRow: React.FC<{ blocks: ThinkingMessageBlock[] }> = ({ blocks }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)

  return (
    <TimelineItem>
      <TimelineIcon>
        <Brain size={13} />
      </TimelineIcon>
      <TimelineBody>
        <ExpandableRow type="button" onClick={() => setExpanded((value) => !value)} $expanded={expanded}>
          <TimelineTitle>{t('message.websearch.timeline_brief_thoughts', { count: blocks.length })}</TimelineTitle>
          <ChevronRight size={13} className="timeline-chevron" />
        </ExpandableRow>
        {expanded && (
          <ThoughtContent>
            {blocks.map((block) => (
              <Markdown key={block.id} block={block} />
            ))}
          </ThoughtContent>
        )}
      </TimelineBody>
    </TimelineItem>
  )
}

type TimelineEntry =
  | { type: 'tool'; block: ToolMessageBlock }
  | { type: 'thinking'; block: ThinkingMessageBlock }
  | { type: 'trivial-thinking'; blocks: ThinkingMessageBlock[] }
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
    } else {
      entries.push({ type: 'other', block })
    }
  }

  flushTrivialThinking()
  return entries
}

export const WebResearchTimeline: React.FC<{ blocks: MessageBlock[] }> = ({ blocks }) => {
  const { t } = useTranslation()
  const artifactTitles = useMemo(() => artifactTitlesFrom(blocks), [blocks])
  const entries = useMemo(() => timelineEntries(blocks), [blocks])

  return (
    <Timeline>
      {entries.map((entry, index) => {
        if (entry.type === 'thinking') {
          return <CompactThinkingRow key={entry.block.id} block={entry.block} />
        }

        if (entry.type === 'trivial-thinking') {
          return <TrivialThinkingRow key={`trivial-${entry.blocks[0]?.id ?? index}`} blocks={entry.blocks} />
        }

        if (entry.type === 'other') {
          if (entry.block.type !== MessageBlockType.MAIN_TEXT || !entry.block.content.trim()) return null
          return (
            <TimelineItem key={entry.block.id}>
              <TimelineIcon>
                <MessageSquare size={13} />
              </TimelineIcon>
              <TimelineBody>
                <TimelineMeta>{compactText(entry.block.content, 240)}</TimelineMeta>
              </TimelineBody>
            </TimelineItem>
          )
        }

        const activity = describeWebResearchActivity(entry.block, artifactTitles, t)
        if (!activity) return null

        return (
          <TimelineItem key={entry.block.id} data-block-id={entry.block.id}>
            <TimelineIcon>{activity.icon}</TimelineIcon>
            <TimelineBody>
              <TimelineTitle>{activity.title}</TimelineTitle>
              {activity.meta && <TimelineMeta>{activity.meta}</TimelineMeta>}
            </TimelineBody>
          </TimelineItem>
        )
      })}
    </Timeline>
  )
}

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

export const WebResearchRunningHeader: React.FC<{ block: ToolMessageBlock; blocks: MessageBlock[] }> = ({
  block,
  blocks
}) => {
  const { t } = useTranslation()
  const artifactTitles = useMemo(() => artifactTitlesFrom(blocks), [blocks])
  const activity = describeWebResearchActivity(block, artifactTitles, t)

  return (
    <RunningHeader>
      <LoaderCircle size={14} className="running-icon" />
      <span>{activity?.title ?? t('message.websearch.researching')}</span>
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

const TimelineIcon = styled.div`
  width: 23px;
  height: 23px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-3);
  background: var(--color-background);
  border: 1px solid var(--color-border-soft);
  position: relative;
  z-index: 1;
  flex-shrink: 0;
`

const TimelineBody = styled.div`
  min-width: 0;
  padding: 2px 0 8px;
`

const TimelineTitle = styled.div`
  color: var(--color-text-1);
  font-size: 13px;
  line-height: 20px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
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

const ExpandableRow = styled.button<{ $expanded: boolean }>`
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  margin: 0;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  text-align: left;
  color: inherit;

  .timeline-chevron {
    color: var(--color-text-3);
    transform: ${({ $expanded }) => ($expanded ? 'rotate(90deg)' : 'rotate(0deg)')};
    transition: transform 0.15s ease;
    flex-shrink: 0;
  }
`

const ThoughtContent = styled.div`
  margin-top: 6px;
  padding: 8px 10px;
  border-left: 1px solid var(--color-border-soft);
  color: var(--color-text-2);
  font-size: 13px;

  .markdown {
    font-size: 13px;
  }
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
