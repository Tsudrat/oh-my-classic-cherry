import type {
  Model,
  ReasoningEffortConfig,
  ReasoningEffortOption,
  ThinkingModelType,
  ThinkingOptionConfig
} from '@renderer/types'
import { getLowerBaseModelName, isUserSelectedModelType } from '@renderer/utils'

import { isEmbeddingModel, isRerankModel } from './embedding'
import {
  isGPT5FamilyModel,
  isGPT5ProModel,
  isGPT5SeriesModel,
  isGPT6AstraModel,
  isGPT6FamilyModel,
  isGPT51CodexMaxModel,
  isGPT51SeriesModel,
  isGPT52SeriesModel,
  isGPT56ProModel,
  isGPT56SeriesModel,
  isGPT61SolModel,
  isGPT62SeriesModel,
  isOpenAIDeepResearchModel,
  isOpenAIOpenWeightModel,
  isOpenAIReasoningModel,
  isSupportedReasoningEffortOpenAIModel
} from './openai'
import {
  GEMINI_FLASH_MODEL_REGEX,
  isClaude46SeriesModel,
  isClaudeAlwaysOnAdaptiveThinkingModel,
  isGemini3FlashModel,
  isGemini3ProModel,
  isGemini4Model,
  isGemini4XHighModel,
  isGemini31FlashImageModel,
  isGemini31FlashLiteModel,
  isGemini31ProModel,
  isGeminiHeliumModel,
  isKimi25OrNewerModel,
  isSupportAdaptiveThinkingClaudeModel,
  withModelIdAndNameAsId
} from './utils'
import { isTextToImageModel } from './vision'

// Reasoning models
export const REASONING_REGEX =
  /^(?!.*-non-reasoning\b)(o\d+(?:-[\w-]+)?|.*\b(?:reasoning|reasoner|thinking|think)\b.*|.*-[rR]\d+.*|.*\bqwq(?:-[\w-]+)?\b.*|.*\bhunyuan-t1(?:-[\w-]+)?\b.*|.*\bglm-zero-preview\b.*|.*\bgrok-(?:3-mini|4|4-fast|build)(?:-[\w-]+)?\b.*)$/i

// 模型类型到支持的reasoning_effort的映射表
// TODO: refactor this. too many identical options
export const MODEL_SUPPORTED_REASONING_EFFORT = {
  default: ['low', 'medium', 'high'] as const,
  // Constrains effort on reasoning for reasoning models. Currently supported values are (none, minimal, low, medium, high, and xhigh).
  // Reducing reasoning effort can result in faster responses and fewer tokens used on reasoning in a response.
  // • (gpt-5.1) defaults to none, which does not perform reasoning.
  //   The supported reasoning values for (gpt-5.1) are (none, low, medium, and high). Tool calls are supported for all reasoning values in (gpt-5.1).
  // • All models before (gpt-5.1) default to medium reasoning effort, and do not support (none).
  // • The (gpt-5-pro) model defaults to (and only supports) (high reasoning effort).
  // • xhigh is supported for all models after (gpt-5.1-codex-max).
  o: ['low', 'medium', 'high'] as const,
  openai_deep_research: ['medium'] as const,
  gpt5: ['minimal', 'low', 'medium', 'high'] as const,
  gpt5_codex: ['low', 'medium', 'high'] as const,
  gpt5_1: ['none', 'low', 'medium', 'high'] as const,
  gpt5_1_codex: ['medium', 'high'] as const,
  gpt5_1_codex_max: ['medium', 'high', 'xhigh'] as const,
  gpt5_2_codex: ['low', 'medium', 'high', 'xhigh'] as const,
  // Fallback for GPT-5.2+ base models and GPT-5.3+ codex models
  gpt5_2: ['none', 'low', 'medium', 'high', 'xhigh'] as const,
  // GPT-5.6 Sol / Terra / Luna (Responses API also documents `max`)
  gpt5_6: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const,
  gpt5pro: ['high'] as const,
  // Fallback for GPT-5.2+ pro models
  gpt52pro: ['medium', 'high', 'xhigh'] as const,
  // GPT-5.6 dedicated Pro SKUs (no `none`)
  gpt56pro: ['medium', 'high', 'xhigh', 'max'] as const,
  // GPT-6 Sol / Luna — none|low|medium|high|xhigh|max (medium default per OpenAI docs)
  gpt6: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const,
  // GPT-6 Astra — does not support `none`
  gpt6_astra: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  // GPT-6.1 Sol — does not support `none`/`minimal` (Terra supports `none`, uses `gpt6`)
  gpt6_1: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  // GPT-6.2 Astra / Sol — low|medium|high|xhigh|max; `none`/`minimal` are rejected
  gpt6_2: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  gpt_oss: ['low', 'medium', 'high'] as const,
  grok: ['low', 'high'] as const,
  grok4_fast: ['auto'] as const,
  grok_4_3: ['none', 'low', 'medium', 'high'] as const,
  // Grok 4.6+ (incl. 4.7): low/medium/high/xhigh; reasoning cannot be disabled
  grok_4_6: ['low', 'medium', 'high', 'xhigh'] as const,
  gemini2_flash: ['low', 'medium', 'high', 'auto'] as const,
  gemini2_pro: ['low', 'medium', 'high', 'auto'] as const,
  // Also Gemini 3.1 Flash(-lite)
  gemini3_flash: ['minimal', 'low', 'medium', 'high'] as const,
  gemini3_pro: ['low', 'high'] as const,
  gemini3_1_pro: ['low', 'medium', 'high'] as const,
  gemini3_7_flash: ['low', 'medium', 'high'] as const,
  gemini3_image: ['minimal', 'high'] as const,
  // Gemini 4 Argon / Carbon: thinking_level low|medium|high only; `minimal` and
  // thinking_budget both return HTTP 400. Thinking cannot be disabled.
  gemini4: ['low', 'medium', 'high'] as const,
  // Gemini 4 Hydrogen / Neon additionally support `xhigh` (default `high`).
  gemini4_hydrogen: ['low', 'medium', 'high', 'xhigh'] as const,
  // Gemini Helium supports `minimal` in addition to the Hydrogen/Neon ladder.
  gemini_helium: ['minimal', 'low', 'medium', 'high', 'xhigh'] as const,
  // Google-hosted Gemma 4 documents `minimal` as the closest supported near-off
  // setting for most requests, but does not guarantee thinking is fully disabled.
  // Keep the formal UI options aligned with the API guarantee and omit `none`.
  gemma4_hosted: ['minimal', 'high'] as const,
  qwen: ['low', 'medium', 'high'] as const,
  qwen_thinking: ['low', 'medium', 'high'] as const,
  // Qwen4-Max / Qwen4-35B-A3B: hybrid thinking with low|high|xhigh (medium maps upstream to high)
  qwen4: ['none', 'low', 'high', 'xhigh'] as const,
  qwen3_8_large: ['low', 'medium', 'xhigh'] as const,
  // Qwen3.8 Max / 27B / Flash(+Next): low | medium | xhigh (high/max map upstream to xhigh)
  qwen3_8_hybrid: ['none', 'low', 'medium', 'xhigh'] as const,
  qwen3_8_flash: ['none', 'low', 'medium', 'xhigh'] as const,
  qwen3_8_max_preview: ['low', 'medium', 'xhigh'] as const,
  qwen3_8_openrouter_max: ['minimal', 'low', 'medium', 'high', 'xhigh'] as const,
  doubao: ['auto', 'high'] as const,
  doubao_no_auto: ['high'] as const,
  doubao_after_251015: ['minimal', 'low', 'medium', 'high'] as const,
  minimax_m3: ['auto'] as const,
  // MiniMax M4: thinking is always on; effort low|medium|high|xhigh|max (default max)
  minimax_m4: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  // Step 5: low|medium|high|xhigh|max; Step 5 Preview: low|medium|high
  step5: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  step5_preview: ['low', 'medium', 'high'] as const,
  // Amazon Ergo: always reasons; none/minimal are rejected (default medium on Bedrock)
  ergo: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  hunyuan: ['auto'] as const,
  // Tencent Hy4 / Hy4-preview: thinking.type enabled|disabled; effort only `high`.
  hy4: ['high'] as const,
  mimo: ['auto'] as const,
  zhipu: ['auto'] as const,
  zhipu_glm_5_2: ['high', 'max'] as const,
  zhipu_glm_5_2_openrouter: ['high', 'xhigh'] as const,
  zhipu_glm_5_3: ['low', 'high', 'max'] as const,
  perplexity: ['low', 'medium', 'high'] as const,
  deepseek_hybrid: ['auto'] as const,
  deepseek_v4: ['low', 'high', 'max'] as const,
  kimi_k2_5: ['none', 'auto'] as const,
  kimi_k3: ['low', 'high', 'max'] as const,
  // Kimi K3.1 Pro: thinking always on; reasoning_effort low|high|max (default max)
  kimi_k3_1: ['low', 'high', 'max'] as const,
  kimi_k3_openrouter: ['low', 'high', 'max'] as const,
  kimi_k3_dashscope: ['max'] as const,
  kimi_k3_fast: ['low', 'high', 'max'] as const,
  kimi_always_think: ['auto'] as const,
  longcat: ['auto'] as const,
  solar_pro2: ['minimal', 'high'] as const,
  solar_pro3: ['low', 'medium', 'high'] as const,
  solar_pro4: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const,
  muse_glimmer: ['none', 'minimal', 'low', 'medium', 'high', 'max'] as const,
  muse_glimmer_openrouter: ['low', 'medium', 'high', 'xhigh'] as const,
  muse_spark_openrouter: ['minimal', 'low', 'medium', 'high', 'xhigh'] as const,
  // Meta API Muse models (Wonder / Ember / Spark): reasoning_effort minimal..max.
  muse: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const,
  muse_openrouter: ['minimal', 'low', 'medium', 'high', 'xhigh'] as const,
  // Thinking Machines Inkling (Tinker): none|minimal|low|medium|high|xhigh|max (xhigh and max are aliases)
  inkling: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const,
  // Reflection AI Beam: always-on reasoning, low..max (default max)
  beam: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  namazu_openrouter: ['none', 'high'] as const,
  zhipu_glm_latest_openrouter: ['low', 'high', 'max'] as const,
  // Claude 3.7, 4.0, 4.5 reasoning models
  claude: ['low', 'medium', 'high'] as const,
  // Claude 4.6 supports low, medium, high, max; UI keeps xhigh and maps it to max at the API
  claude46: ['low', 'medium', 'high', 'xhigh'] as const,
  // Claude Opus 4.7+ / Sonnet 5 / Opus 5: native low/medium/high/xhigh/max
  claude5: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  // Claude Fable 5+ / Opus 5.5+ / Sonnet 5.6+: same ladder, thinking always on
  claude5_always: ['low', 'medium', 'high', 'xhigh', 'max'] as const,
  // Mistral 5: thinking is always on; reasoning_effort low|high|max
  mistral5: ['low', 'high', 'max'] as const,
  mistral: ['high'] as const
} as const satisfies ReasoningEffortConfig

