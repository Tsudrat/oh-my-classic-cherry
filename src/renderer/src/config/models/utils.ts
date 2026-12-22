import type OpenAI from '@cherrystudio/openai'
import { isEmbeddingModel, isRerankModel } from '@renderer/config/models/embedding'
import type { Assistant } from '@renderer/types'
import { type Model, SystemProviderIds } from '@renderer/types'
import type { OpenAIVerbosity, ValidOpenAIVerbosity } from '@renderer/types/aiCoreTypes'
import { getLowerBaseModelName } from '@renderer/utils'

import {
  isGPT5FamilyModel,
  isGPT5SeriesModel,
  isGPT6FamilyModel,
  isGPT51SeriesModel,
  isGPT52SeriesModel,
  isOpenAIChatCompletionOnlyModel,
  isOpenAIOpenWeightModel,
  isOpenAIReasoningModel,
  isSupportVerbosityModel
} from './openai'
import { isQwenMTModel } from './qwen'
import { isClaude45ReasoningModel, isErgoReasoningModel, isMiniMaxM4Model } from './reasoning'
import { isGenerateImageModel, isTextToImageModel, isVisionModel } from './vision'
export const NOT_SUPPORTED_REGEX = /(?:^tts|whisper|speech)/i
export const GEMINI_FLASH_MODEL_REGEX = new RegExp('gemini.*-flash.*$', 'i')

export function isGemini31FlashImageModel(model?: Model): boolean {
  if (!model) return false
  return getLowerBaseModelName(model.id, '/') === 'gemini-3.1-flash-image'
}

export const withModelIdAndNameAsId = <T>(model: Model, fn: (model: Model) => T): { idResult: T; nameResult: T } => {
  const modelWithNameAsId = { ...model, id: model.name }
  return {
    idResult: fn(model),
    nameResult: fn(modelWithNameAsId)
  }
}

export function isSupportFlexServiceTierModel(model: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  return (
    (modelId.includes('o3') && !modelId.includes('o3-mini')) || modelId.includes('o4-mini') || modelId.includes('gpt-5')
  )
}

export function isSupportedFlexServiceTier(model: Model): boolean {
  return isSupportFlexServiceTierModel(model)
}

export function isSupportedModel(model: OpenAI.Models.Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)

  return !NOT_SUPPORTED_REGEX.test(modelId)
}

/**
 * Check if the model supports temperature parameter
 * @param model - The model to check
 * @returns true if the model supports temperature parameter
 */
export function isSupportTemperatureModel(model: Model | undefined | null, assistant?: Assistant): boolean {
  if (!model) {
    return false
  }

  // OpenAI reasoning models (except open weight) don't support temperature
  if (isOpenAIReasoningModel(model) && !isOpenAIOpenWeightModel(model)) {
    if (isGPT52SeriesModel(model) && assistant?.settings?.reasoning_effort === 'none') {
      return true
    }
    return false
  }

  // OpenAI chat completion only models don't support temperature
  if (isOpenAIChatCompletionOnlyModel(model)) {
    return false
  }

  // Qwen MT models don't support temperature
  if (isQwenMTModel(model)) {
    return false
  }

  // Kimi K2.5 / K2.6 don't support custom temperature
  if (isKimi25OrNewerModel(model)) {
    return false
  }

  // Amazon Ergo rejects sampling temperature on Bedrock; MiniMax M4 fixes it at 1.
  if ((isErgoReasoningModel(model) && model.provider === SystemProviderIds['aws-bedrock']) || isMiniMaxM4Model(model)) {
    return false
  }

  return true
}

/**
 * Check if the model supports top_p parameter
 * @param model - The model to check
 * @returns true if the model supports top_p parameter
 */
export function isSupportTopPModel(model: Model | undefined | null, assistant?: Assistant): boolean {
  if (!model) {
    return false
  }

  // OpenAI reasoning models (except open weight) don't support top_p
  if (isOpenAIReasoningModel(model) && !isOpenAIOpenWeightModel(model)) {
    if (isGPT52SeriesModel(model) && assistant?.settings?.reasoning_effort === 'none') {
      return true
    }
    return false
  }

  // OpenAI chat completion only models don't support top_p
  if (isOpenAIChatCompletionOnlyModel(model)) {
    return false
  }

  // Qwen MT models don't support top_p
  if (isQwenMTModel(model)) {
    return false
  }

  // Kimi K2.5 / K2.6 only accepts top_p=0.95
  if (isKimi25OrNewerModel(model)) {
    return false
  }

  // Amazon Ergo rejects top_p on Bedrock; MiniMax M4 fixes it at 0.95.
  if ((isErgoReasoningModel(model) && model.provider === SystemProviderIds['aws-bedrock']) || isMiniMaxM4Model(model)) {
    return false
  }

  return true
}

