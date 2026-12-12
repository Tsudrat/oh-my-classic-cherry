import { loggerService } from '@logger'
import { CloudflareCatalogResponseSchema } from '@renderer/aiCore/services/schemas'
import { getRotatedApiKey } from '@renderer/services/ApiService'
import type { Provider } from '@renderer/types'
import type {
  DecisionAnswer,
  DecisionCriterion,
  DecisionDialect,
  DecisionModelDefinition,
  DecisionQuestion,
  DecisionRequest,
  DecisionResponse,
  DecisionUsage
} from '@renderer/types/decision'
import {
  CLOUDFLARE_GATEWAY_ID_HEADER,
  getCloudflareAiBaseUrl,
  getCloudflareGatewayId,
  isCloudflareDecisionModelId,
  parseCloudflareAccountId
} from '@renderer/utils/cloudflare'
import { defaultAppHeaders } from '@shared/utils'
import type * as z from 'zod'

const logger = loggerService.withContext('CloudflareDecisionService')

export const CLOUDFLARE_DECISION_MODELS: DecisionModelDefinition[] = [
  {
    id: '@cf/cloudflare/clef-2',
    name: 'Clef 2',
    vendor: 'Cloudflare',
    dialect: 'system-one',
    description: "Cloudflare's most accurate multimodal decision model.",
    inputModalities: ['text', 'json', 'image'],
    maxQuestions: 64,
    contextLength: 65536,
    inputPricePerMillion: 0.24
  },
  {
    id: '@cf/cloudflare/clef-omni',
    name: 'Clef Omni',
    vendor: 'Cloudflare',
    dialect: 'system-one',
    description: 'Multimodal Clef variant for text, JSON, image, audio, and video inputs.',
    inputModalities: ['text', 'json', 'image', 'audio', 'video'],
    maxQuestions: 64,
    contextLength: 64000
  },
  {
    id: '@cf/cloudflare/clef-flash',
    name: 'Clef Flash',
    vendor: 'Cloudflare',
    dialect: 'system-one',
    description: 'Fast Clef variant for latency-sensitive decisions.',
    inputModalities: ['text', 'json', 'image', 'video'],
    maxQuestions: 64,
    contextLength: 24576
  },
  {
    id: '@cf/cloudflare/clef',
    name: 'Clef',
    vendor: 'Cloudflare',
    dialect: 'system-one',
    description: 'Cloudflare open decision model.',
    inputModalities: ['text', 'json', 'image', 'video'],
    maxQuestions: 64,
    contextLength: 65536
  },
  {
    id: 'typesafe/jev-1.14.0',
    name: 'Jev 1.14',
    vendor: 'TypeSafe',
    dialect: 'system-one',
    description: 'System One decision model with noul, choice, score, and beta box questions.',
    inputModalities: ['text', 'json', 'image'],
    contextLength: 32000,
    inputPricePerMillion: 0.042
  },
  {
    id: 'typesafe/jev',
    name: 'Jev',
    vendor: 'TypeSafe',
    dialect: 'system-one',
    description: 'System One decision model for typed classification and scoring.',
    inputModalities: ['text', 'json', 'image'],
    contextLength: 32000,
    inputPricePerMillion: 0.042
  },
  {
    id: 'openai/decisions',
    name: 'OpenAI Decisions',
    vendor: 'OpenAI',
    dialect: 'openai',
    description: 'GPT-6 Luna decision endpoint for low-latency classification, routing, and prioritization.',
    inputModalities: ['text', 'image'],
    maxQuestions: 200,
    contextLength: 1050000,
    inputPricePerMillion: 0.1
  },
  {
    id: 'google/gemini-decision-1',
    name: 'Gemini Decision 1',
    vendor: 'Google',
    dialect: 'gemini',
    description: 'Gemini decision model for typed questions over text, image, audio, video, and PDF input.',
    inputModalities: ['text', 'image', 'audio', 'video', 'pdf'],
    maxQuestions: 1000,
    contextLength: 262144,
    inputPricePerMillion: 0.1
  }
]

const QUESTION_ID_REGEX = /^[A-Za-z0-9_.-]{1,100}$/
const GEMINI_QUESTION_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function getCloudflareDecisionModel(modelId: string): DecisionModelDefinition | undefined {
  return CLOUDFLARE_DECISION_MODELS.find((model) => model.id === modelId)
}