// Model type to supported options mapping
export const MODEL_SUPPORTED_OPTIONS: ThinkingOptionConfig = {
  default: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.default] as const,
  o: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.o] as const,
  openai_deep_research: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.openai_deep_research] as const,
  gpt5: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5] as const,
  gpt5pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5pro] as const,
  gpt5_codex: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_codex] as const,
  gpt5_1: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_1] as const,
  gpt5_1_codex: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_1_codex] as const,
  gpt5_2_codex: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_2_codex] as const,
  gpt5_2: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_2] as const,
  gpt5_6: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_6] as const,
  gpt5_1_codex_max: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt5_1_codex_max] as const,
  gpt52pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt52pro] as const,
  gpt56pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt56pro] as const,
  gpt6: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt6] as const,
  gpt6_astra: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt6_astra] as const,
  gpt6_1: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt6_1] as const,
  gpt6_2: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt6_2] as const,
  gpt_oss: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gpt_oss] as const,
  grok: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.grok] as const,
  grok4_fast: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.grok4_fast] as const,
  grok_4_3: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.grok_4_3] as const,
  grok_4_6: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.grok_4_6] as const,
  gemini2_flash: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini2_flash] as const,
  gemini2_pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini2_pro] as const,
  gemini3_flash: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini3_flash] as const,
  gemini3_pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini3_pro] as const,
  gemini3_1_pro: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini3_1_pro] as const,
  gemini3_7_flash: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini3_7_flash] as const,
  gemini3_image: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini3_image] as const,
  gemini4: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini4] as const,
  gemini4_hydrogen: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini4_hydrogen] as const,
  gemini_helium: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemini_helium] as const,
  gemma4_hosted: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.gemma4_hosted] as const,
  qwen: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen] as const,
  qwen_thinking: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen_thinking] as const,
  qwen4: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen4] as const,
  qwen3_8_large: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen3_8_large] as const,
  qwen3_8_hybrid: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen3_8_hybrid] as const,
  qwen3_8_flash: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen3_8_flash] as const,
  qwen3_8_max_preview: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen3_8_max_preview] as const,
  qwen3_8_openrouter_max: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.qwen3_8_openrouter_max] as const,
  doubao: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.doubao] as const,
  doubao_no_auto: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.doubao_no_auto] as const,
  doubao_after_251015: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.doubao_after_251015] as const,
  minimax_m3: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.minimax_m3] as const,
  minimax_m4: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.minimax_m4] as const,
  step5: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.step5] as const,
  step5_preview: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.step5_preview] as const,
  ergo: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.ergo] as const,
  mimo: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.mimo] as const,
  hunyuan: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.hunyuan] as const,
  hy4: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.hy4] as const,
  zhipu: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.zhipu] as const,
  zhipu_glm_5_2: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.zhipu_glm_5_2] as const,
  zhipu_glm_5_2_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.zhipu_glm_5_2_openrouter] as const,
  zhipu_glm_5_3: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.zhipu_glm_5_3] as const,
  perplexity: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.perplexity] as const,
  deepseek_hybrid: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.deepseek_hybrid] as const,
  deepseek_v4: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.deepseek_v4] as const,
  kimi_k2_5: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k2_5] as const,
  kimi_k3: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k3] as const,
  kimi_k3_1: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k3_1] as const,
  kimi_k3_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k3_openrouter] as const,
  kimi_k3_dashscope: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k3_dashscope] as const,
  kimi_k3_fast: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_k3_fast] as const,
  kimi_always_think: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.kimi_always_think] as const,
  longcat: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.longcat] as const,
  solar_pro2: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.solar_pro2] as const,
  solar_pro3: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.solar_pro3] as const,
  solar_pro4: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.solar_pro4] as const,
  muse_glimmer: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.muse_glimmer] as const,
  muse_glimmer_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.muse_glimmer_openrouter] as const,
  muse_spark_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.muse_spark_openrouter] as const,
  muse: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.muse] as const,
  muse_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.muse_openrouter] as const,
  inkling: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.inkling] as const,
  beam: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.beam] as const,
  namazu_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.namazu_openrouter] as const,
  zhipu_glm_latest_openrouter: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.zhipu_glm_latest_openrouter] as const,
  claude: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.claude] as const,
  claude46: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.claude46] as const,
  claude5: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.claude5] as const,
  claude5_always: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.claude5_always] as const,
  mistral5: ['default', ...MODEL_SUPPORTED_REASONING_EFFORT.mistral5] as const,
  mistral: ['default', 'none', ...MODEL_SUPPORTED_REASONING_EFFORT.mistral] as const
} as const

