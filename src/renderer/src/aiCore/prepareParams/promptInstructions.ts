import type { StreamTextParams } from '@renderer/types/aiCoreTypes'
import type { Instructions, SystemModelMessage } from 'ai'

export function normalizeInstructions(instructions: Instructions | undefined): SystemModelMessage[] {
  if (!instructions) return []
  if (typeof instructions === 'string') return [{ role: 'system', content: instructions }]
  return Array.isArray(instructions) ? instructions : [instructions]
}

/**
 * AI SDK 7 rejects system messages inside `messages` by default. Hoist them
 * into top-level instructions while preserving their relative order. This is
 * especially important for internally generated system messages such as
 * DashScope `fileid://` references.
 */
export function normalizePromptInstructions(params: StreamTextParams) {
  if (params.system !== undefined && params.instructions === undefined) {
    params.instructions = params.system
  }
  params.system = undefined

  if (!('messages' in params) || !params.messages) return

  const systemMessages = params.messages.filter((message): message is SystemModelMessage => message.role === 'system')
  if (systemMessages.length === 0) return

  params.instructions = [...normalizeInstructions(params.instructions), ...systemMessages]
  params.messages = params.messages.filter((message) => message.role !== 'system')
}