export function inferCloudflareDecisionDialect(modelId: string): DecisionDialect {
  if (modelId.startsWith('openai/')) return 'openai'
  if (modelId.startsWith('google/')) return 'gemini'
  return 'system-one'
}

export function validateCloudflareDecisionRequest(request: DecisionRequest): DecisionModelDefinition | undefined {
  if (!request.model.trim()) {
    throw new Error('Choose a decision model before running.')
  }
  if (typeof request.state === 'string' && !request.state.trim()) {
    throw new Error('Enter the shared input before running.')
  }
  if (request.state === undefined || request.state === null) {
    throw new Error('Enter the shared input before running.')
  }
  if (request.questions.length === 0) {
    throw new Error('Add at least one question before running.')
  }

  const definition = getCloudflareDecisionModel(request.model.trim())
  const maxQuestions = definition?.maxQuestions
  if (maxQuestions !== undefined && request.questions.length > maxQuestions) {
    throw new Error(`This model accepts at most ${maxQuestions} questions per run.`)
  }

  const modelId = request.model.trim()
  const dialect = inferCloudflareDecisionDialect(modelId)
  const questionIdRegex = dialect === 'gemini' ? GEMINI_QUESTION_ID_REGEX : QUESTION_ID_REGEX
  const seen = new Set<string>()
  for (const question of request.questions) {
    const id = question.id.trim()
    if (!questionIdRegex.test(id)) {
      const rule = dialect === 'gemini' ? 'Use letters, digits, "_", or "-".' : 'Use letters, digits, "_", ".", or "-".'
      throw new Error(`Question id "${question.id}" is invalid. ${rule}`)
    }
    if (seen.has(id)) {
      throw new Error(`Question id "${id}" is duplicated.`)
    }
    seen.add(id)
    if (!question.instructions.trim()) {
      throw new Error(`Question "${id}" needs instructions.`)
    }
    if (question.type !== 'boolean') {
      const values = question.criteria.map((criterion) => criterion.value.trim())
      if (values.length < 2 || values.some((value) => !value)) {
        throw new Error(`Question "${id}" needs at least two non-empty options.`)
      }
      if (new Set(values).size !== values.length) {
        throw new Error(`Question "${id}" has duplicate options.`)
      }
      if (dialect === 'gemini' && values.some((value) => value.length > 128)) {
        throw new Error(`Question "${id}" has an option longer than Gemini's 128-character limit.`)
      }
      if (modelId.startsWith('@cf/cloudflare/clef') && question.type === 'score' && values.length > 10) {
        throw new Error(`Question "${id}" has more than Clef's 10 score levels.`)
      }
      if (
        (dialect === 'openai' || modelId.startsWith('@cf/cloudflare/clef')) &&
        question.type === 'choice' &&
        values.length > 255
      ) {
        throw new Error(`Question "${id}" has more than 255 choice options.`)
      }
    }
  }

  return definition
}

function criteriaObject(criteria: DecisionCriterion[]): Record<string, string> {
  return Object.fromEntries(
    criteria.map((criterion) => [criterion.value.trim(), criterion.description?.trim() || criterion.value.trim()])
  )
}

function scoreCriteria(criteria: DecisionCriterion[]): string[] {
  return criteria.map((criterion) => {
    const value = criterion.value.trim()
    const description = criterion.description?.trim()
    return description ? `${value}: ${description}` : value
  })
}

function toSystemOneQuestion(question: DecisionQuestion): Record<string, unknown> {
  if (question.type === 'boolean') {
    return {
      type: 'noul',
      instructions: question.instructions.trim()
    }
  }
  if (question.type === 'choice') {
    return {
      type: 'choice',
      instructions: question.instructions.trim(),
      criteria: criteriaObject(question.criteria)
    }
  }
  return {
    type: 'score',
    instructions: question.instructions.trim(),
    criteria: scoreCriteria(question.criteria)
  }
}

function toOpenAIQuestion(question: DecisionQuestion): Record<string, unknown> {
  if (question.type === 'boolean') {
    return {
      name: question.id.trim(),
      type: 'predicate',
      instructions: question.instructions.trim()
    }
  }
  if (question.type === 'choice') {
    return {
      name: question.id.trim(),
      type: 'choice',
      instructions: question.instructions.trim(),
      choices: question.criteria.map((criterion) => ({
        value: criterion.value.trim(),
        ...(criterion.description?.trim() ? { description: criterion.description.trim() } : {})
      }))
    }
  }
  return {
    name: question.id.trim(),
    type: 'score',
    instructions: question.instructions.trim(),
    levels: question.criteria.map((criterion) => ({
      label: criterion.value.trim(),
      ...(criterion.description?.trim() ? { description: criterion.description.trim() } : {})
    }))
  }
}