export function getCurrentCatalogThinkingType(model: Model): ThinkingModelType | undefined {
  const modelId = getLowerBaseModelName(model.id)
  const providerId = model.provider?.toLowerCase()

  if (/^step-5-preview(?:-|$)/.test(modelId)) return 'step5_preview'
  if (/^step-5(?:-|$)/.test(modelId)) return 'step5'
  if (/^minimax-m4(?:\.\d+)?(?:-|$)/.test(modelId)) return 'minimax_m4'
  if (/(?:^|[./-])ergo-?\d+(?:\.\d+)*(?:-|$)/.test(modelId)) return 'ergo'

  if (/^gemini-3[.-]7-flash(?:-|$)/.test(modelId)) return 'gemini3_7_flash'
  // Grok 4.6+ share the same effort ladder (low/medium/high/xhigh, no none)
  if (/^grok-4[.-]([6-9]|\d{2,})(?:-|$)/.test(modelId)) return 'grok_4_6'

  if (/^qwen4(?:[.-]\d+)?-max(?:-|$)/.test(modelId) || /^qwen4-35b-a3b(?:[-:]|$)/.test(modelId)) return 'qwen4'
  if (/^qwen3[.-]8-2[.-]4t-a95b(?:-|$)/.test(modelId)) return 'qwen3_8_large'
  if (/^qwen3[.-]8-27b(?:-|$)/.test(modelId)) {
    return providerId === 'openrouter' ? 'qwen3_8_large' : 'qwen3_8_hybrid'
  }
  // Flash / Flash-Next: official effort is low|medium|xhigh with enable_thinking toggle
  if (/^qwen3[.-]8-flash(?:-next)?(?:-|$)/.test(modelId) && providerId !== 'openrouter') {
    return 'qwen3_8_flash'
  }
  if (/^qwen3[.-]8-max-preview(?:-|$)/.test(modelId) && providerId === 'dashscope') {
    return 'qwen3_8_max_preview'
  }
  if (/^qwen3[.-]8-max(?!-preview)(?:-|$)/.test(modelId)) {
    return providerId === 'openrouter' ? 'qwen3_8_openrouter_max' : 'qwen3_8_hybrid'
  }

  if (/^muse-glimmer(?:-|$)/.test(modelId)) {
    if (providerId === 'nvidia') return undefined
    return providerId === 'openrouter' ? 'muse_glimmer_openrouter' : 'muse_glimmer'
  }
  // Meta API Muse models (Wonder / Ember / Spark): reasoning_effort minimal..max.
  // OpenRouter-hosted variants don't expose `max` upstream.
  if (/^muse-(?:wonder|ember)(?:-|$)/.test(modelId)) {
    return providerId === 'openrouter' ? 'muse_openrouter' : 'muse'
  }
  if (/^muse-spark(?:-|$)/.test(modelId)) {
    return ['openrouter', 'opencode'].includes(providerId) ? 'muse_spark_openrouter' : 'muse'
  }
  // Thinking Machines Inkling (Tinker / OpenRouter / hosted providers)
  if (/^inkling(?:-[\w-]+)?$/i.test(modelId)) return 'inkling'
  // Reflection AI Beam (`Beam-1.0-501B-A23B`, `reflection/beam-1.0-501b-a23b`)
  if (/^beam(?:-[\w.-]+)?$/i.test(modelId)) return 'beam'
  // Tencent Hy4 / Hy4-preview (TokenHub `hy4`, `hy4-preview`; OpenRouter `tencent/hy4`)
  if (/^hy[34](?:-[\w-]+)?$/i.test(modelId)) return 'hy4'
  if (/^(?:sakana-)?namazu(?:-|$)/.test(modelId) && providerId === 'openrouter') return 'namazu_openrouter'
  if (modelId === 'glm-latest' && providerId === 'openrouter') return 'zhipu_glm_latest_openrouter'

  return undefined
}

function isCurrentCatalogFixedReasoningModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  const providerId = model.provider?.toLowerCase()

  return (
    /^lfm-2[.-]5-2[.-]6b(?:-|$)/.test(modelId) ||
    (/^qwen3[.-]8-flash(?:-next)?(?:-|$)/.test(modelId) && providerId === 'openrouter') ||
    (/^qwen3[.-]8-max-preview(?:-|$)/.test(modelId) && providerId !== 'dashscope') ||
    (/^(?:sakana-)?namazu(?:-|$)/.test(modelId) && providerId !== 'openrouter') ||
    (modelId === 'glm-latest' && providerId !== 'openrouter')
  )
}

// TODO: add ut
const _getThinkModelType = (model: Model): ThinkingModelType => {
  let thinkingModelType: ThinkingModelType = 'default'
  const modelId = getLowerBaseModelName(model.id)
  const solarProType = getSolarProReasoningType(model)
  const currentCatalogType = getCurrentCatalogThinkingType(model)
  if (currentCatalogType) {
    thinkingModelType = currentCatalogType
  } else if (isClaudeReasoningModel(model)) {
    thinkingModelType = 'claude'
    // Claude 4.6: effort UI uses xhigh → API max
    if (isClaude46SeriesModel(model)) {
      thinkingModelType = 'claude46'
    } else if (isClaudeAlwaysOnAdaptiveThinkingModel(model)) {
      // Fable 5+ / Opus 5.5+ / Sonnet 5.6+: adaptive always on; omit `none`
      thinkingModelType = 'claude5_always'
    } else if (isSupportAdaptiveThinkingClaudeModel(model)) {
      // Opus 4.7+ / Sonnet 5 / Opus 5: native xhigh + max; thinking disableable
      thinkingModelType = 'claude5'
    }
  } else if (solarProType) {
    thinkingModelType = solarProType
  } else if (isOpenAIDeepResearchModel(model)) {
    return 'openai_deep_research'
  } else if (isGPT6FamilyModel(model)) {
    // Astra, 6.1 Sol, and the 6.2+ series reject `none`; Sol / Luna / Terra keep the full ladder.
    if (isGPT62SeriesModel(model)) {
      thinkingModelType = 'gpt6_2'
    } else if (isGPT6AstraModel(model)) {
      thinkingModelType = 'gpt6_astra'
    } else {
      thinkingModelType = isGPT61SolModel(model) ? 'gpt6_1' : 'gpt6'
    }
  } else if (isGPT56SeriesModel(model)) {
    thinkingModelType = isGPT56ProModel(model) ? 'gpt56pro' : 'gpt5_6'
  } else if (isGPT5FamilyModel(model)) {
    if (isGPT51SeriesModel(model)) {
      if (modelId.includes('codex')) {
        thinkingModelType = 'gpt5_1_codex'
        if (isGPT51CodexMaxModel(model)) {
          thinkingModelType = 'gpt5_1_codex_max'
        }
      } else {
        thinkingModelType = 'gpt5_1'
      }
    } else if (isGPT52SeriesModel(model) && modelId.includes('codex')) {
      thinkingModelType = 'gpt5_2_codex'
    } else if (isGPT5SeriesModel(model)) {
      if (modelId.includes('codex')) {
        thinkingModelType = 'gpt5_codex'
      } else {
        thinkingModelType = 'gpt5'
        if (isGPT5ProModel(model)) {
          thinkingModelType = 'gpt5pro'
        }
      }
    } else {
      // GPT-5.2+ non-codex models (also serves as fallback for unknown future sub-versions)
      if (modelId.includes('-pro')) {
        thinkingModelType = 'gpt52pro'
      } else {
        thinkingModelType = 'gpt5_2'
      }
    }
  } else if (isOpenAIOpenWeightModel(model)) {
    thinkingModelType = 'gpt_oss'
  } else if (isSupportedReasoningEffortOpenAIModel(model)) {
    thinkingModelType = 'o'
  } else if (isGrok43Model(model)) {
    thinkingModelType = 'grok_4_3'
  } else if (isGrok4FastReasoningModel(model)) {
    thinkingModelType = 'grok4_fast'
  } else if (isSupportedThinkingTokenGeminiModel(model)) {
    if (isGeminiHeliumModel(model)) {
      thinkingModelType = 'gemini_helium'
    } else if (isGemini4Model(model)) {
      thinkingModelType = isGemini4XHighModel(model) ? 'gemini4_hydrogen' : 'gemini4'
    } else if (isHostedGemma4ThinkingModel(model)) {
      thinkingModelType = 'gemma4_hosted'
    } else if (isGemini31FlashImageModel(model)) {
      thinkingModelType = 'gemini3_image'
    } else if (isGemini3FlashModel(model) || isGemini31FlashLiteModel(model)) {
      thinkingModelType = 'gemini3_flash'
    } else if (isGemini3ProModel(model)) {
      thinkingModelType = 'gemini3_pro'
    } else if (isGemini31ProModel(model)) {
      thinkingModelType = 'gemini3_1_pro'
    } else if (GEMINI_FLASH_MODEL_REGEX.test(model.id)) {
      thinkingModelType = 'gemini2_flash'
    } else {
      thinkingModelType = 'gemini2_pro'
    }
  } else if (isSupportedReasoningEffortGrokModel(model)) {
    thinkingModelType = 'grok'
  } else if (isSupportedThinkingTokenQwenModel(model)) {
    if (isQwenAlwaysThinkModel(model)) {
      thinkingModelType = 'qwen_thinking'
    }
    thinkingModelType = 'qwen'
  } else if (isSupportedThinkingTokenDoubaoModel(model)) {
    if (isDoubaoThinkingAutoModel(model)) {
      thinkingModelType = 'doubao'
    } else if (isDoubaoSeedAfter251015(model) || isDoubaoSeed18Model(model)) {
      thinkingModelType = 'doubao_after_251015'
    } else {
      thinkingModelType = 'doubao_no_auto'
    }
  } else if (isMiniMaxM3Model(model)) {
    thinkingModelType = 'minimax_m3'
  } else if (isSupportedThinkingTokenHunyuanModel(model)) {
    thinkingModelType = 'hunyuan'
  } else if (isSupportedReasoningEffortPerplexityModel(model)) {
    thinkingModelType = 'perplexity'
  } else if (isSupportedThinkingTokenZhipuModel(model)) {
    if (isGLM53Model(model)) {
      thinkingModelType = 'zhipu_glm_5_3'
    } else if (isGLM52Model(model)) {
      thinkingModelType = model.provider === 'openrouter' ? 'zhipu_glm_5_2_openrouter' : 'zhipu_glm_5_2'
    } else {
      thinkingModelType = 'zhipu'
    }
  } else if (isDeepSeekV4PlusModel(model)) {
    thinkingModelType = 'deepseek_v4'
  } else if (isDeepSeekHybridInferenceModel(model)) {
    thinkingModelType = 'deepseek_hybrid'
  } else if (isSupportedThinkingTokenMiMoModel(model)) {
    thinkingModelType = 'mimo'
  } else if (isSupportedThinkingTokenKimiModel(model)) {
    if (isKimiK3FastModel(model)) {
      thinkingModelType = 'kimi_k3_fast'
    } else if (isKimiK31Model(model)) {
      thinkingModelType = 'kimi_k3_1'
    } else if (isKimiK3Model(model)) {
      thinkingModelType =
        model.provider === 'openrouter'
          ? 'kimi_k3_openrouter'
          : model.provider === 'dashscope'
            ? 'kimi_k3_dashscope'
            : 'kimi_k3'
    } else {
      thinkingModelType = isKimiK27CodeModel(model) ? 'kimi_always_think' : 'kimi_k2_5'
    }
  } else if (isSupportedThinkingTokenLongCatModel(model)) {
    thinkingModelType = 'longcat'
  } else if (isMistral5Model(model)) {
    thinkingModelType = 'mistral5'
  } else if (isMistralReasoningModel(model)) {
    thinkingModelType = 'mistral'
  }
  return thinkingModelType
}

