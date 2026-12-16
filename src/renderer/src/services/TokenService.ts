import store from '@renderer/store'
import type { Assistant, FileMetadata, Model, Usage } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { Message } from '@renderer/types/newMessage'
import { UserMessageStatus } from '@renderer/types/newMessage'
import { findFileBlocks, getMainTextContent, getThinkingContent } from '@renderer/utils/messageUtils/find'
import { flatten, takeRight } from 'lodash'
import { approximateTokenSize } from 'tokenx'

import { getAssistantSettings } from './AssistantService'
import { ConversationService } from './ConversationService'
import { filterAfterContextClearMessages, filterMessages } from './MessagesService'

interface MessageItem {
  name?: string
  role: 'system' | 'user' | 'assistant'
  content: string
}

async function getFileContent(file: FileMetadata) {
  if (!file) {
    return ''
  }

  if (file.type === FILE_TYPE.TEXT) {
    return await window.api.file.read(file.id + file.ext, true)
  }

  return ''
}

async function getMessageParam(message: Message): Promise<MessageItem[]> {
  const param: MessageItem[] = []

  const content = getMainTextContent(message)
  const files = findFileBlocks(message)

  param.push({
    role: message.role,
    content
  })

  if (files.length > 0) {
    for (const file of files) {
      param.push({
        role: 'assistant',
        content: await getFileContent(file.file)
      })
    }
  }

  return param
}

/**
 * 估算文本内容的 token 数量
 *
 * @param text - 需要估算的文本内容
 * @returns 返回估算的 token 数量
 */
export function estimateTextTokens(text: string) {
  return approximateTokenSize(text)
}

/**
 * 估算图片文件的 token 数量
 *
 * 根据图片文件大小计算预估的 token 数量。
 * 当前使用简单的文件大小除以 100 的方式进行估算。
 *
 * @param file - 图片文件对象
 * @returns 返回估算的 token 数量
 */
export function estimateImageTokens(file: FileMetadata) {
  return Math.floor(file.size / 100)
}

/**
 * 估算用户输入内容（文本和文件）的 token 用量。
 *
 * 该函数只根据传入的 content（文本内容）和 files（文件列表）估算，
 * 不依赖完整的 Message 结构，也不会处理消息块、上下文等信息。
 *
 * @param {Object} params - 输入参数对象
 * @param {string} [params.content] - 用户输入的文本内容
 * @param {FileMetadata[]} [params.files] - 用户上传的文件列表（支持图片和文本）
 * @returns {Promise<Usage>} 返回一个 Usage 对象，包含 prompt_tokens、completion_tokens、total_tokens
 */
export async function estimateUserPromptUsage({
  content,
  files
}: {
  content?: string
  files?: FileMetadata[]
}): Promise<Usage> {
  let imageTokens = 0

  if (files && files.length > 0) {
    const images = files.filter((f) => f.type === FILE_TYPE.IMAGE)
    if (images.length > 0) {
      for (const image of images) {
        imageTokens = estimateImageTokens(image) + imageTokens
      }
    }
  }

  const tokens = estimateTextTokens(content || '')

  return {
    prompt_tokens: tokens,
    completion_tokens: tokens,
    total_tokens: tokens + (imageTokens ? imageTokens - 7 : 0)
  }
}

/**
 * 估算完整消息（Message）的 token 用量。
 *
 * 该函数会自动从 message 中提取主文本内容、推理内容（reasoningContent）和所有文件块，
 * 统计文本和图片的 token 数量，适用于对完整消息对象进行 usage 估算。
 *
 * @param {Partial<Message>} message - 消息对象，可以是完整或部分 Message
 * @returns {Promise<Usage>} 返回一个 Usage 对象，包含 prompt_tokens、completion_tokens、total_tokens
 */