function textualDecisionState(state: unknown): string {
  return typeof state === 'string' ? state : JSON.stringify(state)
}

export function buildCloudflareDecisionInput(request: DecisionRequest): Record<string, unknown> {
  const modelId = request.model.trim()
  const dialect = inferCloudflareDecisionDialect(modelId)
  if (dialect === 'openai') {
    return {
      input: textualDecisionState(request.state),
      questions: request.questions.map(toOpenAIQuestion)
    }
  }

  const input: Record<string, unknown> = {
    [dialect === 'gemini' ? 'input' : 'state']:
      dialect === 'gemini' ? textualDecisionState(request.state) : request.state,
    questions: Object.fromEntries(
      request.questions.map((question) => [question.id.trim(), toSystemOneQuestion(question)])
    )
  }

  if (modelId.startsWith('@cf/cloudflare/clef')) {
    input.model = modelId.slice(modelId.lastIndexOf('/') + 1)
  }

  return input
}

export function buildCloudflareDecisionRunBody(request: DecisionRequest): Record<string, unknown> {
  return {
    model: request.model.trim(),
    input: buildCloudflareDecisionInput(request)
  }
}

function normalizeUsage(value: unknown): DecisionUsage | undefined {
  if (!isRecord(value)) return undefined
  const inputTokens = numberValue(value.input_tokens) ?? numberValue(value.total_input_tokens)
  const outputTokens = numberValue(value.output_tokens) ?? numberValue(value.total_output_tokens)
  const totalTokens =
    numberValue(value.total_tokens) ?? (inputTokens !== undefined ? inputTokens + (outputTokens ?? 0) : undefined)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return undefined
  return { inputTokens, outputTokens, totalTokens }
}

function probabilitiesFromMap(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number')
  )
}

function legendFromMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  )
}

function missingAnswer(model: string, questionId: string): Error {
  return new Error(`Decision model ${model} did not answer question "${questionId}".`)
}

function shapeSummary(value: unknown): string {
  if (Array.isArray(value)) return `array(${value.length})`
  if (!isRecord(value)) return typeof value
  const keys = Object.keys(value)
  if (keys.length === 0) return 'object with no keys'
  const shown = keys.slice(0, 8).join(', ')
  return `object keys: ${shown}${keys.length > 8 ? ', …' : ''}`
}

function normalizeObjectAnswers(result: unknown, request: DecisionRequest): DecisionAnswer[] {
  const rows = isRecord(result) && isRecord(result.answers) ? result.answers : undefined
  if (!rows) {
    throw new Error(`Decision response did not contain an answers object. Received ${shapeSummary(result)}.`)
  }

  return request.questions.map((question) => {
    const row = rows[question.id.trim()]
    if (!isRecord(row)) throw missingAnswer(request.model, question.id)
    const type = stringValue(row.type)
    const confidence = numberValue(row.confidence)

    if (type === 'noul') {
      const probability = numberValue(row.noul)
      if (probability === undefined) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'boolean',
        probability,
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    if (type === 'choice') {
      const choice = stringValue(row.choice)
      if (!choice) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'choice',
        choice,
        probabilities: probabilitiesFromMap(row.probabilities),
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    if (type === 'score') {
      const score = numberValue(row.score)
      if (score === undefined) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'score',
        score,
        probabilities: probabilitiesFromMap(row.probabilities),
        legend: legendFromMap(row.legend),
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    throw new Error(`Decision model returned unsupported answer type "${type ?? 'unknown'}".`)
  })
}

function probabilityArrayToMap(value: unknown): Record<string, number> {
  if (!Array.isArray(value)) return {}
  return Object.fromEntries(
    value.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.probability !== 'number') return []
      const key = stringValue(entry.value) ?? numberValue(entry.value)?.toString()
      return key ? [[key, entry.probability] as [string, number]] : []
    })
  )
}

function legendFromProbabilityArray(value: unknown): Record<string, string> {
  if (!Array.isArray(value)) return {}
  return Object.fromEntries(
    value.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.label !== 'string') return []
      const key = stringValue(entry.value) ?? numberValue(entry.value)?.toString()
      return key ? [[key, entry.label] as [string, string]] : []
    })
  )
}