export const getThinkModelType = (model: Model): ThinkingModelType => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, _getThinkModelType)
  if (idResult !== 'default') {
    return idResult
  } else {
    return nameResult
  }
}

const _getModelSupportedReasoningEffortOptions = (model: Model): ReasoningEffortOption[] | undefined => {
  if (!isSupportedReasoningEffortModel(model) && !isSupportedThinkingTokenModel(model)) {
    return undefined
  }
  // use private function to avoid redundant function calling
  const thinkingType = _getThinkModelType(model)
  return MODEL_SUPPORTED_OPTIONS[thinkingType]
}

/**
 * Gets the supported reasoning effort options for a given model.
 *
 * This function determines which reasoning effort levels a model supports based on its type.
 * It works with models that support either `reasoning_effort` parameter (like OpenAI o-series)
 * or thinking token control (like Claude, Gemini, Qwen, etc.).
 *
 * The function implements a fallback mechanism: it first checks the model's `id`, and if that
 * doesn't match any known patterns, it falls back to checking the model's `name`.
 *
 * @param model - The model to check for reasoning effort support. Can be undefined or null.
 * @returns An array of supported reasoning effort options, or undefined if:
 *          - The model is null/undefined
 *          - The model doesn't support reasoning effort or thinking tokens
 *
 *          All reasoning models support the 'default' option (always the first element),
 *          which represents no additional configuration for thinking behavior.
 *
 * @example
 * // OpenAI o-series models support default, low, medium, high
 * getModelSupportedReasoningEffortOptions({ id: 'o3-mini', ... })
 * // Returns: ['default', 'low', 'medium', 'high']
 * // 'default' = no additional configuration for thinking behavior
 *
 * @example
 * // GPT-5.1 models support default, none, low, medium, high
 * getModelSupportedReasoningEffortOptions({ id: 'gpt-5.1', ... })
 * // Returns: ['default', 'none', 'low', 'medium', 'high']
 * // 'default' = no additional configuration
 * // 'none' = explicitly disable reasoning
 *
 * @example
 * // Gemini Flash models support default, none, low, medium, high, auto
 * getModelSupportedReasoningEffortOptions({ id: 'gemini-2.5-flash-latest', ... })
 * // Returns: ['default', 'none', 'low', 'medium', 'high', 'auto']
 * // 'default' = no additional configuration
 * // 'auto' = let the model automatically decide
 *
 * @example
 * // Non-reasoning models return undefined
 * getModelSupportedReasoningEffortOptions({ id: 'gpt-4o', ... })
 * // Returns: undefined
 *
 * @example
 * // Name fallback when id doesn't match
 * getModelSupportedReasoningEffortOptions({ id: 'custom-id', name: 'gpt-5.1', ... })
 * // Returns: ['default', 'none', 'low', 'medium', 'high']
 */
export const getModelSupportedReasoningEffortOptions = (
  model: Model | undefined | null
): ReasoningEffortOption[] | undefined => {
  if (!model) return undefined

  const { idResult, nameResult } = withModelIdAndNameAsId(model, _getModelSupportedReasoningEffortOptions)
  return idResult ?? nameResult
}

function _isSupportedThinkingTokenModel(model: Model): boolean {
  return (
    isSupportedThinkingTokenGeminiModel(model) ||
    isSupportedThinkingTokenQwenModel(model) ||
    isSupportedThinkingTokenClaudeModel(model) ||
    isSupportedThinkingTokenDoubaoModel(model) ||
    isSupportedThinkingTokenHunyuanModel(model) ||
    isSupportedThinkingTokenZhipuModel(model) ||
    isMiniMaxM3Model(model) ||
    isSupportedThinkingTokenMiMoModel(model) ||
    isSupportedThinkingTokenKimiModel(model) ||
    isSupportedThinkingTokenLongCatModel(model) ||
    isSupportedThinkingTokenDeepSeekModel(model)
  )
}

/** 用于判断是否支持控制思考，但不一定以reasoning_effort的方式 */
// TODO: rename it
export function isSupportedThinkingTokenModel(model?: Model): boolean {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, _isSupportedThinkingTokenModel)
  return idResult || nameResult
}

// TODO: it should be merged in isSupportedThinkingTokenModel
export function isSupportedReasoningEffortModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  return (
    !!getCurrentCatalogThinkingType(model) ||
    isSupportedReasoningEffortOpenAIModel(model) ||
    isSupportedReasoningEffortGrokModel(model) ||
    isSupportedReasoningEffortPerplexityModel(model) ||
    isSolarProReasoningEffortModel(model) ||
    isMistral5Model(model) ||
    isMistralReasoningModel(model)
  )
}

function getSolarProReasoningType(model: Model): 'solar_pro2' | 'solar_pro3' | 'solar_pro4' | undefined {
  const version = getLowerBaseModelName(model.id).match(/^solar-pro([234])(?:[-_.]|$)/)?.[1]
  return version ? (`solar_pro${version}` as 'solar_pro2' | 'solar_pro3' | 'solar_pro4') : undefined
}

