import type { ThinkingMessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import ExecutionActivity from '../ExecutionActivity'
import { ExecutionRunningHeader, ExecutionTimeline } from '../ExecutionTimeline'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({
    t: (key: string, params: Record<string, unknown> = {}) => {
      const templates: Record<string, string> = {
        'message.execution.action_search_done': 'Searched {{target}}',
        'message.execution.citations': '{{count}} sources',
        'message.execution.working': 'Working…',
        'message.execution.brief_thoughts': '{{count}} brief thoughts',
        'message.websearch.timeline_find_done': 'Found “{{query}}” in {{target}}',
        'message.websearch.timeline_find_running': 'Finding “{{query}}” in {{target}}',
        'message.websearch.timeline_link_count': '{{count}} links',
        'message.websearch.timeline_match_count': '{{count}} matches',
        'message.websearch.timeline_open_done': 'Read {{target}}',
        'message.websearch.timeline_open_running': 'Opening {{target}}',
        'message.websearch.timeline_read_done': 'Read more from {{target}}',
        'message.websearch.timeline_read_running': 'Reading more from {{target}}',
        'message.websearch.timeline_result_count': '{{count}} results',
        'message.websearch.timeline_search_done': 'Searched “{{query}}”',
        'message.websearch.timeline_search_running': 'Searching “{{query}}”',
        'message.websearch.timeline_thinking': 'Thinking for {{seconds}}s',
        'message.websearch.timeline_thought': 'Thought for {{seconds}}s',
        'message.websearch.timeline_unknown_page': 'this page',
        'message.websearch.researching': 'Researching…'
      }
      return (templates[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ''))
    }
  })
}))

vi.mock('@renderer/pages/home/Markdown/Markdown', () => ({
  __esModule: true,
  default: ({ block }: any) => <div data-testid="mock-markdown">{block.content}</div>
}))

vi.mock('../CitationBlock', () => ({
  __esModule: true,
  default: () => <div data-testid="mock-citation-block" />
}))

vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({ thoughtAutoCollapse: true })
}))

function createToolBlock(
  toolName: string,
  args: Record<string, unknown>,
  response: Record<string, unknown>,
  status: 'done' | 'invoking' = 'done'
): ToolMessageBlock {
  return {
    id: `${toolName}-test`,
    messageId: 'message-1',
    type: MessageBlockType.TOOL,
    toolId: toolName,
    status: status === 'done' ? MessageBlockStatus.SUCCESS : MessageBlockStatus.STREAMING,
    createdAt: new Date().toISOString(),
    metadata: {
      rawMcpToolResponse: {
        id: `${toolName}-response`,
        tool: { name: toolName },
        arguments: args,
        status,
        response
      } as any
    }
  }
}

function createThinkingBlock(id: string, thinkingMillsec: number): ThinkingMessageBlock {
  return {
    id,
    messageId: 'message-1',
    type: MessageBlockType.THINKING,
    status: MessageBlockStatus.SUCCESS,
    createdAt: new Date().toISOString(),
    content: 'short thought',
    thinking_millsec: thinkingMillsec
  }
}

