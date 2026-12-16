import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { AiSdkToChunkAdapter } from '@renderer/aiCore/chunk/AiSdkToChunkAdapter'
import { ToolCallChunkHandler } from '@renderer/aiCore/chunk/handleToolCallChunk'
import { groupExecutionBlocks } from '@renderer/pages/home/Messages/Blocks/executionGrouping'
import { createStreamProcessor } from '@renderer/services/StreamProcessingService'
import type { RootState } from '@renderer/store'
import { messageBlocksSlice } from '@renderer/store/messageBlock'
import { messagesSlice } from '@renderer/store/newMessage'
import type { Assistant, MCPTool, Model } from '@renderer/types'
import { ChunkType } from '@renderer/types/chunk'
import type { MessageBlock } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockType } from '@renderer/types/newMessage'
import type { AssistantExecutionEvent } from '@shared/execution'
import type { TextStreamPart, ToolSet } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BlockManager } from '../BlockManager'
import { createCallbacks } from '../callbacks'

const { globalStoreState } = vi.hoisted(() => ({
  globalStoreState: {
    getState: () => ({}) as any
  }
}))

vi.mock('@renderer/store', () => ({
  default: {
    getState: () => globalStoreState.getState()
  },
  useAppDispatch: () => vi.fn(),
  useAppSelector: vi.fn()
}))

vi.mock('@renderer/services/KnowledgeService', () => ({
  processKnowledgeReferences: vi.fn()
}))

vi.mock('@renderer/services/NotificationService', () => ({
  NotificationService: {
    getInstance: vi.fn(() => ({
      send: vi.fn()
    }))
  }
}))

vi.mock('@renderer/services/EventService', () => ({
  EventEmitter: {
    emit: vi.fn(),
    on: vi.fn()
  },
  EVENT_NAMES: {
    MESSAGE_COMPLETE: 'MESSAGE_COMPLETE',
    SEND_MESSAGE: 'SEND_MESSAGE'
  }
}))

vi.mock('@renderer/utils/window', () => ({
  isOnHomePage: vi.fn(() => true),
  isFocused: vi.fn(() => true)
}))

vi.mock('@renderer/hooks/useTopic', () => ({
  autoRenameTopic: vi.fn()
}))

vi.mock('@renderer/services/TokenService', () => ({
  estimateMessagesUsage: vi.fn(() =>
    Promise.resolve({
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150
    })
  )
}))

vi.mock('i18next', () => {
  const mockI18n = {
    use: vi.fn().mockReturnThis(),
    init: vi.fn().mockResolvedValue(undefined),
    t: vi.fn((key) => key),
    changeLanguage: vi.fn().mockResolvedValue(undefined),
    language: 'en',
    languages: ['en', 'zh'],
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    store: {},
    services: {},
    options: {}
  }

  return {
    default: mockI18n,
    ...mockI18n
  }
})

type Part = TextStreamPart<ToolSet>
const reducer = combineReducers({
  messages: messagesSlice.reducer,
  messageBlocks: messageBlocksSlice.reducer
})

const lifecycleMcpTools: MCPTool[] = ['web_search', 'web_open'].map((name) => ({
  id: name,
  serverId: 'test-server',
  serverName: 'Test Server',
  name,
  description: name,
  inputSchema: { type: 'object', properties: {} },
  type: 'mcp'
}))

const assistant: Assistant = {
  id: 'assistant-1',
  name: 'Lifecycle Assistant',
  model: {
    id: 'model-1',
    name: 'Lifecycle Model'
  } as Model,
  prompt: '',
  enableWebSearch: false,
  enableGenerateImage: false,
  knowledge_bases: [],
  topics: [],
  type: 'test'
}

const asPart = (part: Record<string, unknown>) => part as unknown as Part

const reasoningStart = (id: string) => asPart({ type: 'reasoning-start', id })
const reasoningDelta = (id: string, text: string) => asPart({ type: 'reasoning-delta', id, text })
const reasoningEnd = (id: string) => asPart({ type: 'reasoning-end', id })
const toolCall = (id: string, toolName: string, input: Record<string, unknown> = {}) =>
  asPart({ type: 'tool-call', toolCallId: id, toolName, input })
const toolResult = (id: string, toolName: string, output: unknown, input: Record<string, unknown> = {}) =>
  asPart({ type: 'tool-result', toolCallId: id, toolName, input, output })
const finishStep = (finishReason = 'tool-calls') => asPart({ type: 'finish-step', finishReason })
const finish = (finishReason = 'stop') =>
  asPart({
    type: 'finish',
    finishReason,
    totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
  })