/**
 * Check if the model enforces mutual exclusivity between temperature and top_p parameters.
 * Currently only Claude 4.5 reasoning models require this constraint.
 * @param model - The model to check
 * @returns true if temperature and top_p are mutually exclusive for this model
 */
export function isTemperatureTopPMutuallyExclusiveModel(model: Model | undefined | null): boolean {
  if (!model) return false
  return isClaude45ReasoningModel(model)
}

export function isGemmaModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gemma-') || modelId.includes('gemma4') || model.group === 'Gemma'
}

export function isZhipuModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('glm') || model.provider === SystemProviderIds.zhipu
}

export function isMoonshotModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return ['moonshot', 'kimi'].some((m) => modelId.includes(m))
}

export function isKimi25OrNewerModel(model: Model | undefined | null): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  // Match Kimi K2.5+ (K2.5, K2.6, ..., K2.99) and K3+ (K3, K3.x, K4, ...).
  // Older K2 variants (kimi-k2, kimi-k2-thinking, kimi-k2-0711-preview, ...) are excluded.
  return /kimi-k(?:2\.[5-9]\d*|[3-9]\d*)/.test(modelId)
}

/**
 * 按 Qwen 系列模型分组
 * @param models 模型列表
 * @returns 分组后的模型
 */
export function groupQwenModels(models: Model[]): Record<string, Model[]> {
  return models.reduce(
    (groups, model) => {
      const modelId = getLowerBaseModelName(model.id)
      // 匹配 Qwen 系列模型的前缀
      const prefixMatch = modelId.match(/^(qwen(?:\d+\.\d+|2(?:\.\d+)?|-\d+b|-(?:max|coder|vl)))/i)
      // 匹配 qwen2.5、qwen2、qwen-7b、qwen-max、qwen-coder 等
      const groupKey = prefixMatch ? prefixMatch[1] : model.group || '其他'

      if (!groups[groupKey]) {
        groups[groupKey] = []
      }
      groups[groupKey].push(model)

      return groups
    },
    {} as Record<string, Model[]>
  )
}

// 模型集合功能测试
export const isVisionModels = (models: Model[]) => {
  return models.every((model) => isVisionModel(model))
}

export const isGenerateImageModels = (models: Model[]) => {
  return models.every((model) => isGenerateImageModel(model))
}

export const isAnthropicModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return modelId.startsWith('claude')
}

export const isDeepSeekModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  const modelName = getLowerBaseModelName(model.name)
  return modelId.includes('deepseek') || modelName.includes('deepseek')
}

const DEEPSEEK_BUILTIN_WEB_SEARCH_MODEL_IDS = new Set(['deepseek-flash', 'deepseek-v4-pro'])

/**
 * Whether a first-party DeepSeek model documents server-side web-search support.
 * The id list covers existing persisted copies of the built-in system models.
 */
export const isDeepSeekBuiltinWebSearchModel = (model?: Model): boolean => {
  if (!model || model.provider !== SystemProviderIds.deepseek) {
    return false
  }

  return DEEPSEEK_BUILTIN_WEB_SEARCH_MODEL_IDS.has(getLowerBaseModelName(model.id, '/'))
}

const NOT_SUPPORT_TEXT_DELTA_MODEL_REGEX = new RegExp('qwen-mt-(?:turbo|plus)')

export const isNotSupportTextDeltaModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id)
  return NOT_SUPPORT_TEXT_DELTA_MODEL_REGEX.test(modelId)
}

export const isNotSupportSystemMessageModel = (model: Model): boolean => {
  return isQwenMTModel(model) || isGemmaModel(model)
}