export async function estimateMessageUsage(message: Partial<Message>): Promise<Usage> {
  const fileBlocks = findFileBlocks(message as Message)
  const files = fileBlocks.map((f) => f.file)

  let imageTokens = 0

  if (files.length > 0) {
    const images = files.filter((f) => f.type === FILE_TYPE.IMAGE)
    if (images.length > 0) {
      for (const image of images) {
        imageTokens = estimateImageTokens(image) + imageTokens
      }
    }
  }

  const content = getMainTextContent(message as Message)
  const reasoningContent = getThinkingContent(message as Message)
  const combinedContent = [content, reasoningContent].filter((s) => s !== undefined).join(' ')
  const tokens = estimateTextTokens(combinedContent)

  return {
    prompt_tokens: tokens,
    completion_tokens: tokens,
    total_tokens: tokens + (imageTokens ? imageTokens - 7 : 0)
  }
}

export interface NextContextEstimate {
  totalTokens: number
  systemTokens: number
  historyTokens: number
  draftTokens: number
  messageCount: number
  contextWindow?: number
  cacheHitRate?: number
  anchored: boolean
}

interface ContextDraft {
  content?: string
  files?: FileMetadata[]
}

const NEXT_CONTEXT_DRAFT_ID = '__next_context_draft__'
const MESSAGE_FORMAT_TOKENS = 4
const FILE_TOKEN_CACHE_LIMIT = 200
const fileTokenCache = new Map<string, Promise<number>>()

function cacheFileTokenEstimate(key: string, estimate: Promise<number>) {
  if (fileTokenCache.size >= FILE_TOKEN_CACHE_LIMIT) {
    const oldestKey = fileTokenCache.keys().next().value
    if (oldestKey) fileTokenCache.delete(oldestKey)
  }
  fileTokenCache.set(key, estimate)
}

async function readDraftFileContent(file: FileMetadata): Promise<string> {
  try {
    return await window.api.file.readExternal(file.path, true)
  } catch {
    return ''
  }
}

async function readStoredFileContent(file: FileMetadata): Promise<string> {
  try {
    return await window.api.file.read(file.id + file.ext, true)
  } catch {
    return ''
  }
}

async function estimateContextFileTokens(file: FileMetadata, stored: boolean): Promise<number> {
  if (typeof file.tokens === 'number' && file.tokens > 0) {
    return file.tokens
  }

  if (file.type === FILE_TYPE.IMAGE) {
    return estimateImageTokens(file)
  }

  if (file.type !== FILE_TYPE.TEXT && file.type !== FILE_TYPE.DOCUMENT) {
    return 0
  }

  const cacheKey = `${stored ? 'stored' : 'external'}:${file.id}:${file.path}:${file.size}`
  const cached = fileTokenCache.get(cacheKey)
  if (cached) return cached

  const estimate = (async () => {
    const content = stored ? await readStoredFileContent(file) : await readDraftFileContent(file)
    if (!content && stored) {
      const externalContent = await readDraftFileContent(file)
      if (externalContent) return estimateTextTokens(`${file.origin_name}\n${externalContent}`)
    }
    if (content) return estimateTextTokens(`${file.origin_name}\n${content}`)
    return Math.ceil(file.size / 4)
  })()

  cacheFileTokenEstimate(cacheKey, estimate)
  return estimate
}

async function estimateMessageContextTokens(message: Message): Promise<number> {
  const content = getMainTextContent(message)
  const reasoningContent = getThinkingContent(message)
  const textTokens = estimateTextTokens([content, reasoningContent].filter(Boolean).join('\n')) + MESSAGE_FORMAT_TOKENS

  const fileTokens = await Promise.all(
    findFileBlocks(message).map((fileBlock) => estimateContextFileTokens(fileBlock.file, true))
  )
  const measuredTokens = textTokens + fileTokens.reduce((sum, tokens) => sum + tokens, 0)

  if (!message.usage) return measuredTokens

  if (message.role === 'assistant') {
    return message.usage.completion_tokens && message.usage.completion_tokens > 0
      ? message.usage.completion_tokens + MESSAGE_FORMAT_TOKENS
      : measuredTokens
  }

  const usageTokens = message.usage.total_tokens ?? 0
  return Math.max(usageTokens + MESSAGE_FORMAT_TOKENS, measuredTokens)
}

async function estimateDraftTokens(draft: ContextDraft): Promise<number> {
  if (!draft.content?.trim() && !draft.files?.length) return 0

  const fileTokens = await Promise.all((draft.files ?? []).map((file) => estimateContextFileTokens(file, false)))
  return (
    estimateTextTokens(draft.content ?? '') +
    fileTokens.reduce((sum, tokens) => sum + tokens, 0) +
    MESSAGE_FORMAT_TOKENS
  )
}