const textStart = (id: string) => asPart({ type: 'text-start', id })
const textDelta = (id: string, text: string) => asPart({ type: 'text-delta', id, text })
const textEnd = (id: string) => asPart({ type: 'text-end', id })

const webSearchOutput = (citationId: string) => ({
  results: [
    {
      citationId,
      title: `Source ${citationId}`,
      url: `https://example.com/${citationId}`,
      evidence: `Evidence for ${citationId}`
    }
  ]
})

const flushAsyncWork = async () => {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

const createHarness = () => {
  const store = configureStore({
    reducer,
    middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false })
  })
  const topicId = 'topic-1'
  const assistantMsgId = 'assistant-message-1'

  globalStoreState.getState = store.getState

  store.dispatch(
    messagesSlice.actions.addMessage({
      topicId,
      message: {
        id: assistantMsgId,
        assistantId: assistant.id,
        role: 'assistant',
        topicId,
        blocks: [],
        status: AssistantMessageStatus.PENDING,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    })
  )

  const dispatch = store.dispatch
  const getState = store.getState as unknown as () => RootState
  const blockManager = new BlockManager({
    dispatch,
    getState,
    saveUpdatedBlockToDB: vi.fn().mockResolvedValue(undefined),
    saveUpdatesToDB: vi.fn().mockResolvedValue(undefined),
    assistantMsgId,
    topicId,
    throttledBlockUpdate: vi.fn((id: string, blockUpdate: any) => {
      dispatch(messageBlocksSlice.actions.updateOneBlock({ id, changes: blockUpdate }))
    }),
    cancelThrottledBlockUpdate: vi.fn()
  })
  const callbacks = createCallbacks({
    blockManager,
    dispatch,
    getState,
    topicId,
    assistantMsgId,
    saveUpdatesToDB: vi.fn().mockResolvedValue(undefined),
    assistant
  })
  const processChunk = createStreamProcessor(callbacks)

  const orderedBlocks = () => {
    const state = getState()
    const message = state.messages.entities[assistantMsgId]
    return (message?.blocks ?? [])
      .map((blockId) => state.messageBlocks.entities[blockId])
      .filter((block): block is MessageBlock => Boolean(block))
  }

  const groupedTypes = () =>
    groupExecutionBlocks(orderedBlocks()).map((group) =>
      Array.isArray(group) ? group.map((block) => block.type) : group.type
    )

  return {
    store,
    topicId,
    assistantMsgId,
    processChunk,
    orderedBlocks,
    groupedTypes,
    message: () => getState().messages.entities[assistantMsgId]
  }
}

const startLifecycleStream = async (harness: ReturnType<typeof createHarness>) => {
  harness.processChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
  await flushAsyncWork()

  let controller!: ReadableStreamDefaultController<Part>
  const stream = new ReadableStream<Part>({
    start(streamController) {
      controller = streamController
    }
  })
  const executionEvents: AssistantExecutionEvent[] = []
  const adapter = new AiSdkToChunkAdapter({
    onChunk: harness.processChunk,
    mcpTools: lifecycleMcpTools,
    executionContext: {
      executionId: 'execution-1',
      messageId: harness.assistantMsgId,
      topicId: harness.topicId
    },
    onExecutionEvent: (event) => executionEvents.push(event)
  })
  const processing = adapter.processStream({ stream, text: Promise.resolve('') })

  return {
    executionEvents,
    emit: async (part: Part) => {
      controller.enqueue(part)
      await flushAsyncWork()
    },
    close: async () => {
      controller.close()
      await processing
      await flushAsyncWork()
    }
  }
}