// Verbosity settings is only supported by GPT-5 and newer models
const MODEL_SUPPORTED_VERBOSITY: readonly {
  readonly validator: (model: Model) => boolean
  readonly values: readonly ValidOpenAIVerbosity[]
}[] = [
  // Filter out models that do not support verbosity
  {
    validator: (model: Model) => !isSupportVerbosityModel(model),
    values: []
  },
  // Either only one value is supported(medium), or [low, medium, high]
  {
    validator: (model: Model) => {
      const modelId = getLowerBaseModelName(model.id)
      // chat variant: only medium is supported
      if (modelId.includes('chat')) {
        return false
      }
      // codex variant: only medium is supported before 5.3-codex
      // Since 5.3-codex, all levels are supported.
      if (modelId.includes('codex')) {
        if (isGPT5SeriesModel(model) || isGPT51SeriesModel(model) || isGPT52SeriesModel(model)) {
          return false
        }
        return true
      }
      // pro variant: all support
      return isGPT5FamilyModel(model) || isGPT6FamilyModel(model)
    },
    values: ['low', 'medium', 'high']
  },
  // Fallback to medium
  {
    validator: (model: Model) => isGPT5FamilyModel(model) || isGPT6FamilyModel(model),
    values: ['medium']
  }
]

/**
 * Returns the list of supported verbosity levels for the given model.
 * If the model is not a GPT-5 family model, only `[undefined]` is returned.
 *
 * Verbosity levels are version-aware:
 * - GPT-5 pro: `[low, medium, high]`
 * - GPT-5 chat / old codex (5.1/5.2): `[medium]` only
 * - GPT-5.3+ codex: `[low, medium, high]`
 * - Other GPT-5 family models: `[low, medium, high]`
 *
 * @param model - The model to check
 * @returns An array of supported verbosity levels, always including `undefined` as the first element and `null` when applicable
 */
export const getModelSupportedVerbosity = (model: Model | undefined | null): OpenAIVerbosity[] => {
  if (!model || !isSupportVerbosityModel(model)) {
    return [undefined]
  }

  let supportedValues: ValidOpenAIVerbosity[] = []

  for (const { validator, values } of MODEL_SUPPORTED_VERBOSITY) {
    if (validator(model)) {
      supportedValues = [null, ...values]
      break
    }
  }

  return [undefined, ...supportedValues]
}

export const isGeminiModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gemini')
}

/**
 * Check if the model is a Gemini 4 model
 * Matches: gemini-4-argon, gemini-4-carbon, gemini-4-hydrogen, gemini-4-neon
 * (and variants like -cyber-permissive / -eap suffixes).
 */
export const isGemini4Model = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^gemini-4(?:[.-]\d+)?-(?:argon|carbon|hydrogen|neon)(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is Gemini 4 Hydrogen.
 */
export const isGemini4HydrogenModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^gemini-4(?:[.-]\d+)?-hydrogen(?:-[\w-]+)*$/i.test(modelId)
}

/** Gemini 4 tiers whose thinking_level ladder includes `xhigh`. */
export const isGemini4XHighModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^gemini-4(?:[.-]\d+)?-(?:hydrogen|neon)(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is Gemini Helium.
 * Helium is unnumbered but uses the newer thinking_level/tooling contract.
 */
export const isGeminiHeliumModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^gemini-helium(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Gemini 3, 4, and Helium can combine provider tools such as Google Search
 * with client-side function calling.
 */
export const supportsCombinedGeminiProviderAndFunctionTools = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  return isGemini3Model(model) || isGemini4Model(model) || isGeminiHeliumModel(model)
}

export const isGrokModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('grok')
}

// zhipu 视觉推理模型用这组 special token 标记推理结果
export const ZHIPU_RESULT_TOKENS = ['<|begin_of_box|>', '<|end_of_box|>'] as const

export const agentModelFilter = (model: Model): boolean => {
  return !isEmbeddingModel(model) && !isRerankModel(model) && !isTextToImageModel(model)
}

export const isMaxTemperatureOneModel = (model: Model): boolean => {
  if (isZhipuModel(model) || isAnthropicModel(model) || isMoonshotModel(model)) {
    return true
  }
  return false
}

// major version, including current 3.x aliases.
// NOTE: gemini-flash-latest and gemini-pro-latest are treated as Gemini 3.x based on
// current upstream alias targets and product expectations. Downstream UI capability
// gates, reasoning behavior, and sampling-parameter filtering all depend on this helper.
// If upstream repoints either alias to a non-3.x model, revisit this check and the
// related Gemini UI / reasoning / sampling tests before updating the mapping.
export const isGemini3Model = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gemini-3') || modelId === 'gemini-flash-latest' || modelId === 'gemini-pro-latest'
}

// major version, including 3.x aliases
export const isGemini3ThinkingTokenModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return isGemini3Model(model) && (!modelId.includes('image') || isGemini31FlashImageModel(model))
}