function resolveModelContextWindow(model: Model): number | undefined {
  if (model.contextWindow) return model.contextWindow

  const providerModels = (store.getState().llm?.providers ?? []).flatMap((provider) => provider.models)
  const listedModel = providerModels.find(
    (candidate) => candidate.id === model.id && (!model.provider || candidate.provider === model.provider)
  )
  return listedModel?.contextWindow
}

function resolveContextWindow(models: Model[]): number | undefined {
  const windows = models
    .map((model) => resolveModelContextWindow(model))
    .filter((contextWindow): contextWindow is number => typeof contextWindow === 'number' && contextWindow > 0)
  return windows.length > 0 ? Math.min(...windows) : undefined
}

function createStructuralDraftMessage(assistant: Assistant, messages: Message[]): Message {
  return {
    id: NEXT_CONTEXT_DRAFT_ID,
    role: 'user',
    assistantId: assistant.id,
    topicId: messages[0]?.topicId ?? '',
    createdAt: new Date().toISOString(),
    status: UserMessageStatus.SUCCESS,
    blocks: []
  }
}

function findAnchorUserIndex(messages: Message[], assistantIndex: number): number {
  const assistantMessage = messages[assistantIndex]
  if (assistantMessage.askId) {
    const askedIndex = messages.findIndex((message) => message.id === assistantMessage.askId)
    if (askedIndex !== -1 && askedIndex < assistantIndex) return askedIndex
  }

  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') return index
  }
  return -1
}

function getAnchorPromptTokens(usage: Usage | undefined): number {
  return usage?.last_step_prompt_tokens ?? usage?.prompt_tokens ?? 0
}

function getAnchorCompletionTokens(usage: Usage | undefined): number {
  return usage?.last_step_completion_tokens ?? usage?.completion_tokens ?? 0
}

function getCacheHitRate(usage: Usage | undefined): number | undefined {
  if (usage?.last_step_prompt_tokens !== undefined) {
    const promptTokens = usage.last_step_prompt_tokens
    const cachedTokens = usage.last_step_cached_tokens
    if (!promptTokens || cachedTokens === undefined) return undefined
    return cachedTokens / promptTokens
  }

  const promptTokens = usage?.prompt_tokens
  const cachedTokens = usage?.prompt_tokens_details?.cached_tokens
  if (!promptTokens || cachedTokens === undefined) return undefined
  return cachedTokens / promptTokens
}

/**
 * Estimates the prompt shape of the next real request using the same UI-message
 * pipeline as sending. When a previous response reported real prompt usage, that
 * value anchors the estimate and only later output/input is approximated.
 */