function isSolarProReasoningEffortModel(model?: Model): boolean {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => !!getSolarProReasoningType(candidate))
  return idResult || nameResult
}

function isProviderRegistryReasoningFamily(model: Model): boolean {
  const matches = (candidate: Model) => {
    const modelId = getLowerBaseModelName(candidate.id)
    return /^(?:(?:llama-3-1-)?nemotron-(?:\d+(?:[.-]\d+)*-)?(?:nano|super|ultra|lightning|bolt)|muse-(?:glimmer|spark|wonder|ember)|inkling(?:-[\w-]+)?|beam(?:-[\w.-]+)?|solar-pro-?[2-9])/.test(
      modelId
    )
  }
  const { idResult, nameResult } = withModelIdAndNameAsId(model, matches)
  return idResult || nameResult
}

export function isSupportedReasoningEffortGrokModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  if (isGrok43Model(model) || isGrok46OrNewerModel(model)) {
    return true
  }

  const modelId = getLowerBaseModelName(model.id)
  const providerId = model?.provider?.toLowerCase()
  if (modelId.includes('grok-3-mini')) {
    return true
  }

  if (providerId === 'openrouter' && modelId.includes('grok-4-fast')) {
    return true
  }

  return false
}

// Mistral 5 Nano / Flash are reasoning MoE models with effort low|high|max.
// Mistral publishes both plain aliases (mistral-5-flash) and zero-versioned ids
// (mistral-5-0-flash).
export function isMistral5Model(model?: Model): boolean {
  if (!model) return false
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^mistral-5(?:[.-]\d+)?-(?:nano|flash)(?:-[\w-]+)?$/i.test(modelId)
}

// Mistral Small models with adjustable reasoning (mistral-small-2603+)
// Note: magistral-* models reason natively and do NOT accept reasoning_effort parameter
export function isMistralReasoningModel(model?: Model): boolean {
  if (!model) return false
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('mistral-small-2603')
}

/**
 * Checks if the model is Grok 4 Fast reasoning version
 * Explicitly excludes non-reasoning variants (models with 'non-reasoning' in their ID)
 *
 * Note: XAI official uses different model IDs for reasoning vs non-reasoning
 * Third-party providers like OpenRouter expose a single ID with reasoning parameters, while first-party providers require separate IDs. Only the OpenRouter variant supports toggling.
 *
 * @param model - The model to check
 * @returns true if the model is a reasoning-enabled Grok 4 Fast model
 */
export function isGrok4FastReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('grok-4-fast') && !modelId.includes('non-reasoning')
}

/**
 * Checks if the model is Grok 4.3
 * Explicitly excludes non-reasoning variants (models with 'non-reasoning' in their ID)
 *
 * grok-4.3 is the first xAI model to natively support reasoning_effort with 4 levels:
 * none, low, medium, high
 */
export function isGrok43Model(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('grok-4.3') && !modelId.includes('non-reasoning')
}

export function isGrok46Model(model?: Model): boolean {
  if (!model) return false
  const matches = (candidate: Model) => /^grok-4[.-]6(?:-|$)/.test(getLowerBaseModelName(candidate.id))
  const { idResult, nameResult } = withModelIdAndNameAsId(model, matches)
  return idResult || nameResult
}

/** Grok 4.6 and later (4.7, 4.8, …) share the same reasoning_effort contract. */
export function isGrok46OrNewerModel(model?: Model): boolean {
  if (!model) return false
  const matches = (candidate: Model) => /^grok-4[.-]([6-9]|\d{2,})(?:-|$)/.test(getLowerBaseModelName(candidate.id))
  const { idResult, nameResult } = withModelIdAndNameAsId(model, matches)
  return idResult || nameResult
}

export function isGrokReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  if (
    isSupportedReasoningEffortGrokModel(model) ||
    (modelId.includes('grok-4') && !modelId.includes('non-reasoning')) ||
    modelId.includes('grok-build')
  ) {
    return true
  }

  return false
}

export function isGeminiReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  if (modelId.startsWith('gemini') && modelId.includes('thinking')) {
    return true
  }

  if (isSupportedThinkingTokenGeminiModel(model)) {
    return true
  }

  return false
}

// Gemini 支持思考模式的模型正则
export const GEMINI_THINKING_MODEL_REGEX =
  /gemini-(?:2\.5.*(?:-latest)?|3(?:\.\d+)?-(?:flash|pro)(?:-preview)?|4(?:\.\d+)?-(?:argon|carbon|hydrogen|neon)(?:-[\w-]+)*|helium|flash-latest|pro-latest|flash-lite-latest)(?:-[\w-]+)*$/i

export const isHostedGemma4ThinkingModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id, '/')
  return model.provider?.toLowerCase() === 'gemini' && modelId.startsWith('gemma-4-')
}

export const isSupportedThinkingTokenGeminiModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  if (isHostedGemma4ThinkingModel(model)) {
    return true
  }
  if (isGemini31FlashImageModel(model)) {
    return true
  }

  if (GEMINI_THINKING_MODEL_REGEX.test(modelId)) {
    // ref: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-pro-image
    if (modelId.includes('gemini-3-pro-image')) {
      return true
    }
    if (modelId.includes('image') || modelId.includes('tts')) {
      return false
    }
    return true
  } else {
    return false
  }
}

/** 是否为Qwen推理模型 */
export function isQwenReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id, '/')

  if (modelId.startsWith('qwen3')) {
    if (modelId.includes('thinking')) {
      return true
    }
  }

  if (isSupportedThinkingTokenQwenModel(model)) {
    return true
  }

  if (modelId.includes('qwq') || modelId.includes('qvq')) {
    return true
  }

  return false
}

/** Whether it is a Qwen3 or Qwen3.5 reasoning model that supports thinking control */
export function isSupportedThinkingTokenQwenModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id, '/')

  if (isCurrentCatalogFixedReasoningModel(model) && /^qwen3[.-]8-/.test(modelId)) {
    return false
  }

  // Filter specific qwen3 variants
  if (
    ['coder', 'asr', 'tts', 'reranker', 'embedding', 'instruct', 'thinking'].some((field) => modelId.includes(field))
  ) {
    return false
  }

  // Qwen4-Max, Qwen4-35B-A3B, and Qwen 3.5~3.9 series models support thinking control
  if (
    /^qwen4(?:[.-]\d+)?-max(?:-|$)/.test(modelId) ||
    /^qwen4-35b-a3b(?:[-:]|$)/.test(modelId) ||
    /^qwen3\.[5-9]/.test(modelId)
  ) {
    return true
  }

  // dashscope variants, including max, plus, flash
  // instruct/thinking variant already filtered
  // https://help.aliyun.com/zh/model-studio/deep-thinking
  // https://bailian.console.aliyun.com/cn-beijing/?spm=5176.29619931.J_AHgvE-XDhTWrtotIBlDQQ.13.74cd521cKLGUN4&tab=doc#/doc/?type=model&url=2840914
  // Known limitations:
  //    In the global deployment environment, qwen-max still points to the non-reasoning snapshot from 2025-09-23,
  //    whereas in mainland China, qwen-max has been updated to the latest 2026-01-23 snapshot, which supports reasoning control. - 2026-03-05
  const MAX_REGEX = /^(?:qwen3-max(?!-2025-09-23)|qwen-max-latest)(?:-|$)/i
  const PLUS_REGEX = /^qwen(?:3\.[5-9])?-plus(?:-|$)/i
  const FLASH_REGEX = /^qwen(?:3\.[5-9])?-flash(?:-|$)/i
  const TURBO_REGEX = /^qwen(?:3\.[5-9])?-turbo(?:-|$)/i
  // open-weight qwen3 models with numeric size (e.g. qwen3-8b, qwen3-72b)
  const QWEN3_OPEN_REGEX = /^qwen3-\d/i

  return (
    MAX_REGEX.test(modelId) ||
    PLUS_REGEX.test(modelId) ||
    FLASH_REGEX.test(modelId) ||
    TURBO_REGEX.test(modelId) ||
    QWEN3_OPEN_REGEX.test(modelId)
  )
}