/**
 * Check if the model is a Gemini 3.x Flash model
 * Matches: gemini-3-flash, gemini-3.1-flash-preview, gemini-3.2-flash-preview-09-2025, gemini-flash-latest (alias)
 * Excludes: gemini-3-flash-image-preview, gemini-3.1-flash-image-preview
 * @param model - The model to check
 * @returns true if the model is a Gemini 3.x Flash model
 */
export const isGemini3FlashModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  // Check for gemini-flash-latest alias (currently points to gemini-3-flash, may change in future)
  if (modelId === 'gemini-flash-latest') {
    return true
  }
  // Check for gemini-3-flash with optional suffixes, excluding image variants
  return /gemini-3(?:\.\d+)?-flash(?!-image)(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is a Gemini 3.1 Flash Lite model
 * Matches: gemini-3.1-flash-lite-preview, gemini-3.1-flash-lite-preview-06-2025
 * @param model - The model to check
 * @returns true if the model is a Gemini 3.1 Flash Lite model
 */
export const isGemini31FlashLiteModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  return /gemini-3\.1-flash-lite(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is a Gemini 3 Pro model
 * Matches: gemini-3-pro, gemini-3-pro-preview, gemini-3-pro-preview-09-2025, gemini-pro-latest (alias)
 * Excludes: gemini-3-pro-image-preview, 3.x pro versions
 * @param model - The model to check
 * @returns true if the model is a Gemini 3 Pro model
 */
export const isGemini3ProModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)

  // Check for gemini-3-pro with optional suffixes, excluding image variants
  return /gemini-3-pro(?!-image)(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is a Gemini 3.1 Pro model
 * Matches: gemini-3.1-pro, gemini-3.1-pro-preview, gemini-3.1-pro-preview-09-2025, gemini-3.1-pro-latest (alias)
 * Excludes: gemini-3.1-pro-image-preview
 * @param model - The model to check
 * @returns
 */
export const isGemini31ProModel = (model: Model | undefined | null): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  // Check for gemini-pro-latest alias (currently points to gemini-3.1-pro, may change in future)
  if (modelId === 'gemini-pro-latest') {
    return true
  }
  // Check for gemini-3.1-pro with optional suffixes, excluding image variants
  return /gemini-3.1-pro(?!-image)(?:-[\w-]+)*$/i.test(modelId)
}

/**
 * Check if the model is Claude Opus 4.6
 * Supports various formats including:
 * - Direct API: claude-opus-4-6
 * - AWS Bedrock: anthropic.claude-opus-4-6-v1
 * - GCP Vertex AI: claude-opus-4-6
 * @param model - The model to check
 * @returns true if the model is Claude 4.6 series model
 */
export function isClaude46SeriesModel(model: Model | undefined | null): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  // Supports various formats:
  // - Direct API: claude-opus-4-6, claude-opus-4.6
  // - AWS Bedrock: anthropic.claude-opus-4-6-v1
  // - GCP Vertex AI: claude-opus-4-6
  const regex = /(?:anthropic\.)?claude-(?:opus|sonnet)-4[.-]6(?:[@\-:][\w\-:]+)?$/i
  return regex.test(modelId)
}

type ClaudeAdaptiveFamily = 'opus' | 'fable' | 'sonnet' | 'haiku'

/**
 * Parse Claude family + major.minor from common id shapes.
 *
 * Recognizes:
 * - Direct API:  claude-opus-4-7, claude-opus-4.7, claude-opus-5, claude-fable-5, claude-sonnet-5
 * - AWS Bedrock: anthropic.claude-opus-4-7-v1, anthropic.claude-fable-5-v1
 * - Bedrock inference profiles: global.anthropic.claude-*, us.anthropic.claude-*
 * - Provider / Vertex prefixes: anthropic/claude-opus-4-7
 *
 * Date-stamped base ids such as `claude-opus-4-20250514` must NOT be read as 4.<date>.
 * A minor is therefore capped at two digits, letting the date fall through to the
 * trailing-suffix group instead of being parsed as the minor version.
 */