export async function estimateNextContextUsage({
  assistant,
  messages,
  draft,
  targetModels
}: {
  assistant: Assistant
  messages: Message[]
  draft: ContextDraft
  targetModels?: Model[]
}): Promise<NextContextEstimate> {
  const { contextCount } = getAssistantSettings(assistant)
  const structuralDraft = createStructuralDraftMessage(assistant, messages)
  const pipelineMessages = ConversationService.filterMessagesPipeline([...messages, structuralDraft], contextCount, {
    nonEmptyMessageIds: [NEXT_CONTEXT_DRAFT_ID]
  })
  const selectedMessages = pipelineMessages.filter((message) => message.id !== NEXT_CONTEXT_DRAFT_ID)
  const draftTokens = await estimateDraftTokens(draft)
  const hasDraft = Boolean(draft.content?.trim() || draft.files?.length)

  let systemTokens = estimateTextTokens(assistant.prompt ?? '')
  let historyTokens = 0
  let cacheHitRate: number | undefined
  let anchored = false

  const anchorIndex = selectedMessages.findLastIndex(
    (message) =>
      message.role === 'assistant' && getAnchorPromptTokens(message.usage) > 0 && !message.usage?.estimated_prompt
  )

  if (anchorIndex !== -1) {
    anchored = true
    const anchor = selectedMessages[anchorIndex]
    const anchorUserIndex = findAnchorUserIndex(selectedMessages, anchorIndex)
    const prefixMessages =
      anchorUserIndex !== -1 ? selectedMessages.slice(0, anchorUserIndex + 1) : selectedMessages.slice(0, anchorIndex)
    const prefixTokenCounts = await Promise.all(prefixMessages.map((message) => estimateMessageContextTokens(message)))
    const prefixTokens = prefixTokenCounts.reduce((sum, tokens) => sum + tokens, 0)

    let anchorPromptTokens = getAnchorPromptTokens(anchor.usage)
    cacheHitRate = getCacheHitRate(anchor.usage)
    const originalAnchorIndex = messages.findIndex((message) => message.id === anchor.id)
    const originalAnchorUserIndex = originalAnchorIndex === -1 ? -1 : findAnchorUserIndex(messages, originalAnchorIndex)
    if (originalAnchorUserIndex !== -1) {
      const anchorRequestMessages = ConversationService.filterMessagesPipeline(
        messages.slice(0, originalAnchorUserIndex + 1),
        contextCount
      )
      const selectedMessageIds = new Set(selectedMessages.map((message) => message.id))
      const droppedMessages = anchorRequestMessages.filter((message) => !selectedMessageIds.has(message.id))
      const droppedTokenCounts = await Promise.all(
        droppedMessages.map((message) => estimateMessageContextTokens(message))
      )
      const droppedTokens = droppedTokenCounts.reduce((sum, tokens) => sum + tokens, 0)
      anchorPromptTokens = Math.max(anchorPromptTokens - droppedTokens, 0)
    }

    systemTokens = Math.max(anchorPromptTokens - prefixTokens, 0)
    historyTokens += prefixTokens
    const anchorCompletionTokens = getAnchorCompletionTokens(anchor.usage)
    historyTokens +=
      anchorCompletionTokens > 0
        ? anchorCompletionTokens + MESSAGE_FORMAT_TOKENS
        : await estimateMessageContextTokens(anchor)

    for (const message of selectedMessages.slice(anchorIndex + 1)) {
      historyTokens += await estimateMessageContextTokens(message)
    }
  } else {
    for (const message of selectedMessages) {
      historyTokens += await estimateMessageContextTokens(message)
    }
  }

  return {
    totalTokens: systemTokens + historyTokens + draftTokens,
    systemTokens,
    historyTokens,
    draftTokens,
    messageCount: selectedMessages.length + (hasDraft ? 1 : 0),
    contextWindow: resolveContextWindow(targetModels?.length ? targetModels : assistant.model ? [assistant.model] : []),
    cacheHitRate,
    anchored
  }
}

export async function estimateMessagesUsage({
  assistant,
  messages
}: {
  assistant: Assistant
  messages: Message[]
}): Promise<Usage> {
  const outputMessage = messages[messages.length - 1]

  const prompt_tokens = await estimateHistoryTokens(assistant, messages.slice(0, -1))
  const { completion_tokens } = await estimateMessageUsage(outputMessage)

  return {
    prompt_tokens,
    completion_tokens,
    total_tokens: prompt_tokens + completion_tokens
  }
}

export async function estimateHistoryTokens(assistant: Assistant, msgs: Message[]) {
  const { contextCount } = getAssistantSettings(assistant)
  const maxContextCount = contextCount
  const messages = filterMessages(filterAfterContextClearMessages(takeRight(msgs, maxContextCount)))

  // 有 usage 数据的消息，快速计算总数
  const uasageTokens = messages
    .filter((m) => m.usage)
    .reduce((acc, message) => {
      const inputTokens = message.usage?.total_tokens ?? 0
      const outputTokens = message.usage!.completion_tokens ?? 0
      return acc + (message.role === 'user' ? inputTokens : outputTokens)
    }, 0)

  // 没有 usage 数据的消息，需要计算每条消息的 token
  let allMessages: MessageItem[][] = []

  for (const message of messages.filter((m) => !m.usage)) {
    const items = await getMessageParam(message)
    allMessages = allMessages.concat(items)
  }

  const prompt = assistant.prompt
  const input = flatten(allMessages)
    .map((m) => m.content)
    .join('\n')

  return estimateTextTokens(prompt + input) + uasageTokens
}