describe('assistant stream lifecycle integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ToolCallChunkHandler.getActiveToolCalls().clear()
  })

  afterEach(() => {
    ToolCallChunkHandler.getActiveToolCalls().clear()
  })

  it('keeps inter-step placeholders inside the active execution until substantive answer text arrives', async () => {
    const harness = createHarness()
    const stream = await startLifecycleStream(harness)

    await stream.emit(reasoningStart('reasoning-1'))
    await stream.emit(reasoningDelta('reasoning-1', 'Search for sources'))
    await stream.emit(reasoningEnd('reasoning-1'))
    await stream.emit(toolCall('call-1', 'web_search', { query: 'first' }))
    await stream.emit(toolResult('call-1', 'web_search', webSearchOutput('citation-1'), { query: 'first' }))
    await stream.emit(finishStep())

    expect(harness.orderedBlocks().map((block) => block.type)).toEqual([
      MessageBlockType.THINKING,
      MessageBlockType.TOOL,
      MessageBlockType.CITATION,
      MessageBlockType.UNKNOWN
    ])
    expect(harness.groupedTypes()).toEqual([
      [MessageBlockType.THINKING, MessageBlockType.TOOL, MessageBlockType.CITATION, MessageBlockType.UNKNOWN]
    ])

    await stream.emit(reasoningStart('reasoning-2'))
    await stream.emit(reasoningDelta('reasoning-2', 'Open the best source'))
    await stream.emit(reasoningEnd('reasoning-2'))
    await stream.emit(toolCall('call-2', 'web_open', { url: 'https://example.com/citation-1' }))
    await stream.emit(
      toolResult('call-2', 'web_open', webSearchOutput('citation-2'), { url: 'https://example.com/citation-1' })
    )
    await stream.emit(finishStep())

    const chronologicalTypes = harness.orderedBlocks().map((block) => block.type)
    expect(chronologicalTypes).toEqual([
      MessageBlockType.THINKING,
      MessageBlockType.TOOL,
      MessageBlockType.CITATION,
      MessageBlockType.THINKING,
      MessageBlockType.TOOL,
      MessageBlockType.UNKNOWN
    ])
    expect(harness.groupedTypes()).toEqual([chronologicalTypes])
    expect(harness.message()?.status).toBe(AssistantMessageStatus.PROCESSING)

    await stream.emit(textStart('answer-1'))
    expect(harness.groupedTypes()).toEqual([
      [
        MessageBlockType.THINKING,
        MessageBlockType.TOOL,
        MessageBlockType.CITATION,
        MessageBlockType.THINKING,
        MessageBlockType.TOOL,
        MessageBlockType.MAIN_TEXT
      ]
    ])

    await stream.emit(textDelta('answer-1', 'The answer is ready.'))
    await stream.emit(textEnd('answer-1'))
    await stream.emit(finish())
    await stream.close()

    expect(harness.groupedTypes()).toEqual([
      [
        MessageBlockType.THINKING,
        MessageBlockType.TOOL,
        MessageBlockType.CITATION,
        MessageBlockType.THINKING,
        MessageBlockType.TOOL
      ],
      MessageBlockType.MAIN_TEXT
    ])
    expect(harness.orderedBlocks().some((block) => block.type === MessageBlockType.UNKNOWN)).toBe(false)
    expect(harness.message()?.status).toBe(AssistantMessageStatus.SUCCESS)

    const eventTypes = stream.executionEvents.map((event) => event.type)
    expect(eventTypes[0]).toBe('execution-started')
    expect(eventTypes.at(-1)).toBe('execution-finished')
    expect(stream.executionEvents.map((event) => event.sequence)).toEqual(
      stream.executionEvents.map((_, index) => index + 1)
    )
    expect(stream.executionEvents.every((event) => event.executionId === 'execution-1')).toBe(true)
    expect(stream.executionEvents.every((event) => event.messageId === harness.assistantMsgId)).toBe(true)
    expect(
      stream.executionEvents.filter((event) => event.type === 'step-finished' && event.finishReason === 'tool-calls')
    ).toHaveLength(2)
  })

  it('ends the current execution segment at substantive progress text even when work continues', async () => {
    const harness = createHarness()
    const stream = await startLifecycleStream(harness)

    await stream.emit(reasoningStart('reasoning-1'))
    await stream.emit(reasoningDelta('reasoning-1', 'First step'))
    await stream.emit(reasoningEnd('reasoning-1'))
    await stream.emit(toolCall('call-1', 'analysis_tool', { step: 1 }))
    await stream.emit(toolResult('call-1', 'analysis_tool', 'first result', { step: 1 }))
    await stream.emit(textStart('progress-1'))
    await stream.emit(textDelta('progress-1', 'Progress: the first result is ready.'))
    await stream.emit(textEnd('progress-1'))
    await stream.emit(finishStep())

    expect(harness.groupedTypes()).toEqual([
      [MessageBlockType.THINKING, MessageBlockType.TOOL],
      MessageBlockType.MAIN_TEXT,
      MessageBlockType.UNKNOWN
    ])

    await stream.emit(reasoningStart('reasoning-2'))
    await stream.emit(reasoningDelta('reasoning-2', 'Second step'))
    await stream.emit(reasoningEnd('reasoning-2'))
    await stream.emit(toolCall('call-2', 'analysis_tool', { step: 2 }))
    await stream.emit(toolResult('call-2', 'analysis_tool', 'second result', { step: 2 }))
    await stream.emit(textStart('answer-1'))
    await stream.emit(textDelta('answer-1', 'Final answer.'))
    await stream.emit(textEnd('answer-1'))
    await stream.emit(finish())
    await stream.close()

    expect(harness.groupedTypes()).toEqual([
      [MessageBlockType.THINKING, MessageBlockType.TOOL],
      MessageBlockType.MAIN_TEXT,
      [MessageBlockType.THINKING, MessageBlockType.TOOL],
      MessageBlockType.MAIN_TEXT
    ])

    const mainTextBlocks = harness.orderedBlocks().filter((block) => block.type === MessageBlockType.MAIN_TEXT)
    expect(mainTextBlocks.map((block) => block.content)).toEqual([
      'Progress: the first result is ready.',
      'Final answer.'
    ])
  })

  it('preserves block identity and chronological order across thinking/tool rounds', async () => {
    const harness = createHarness()
    const stream = await startLifecycleStream(harness)

    await stream.emit(reasoningStart('reasoning-1'))
    await stream.emit(reasoningDelta('reasoning-1', 'First reasoning'))
    await stream.emit(reasoningEnd('reasoning-1'))
    await stream.emit(toolCall('call-1', 'analysis_tool'))
    await stream.emit(toolResult('call-1', 'analysis_tool', 'first result'))
    await stream.emit(finishStep())

    const firstRoundIds = harness.orderedBlocks().map((block) => block.id)
    expect(firstRoundIds).toHaveLength(3)

    await stream.emit(reasoningStart('reasoning-2'))
    await stream.emit(reasoningDelta('reasoning-2', 'Second reasoning'))
    await stream.emit(reasoningEnd('reasoning-2'))
    await stream.emit(toolCall('call-2', 'analysis_tool'))
    await stream.emit(toolResult('call-2', 'analysis_tool', 'second result'))
    await stream.emit(finish())
    await stream.close()

    const finalBlocks = harness.orderedBlocks()
    expect(finalBlocks.map((block) => block.type)).toEqual([
      MessageBlockType.THINKING,
      MessageBlockType.TOOL,
      MessageBlockType.THINKING,
      MessageBlockType.TOOL
    ])
    expect(finalBlocks.slice(0, 3).map((block) => block.id)).toEqual(firstRoundIds)
    expect(new Set(finalBlocks.map((block) => block.id)).size).toBe(finalBlocks.length)
  })

  it('persists provider metadata for provider-executed web search replay', async () => {
    const harness = createHarness()
    const stream = await startLifecycleStream(harness)
    const webSearchCall = {
      type: 'web_search_call',
      id: 'srvtoolu_stream',
      status: 'completed',
      kind: 'search',
      action: { type: 'search', queries: ['DeepSeek V4.1'], sources: [] },
      signature: 'stream-signature'
    }

    await stream.emit(
      asPart({
        type: 'tool-call',
        toolCallId: 'srvtoolu_stream',
        toolName: 'deepseek_web_search',
        input: '{}',
        providerExecuted: true,
        providerMetadata: { deepseek: { webSearchCall } }
      })
    )
    await stream.emit(
      asPart({
        type: 'tool-result',
        toolCallId: 'srvtoolu_stream',
        toolName: 'deepseek_web_search',
        output: { type: 'json', value: { status: 'completed' } }
      })
    )
    await stream.emit(finish())
    await stream.close()

    const toolBlock = harness.orderedBlocks().find((block) => block.type === MessageBlockType.TOOL)
    expect(toolBlock?.metadata?.rawMcpToolResponse?.providerMetadata).toEqual({ deepseek: { webSearchCall } })
    expect(stream.executionEvents.find((event) => event.type === 'tool-execution-started')?.providerMetadata).toEqual({
      deepseek: { webSearchCall }
    })
  })

  it.each([
    {
      name: 'abort',
      terminalPart: asPart({ type: 'abort' }),
      expectedMessageStatus: AssistantMessageStatus.SUCCESS
    },
    {
      name: 'error',
      terminalPart: asPart({ type: 'error', error: new Error('provider failed') }),
      expectedMessageStatus: AssistantMessageStatus.ERROR
    }
  ])('terminates execution cleanly on $name', async ({ terminalPart, expectedMessageStatus }) => {
    const harness = createHarness()
    const stream = await startLifecycleStream(harness)

    await stream.emit(reasoningStart('reasoning-1'))
    await stream.emit(reasoningDelta('reasoning-1', 'Interrupted reasoning'))
    await stream.emit(terminalPart)
    await stream.close()

    const blocks = harness.orderedBlocks()
    expect(blocks.at(-1)?.type).toBe(MessageBlockType.ERROR)
    expect(harness.message()?.status).toBe(expectedMessageStatus)
    expect(harness.groupedTypes().at(-1)).toBe(MessageBlockType.ERROR)
  })
})