function parseClaudeAdaptiveFamilyVersion(
  model: Model | undefined | null
): { family: ClaudeAdaptiveFamily; major: number; minor: number } | null {
  if (!model) {
    return null
  }
  // Strip Bedrock inference-profile region prefixes (global./us./eu./...) so
  // `global.anthropic.claude-fable-5-2` parses the same as `anthropic.claude-fable-5-2`.
  const modelId = getLowerBaseModelName(model.id, '/').replace(/^(?:global|us|eu|ap|apac|jp|au)\.(?=anthropic\.)/i, '')
  const match = modelId.match(
    /^(?:anthropic\.)?claude-(opus|fable|sonnet|haiku)-(\d+)(?:[.-](\d{1,2}))?(?:[@\-:][\w\-:]+)?$/i
  )
  if (!match) {
    return null
  }
  return {
    family: match[1].toLowerCase() as ClaudeAdaptiveFamily,
    major: Number(match[2]),
    minor: match[3] ? Number(match[3]) : 0
  }
}

function isAtLeastVersion(major: number, minor: number, minMajor: number, minMinor: number): boolean {
  return major > minMajor || (major === minMajor && minor >= minMinor)
}

/**
 * Claude models that use adaptive thinking (effort) rather than budget-token thinking.
 *
 * Per Anthropic docs: Opus 4.7+, Fable 5+, Sonnet 5+, Haiku 5.5+.
 */
export function isSupportAdaptiveThinkingClaudeModel(model: Model | undefined | null): boolean {
  const parsed = parseClaudeAdaptiveFamilyVersion(model)
  if (!parsed) {
    return false
  }
  if (parsed.family === 'fable') {
    return parsed.major >= 5
  }
  if (parsed.family === 'opus') {
    return isAtLeastVersion(parsed.major, parsed.minor, 4, 7)
  }
  if (parsed.family === 'haiku') {
    // Haiku 5.5+: adaptive thinking with effort; `disabled` allowed at low/medium/high.
    return isAtLeastVersion(parsed.major, parsed.minor, 5, 5)
  }
  // Sonnet 5+: adaptive thinking is on by default; manual budget_tokens returns 400.
  return parsed.family === 'sonnet' && parsed.major >= 5
}

/**
 * Adaptive thinking that cannot be turned off (`thinking: { type: "disabled" }` → 400).
 * Fable 5+, Opus 5.5+, and Sonnet 5.6+ per Anthropic model overviews.
 */
export function isClaudeAlwaysOnAdaptiveThinkingModel(model: Model | undefined | null): boolean {
  const parsed = parseClaudeAdaptiveFamilyVersion(model)
  if (!parsed) {
    return false
  }
  if (parsed.family === 'fable') {
    return parsed.major >= 5
  }
  if (parsed.family === 'opus') {
    return isAtLeastVersion(parsed.major, parsed.minor, 5, 5)
  }
  return parsed.family === 'sonnet' && isAtLeastVersion(parsed.major, parsed.minor, 5, 6)
}

/**
 * Claude models whose default request already uses adaptive thinking when the
 * thinking field is omitted. Opus 4.7/4.8 and earlier adaptive-capable models
 * still default to off, so they are deliberately excluded.
 */
export function isClaudeAdaptiveThinkingByDefaultModel(model: Model | undefined | null): boolean {
  const parsed = parseClaudeAdaptiveFamilyVersion(model)
  if (!parsed) {
    return false
  }
  if (parsed.family === 'fable') {
    return parsed.major >= 5
  }
  if (parsed.family === 'opus') {
    return parsed.major >= 5
  }
  if (parsed.family === 'sonnet') {
    return parsed.major >= 5
  }
  return parsed.family === 'haiku' && isAtLeastVersion(parsed.major, parsed.minor, 5, 5)
}

/**
 * Claude Sonnet 5.5 is the only model that accepts `between_tools`, its lowest
 * thinking setting; `disabled` returns a 400 on that model.
 */
export function isClaudeBetweenToolsThinkingModel(model: Model | undefined | null): boolean {
  const parsed = parseClaudeAdaptiveFamilyVersion(model)
  return parsed?.family === 'sonnet' && parsed.major === 5 && parsed.minor === 5
}

/**
 * Claude sampling-parameter rejection predicates intentionally stay separate from
 * adaptive-thinking support so each API rule can diverge independently later.
 * Sonnet 5+ also rejects non-default temperature / top_p / top_k.
 */
export function isClaudeModelRejectsTemperature(model: Model | undefined | null): boolean {
  return isSupportAdaptiveThinkingClaudeModel(model)
}

export function isClaudeModelRejectsTopP(model: Model | undefined | null): boolean {
  return isSupportAdaptiveThinkingClaudeModel(model)
}

export function isClaudeModelRejectsTopK(model: Model | undefined | null): boolean {
  return isSupportAdaptiveThinkingClaudeModel(model)
}