export function isQwen38EffortModel(model?: Model): boolean {
  if (!model) return false
  const type = getCurrentCatalogThinkingType(model)
  return (
    type === 'qwen3_8_large' || type === 'qwen3_8_hybrid' || type === 'qwen3_8_flash' || type === 'qwen3_8_max_preview'
  )
}

export function isQwen4EffortModel(model?: Model): boolean {
  if (!model) return false
  return getCurrentCatalogThinkingType(model) === 'qwen4'
}

/** 是否为不支持思考控制的Qwen推理模型 */
export function isQwenAlwaysThinkModel(model?: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  // 包括 qwen3 开头的 thinking 模型和 qwen3-vl 的 thinking 模型
  return (
    (modelId.startsWith('qwen3') && modelId.includes('thinking')) ||
    (modelId.includes('qwen3-vl') && modelId.includes('thinking'))
  )
}

// Doubao 支持思考模式的模型正则
export const DOUBAO_THINKING_MODEL_REGEX =
  /doubao-(?:1[.-]5-thinking-vision-pro|1[.-]5-thinking-pro-m|seed-1[.-][68](?:-flash)?(?!-(?:thinking)(?:-|$))|seed-code(?:-preview)?(?:-\d+)?|seed-2[.-]0(?:-[\w-]+)?|seed-2[.-]1(?:-[\w-]+)?|seed-evolving)(?:-[\w-]+)*/i

// 支持 auto 的 Doubao 模型 doubao-seed-1.6-xxx doubao-seed-1-6-xxx  doubao-1-5-thinking-pro-m-xxx
// Auto thinking is no longer supported after version 251015, see https://console.volcengine.com/ark/region:ark+cn-beijing/model/detail?Id=doubao-seed-1-6
export const DOUBAO_THINKING_AUTO_MODEL_REGEX =
  /doubao-(1-5-thinking-pro-m|seed-1[.-]6)(?!-(?:flash|thinking)(?:-|$))(?:-lite)?(?!-251015)(?:-\d+)?$/i

export function isDoubaoThinkingAutoModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return DOUBAO_THINKING_AUTO_MODEL_REGEX.test(modelId) || DOUBAO_THINKING_AUTO_MODEL_REGEX.test(model.name)
}

export function isDoubaoSeedAfter251015(model: Model): boolean {
  const pattern = /doubao-seed-1-6-(?:lite-)?251015|doubao-seed-2[.-]0|doubao-seed-2[.-]1|doubao-seed-evolving/i
  return pattern.test(model.id) || pattern.test(model.name)
}

export function isDoubaoSeed18Model(model: Model): boolean {
  const pattern = /doubao-seed-1[.-]8(?:-[\w-]+)?/i
  return pattern.test(model.id) || pattern.test(model.name)
}

export function isSupportedThinkingTokenDoubaoModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id, '/')

  return DOUBAO_THINKING_MODEL_REGEX.test(modelId) || DOUBAO_THINKING_MODEL_REGEX.test(model.name)
}

export function isClaude45ReasoningModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id, '/')
  const regex = /claude-(sonnet|opus|haiku)-4(-|.)5(?:-[\w-]+)?$/i
  return regex.test(modelId)
}

export function isClaude4SeriesModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id, '/')
  // Supports various formats including:
  // - Direct API: claude-sonnet-4, claude-opus-4-20250514
  // - GCP Vertex AI: claude-sonnet-4@20250514
  // - AWS Bedrock: anthropic.claude-sonnet-4-20250514-v1:0
  const regex = /claude-(sonnet|opus|haiku)-4(?:[.-]\d+)?(?:[@\-:][\w\-:]+)?$/i
  return regex.test(modelId)
}

export function isClaudeReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return (
    modelId.includes('claude-3-7-sonnet') ||
    modelId.includes('claude-3.7-sonnet') ||
    modelId.includes('claude-sonnet-4') ||
    modelId.includes('claude-opus-4') ||
    modelId.includes('claude-haiku-4') ||
    modelId.includes('claude-fable') ||
    // Claude 5+ families (opus / sonnet / haiku) — adaptive or extended thinking
    /claude-(?:sonnet|opus|haiku)-[5-9]/.test(modelId) ||
    isSupportAdaptiveThinkingClaudeModel(model)
  )
}

export const isSupportedThinkingTokenClaudeModel = isClaudeReasoningModel

/**
 * Tencent Hy4 generation: `hy4`, `hy4-preview`, `hy3` (TokenHub IDs;
 * OpenRouter `tencent/hy4` strips to `hy4`). thinking.type enabled|disabled.
 */
export const isHy4Model = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^hy[34](?:-[\w-]+)?$/i.test(modelId)
}

export const isSupportedThinkingTokenHunyuanModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  // hunyuan-a13b (thinking toggle) and the Hy4 generation (`hy4`, `hy4-preview`, `hy3`)
  return modelId.includes('hunyuan-a13b') || isHy4Model(model)
}

export const isHunyuanReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')

  return isSupportedThinkingTokenHunyuanModel(model) || modelId.includes('hunyuan-t1')
}

export const isPerplexityReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id, '/')
  return (
    isSupportedReasoningEffortPerplexityModel(model) ||
    (modelId.includes('reasoning') && !modelId.includes('non-reasoning'))
  )
}

export const isSupportedReasoningEffortPerplexityModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  return modelId.includes('sonar-deep-research')
}

/**
 * Checks whether a Zhipu model supports thinking token control.
 *
 * Matches model IDs containing:
 * - `glm5` or `glm-5` (GLM-5 series)
 * - `glm-4.5`, `glm-4.6`, `glm-4.7` (GLM-4.x advanced series)
 *
 * Note: GLM-Z1 reasoning models are NOT included here — they are covered
 * by {@link isZhipuReasoningModel} instead.
 */
export const isSupportedThinkingTokenZhipuModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  return /glm-?5|glm-4\.[567]/.test(modelId)
}

export const isGLM53Model = (model: Model): boolean => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => {
    const modelId = getLowerBaseModelName(candidate.id, '/')
    return /^glm-5[.-]3(?:-|$)/i.test(modelId)
  })
  return idResult || nameResult
}

export const isGLM52Model = (model: Model): boolean => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => {
    const modelId = getLowerBaseModelName(candidate.id, '/')
    return /^glm-5[.-]2(?:[-:]|$)/i.test(modelId)
  })
  return idResult || nameResult
}

export const isSupportedThinkingTokenMiMoModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  // Chat Completions: thinking.type enabled|disabled (default enabled).
  // Responses API: reasoning.effort none|low|medium|high (non-none === enabled).
  // UI ladder stays on/off (`auto` / `none`) until Xiaomi exposes real effort tiers.
  return (
    [
      'mimo-v2-flash',
      'mimo-v2-pro',
      'mimo-v2-omni',
      'mimo-v2.5',
      'mimo-v2.5-pro',
      'mimo-v2.6',
      'mimo-v2.6-pro',
      'mimo-v2.6-flash',
      'mimo-v2.6-pro-ultraspeed'
    ].includes(modelId) || /^mimo-v2\.6(?:-[\w-]+)?$/.test(modelId)
  )
}

/**
 * Detects whether a Kimi model supports thinking control
 *
 * This function identifies Kimi models that support thinking token control.
 * Currently only supports Kimi K2.5 / K2.6 and their variants.
 *
 * @param model - The model object to check
 * @returns true if the model supports thinking control, false otherwise
 */
const _isSupportedThinkingTokenKimiModel = (model: Model): boolean => {
  return isKimi25OrNewerModel(model)
}

export const isSupportedThinkingTokenKimiModel = (model: Model): boolean => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, _isSupportedThinkingTokenKimiModel)
  return idResult || nameResult
}