describe('ExecutionTimeline', () => {
  it('renders semantic search, open, find, and aggregated brief-thinking rows', () => {
    const searchBlock = createToolBlock(
      'web_search',
      { query: 'cloudflare kv binding' },
      {
        results: [
          {
            title: 'KV',
            url: 'https://developers.cloudflare.com/kv/',
            hostname: 'developers.cloudflare.com',
            displaySnippet: 'Workers KV is a key-value store.'
          },
          { title: 'Workers', url: 'https://developers.cloudflare.com/workers/', hostname: 'developers.cloudflare.com' }
        ]
      }
    )
    const openBlock = createToolBlock(
      'web_open',
      { url: 'https://developers.cloudflare.com/workers/', question: 'How do I bind KV?' },
      {
        artifactId: 'artifact-1',
        source: {
          title: 'Cloudflare Workers',
          url: 'https://developers.cloudflare.com/workers/',
          hostname: 'developers.cloudflare.com'
        },
        evidence: [{ text: 'A serverless platform for building applications.', start: 0, end: 52 }]
      }
    )
    const findBlock = createToolBlock(
      'web_find_in_page',
      { artifactId: 'artifact-1', query: 'KV binding' },
      {
        title: 'Cloudflare Workers',
        exactMatchCount: 7,
        evidence: [
          { text: 'To bind a KV namespace…', start: 100, end: 124 },
          { text: 'Another KV binding mention…', start: 200, end: 228 }
        ]
      }
    )

    render(
      <ExecutionTimeline
        blocks={[
          searchBlock,
          createThinkingBlock('thought-1', 100),
          createThinkingBlock('thought-2', 200),
          openBlock,
          findBlock
        ]}
      />
    )

    expect(screen.getByText('Searched “cloudflare kv binding”')).toBeInTheDocument()
    expect(screen.getByText(/2 results/)).toBeInTheDocument()
    expect(screen.getByText('2 brief thoughts')).toBeInTheDocument()
    expect(screen.getByText('Read Cloudflare Workers')).toBeInTheDocument()
    expect(screen.getAllByText(/developers\.cloudflare\.com/).length).toBeGreaterThan(0)
    expect(screen.getByText('Found “KV binding” in Cloudflare Workers')).toBeInTheDocument()
    expect(screen.getByText(/7 matches/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Searched “cloudflare kv binding”'))
    expect(screen.getByText('KV')).toBeInTheDocument()
    expect(screen.getByText('Workers KV is a key-value store.')).toBeInTheDocument()
  })

  it('describes the current running research action in the compact header', () => {
    const openBlock = createToolBlock(
      'web_open',
      { url: 'https://developers.cloudflare.com/workers/llms.txt', question: 'How do I bind KV?' },
      {},
      'invoking'
    )

    render(<ExecutionRunningHeader block={openBlock} blocks={[openBlock]} />)

    expect(screen.getByText('Opening developers.cloudflare.com')).toBeInTheDocument()
  })

  it('renders ordinary search tools in the same semantic timeline', () => {
    const knowledgeSearchBlock = createToolBlock(
      'builtin_knowledge_search',
      { query: 'cloudflare kv' },
      { results: [{ title: 'KV notes' }] }
    )

    render(<ExecutionTimeline blocks={[knowledgeSearchBlock]} />)

    expect(screen.getByText('Searched cloudflare kv')).toBeInTheDocument()
  })

  it('keeps citations as expandable timeline rows instead of separate cards', () => {
    const citationBlock = {
      id: 'citation-1',
      messageId: 'message-1',
      type: MessageBlockType.CITATION,
      status: MessageBlockStatus.SUCCESS,
      createdAt: new Date().toISOString(),
      response: {
        source: 'websearch',
        results: {
          query: 'cloudflare kv',
          results: [
            { title: 'KV', url: 'https://developers.cloudflare.com/kv/' },
            { title: 'Workers', url: 'https://developers.cloudflare.com/workers/' }
          ]
        }
      }
    } as any

    render(<ExecutionTimeline blocks={[citationBlock]} />)

    expect(screen.getByText('2 sources')).toBeInTheDocument()
    fireEvent.click(screen.getByText('2 sources'))
    expect(screen.getByTestId('mock-citation-block')).toBeInTheDocument()
  })

  it('keeps a manually expanded activity open until the execution segment reaches a boundary', async () => {
    const searchBlock = createToolBlock('web_search', { query: 'cloudflare kv' }, { results: [] })

    const { container, rerender } = render(<ExecutionActivity blocks={[searchBlock]} isComplete={false} />)

    expect(screen.getByText('Working…')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Working…'))
    await waitFor(() => expect(container.querySelector('.ant-collapse-content-active')).toBeInTheDocument())

    rerender(<ExecutionActivity blocks={[searchBlock]} isComplete={true} />)

    await waitFor(() => expect(container.querySelector('.ant-collapse-content-active')).not.toBeInTheDocument())
  })

  it('auto-expands the active thinking row and collapses it after thinking finishes', () => {
    vi.useFakeTimers()
    try {
      const streamingThought = {
        ...createThinkingBlock('streaming-thought', 1200),
        status: MessageBlockStatus.STREAMING,
        content: 'streaming chain of thought'
      }
      const { rerender } = render(<ExecutionTimeline blocks={[streamingThought]} />)

      expect(screen.getByTestId('mock-markdown')).toHaveTextContent('streaming chain of thought')

      rerender(
        <ExecutionTimeline
          blocks={[
            {
              ...streamingThought,
              status: MessageBlockStatus.SUCCESS
            }
          ]}
        />
      )

      expect(screen.getByTestId('mock-markdown')).toHaveTextContent('streaming chain of thought')
      act(() => {
        vi.advanceTimersByTime(1001)
      })
      expect(screen.queryByTestId('mock-markdown')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