function normalizeOpenAIAnswers(result: unknown, request: DecisionRequest): DecisionAnswer[] {
  const rows = isRecord(result) && Array.isArray(result.answers) ? result.answers : undefined
  if (!rows) {
    throw new Error(`Decision response did not contain an answers array. Received ${shapeSummary(result)}.`)
  }

  return request.questions.map((question) => {
    const row = rows.find((entry) => isRecord(entry) && entry.name === question.id.trim())
    if (!isRecord(row)) throw missingAnswer(request.model, question.id)
    const type = stringValue(row.type)
    const confidence = numberValue(row.confidence)

    if (type === 'refusal') {
      return {
        questionId: question.id,
        type: 'refusal'
      }
    }
    if (type === 'predicate') {
      const probability = numberValue(row.probability)
      if (probability === undefined) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'boolean',
        probability,
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    if (type === 'choice') {
      const choice = stringValue(row.choice)
      if (!choice) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'choice',
        choice,
        probabilities: probabilityArrayToMap(row.probabilities),
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    if (type === 'score') {
      const score = numberValue(row.score)
      if (score === undefined) throw missingAnswer(request.model, question.id)
      return {
        questionId: question.id,
        type: 'score',
        score,
        probabilities: probabilityArrayToMap(row.probabilities),
        legend: legendFromProbabilityArray(row.probabilities),
        ...(confidence !== undefined ? { confidence } : {})
      }
    }
    throw new Error(`Decision model returned unsupported answer type "${type ?? 'unknown'}".`)
  })
}

export function normalizeCloudflareDecisionResponse(
  result: unknown,
  request: DecisionRequest,
  latencyMs: number
): DecisionResponse {
  const answers =
    inferCloudflareDecisionDialect(request.model.trim()) === 'openai'
      ? normalizeOpenAIAnswers(result, request)
      : normalizeObjectAnswers(result, request)
  const model = isRecord(result) ? stringValue(result.model) || request.model : request.model
  const usage = isRecord(result) ? normalizeUsage(result.usage) : undefined

  return {
    model,
    requestModel: request.model.trim(),
    answers,
    usage,
    latencyMs,
    raw: result
  }
}

function firstErrorMessage(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  for (const key of ['error', 'errors']) {
    const errors = value[key]
    const first = Array.isArray(errors) ? errors[0] : errors
    if (isRecord(first) && typeof first.message === 'string') return first.message
  }
  if (typeof value.message === 'string') return value.message
  if (typeof value.error === 'string') return value.error
  return undefined
}

export function unwrapCloudflareRunEnvelope(value: unknown): unknown {
  let current = value
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isRecord(current)) return current
    if ('success' in current && 'result' in current) {
      if (current.success === true) {
        current = current.result
        continue
      }
      throw new Error(firstErrorMessage(current) || 'Cloudflare AI Gateway request failed.')
    }
    if (current.success === false) {
      throw new Error(firstErrorMessage(current) || 'Cloudflare AI Gateway request failed.')
    }
    // `/ai/run` can wrap a model-native answer it cannot map to a known wire format as `{ state, result }`.
    if ('state' in current && 'result' in current && isRecord(current.result) && 'answers' in current.result) {
      current = current.result
      continue
    }
    return current
  }
  return current
}

async function parseJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function decisionHeaders(provider: Provider, apiKey: string): Record<string, string> {
  const extraHeaders = Object.fromEntries(
    Object.entries(provider.extra_headers ?? {}).filter(([key]) => key.toLowerCase() !== CLOUDFLARE_GATEWAY_ID_HEADER)
  )
  return {
    ...defaultAppHeaders(),
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...extraHeaders,
    [CLOUDFLARE_GATEWAY_ID_HEADER]: getCloudflareGatewayId(provider)
  }
}