/**
 * Detects whether the model is the Kimi K2.7 Code variant.
 *
 * Per Moonshot's official docs, `kimi-k2.7-code` is an "always-think" model:
 *   - Only accepts `{ type: 'enabled' }` for the `thinking` parameter
 *   - Rejects `{ type: 'disabled' }` and any other value with an API error
 *   - Does not accept `budget_tokens` (the default `{"type": "enabled"}` shape only)
 *
 * Use this helper to short-circuit thinking-control branches that would otherwise
 * emit unsupported parameters for this model. Mirrors the `isMiniMaxM3Model` /
 * `isQwenAlwaysThinkModel` pattern (always-think variants get their own predicate
 * rather than ad-hoc string checks at every call site).
 */
const _isKimiK27CodeModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  // Anchored: matches `kimi-k2.7-code` with optional trailing `-<segment>`.
  // Avoids accidentally matching future variants like `kimi-k2.7-coder` or
  // model ids that embed `k2.7-code` as a substring (e.g. `k2.7-coder-preview`).
  return /^kimi-k2\.7-code(?:-[\w-]+)?$/i.test(modelId)
}

export const isKimiK27CodeModel = (model?: Model): boolean => {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, _isKimiK27CodeModel)
  return idResult || nameResult
}

export const isKimiK3Model = (model?: Model): boolean => {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => {
    const modelId = getLowerBaseModelName(candidate.id, '/')
    return /^kimi-k3(?:[-:]|$)/i.test(modelId)
  })
  return idResult || nameResult
}

/**
 * Kimi K3.1 Pro (`kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`).
 * Thinking is always on; `reasoning_effort` accepts low|high|max only.
 */
export const isKimiK31Model = (model?: Model): boolean => {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => {
    const modelId = getLowerBaseModelName(candidate.id, '/')
    return /^kimi-k3\.1(?:-[\w-]+)?$/i.test(modelId)
  })
  return idResult || nameResult
}

export const isKimiK3FastModel = (model?: Model): boolean => {
  if (!model) return false
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (candidate) => {
    const modelId = getLowerBaseModelName(candidate.id, '/')
    return /^kimi-k3-fast(?:[-:]|$)/i.test(modelId)
  })
  return idResult || nameResult
}

export const isSupportedThinkingTokenLongCatModel = (model?: Model): boolean => {
  if (!model) return false
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^longcat-2\.0(?:-[\w-]+)?$/i.test(modelId)
}

/**
 * Matches DeepSeek V4+ models (e.g., deepseek-v4-flash, deepseek-v4-pro, deepseek-v5-xxx)
 * and the floating official alias `deepseek-flash` (currently routes to V4.1-Flash).
 * V4+ models default to thinking enabled and support reasoning_effort: "low" | "high" | "max".
 */
export const isDeepSeekV4PlusModel = (model: Model) => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (model) => {
    // Ignore routed provider suffix chains like :deepseek or :deepseek:together.
    const modelId = getLowerBaseModelName(model.id).split(':', 1)[0]
    // Official floating alias for the latest Flash SKU (currently V4.1-Flash).
    // Accepts bare `deepseek-flash` and provider-prefixed forms like `deepseek/deepseek-flash`.
    const flashAlias = modelId.includes('/') ? modelId.split('/').pop()! : modelId
    if (flashAlias === 'deepseek-flash' || flashAlias.startsWith('deepseek-flash-')) {
      return true
    }
    // Match deepseek-v{N} where N >= 4, with any optional suffix
    return /(\w+-)?deepseek-v([4-9]|\d{2,})([.-]\w+)*$/.test(modelId)
  })
  return idResult || nameResult
}

export const isDeepSeekHybridInferenceModel = (model: Model) => {
  const { idResult, nameResult } = withModelIdAndNameAsId(model, (model) => {
    const modelId = getLowerBaseModelName(model.id)
    // openrouter: deepseek/deepseek-chat-v3.1 不知道会不会有其他provider仿照ds官方分出一个同id的作为非思考模式的模型，这里有风险
    // 这里假定所有deepseek-chat都是deepseek-v3.2
    // Matches: "deepseek-v3" followed by ".digit" or "-digit".
    // Optionally, this can be followed by ".alphanumeric_sequence" or "-alphanumeric_sequence"
    // until the end of the string.
    // Examples: deepseek-v3.1, deepseek-v3-1, deepseek-v3.1.2, deepseek-v3.1-alpha
    // Does NOT match: deepseek-v3.123 (missing separator after '1'), deepseek-v3.x (x isn't a digit)
    // TODO: move to utils and add test cases
    return (
      /(\w+-)?deepseek-v3(?:\.\d|-\d)(?:(\.|-)(?!speciale$)\w+)?$/.test(modelId) ||
      modelId.includes('deepseek-chat-v3.1') ||
      modelId.includes('deepseek-chat')
    )
  })
  return idResult || nameResult || isDeepSeekV4PlusModel(model)
}

export const isLingReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return ['ring-1t', 'ring-mini', 'ring-flash'].some((id) => modelId.includes(id))
}

export const isSupportedThinkingTokenDeepSeekModel = isDeepSeekHybridInferenceModel

export const isZhipuReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return isSupportedThinkingTokenZhipuModel(model) || modelId.includes('glm-z1')
}

export const isMiMoReasoningModel = isSupportedThinkingTokenMiMoModel

export const isStepReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return modelId.includes('step-3') || modelId.includes('step-5') || modelId.includes('step-r1-v-mini')
}

export const isMiniMaxReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return (
    ['minimax-m1', 'minimax-m2', 'minimax-m2.1', 'minimax-m2.5', 'minimax-m2.7', 'minimax-m3', 'minimax-m4'] as const
  ).some((id) => modelId.includes(id))
}

// MiniMax-M3 only accepts thinking.type 'adaptive' | 'disabled' on the OpenAI-compatible
// endpoint, unlike M1/M2.x which use 'enabled'.
export const isMiniMaxM3Model = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^minimax-m3(?:\.\d+)?(?:-[\w-]+)?$/i.test(modelId)
}

export const isMiniMaxM4Model = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /^minimax-m4(?:\.\d+)?(?:-[\w-]+)?$/i.test(modelId)
}

export const isErgoReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')
  return /(?:^|[./-])ergo-?\d+(?:\.\d+)*(?:-|$)/i.test(modelId)
}

export const isBaichuanReasoningModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id, '/')

  // Baichuan-M2 和 Baichuan-M3 是推理模型
  return modelId === 'baichuan-m2' || modelId === 'baichuan-m3'
}

/**
 * Check if the model is a Kimi reasoning model
 *
 * This function identifies Moonshot AI's Kimi series reasoning models.
 * Currently should only support:
 * - Kimi K2 Thinking and its variants (including -turbo suffix)
 * - Kimi K2.5+ (K2.5, K2.6, ...) and K3+ (K3, K3.x, K4, ...)
 *
 * @param model - The model object to check, can be undefined
 * @returns true if it's a Kimi reasoning model, false otherwise
 */
const _isKimiReasoningModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id, '/')
  // Match kimi-k2-thinking, kimi-k2-thinking-turbo, or kimi-k2.5+ / kimi-k3+
  return /^kimi-k2-thinking(?:-turbo)?$|^kimi-k(?:2\.[5-9]\d*|[3-9]\d*)(?:[.-]\w+)*$/.test(modelId)
}

export function isKimiReasoningModel(model?: Model): boolean {
  if (!model) {
    return false
  }
  const { idResult, nameResult } = withModelIdAndNameAsId(model, _isKimiReasoningModel)
  return idResult || nameResult
}