export async function runCloudflareDecision(
  provider: Provider,
  request: DecisionRequest,
  options?: { signal?: AbortSignal }
): Promise<DecisionResponse> {
  validateCloudflareDecisionRequest(request)

  const accountId = parseCloudflareAccountId(provider.apiHost)
  if (!accountId) {
    throw new Error('Configure the Cloudflare account ID before running decisions.')
  }
  const apiKey = getRotatedApiKey(provider)
  if (!apiKey) {
    throw new Error('Configure a Cloudflare API token before running decisions.')
  }

  const aiBaseUrl = getCloudflareAiBaseUrl(provider.apiHost)
  const startedAt = performance.now()
  const response = await fetch(`${aiBaseUrl}/run`, {
    method: 'POST',
    headers: decisionHeaders(provider, apiKey),
    body: JSON.stringify(buildCloudflareDecisionRunBody(request)),
    signal: options?.signal
  })
  const payload = await parseJsonResponse(response)
  const latencyMs = Math.round(performance.now() - startedAt)

  if (!response.ok) {
    throw new Error(firstErrorMessage(payload) || `Cloudflare AI Gateway request failed with HTTP ${response.status}.`)
  }

  const result = unwrapCloudflareRunEnvelope(payload)
  return normalizeCloudflareDecisionResponse(result, request, latencyMs)
}

function parseCatalogInputPrice(pricing: Record<string, number> | null | undefined): number | undefined {
  if (!pricing) return undefined
  return Object.entries(pricing).find(([key]) => key.toLowerCase().startsWith('input tokens'))?.[1]
}

function parseModalities(value: string | undefined): string[] | undefined {
  if (!value) return undefined
  const modalities = value
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  return modalities.length > 0 ? modalities : undefined
}

function parseMaxQuestions(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number(value.replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : undefined
}

function mergeCatalogDecisionModel(model: z.infer<typeof CloudflareCatalogResponseSchema>['result'][number]) {
  const metadata = model.metadata ?? undefined
  const looksLikeDecision =
    isCloudflareDecisionModelId(model.model_id) ||
    metadata?.API === 'Decisions' ||
    Boolean(metadata?.['Question types']) ||
    Boolean(metadata?.['Answer types']?.toLowerCase().includes('noul'))
  if (!looksLikeDecision) return undefined

  const existing = getCloudflareDecisionModel(model.model_id)
  const fallback: DecisionModelDefinition = {
    id: model.model_id,
    name: model.name || model.model_id,
    vendor: model.author || model.model_id.split('/')[0] || 'Cloudflare',
    dialect: inferCloudflareDecisionDialect(model.model_id),
    inputModalities: ['text']
  }
  const base = existing ?? fallback
  return {
    ...base,
    name: model.name || base.name,
    vendor: model.author || base.vendor,
    description: model.description || base.description,
    inputModalities: parseModalities(metadata?.['Input modalities']) ?? base.inputModalities,
    maxQuestions: parseMaxQuestions(metadata?.['Maximum questions']) ?? base.maxQuestions,
    contextLength: model.context_length ?? base.contextLength,
    inputPricePerMillion: parseCatalogInputPrice(model.pricing) ?? base.inputPricePerMillion
  } satisfies DecisionModelDefinition
}

export type CloudflareDecisionModelDiscovery = {
  models: DecisionModelDefinition[]
  catalogLive: boolean
}

export async function discoverCloudflareDecisionModels(
  provider: Provider,
  signal?: AbortSignal
): Promise<CloudflareDecisionModelDiscovery> {
  const discovered = new Map(CLOUDFLARE_DECISION_MODELS.map((model) => [model.id, model]))
  let catalogLive = true

  try {
    let page = 1
    let totalCount = Number.POSITIVE_INFINITY
    let seenCount = 0
    while (seenCount < totalCount && page <= 10) {
      const searchParams = new URLSearchParams({ per_page: '100', page: String(page) })
      const httpResponse = await fetch(
        `https://api.cloudflare.com/client/v4/ai/catalog/models?${searchParams.toString()}`,
        {
          headers: decisionHeaders(provider, ''),
          signal
        }
      )
      const payload = await parseJsonResponse(httpResponse)
      if (!httpResponse.ok) {
        throw new Error(
          firstErrorMessage(payload) || `Cloudflare model catalog failed with HTTP ${httpResponse.status}.`
        )
      }
      const response = CloudflareCatalogResponseSchema.parse(unwrapCloudflareRunEnvelope(payload))

      for (const model of response.result) {
        const decisionModel = mergeCatalogDecisionModel(model)
        if (decisionModel) discovered.set(decisionModel.id, decisionModel)
      }
      seenCount += response.result.length
      totalCount = response.result_info?.total_count ?? seenCount
      if (response.result.length === 0) break
      page += 1
    }
  } catch (error) {
    catalogLive = false
    logger.warn('Cloudflare decision model discovery failed; using built-in catalog', {
      error: error instanceof Error ? error.message : String(error)
    })
  }

  return { models: [...discovered.values()], catalogLive }
}