export function isReasoningModel(model?: Model): boolean {
  if (!model || isEmbeddingModel(model) || isRerankModel(model) || isTextToImageModel(model)) {
    return false
  }

  if (isUserSelectedModelType(model, 'reasoning') !== undefined) {
    return isUserSelectedModelType(model, 'reasoning')!
  }

  if (model.providerCapabilities?.includes('reasoning')) {
    return true
  }

  const modelId = getLowerBaseModelName(model.id)

  if (model.provider === 'doubao' || modelId.includes('doubao')) {
    return (
      REASONING_REGEX.test(modelId) ||
      REASONING_REGEX.test(model.name) ||
      isSupportedThinkingTokenDoubaoModel(model) ||
      isDeepSeekHybridInferenceModel(model) ||
      false
    )
  }

  if (
    isClaudeReasoningModel(model) ||
    isOpenAIReasoningModel(model) ||
    isGeminiReasoningModel(model) ||
    isQwenReasoningModel(model) ||
    isGrokReasoningModel(model) ||
    isHunyuanReasoningModel(model) ||
    isPerplexityReasoningModel(model) ||
    isZhipuReasoningModel(model) ||
    isStepReasoningModel(model) ||
    isErgoReasoningModel(model) ||
    isDeepSeekHybridInferenceModel(model) ||
    isLingReasoningModel(model) ||
    isMiniMaxReasoningModel(model) ||
    isMiMoReasoningModel(model) ||
    isBaichuanReasoningModel(model) ||
    isKimiReasoningModel(model) ||
    isSupportedThinkingTokenLongCatModel(model) ||
    isProviderRegistryReasoningFamily(model) ||
    isCurrentCatalogFixedReasoningModel(model) ||
    modelId.includes('magistral') ||
    isMistral5Model(model) ||
    modelId.includes('mistral-small-2603') ||
    modelId.includes('pangu-pro-moe') ||
    modelId.includes('seed-oss') ||
    modelId.includes('deepseek-v3.2-speciale') ||
    modelId.includes('gemma-4') ||
    modelId.includes('gemma4')
  ) {
    return true
  }

  return REASONING_REGEX.test(modelId) || false
}

const THINKING_TOKEN_MAP: Record<string, { min: number; max: number }> = {
  // Gemini models
  'gemini-2\\.5-flash-lite.*$': { min: 512, max: 24576 },
  'gemini-.*-flash.*$': { min: 0, max: 24576 },
  'gemini-.*-pro.*$': { min: 128, max: 32768 },

  // Qwen models
  // qwen-plus-x 系列自 qwen-plus-2025-07-28 后模型最长思维链变为 81_920, qwen-plus 模型于 2025.9.16 同步变更
  'qwen3-235b-a22b-thinking-2507$': { min: 0, max: 81_920 },
  'qwen3-30b-a3b-thinking-2507$': { min: 0, max: 81_920 },
  'qwen3-vl-235b-a22b-thinking$': { min: 0, max: 81_920 },
  'qwen3-vl-30b-a3b-thinking$': { min: 0, max: 81_920 },
  'qwen-plus-2025-07-14$': { min: 0, max: 38_912 },
  'qwen-plus-2025-04-28$': { min: 0, max: 38_912 },
  'qwen3-1\\.7b$': { min: 0, max: 30_720 },
  'qwen3-0\\.6b$': { min: 0, max: 30_720 },
  'qwen-plus.*$': { min: 0, max: 81_920 },
  'qwen-turbo.*$': { min: 0, max: 38_912 },
  'qwen-flash.*$': { min: 0, max: 81_920 },
  // qwen3-max series (reasoning models, equivalent to qwen-plus for thinking budget)
  'qwen3-max(-.*)?$': { min: 0, max: 81_920 },
  // Qwen3.5+ series (max thinking budget: 81920)
  '^qwen3\\.[5-9]': { min: 0, max: 81_920 },
  'qwen3-(?!max).*$': { min: 1024, max: 38_912 },

  // Claude models (supports AWS Bedrock 'anthropic.' prefix, GCP Vertex AI '@' separator, and '-v1:0' suffix)
  // Opus/Sonnet 5.6 support 128K output tokens. They use adaptive thinking
  // (no budgetTokens sent), but the limit is still consulted for fallback paths.
  '(?:anthropic\\.)?claude-(?:sonnet|opus)-5[.-]6(?:[@\\-:][\\w\\-:]+)?$': { min: 1024, max: 128_000 },
  // Opus 4.7+ supports 128K output tokens. Uses adaptive thinking (no budgetTokens sent),
  // but the limit entry is still consulted for the Poe / openai-compatible fallback paths.
  '(?:anthropic\\.)?claude-opus-4[.-](?:[7-9]|[1-9]\\d)(?:[@\\-:][\\w\\-:]+)?$': { min: 1024, max: 128_000 },
  // Opus 4.6 supports 128K output tokens
  '(?:anthropic\\.)?claude-opus-4[.-]6(?:[@\\-:][\\w\\-:]+)?$': { min: 1024, max: 128_000 },
  // Sonnet 4.6, and Haiku is assumed to be also 64k
  '(?:anthropic\\.)?claude-(:?sonnet|haiku)-4[.-]6.*(?:-v\\d+:\\d+)?$': { min: 1024, max: 64_000 },
  // 4.5 series
  '(?:anthropic\\.)?claude-(:?haiku|sonnet|opus)-4[.-]5.*(?:-v\\d+:\\d+)?$': { min: 1024, max: 64_000 },
  // Opus 4.1
  '(?:anthropic\\.)?claude-opus-4[.-]1.*(?:-v\\d+:\\d+)?$': { min: 1024, max: 32_000 },
  // 4.0 series
  '(?:anthropic\\.)?claude-sonnet-4(?:[.-]0)?(?:[@-](?:\\d{4,}|[a-z][\\w-]*))?(?:-v\\d+:\\d+)?$': {
    min: 1024,
    max: 64_000
  },
  '(?:anthropic\\.)?claude-opus-4(?:[.-]0)?(?:[@-](?:\\d{4,}|[a-z][\\w-]*))?(?:-v\\d+:\\d+)?$': {
    min: 1024,
    max: 32_000
  },
  // 3.7
  '(?:anthropic\\.)?claude-3[.-]7.*sonnet.*(?:-v\\d+:\\d+)?$': { min: 1024, max: 64_000 },

  // Baichuan models
  'baichuan-m2$': { min: 0, max: 30_000 },
  'baichuan-m3$': { min: 0, max: 30_000 },

  // Gemma 4 models (GenAI: gemma-4-*, Ollama: gemma4:*)
  'gemma-?4[:-]?e[24]b': { min: 1024, max: 8192 },
  'gemma-?4[:-]?26b': { min: 1024, max: 30720 },
  'gemma-?4[:-]?31b': { min: 1024, max: 30720 }
}

export const findTokenLimit = (modelId: string): { min: number; max: number } | undefined => {
  for (const [pattern, limits] of Object.entries(THINKING_TOKEN_MAP)) {
    if (new RegExp(pattern, 'i').test(modelId)) {
      return limits
    }
  }
  return undefined
}

/**
 * Determines if a model is a fixed reasoning model.
 *
 * A model is considered a fixed reasoning model if it meets all of the following criteria:
 * - It is a reasoning model
 * - It does NOT support thinking tokens
 * - It does NOT support reasoning effort
 *
 * @param model - The model to check
 * @returns `true` if the model is a fixed reasoning model, `false` otherwise
 */
export const isFixedReasoningModel = (model: Model) =>
  isReasoningModel(model) && !isSupportedThinkingTokenModel(model) && !isSupportedReasoningEffortModel(model)

// https://platform.minimaxi.com/docs/guides/text-m2-function-call#openai-sdk
// https://docs.z.ai/guides/capabilities/thinking-mode
// https://platform.moonshot.cn/docs/guide/use-kimi-k2-thinking-model#%E5%A4%9A%E6%AD%A5%E5%B7%A5%E5%85%B7%E8%B0%83%E7%94%A8
/** @deprecated No longer used. */
const INTERLEAVED_THINKING_MODEL_REGEX =
  /minimax-m2(.(\d+))?(?:-[\w-]+)?|mimo-v2-flash|glm-5(?:.\d+)?(?:-[\w-]+)?|glm-4.(\d+)(?:-[\w-]+)?|kimi-k2-thinking?|kimi-k2\.[56](?:-[\w-]+)?$/i

/**
 * Determines whether the given model supports interleaved thinking.
 *
 * @deprecated No longer used.
 * @param model - The model object to check.
 * @returns `true` if the model's ID matches the interleaved thinking model pattern; otherwise, `false`.
 */
export const isInterleavedThinkingModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return INTERLEAVED_THINKING_MODEL_REGEX.test(modelId)
}
