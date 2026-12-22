import type { BedrockProviderOptions } from '@ai-sdk/amazon-bedrock'
import type { AnthropicProviderOptions } from '@ai-sdk/anthropic'
import type { GoogleLanguageModelOptions as GoogleGenerativeAIProviderOptions } from '@ai-sdk/google'
import type { OpenAIResponsesProviderOptions } from '@ai-sdk/openai'
import type { XaiResponsesProviderOptions } from '@ai-sdk/xai'
import type OpenAI from '@cherrystudio/openai'
import { loggerService } from '@logger'
import { DEFAULT_MAX_TOKENS } from '@renderer/config/constant'
import {
  findTokenLimit,
  GEMINI_FLASH_MODEL_REGEX,
  getCurrentCatalogThinkingType,
  getModelSupportedReasoningEffortOptions,
  isClaude46SeriesModel,
  isClaudeAdaptiveThinkingByDefaultModel,
  isClaudeAlwaysOnAdaptiveThinkingModel,
  isClaudeBetweenToolsThinkingModel,
  isDeepSeekHybridInferenceModel,
  isDeepSeekV4PlusModel,
  isDoubaoSeed18Model,
  isDoubaoSeedAfter251015,
  isDoubaoThinkingAutoModel,
  isErgoReasoningModel,
  isGemini3ThinkingTokenModel,
  isGemini4Model,
  isGemini4XHighModel,
  isGeminiHeliumModel,
  isGLM52Model,
  isGLM53Model,
  isGrok4FastReasoningModel,
  isGrok46OrNewerModel,
  isHostedGemma4ThinkingModel,
  isHy4Model,
  isKimiK3FastModel,
  isKimiK3Model,
  isKimiK27CodeModel,
  isKimiK31Model,
  isMiniMaxM3Model,
  isMiniMaxM4Model,
  isMiniMaxReasoningModel,
  isMistral5Model,
  isOpenAIDeepResearchModel,
  isOpenAIModel,
  isOpenAIOpenWeightModel,
  isOpenAIReasoningModel,
  isQwen4EffortModel,
  isQwen35to39Model,
  isQwen38EffortModel,
  isQwenAlwaysThinkModel,
  isQwenReasoningModel,
  isReasoningModel,
  isSupportAdaptiveThinkingClaudeModel,
  isSupportedReasoningEffortGrokModel,
  isSupportedReasoningEffortModel,
  isSupportedReasoningEffortOpenAIModel,
  isSupportedThinkingTokenClaudeModel,
  isSupportedThinkingTokenDoubaoModel,
  isSupportedThinkingTokenGeminiModel,
  isSupportedThinkingTokenHunyuanModel,
  isSupportedThinkingTokenKimiModel,
  isSupportedThinkingTokenLongCatModel,
  isSupportedThinkingTokenMiMoModel,
  isSupportedThinkingTokenModel,
  isSupportedThinkingTokenQwenModel,
  isSupportedThinkingTokenZhipuModel,
  isSupportNoneReasoningEffortModel,
  isSupportOpenAIReasoningModeModel
} from '@renderer/config/models'
import { getStoreSetting } from '@renderer/hooks/useSettings'
import { getAssistantSettings, getProviderByModel } from '@renderer/services/AssistantService'
import type { Assistant, Model, Provider, ReasoningEffortOption } from '@renderer/types'
import { EFFORT_RATIO, isSystemProvider, SystemProviderIds } from '@renderer/types'
import type { OpenAIReasoningEffort, OpenAIReasoningSummary } from '@renderer/types/aiCoreTypes'
import { getLowerBaseModelName } from '@renderer/utils'
import { isSupportEnableThinkingProvider } from '@renderer/utils/provider'
import { toInteger } from 'lodash'
import type { OllamaProviderOptions } from 'ollama-ai-provider-v2'

import { resolveGoogleIncludeThoughts } from '../reasoning/googleIncludeThoughts'
import { resolveReasoningDialectExtractors } from '../reasoning/resolveStreamPolicy'

const logger = loggerService.withContext('reasoning')

function isVercelAIGatewayOpenAICompatibleProvider(provider: Provider): boolean {
  return (
    provider.type === 'openai' &&
    /^(?:https?:\/\/)?(?:ai-gateway\.vercel\.sh|gateway\.vercel\.com)(?:\/|$)/.test(provider.apiHost)
  )
}

function normalizeQwen4ReasoningEffort(reasoningEffort: ReasoningEffortOption): 'low' | 'high' | 'xhigh' | undefined {
  const effortMap = {
    minimal: 'low',
    low: 'low',
    medium: 'high',
    high: 'high',
    xhigh: 'xhigh',
    max: 'xhigh'
  } as const
  return effortMap[reasoningEffort as keyof typeof effortMap]
}

// Mistral 5 documents low/high/max as its native efforts. Compatibility aliases
// minimal/medium map upward, while xhigh maps to max.
function normalizeMistral5ReasoningEffort(reasoningEffort: ReasoningEffortOption): 'low' | 'high' | 'max' | undefined {
  const effortMap = {
    minimal: 'low',
    low: 'low',
    medium: 'high',
    high: 'high',
    xhigh: 'max',
    max: 'max'
  } as const
  return effortMap[reasoningEffort as keyof typeof effortMap]
}

// DeepSeek documents low/high/max as its native efforts. Compatibility aliases
// minimal/medium map upward as below, while xhigh maps to high rather than max.
function normalizeDeepSeekV4ReasoningEffort(
  reasoningEffort: ReasoningEffortOption
): 'low' | 'high' | 'max' | undefined {
  const effortMap = {
    minimal: 'low',
    low: 'low',
    medium: 'high',
    high: 'high',
    xhigh: 'high',
    max: 'max'
  } as const
  return effortMap[reasoningEffort as keyof typeof effortMap]
}

function getEffortRatio(reasoningEffort: string | undefined): number {
  return reasoningEffort && reasoningEffort in EFFORT_RATIO
    ? EFFORT_RATIO[reasoningEffort as ReasoningEffortOption]
    : EFFORT_RATIO.high
}

type ReasoningEffortOptionalParams = {
  thinking?: {
    type: 'disabled' | 'enabled' | 'auto' | 'adaptive' | 'between_tools'
    budget_tokens?: number
    display?: 'summarized'
  }
  // Anthropic adaptive-thinking effort control, mirrored onto OpenAI-compatible
  // endpoints for pass-through gateways (same wire shape as the Messages API).
  output_config?: { effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' }
  reasoning?: { max_tokens?: number; exclude?: boolean; effort?: string; enabled?: boolean } | OpenAI.Reasoning
  reasoningEffort?: OpenAIReasoningEffort
  // WARN: This field will be overwrite to undefined by aisdk if the provider is openai-compatible. Use reasoningEffort instead.
  reasoning_effort?: OpenAIReasoningEffort
  enable_thinking?: boolean
  thinking_budget?: number
  incremental_output?: boolean
  enable_reasoning?: boolean
  // nvidia, etc.
  chat_template_kwargs?: {
    thinking?: boolean
    enable_thinking?: boolean
    thinking_budget?: number
  }
  extra_body?: {
    google?: {
      thinking_config: {
        thinking_budget?: number
        thinking_level?: string
        include_thoughts?: boolean
      }
    }
    thinking?: {
      type: 'enabled' | 'disabled'
    }
    thinking_budget?: number
    reasoning_effort?: OpenAIReasoningEffort
  }
  disable_reasoning?: boolean
  // Add any other potential reasoning-related keys here if they exist
}

// The function is only for generic provider. May extract some logics to independent provider
export function getReasoningEffort(assistant: Assistant, model: Model): ReasoningEffortOptionalParams {
  const provider = getProviderByModel(model)
  const modelId = getLowerBaseModelName(model.id)
  if (provider.id === 'groq') {
    return {}
  }

  if (!isReasoningModel(model)) {
    return {}
  }

  // MiniMax models need explicit thinking control. M3/M4 use adaptive thinking;
  // M1/M2.x use 'enabled'. M4 additionally accepts reasoning_effort and cannot be disabled.
  if (isMiniMaxReasoningModel(model)) {
    const reasoningEffort = assistant?.settings?.reasoning_effort
    if (reasoningEffort === 'none') {
      return isMiniMaxM4Model(model) ? {} : { thinking: { type: 'disabled' } }
    }
    if (isMiniMaxM4Model(model)) {
      const effort = ['low', 'medium', 'high', 'xhigh', 'max'].includes(reasoningEffort ?? '')
        ? (reasoningEffort as OpenAIReasoningEffort)
        : undefined
      return effort ? { thinking: { type: 'adaptive' }, reasoningEffort: effort } : { thinking: { type: 'adaptive' } }
    }
    if (isMiniMaxM3Model(model)) {
      return { thinking: { type: 'adaptive' } }
    }
    return { thinking: { type: 'enabled' } }
  }

  if (isOpenAIDeepResearchModel(model)) {
    return {
      reasoning_effort: 'medium'
    }
  }
  const reasoningEffort = assistant?.settings?.reasoning_effort

  // Step 5 and non-Bedrock Ergo hosts use OpenAI-style reasoning_effort.
  // Their always-on reasoning cannot be disabled; unsupported legacy values are omitted.
  const catalogThinkingType = getCurrentCatalogThinkingType(model)
  if (catalogThinkingType === 'step5' || catalogThinkingType === 'step5_preview' || isErgoReasoningModel(model)) {
    if (!reasoningEffort || reasoningEffort === 'default') return {}
    const effortOptions = getModelSupportedReasoningEffortOptions(model)
    return effortOptions?.includes(reasoningEffort) && reasoningEffort !== 'none' ? { reasoningEffort } : {}
  }

  // reasoningEffort is not set, no extra reasoning setting
  // Generally, for every model which supports reasoning control, the reasoning effort won't be undefined.
  // It's for some reasoning models that don't support reasoning control, such as deepseek reasoner.
  if (!reasoningEffort || reasoningEffort === 'default') {
    // Claude 5+ families already think by default when the field is omitted,
    // but the API hides reasoning text unless summarized display is requested.
    if (isSupportedThinkingTokenClaudeModel(model) && isClaudeAdaptiveThinkingByDefaultModel(model)) {
      return { thinking: { type: 'adaptive', display: 'summarized' } }
    }
    return {}
  }

  // GLM-5.3 always reasons and rejects the legacy none/auto selections.
  if ((isGLM52Model(model) || isGLM53Model(model)) && reasoningEffort === 'auto') {
    return {}
  }
  if (isGLM53Model(model) && reasoningEffort === 'none') {
    return {}
  }

  if (isSupportedThinkingTokenLongCatModel(model)) {
    // LongCat API accepts `{ thinking: { type: 'enabled' } }` without requiring `budget_tokens`
    return { thinking: { type: reasoningEffort === 'none' ? 'disabled' : 'enabled' } }
  }

  // Tencent Hy4 / Hy4-preview: official params are `thinking:{type:enabled|disabled}`
  // (effort only `high`). OpenRouter instead normalizes `reasoning.effort`.
  if (isHy4Model(model)) {
    if (model.provider === SystemProviderIds.openrouter || provider.id === SystemProviderIds.openrouter) {
      return { reasoning: { effort: reasoningEffort === 'none' ? 'none' : 'high' } }
    }
    return { thinking: { type: reasoningEffort === 'none' ? 'disabled' : 'enabled' } }
  }

  // Handle 'none' reasoningEffort. It's explicitly off.
  if (reasoningEffort === 'none') {
    if (isKimiK3FastModel(model)) {
      return {}
    }
    if (isKimiK3Model(model) || isKimiK31Model(model)) {
      if (provider.id === SystemProviderIds.openrouter) return {}
      // kimi-k3.1 is always-on like kimi-k3-fast: never emit `reasoning_effort: 'none'`.
      if (isKimiK31Model(model)) return {}
      if (provider.id !== SystemProviderIds.dashscope) return { reasoningEffort: 'none' }
    }
    // Inkling accepts `none` as its lowest effort. OpenRouter normalizes the
    // reasoning object, while OpenAI-compatible endpoints take reasoning_effort.
    if (getCurrentCatalogThinkingType(model) === 'inkling') {
      if (provider.id === SystemProviderIds.openrouter || isVercelAIGatewayOpenAICompatibleProvider(provider)) {
        return { reasoning: { effort: 'none' } }
      }
      return { reasoningEffort: 'none' }
    }
    if (isGLM52Model(model) && provider.id === SystemProviderIds.openrouter) {
      return {}
    }
    if (isQwen4EffortModel(model)) {
      if (provider.id === SystemProviderIds.openrouter || isVercelAIGatewayOpenAICompatibleProvider(provider)) {
        return { reasoning: { effort: 'none' } }
      }
      return { reasoningEffort: 'none' }
    }
    if (isQwen38EffortModel(model)) {
      if (getLowerBaseModelName(model.id).includes('max-preview')) return {}
      if (provider.id === SystemProviderIds.openrouter) return {}
      return { reasoningEffort: 'none' }
    }

    // openrouter: use reasoning
    if (model.provider === SystemProviderIds.openrouter) {
      const supportsNoneEffort =
        isSupportNoneReasoningEffortModel(model) ||
        (isSupportedReasoningEffortModel(model) &&
          getModelSupportedReasoningEffortOptions(model)?.includes('none') === true)
      if (supportsNoneEffort) {
        return { reasoning: { effort: 'none' } }
      }
      return { reasoning: { enabled: false, exclude: true } }
    }

    // nvidia: must use chat_template_kwargs
    // Since limited documentation, it's hard to find what parameters should be set
    // only part of mainstream oss model covered, all verified by nvidia api
    if (model.provider === SystemProviderIds.nvidia) {
      if (isSupportedThinkingTokenQwenModel(model)) {
        return { chat_template_kwargs: { enable_thinking: false } }
      } else if (isDeepSeekHybridInferenceModel(model)) {
        return { chat_template_kwargs: { thinking: false } }
      } else if (isSupportedThinkingTokenKimiModel(model)) {
        // kimi-k2.7-code is always-think: skipping the disable branch keeps the
        // upstream call's default thinking on, which the model requires.
        if (isKimiK27CodeModel(model)) return {}
        return { chat_template_kwargs: { thinking: false } }
      } else if (isSupportedThinkingTokenZhipuModel(model)) {
        return { chat_template_kwargs: { enable_thinking: false } }
      }
    }

    // providers that use enable_thinking
    if (
      (isSupportEnableThinkingProvider(provider) &&
        (isSupportedThinkingTokenQwenModel(model) || isSupportedThinkingTokenHunyuanModel(model))) ||
      (provider.id === SystemProviderIds.dashscope &&
        (isDeepSeekHybridInferenceModel(model) ||
          isSupportedThinkingTokenZhipuModel(model) ||
          // kimi-k2.7-code is always-think: never emit enable_thinking: false for it.
          (isSupportedThinkingTokenKimiModel(model) && !isKimiK27CodeModel(model)))) ||
      // SiliconFlow uses enable_thinking for DeepSeek and Zhipu models, same as positive path
      (provider.id === SystemProviderIds.silicon &&
        (isDeepSeekHybridInferenceModel(model) || isSupportedThinkingTokenZhipuModel(model)))
    ) {
      return { enable_thinking: false }
    }

    // together
    if (provider.id === SystemProviderIds.together) {
      return { reasoning: { enabled: false } }
    }

    // gemini
    if (isSupportedThinkingTokenGeminiModel(model)) {
      if (GEMINI_FLASH_MODEL_REGEX.test(model.id)) {
        return {
          extra_body: {
            google: {
              thinking_config: {
                thinking_budget: 0,
                include_thoughts: resolveGoogleIncludeThoughts(model, reasoningEffort)
              }
            }
          }
        }
      } else {
        logger.warn(`Model ${model.id} cannot disable reasoning. Fallback to empty reasoning param.`)
        return {}
      }
    }

    // use thinking, doubao, zhipu, etc.
    if (
      isSupportedThinkingTokenDoubaoModel(model) ||
      isSupportedThinkingTokenZhipuModel(model) ||
      isSupportedThinkingTokenMiMoModel(model) ||
      // kimi-k2.7-code is always-think: cannot be disabled, so skip the
      // "send {type:'disabled'}" branch. Same rationale as the k2.7-code
      // exclusion in the nvidia / dashscope / anthropic paths below.
      (isSupportedThinkingTokenKimiModel(model) && !isKimiK27CodeModel(model))
    ) {
      if (provider.id === SystemProviderIds.cerebras) {
        return {
          disable_reasoning: true
        }
      }
      return { thinking: { type: 'disabled' } }
    }

    // DeepSeek V4+ defaults to thinking enabled, explicitly disable it
    if (isDeepSeekV4PlusModel(model)) {
      return { thinking: { type: 'disabled' } }
    }

    // DeepSeek V3.x hybrid, default behavior is non-thinking
    if (isDeepSeekHybridInferenceModel(model)) {
      return {}
    }

    // GPT 5.1, GPT 5.2, or newer
    if (isSupportNoneReasoningEffortModel(model)) {
      return {
        reasoningEffort: 'none'
      }
    }

    // Qwen 3.5 without direct enable_thinking
    // https://huggingface.co/Qwen/Qwen3.5-397B-A17B#instruct-or-non-thinking-mode
    if (isQwen35to39Model(model)) {
      return {
        chat_template_kwargs: {
          enable_thinking: false
        }
      }
    }

    // Mistral 5 reasoning is always on; stale `none` settings must omit the
    // parameter rather than sending an invalid effort.
    if (isMistral5Model(model)) {
      return {}
    }

    // Mistral Small models: reasoningEffort 'none'
    if (modelId.includes('mistral-small-2603')) {
      return { reasoningEffort: 'none' }
    }

    // Claude: budget-based models accept `{type:'disabled'}`. Sonnet 5.5 uses
    // `between_tools` as its lowest setting instead; always-on adaptive models
    // (Fable 5+ / Opus 5.5+ / Sonnet 5.6+) reject disabling entirely.
    if (isSupportedThinkingTokenClaudeModel(model)) {
      if (isClaudeAlwaysOnAdaptiveThinkingModel(model)) return {}
      if (isClaudeBetweenToolsThinkingModel(model)) return { thinking: { type: 'between_tools' } }
      return { thinking: { type: 'disabled' } }
    }

    logger.warn(`Model ${model.id} doesn't match any disable reasoning behavior. Fallback to empty reasoning param.`)
    return {}
  }

  // reasoningEffort有效的情况
  // https://creator.poe.com/docs/external-applications/openai-compatible-api#additional-considerations
  // Poe provider - supports custom bot parameters via extra_body
  if (provider.id === SystemProviderIds.poe) {
    if (isOpenAIReasoningModel(model)) {
      return {
        extra_body: {
          reasoning_effort: reasoningEffort === 'auto' ? 'medium' : reasoningEffort
        }
      }
    }

    // Claude models use thinking_budget parameter in extra_body
    if (isSupportedThinkingTokenClaudeModel(model)) {
      const effortRatio = EFFORT_RATIO[reasoningEffort]
      const tokenLimit = findTokenLimit(model.id)
      const maxTokens = assistant.settings?.maxTokens

      if (!tokenLimit) {
        logger.warn(
          `No token limit configuration found for Claude model "${model.id}" on Poe provider. ` +
            `Reasoning effort setting "${reasoningEffort}" will not be applied.`
        )
        return {}
      }

      let budgetTokens = Math.floor((tokenLimit.max - tokenLimit.min) * effortRatio + tokenLimit.min)
      budgetTokens = Math.floor(Math.max(1024, Math.min(budgetTokens, (maxTokens || DEFAULT_MAX_TOKENS) * effortRatio)))

      return {
        extra_body: {
          thinking_budget: budgetTokens
        }
      }
    }

    // Gemini models use thinking_budget parameter in extra_body
    if (isSupportedThinkingTokenGeminiModel(model)) {
      const effortRatio = EFFORT_RATIO[reasoningEffort]
      const tokenLimit = findTokenLimit(model.id)
      let budgetTokens: number | undefined
      if (tokenLimit && reasoningEffort !== 'auto') {
        budgetTokens = Math.floor((tokenLimit.max - tokenLimit.min) * effortRatio + tokenLimit.min)
      } else if (!tokenLimit && reasoningEffort !== 'auto') {
        logger.warn(
          `No token limit configuration found for Gemini model "${model.id}" on Poe provider. ` +
            `Using auto (-1) instead of requested effort "${reasoningEffort}".`
        )
      }
      return {
        extra_body: {
          thinking_budget: budgetTokens ?? -1
        }
      }
    }

    // Poe reasoning model not in known categories (GPT-5, Claude, Gemini)
    logger.warn(
      `Poe provider reasoning model "${model.id}" does not match known categories ` +
        `(GPT-5, Claude, Gemini). Reasoning effort setting "${reasoningEffort}" will not be applied.`
    )
    return {}
  }

  // OpenRouter models
  if (model.provider === SystemProviderIds.openrouter) {
    if (isKimiK3Model(model) || isKimiK31Model(model)) {
      return ['low', 'high', 'max'].includes(reasoningEffort) ? { reasoning: { effort: reasoningEffort } } : {}
    }
    if (isGLM52Model(model)) {
      return ['high', 'xhigh'].includes(reasoningEffort) ? { reasoning: { effort: reasoningEffort } } : {}
    }
    if (isMistral5Model(model)) {
      const effort = normalizeMistral5ReasoningEffort(reasoningEffort)
      return effort ? { reasoning: { effort } } : {}
    }
    if (isDeepSeekV4PlusModel(model) || isGLM53Model(model)) {
      const effortMap = {
        minimal: 'low',
        low: 'low',
        medium: 'high',
        high: 'high',
        xhigh: 'max',
        max: 'max'
      } as const
      const effort = effortMap[reasoningEffort as keyof typeof effortMap]
      return effort ? { reasoning: { effort } } : {}
    }
    if (isQwen4EffortModel(model)) {
      const effort = normalizeQwen4ReasoningEffort(reasoningEffort)
      return effort ? { reasoning: { effort } } : {}
    }

    // Grok 4 Fast doesn't support effort levels, always use enabled: true
    if (isGrok4FastReasoningModel(model)) {
      return {
        reasoning: {
          enabled: true // Ignore effort level, just enable reasoning
        }
      }
    }

    // Other OpenRouter models that support effort levels
    if (isSupportedReasoningEffortModel(model) || isSupportedThinkingTokenModel(model)) {
      return {
        reasoning: {
          effort: reasoningEffort === 'auto' ? 'medium' : reasoningEffort
        }
      }
    }
  }

  const effortRatio = EFFORT_RATIO[reasoningEffort]
  const tokenLimit = findTokenLimit(modelId)
  let budgetTokens: number | undefined
  if (tokenLimit) {
    budgetTokens = Math.floor((tokenLimit.max - tokenLimit.min) * effortRatio + tokenLimit.min)
  }

  // nvidia: must use chat_template_kwargs
  // Since limited documentation, it's hard to find what parameters should be set
  // only part of mainstream oss model covered, all verified by nvidia api
  if (model.provider === SystemProviderIds.nvidia) {
    if (isSupportedThinkingTokenQwenModel(model)) {
      const enableThinkingConfig = isQwenAlwaysThinkModel(model) ? {} : { enable_thinking: true }
      return {
        chat_template_kwargs: {
          ...enableThinkingConfig,
          thinking_budget: budgetTokens
        }
      }
    } else if (isDeepSeekHybridInferenceModel(model)) {
      return { chat_template_kwargs: { thinking: true } }
    } else if (isSupportedThinkingTokenKimiModel(model)) {
      return { chat_template_kwargs: { thinking: true } }
    } else if (isSupportedThinkingTokenZhipuModel(model)) {
      return { chat_template_kwargs: { enable_thinking: true } }
    }
  }

  // See https://docs.siliconflow.cn/cn/api-reference/chat-completions/chat-completions
  if (model.provider === SystemProviderIds.silicon) {
    if (
      isDeepSeekHybridInferenceModel(model) ||
      isSupportedThinkingTokenZhipuModel(model) ||
      isSupportedThinkingTokenQwenModel(model) ||
      isSupportedThinkingTokenHunyuanModel(model)
    ) {
      return {
        enable_thinking: true,
        // Hard-encoded maximum, only for silicon
        thinking_budget: budgetTokens ? toInteger(Math.max(budgetTokens, 32768)) : undefined
      }
    }
    return {}
  }

  if (isKimiK3Model(model) || isKimiK31Model(model)) {
    const effort = reasoningEffort === 'auto' ? 'medium' : reasoningEffort
    if (provider.id === SystemProviderIds.dashscope) {
      return effort === 'max' ? { reasoningEffort: 'max' } : {}
    }
    return ['low', 'medium', 'high', 'max'].includes(effort) ? { reasoningEffort: effort } : {}
  }

  if (isQwen4EffortModel(model)) {
    // Alibaba documents compatibility aliases for Qwen4: minimal/low → low,
    // medium/high → high, xhigh/max → xhigh. Normalize them rather than falling
    // through to enable_thinking + thinking_budget, especially on gateways.
    const effort = normalizeQwen4ReasoningEffort(reasoningEffort)
    if (!effort) return {}
    if (provider.id === SystemProviderIds.openrouter || isVercelAIGatewayOpenAICompatibleProvider(provider)) {
      return { reasoning: { effort } }
    }
    return { reasoningEffort: effort }
  }

  if (isQwen38EffortModel(model)) {
    const supportedOptions = getModelSupportedReasoningEffortOptions(model)
    if (!supportedOptions?.includes(reasoningEffort)) return {}
    if (provider.id === SystemProviderIds.openrouter) {
      return { reasoning: { effort: reasoningEffort } }
    }
    return { reasoningEffort }
  }

  if (isGLM52Model(model)) {
    if (!['high', 'max'].includes(reasoningEffort)) return {}
    if (provider.id === SystemProviderIds.dashscope) {
      return { reasoningEffort }
    }
    return {
      thinking: { type: 'enabled' as const },
      reasoningEffort
    }
  }

  // Both DeepSeek and OpenAI-compatible SDKs accept camelCase provider options
  // and serialize this field as `reasoning_effort` on the wire.
  if (isDeepSeekV4PlusModel(model)) {
    const effort = normalizeDeepSeekV4ReasoningEffort(reasoningEffort)
    if (!effort) return {}
    return {
      thinking: { type: 'enabled' as const },
      reasoningEffort: effort
    }
  }

  if (isGLM53Model(model)) {
    const effort = reasoningEffort === 'xhigh' ? 'max' : reasoningEffort
    if (!['low', 'high', 'max'].includes(effort)) return {}
    return {
      thinking: { type: 'enabled' as const },
      reasoningEffort: effort
    }
  }

  // DeepSeek hybrid inference models, v3.1 and maybe more in the future
  // 不同的 provider 有不同的思考控制方式，在这里统一解决
  if (isDeepSeekHybridInferenceModel(model)) {
    if (isSystemProvider(provider)) {
      switch (provider.id) {
        case SystemProviderIds.dashscope:
          return {
            enable_thinking: true,
            incremental_output: true
          }
        // TODO: 支持 new-api类型
        case SystemProviderIds['new-api']:
        case SystemProviderIds.cherryin: {
          return {
            extra_body: {
              thinking: {
                type: 'enabled' // auto is invalid
              }
            }
          }
        }
        case SystemProviderIds.hunyuan:
        case SystemProviderIds['tencent-cloud-ti']:
        case SystemProviderIds.doubao:
        case SystemProviderIds.deepseek:
        case SystemProviderIds.aihubmix:
        case SystemProviderIds.sophnet:
        case SystemProviderIds.ppio:
        case SystemProviderIds.dmxapi:
          return {
            thinking: {
              type: 'enabled' // auto is invalid
            }
          }
        case SystemProviderIds.openrouter:
        case SystemProviderIds.together:
          return {
            reasoning: {
              enabled: true
            }
          }
        default:
          break
      }
    }
    logger.warn(
      `Use default thinking options for provider ${provider.name} as DeepSeek v3.1+ thinking control method is unknown`
    )
    return {
      thinking: {
        type: 'enabled'
      }
    }
  }

  // OpenRouter models, use reasoning
  // FIXME: duplicated openrouter handling. remove one
  if (model.provider === SystemProviderIds.openrouter) {
    if (isSupportedReasoningEffortModel(model) || isSupportedThinkingTokenModel(model)) {
      return {
        reasoning: {
          effort: reasoningEffort === 'auto' ? 'medium' : reasoningEffort
        }
      }
    }
  }

  // https://help.aliyun.com/zh/model-studio/deep-thinking
  if (provider.id === SystemProviderIds.dashscope) {
    // For dashscope: Qwen, DeepSeek, and GLM models use enable_thinking to control thinking
    // No effort, only on/off
    if (
      isQwenReasoningModel(model) ||
      isSupportedThinkingTokenZhipuModel(model) ||
      isSupportedThinkingTokenKimiModel(model)
    ) {
      // kimi-k2.7-code is always-think: skip enable_thinking/thinking_budget shape,
      // which Moonshot's upstream does not accept. Falls through to the
      // generic positive branch at line ~630 which emits {thinking:{type:'enabled'}}.
      if (isKimiK27CodeModel(model)) return {}
      return {
        enable_thinking: true,
        thinking_budget: budgetTokens
      }
    }
  }

  // https://docs.together.ai/reference/chat-completions-1#body-reasoning-effort
  if (provider.id === SystemProviderIds.together) {
    let adjustedReasoningEffort: 'low' | 'medium' | 'high' = 'medium'
    switch (reasoningEffort) {
      case 'minimal':
        adjustedReasoningEffort = 'low'
        break
      case 'xhigh':
      case 'max':
        adjustedReasoningEffort = 'high'
        break
      case 'auto':
        adjustedReasoningEffort = 'medium'
        break
      default:
        adjustedReasoningEffort = reasoningEffort
        break
    }
    return {
      // Only low, medium, high
      reasoningEffort: adjustedReasoningEffort,
      reasoning: { enabled: true }
    }
  }

  // Qwen models, use enable_thinking
  if (isQwenReasoningModel(model)) {
    const supportEnableThinking = isSupportEnableThinkingProvider(provider)
    const enableThinkingConfig = isQwenAlwaysThinkModel(model) ? {} : { enable_thinking: true }
    if (supportEnableThinking) {
      return {
        ...enableThinkingConfig,
        thinking_budget: budgetTokens
      }
    } else {
      return {
        chat_template_kwargs: {
          ...enableThinkingConfig,
          thinking_budget: budgetTokens
        }
      }
    }
  }

  // Hunyuan models, use enable_thinking
  if (isSupportedThinkingTokenHunyuanModel(model) && isSupportEnableThinkingProvider(provider)) {
    return {
      enable_thinking: true
    }
  }

  if (isMistral5Model(model)) {
    const effort = normalizeMistral5ReasoningEffort(reasoningEffort)
    return effort ? { reasoningEffort: effort } : {}
  }

  // Grok models/Perplexity models/OpenAI models, use reasoning_effort.
  // Vercel AI Gateway's OpenAI Chat-compatible endpoint instead follows its
  // cross-provider reasoning contract and expects a reasoning object.
  if (isSupportedReasoningEffortModel(model)) {
    // 检查模型是否支持所选选项
    const supportedOptions = getModelSupportedReasoningEffortOptions(model)?.filter((option) => option !== 'default')
    const effort = supportedOptions?.includes(reasoningEffort) ? reasoningEffort : supportedOptions?.[0]
    if (isVercelAIGatewayOpenAICompatibleProvider(provider)) {
      return effort ? { reasoning: { effort } } : {}
    }
    return {
      reasoningEffort: effort
    }
  }

  // Mistral Small models use reasoningEffort with 'none' | 'high'
  if (modelId.includes('mistral-small-2603')) {
    return { reasoningEffort: 'high' }
  }

  // gemini series, openai compatible api
  if (isSupportedThinkingTokenGeminiModel(model)) {
    // https://ai.google.dev/gemini-api/docs/gemini-3?thinking=high#openai_compatibility
    // Gemini 3, 4, and Helium accept the same OpenAI-compatible `thinking_level` shape.
    if (isGemini3ThinkingTokenModel(model) || isGemini4Model(model) || isGeminiHeliumModel(model)) {
      // Gemini 4 can't disable thinking and rejects `minimal`/`max`: clamp to a valid level.
      const gemini4Clamp: Partial<Record<ReasoningEffortOption, OpenAIReasoningEffort>> = {
        none: 'low',
        minimal: 'low',
        max: isGemini4XHighModel(model) ? 'xhigh' : 'high'
      }
      // Helium supports `minimal` and `xhigh`, but not `max` or a hard off switch.
      const geminiHeliumClamp: Partial<Record<ReasoningEffortOption, OpenAIReasoningEffort>> = {
        none: 'minimal',
        max: 'xhigh'
      }
      const effort = isGeminiHeliumModel(model)
        ? (geminiHeliumClamp[reasoningEffort] ?? reasoningEffort)
        : isGemini4Model(model)
          ? (gemini4Clamp[reasoningEffort] ?? reasoningEffort)
          : reasoningEffort
      // Google's OpenAI-compatible endpoint rejects requests carrying both
      // `reasoning_effort` and `thinking_config`, and never returns thought text
      // unless `include_thoughts` is requested — translate the effort into an
      // explicit thinking_config instead of sending `reasoning_effort`.
      // https://ai.google.dev/gemini-api/docs/openai#thinking
      const thinkingConfig: { include_thoughts: boolean; thinking_level?: string } = {
        include_thoughts: resolveGoogleIncludeThoughts(model, reasoningEffort)
      }
      if (effort !== 'auto') {
        // omcc effort names already match Gemini thinking levels (low/medium/high/xhigh).
        thinkingConfig.thinking_level = effort
      }
      return {
        extra_body: {
          google: {
            thinking_config: thinkingConfig
          }
        }
      }
    }
    const includeThoughts = resolveGoogleIncludeThoughts(model, reasoningEffort)
    if (reasoningEffort === 'auto') {
      return {
        extra_body: {
          google: {
            thinking_config: {
              thinking_budget: -1,
              include_thoughts: includeThoughts
            }
          }
        }
      }
    }
    return {
      extra_body: {
        google: {
          thinking_config: {
            thinking_budget: budgetTokens ?? -1,
            include_thoughts: includeThoughts
          }
        }
      }
    }
  }

  // Claude models, openai compatible api
  if (isSupportedThinkingTokenClaudeModel(model)) {
    // Adaptive-thinking Claude models do not accept the legacy `enabled` +
    // `budget_tokens` shape. Mirror the native Anthropic path (same wire field
    // names) so pass-through gateways receive correct semantics:
    // - Opus 4.7+ / Fable 5+ / Sonnet 5+: adaptive + display:'summarized'
    //   (API display defaults to 'omitted', which would hide all reasoning text)
    // - Claude 4.6: adaptive + effort, xhigh maps to max
    if (isSupportAdaptiveThinkingClaudeModel(model)) {
      const effort47Map = {
        default: undefined,
        auto: undefined,
        minimal: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'xhigh',
        max: 'max'
      } as const
      const effort = effort47Map[reasoningEffort]
      const thinking = { type: 'adaptive', display: 'summarized' } as const
      return effort ? { thinking, output_config: { effort } } : { thinking }
    }
    if (isClaude46SeriesModel(model)) {
      const effortMap = {
        default: undefined,
        auto: undefined,
        minimal: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'max',
        max: 'max'
      } as const
      const effort = effortMap[reasoningEffort]
      return effort ? { thinking: { type: 'adaptive' }, output_config: { effort } } : { thinking: { type: 'adaptive' } }
    }
    const maxTokens = assistant.settings?.maxTokens
    return {
      thinking: {
        type: 'enabled',
        budget_tokens: budgetTokens
          ? Math.floor(Math.max(1024, Math.min(budgetTokens, (maxTokens || DEFAULT_MAX_TOKENS) * effortRatio)))
          : undefined
      }
    }
  }

  // Use thinking, doubao, zhipu, etc.
  if (isSupportedThinkingTokenDoubaoModel(model)) {
    if (isDoubaoSeedAfter251015(model) || isDoubaoSeed18Model(model)) {
      return { reasoningEffort }
    }
    if (reasoningEffort === 'high') {
      return { thinking: { type: 'enabled' } }
    }
    if (reasoningEffort === 'auto' && isDoubaoThinkingAutoModel(model)) {
      return { thinking: { type: 'auto' } }
    }
    // 其他情况不带 thinking 字段
    return {}
  }
  if (isSupportedThinkingTokenZhipuModel(model)) {
    if (provider.id === SystemProviderIds.cerebras) {
      return {}
    }
    return { thinking: { type: 'enabled' } }
  }

  if (isSupportedThinkingTokenMiMoModel(model) || isSupportedThinkingTokenKimiModel(model)) {
    return {
      thinking: { type: 'enabled' }
    }
  }

  // Default case: no special thinking settings
  return {}
}

/**
 * Get OpenAI reasoning parameters
 * Extracted from OpenAIResponseAPIClient and OpenAIAPIClient logic
 * For official OpenAI provider only
 */
export function getOpenAIReasoningParams(
  assistant: Assistant,
  model: Model
): Pick<OpenAIResponsesProviderOptions, 'reasoningEffort' | 'reasoningSummary'> & {
  /** Responses API `reasoning.mode` — requires @ai-sdk/openai patch to serialize. */
  reasoningMode?: 'standard' | 'pro'
} {
  if (!isReasoningModel(model)) {
    return {}
  }

  let reasoningEffort = assistant?.settings?.reasoning_effort

  const openAI = getStoreSetting('openAI')
  const summaryText = openAI.summaryText

  let reasoningSummary: OpenAIReasoningSummary = undefined

  // AI SDK 7 defaults Responses reasoning summaries to `detailed` whenever
  // reasoning is enabled and this field is undefined. Preserve omcc's previous
  // omission behavior by explicitly disabling summaries unless the user chose
  // one of the summary modes.
  if (model.id.includes('o1-pro')) {
    reasoningSummary = null
  } else {
    reasoningSummary = summaryText ?? null
  }

  if (!reasoningEffort || reasoningEffort === 'default') {
    // Reasoning effort and summary generation are independent Responses
    // options. OpenAI reasoning models can still emit their configured summary
    // when effort is left at the model default.
    return isOpenAIModel(model) ? { reasoningSummary } : {}
  }

  if (isOpenAIDeepResearchModel(model) || reasoningEffort === 'auto') {
    reasoningEffort = 'medium'
  }

  // 非OpenAI模型，但是Provider类型是responses/azure openai的情况
  if (!isOpenAIModel(model)) {
    return {
      reasoningEffort
    }
  }

  // OpenAI 推理参数
  if (isSupportedReasoningEffortOpenAIModel(model)) {
    const reasoningMode = getOpenAIReasoningModeFromCustomParameters(assistant)
    return {
      reasoningEffort,
      reasoningSummary,
      ...(reasoningMode && isSupportOpenAIReasoningModeModel(model) ? { reasoningMode } : {})
    }
  }

  return {}
}

/**
 * Read Responses API `reasoning.mode` from assistant custom parameters.
 * Accepts either `reasoningMode` or nested-style `reasoning.mode`.
 * Dedicated `*-pro` model IDs do not need this — Pro is already baked into the SKU.
 */
function getOpenAIReasoningModeFromCustomParameters(assistant: Assistant): 'standard' | 'pro' | undefined {
  const params = assistant?.settings?.customParameters
  if (!params?.length) {
    return undefined
  }

  for (const param of params) {
    if (param.name !== 'reasoningMode' && param.name !== 'reasoning.mode') {
      continue
    }
    const value = String(param.value).toLowerCase()
    if (value === 'pro' || value === 'standard') {
      return value
    }
  }

  return undefined
}

// Conservative fallback token limit for models not in THINKING_TOKEN_MAP.
const FALLBACK_TOKEN_LIMIT = { min: 1024, max: 16384 }

function computeBudgetTokens(
  tokenLimit: { min: number; max: number },
  effortRatio: number,
  maxTokens?: number
): number {
  const budget = Math.floor((tokenLimit.max - tokenLimit.min) * effortRatio + tokenLimit.min)
  const capped = maxTokens !== undefined ? Math.min(budget, maxTokens) : budget
  return Math.max(1024, capped)
}

export function getThinkingBudget(
  maxTokens: number | undefined,
  reasoningEffort: string | undefined,
  modelId: string
): number | undefined {
  if (reasoningEffort === undefined || reasoningEffort === 'none') {
    return undefined
  }

  const tokenLimit = findTokenLimit(modelId)
  if (!tokenLimit) {
    return undefined
  }

  return computeBudgetTokens(tokenLimit, getEffortRatio(reasoningEffort), maxTokens)
}

// Compute a fallback budgetTokens using a conservative token limit when
// findTokenLimit() cannot determine the model's actual limit. This ensures
// { type: 'enabled' } always carries a valid budget, which is required by
// the Claude Agent SDK and the Anthropic Messages API.
function getFallbackBudgetTokens(reasoningEffort: string | undefined): number {
  return computeBudgetTokens(FALLBACK_TOKEN_LIMIT, getEffortRatio(reasoningEffort))
}

/**
 * Get Anthropic reasoning parameters.
 * Extracted from AnthropicAPIClient logic.
 *
 * Returns different parameter shapes depending on the model:
 * - **Claude Opus 4.7+ / Fable 5+ / Sonnet 5+**: `{ thinking: { type: 'adaptive', display: 'summarized' }, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' }`
 *   Uses the adaptive thinking API with native effort levels (Fable 5+ / Opus 5.5+ / Sonnet 5.6+ cannot disable thinking).
 * - **Claude 4.6**: `{ thinking: { type: 'adaptive' }, effort: 'low' | 'medium' | 'high' | 'max' }`
 *   Uses the adaptive thinking API; UI `xhigh` is mapped to API `max`.
 * - **Other Claude models** (4.0, 4.1, 4.5, etc.): `{ thinking: { type: 'enabled', budgetTokens: number } }`
 *   Uses the classic thinking API with explicit token budget.
 * - **Non-Anthropic models served via the Claude-compatible endpoint** (Kimi, MiniMax,
 *   DeepSeek V4+, etc.): `{ thinking: { type: 'enabled', budgetTokens: number }, sendReasoning: true, effort? }`
 *   `sendReasoning: true` ensures reasoning output is streamed back to the UI.
 *   `effort` is only added for DeepSeek V4+ (`low` | `high` | `max`).
 */
export function getAnthropicReasoningParams(
  assistant: Assistant,
  model: Model
): {
  thinking?: AnthropicProviderOptions['thinking']
  effort?: AnthropicProviderOptions['effort']
  sendReasoning?: AnthropicProviderOptions['sendReasoning']
} {
  if (!isReasoningModel(model)) {
    return {}
  }

  const reasoningEffort = assistant?.settings?.reasoning_effort

  if (!reasoningEffort || reasoningEffort === 'default') {
    // Claude 5+ families think by default; request summarized display so the
    // unavoidable reasoning is visible instead of empty omitted blocks.
    if (isClaudeAdaptiveThinkingByDefaultModel(model)) {
      return { thinking: { type: 'adaptive', display: 'summarized' } }
    }
    return {}
  }

  if (reasoningEffort === 'none') {
    if (
      isMiniMaxM4Model(model) ||
      getCurrentCatalogThinkingType(model) === 'step5' ||
      getCurrentCatalogThinkingType(model) === 'step5_preview'
    ) {
      return {}
    }
    // kimi-k2.7-code is always-think: cannot be disabled, so skip the generic
    // {type:'disabled'} early-return and let the default-on branch below handle it.
    if (isKimiK27CodeModel(model)) return {}
    // Claude Fable 5+ / Opus 5.5+ / Sonnet 5.6+: adaptive thinking is always on; disabling → 400.
    if (isClaudeAlwaysOnAdaptiveThinkingModel(model)) return {}
    // Sonnet 5.5 cannot fully disable thinking; between_tools is its lowest setting.
    if (isClaudeBetweenToolsThinkingModel(model)) {
      return {
        thinking: {
          type: 'between_tools'
        }
      }
    }
    return {
      thinking: {
        type: 'disabled'
      }
    }
  }

  // Claude reasoning parameters
  if (isSupportedThinkingTokenClaudeModel(model)) {
    // Claude Opus 4.7+ / Fable 5+ / Sonnet 5+: adaptive thinking + native effort
    // (low|medium|high|xhigh|max). Also requires thinking.display: 'summarized' —
    // API defaults to 'omitted' (no reasoning text), which would break Cherry's UI.
    if (isSupportAdaptiveThinkingClaudeModel(model)) {
      const effort47Map = {
        default: undefined,
        auto: undefined,
        minimal: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'xhigh',
        max: 'max'
      } as const satisfies Record<Exclude<ReasoningEffortOption, 'none'>, AnthropicProviderOptions['effort']>
      const effort = effort47Map[reasoningEffort]
      const thinking = { type: 'adaptive', display: 'summarized' } as const
      return effort ? { thinking, effort } : { thinking }
    }

    // Claude 4.6 uses adaptive thinking + effort parameters
    // Map reasoningEffort to Claude 4.6 supported effort values
    if (isClaude46SeriesModel(model)) {
      // Claude 4.6 supports: low, medium, high, max (not xhigh)
      // Mapping rules: default/none -> no effort (uses default high)
      //                minimal/low -> low
      //                medium -> medium
      //                high -> high
      //                xhigh -> max
      const effortMap = {
        default: undefined,
        auto: undefined,
        minimal: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        xhigh: 'max',
        max: 'max'
      } as const satisfies Record<Exclude<ReasoningEffortOption, 'none'>, AnthropicProviderOptions['effort']>
      const effort = effortMap[reasoningEffort]
      return effort ? { thinking: { type: 'adaptive' }, effort } : { thinking: { type: 'adaptive' } }
    }

    // Other Claude models continue using enabled + budgetTokens
    const { maxTokens } = getAssistantSettings(assistant)
    const budgetTokens = getThinkingBudget(maxTokens, reasoningEffort, model.id)

    return {
      thinking: {
        type: 'enabled',
        budgetTokens: budgetTokens ?? getFallbackBudgetTokens(reasoningEffort)
      }
    }
  } else {
    // MiniMax M4 via Anthropic endpoint: adaptive thinking plus output_config.effort.
    if (isMiniMaxM4Model(model)) {
      const effort = ['low', 'medium', 'high', 'xhigh', 'max'].includes(reasoningEffort)
        ? (reasoningEffort as AnthropicProviderOptions['effort'])
        : undefined
      return effort
        ? { thinking: { type: 'adaptive' }, effort, sendReasoning: true }
        : { thinking: { type: 'adaptive' }, sendReasoning: true }
    }
    // Step 5 Messages API uses output_config.effort.
    if (getCurrentCatalogThinkingType(model) === 'step5' || getCurrentCatalogThinkingType(model) === 'step5_preview') {
      const supported = getModelSupportedReasoningEffortOptions(model)
      const effort =
        reasoningEffort !== 'auto' && supported?.includes(reasoningEffort)
          ? (reasoningEffort as AnthropicProviderOptions['effort'])
          : undefined
      return effort ? { effort, sendReasoning: true } : { sendReasoning: true }
    }
    // MiniMax M3 via Anthropic endpoint: adaptive / disabled, no budgetTokens.
    // reasoningEffort === 'none' is already handled by the early return above.
    if (isMiniMaxM3Model(model)) {
      return { thinking: { type: 'adaptive' }, sendReasoning: true }
    }
    if (isMiniMaxReasoningModel(model)) {
      // M2.x: thinking cannot be turned off per official docs.
      return {}
    }
    // 其他使用claude端點的模型，比如Kimi等等
    const { maxTokens } = getAssistantSettings(assistant)
    // kimi-k2.7-code is always-think: per official docs, only `{type:'enabled'}`
    // is accepted — no `budget_tokens`. Skip the budget-emitting path.
    if (isKimiK27CodeModel(model)) {
      return { thinking: { type: 'enabled' }, sendReasoning: true }
    }
    const budgetTokens = getThinkingBudget(maxTokens, reasoningEffort, model.id)
    const params: Partial<ReturnType<typeof getAnthropicReasoningParams>> = {
      thinking: {
        type: 'enabled',
        budgetTokens: budgetTokens ?? getFallbackBudgetTokens(reasoningEffort)
      },
      sendReasoning: true
    }
    // https://api-docs.deepseek.com/guides/thinking_mode
    // Keep the Claude-compatible endpoint aligned with DeepSeek's native effort values.
    if (isDeepSeekV4PlusModel(model)) {
      const effort = normalizeDeepSeekV4ReasoningEffort(reasoningEffort)
      if (effort) {
        params.effort = effort
      }
    }
    // Always include budgetTokens to prevent Claude Agent SDK from converting
    // { type: 'enabled' } into '--thinking adaptive', which non-Anthropic
    // upstream providers do not support (they only accept 'enabled'/'disabled').
    return params
  }
}

type GoogleThinkingLevel = NonNullable<GoogleGenerativeAIProviderOptions['thinkingConfig']>['thinkingLevel']

function mapToGeminiThinkingLevel(reasoningEffort: ReasoningEffortOption): GoogleThinkingLevel {
  switch (reasoningEffort) {
    case 'auto':
    case 'default':
      return undefined
    case 'none':
      return 'minimal'
    case 'minimal':
      return 'minimal'
    case 'low':
      return 'low'
    case 'medium':
      return 'medium'
    case 'high':
    case 'xhigh':
    case 'max':
      return 'high'
    default:
      // Enforce all possible values are handled
      reasoningEffort satisfies never
      return undefined
  }
}

/**
 * 获取 Gemini 推理参数
 * 从 GeminiAPIClient 中提取的逻辑
 * 注意：Gemini/GCP 端点所使用的 thinkingBudget 等参数应该按照驼峰命名法传递
 * 而在 Google 官方提供的 OpenAI 兼容端点中则使用蛇形命名法 thinking_budget
 */
export function getGeminiReasoningParams(
  assistant: Assistant,
  model: Model
): Pick<GoogleGenerativeAIProviderOptions, 'thinkingConfig'> {
  if (!isReasoningModel(model) || !isSupportedThinkingTokenGeminiModel(model)) {
    return {}
  }

  const reasoningEffort = assistant?.settings?.reasoning_effort

  if (!reasoningEffort || reasoningEffort === 'default') {
    return {}
  }

  let thinkingLevel: GoogleThinkingLevel | null = null
  const includeThoughts = resolveGoogleIncludeThoughts(model, reasoningEffort)

  if (isHostedGemma4ThinkingModel(model)) {
    // Hosted Gemma 4 does not expose a distinct hard-off mode on the Gemini API.
    // We only surface minimal/high in the UI and collapse legacy or unexpected
    // `none` inputs to `minimal` for compatibility.
    const isHighThinking = reasoningEffort === 'high' || reasoningEffort === 'xhigh'
    thinkingLevel = isHighThinking ? 'high' : 'minimal'

    return {
      thinkingConfig: {
        includeThoughts,
        thinkingLevel
      }
    }
  }

  // Gemini Helium accepts `minimal` and `xhigh`, but not `max` or a hard off switch.
  // Clamp legacy `none` to `minimal` and `max` to its top level.
  if (isGeminiHeliumModel(model)) {
    thinkingLevel = mapToGeminiThinkingLevel(reasoningEffort)
    if (reasoningEffort === 'xhigh' || reasoningEffort === 'max') {
      thinkingLevel = 'xhigh'
    }
    return {
      thinkingConfig: {
        includeThoughts,
        thinkingLevel
      }
    }
  }

  // Gemini 4 only accepts `thinking_level` (low|medium|high; Hydrogen/Neon add `xhigh` as their
  // default). `thinking_budget` and `minimal` both return HTTP 400, and thinking cannot be
  // disabled — so clamp none/minimal to `low` and `max` to the model's top level.
  // https://ai.google.dev/gemini-api/docs/gemini-4
  if (isGemini4Model(model)) {
    thinkingLevel = mapToGeminiThinkingLevel(reasoningEffort)
    if (thinkingLevel === 'minimal' || thinkingLevel === 'xhigh') {
      thinkingLevel = 'low'
    }
    if (reasoningEffort === 'max' || reasoningEffort === 'xhigh') {
      thinkingLevel = isGemini4XHighModel(model) ? 'xhigh' : 'high'
    }
    return {
      thinkingConfig: {
        includeThoughts,
        thinkingLevel
      }
    }
  }

  // https://ai.google.dev/gemini-api/docs/gemini-3?thinking=high#new_api_features_in_gemini_3
  if (isGemini3ThinkingTokenModel(model)) {
    thinkingLevel = mapToGeminiThinkingLevel(reasoningEffort)
    if (thinkingLevel === 'minimal' && getLowerBaseModelName(model.id).includes('pro')) {
      thinkingLevel = 'low'
    }
  }

  if (thinkingLevel !== null) {
    // Gemini 3 branch. thinkingLevel can be undefined (auto) or a specific level.
    return {
      thinkingConfig: {
        includeThoughts,
        thinkingLevel
      }
    }
  } else {
    // Old models
    const effortRatio = EFFORT_RATIO[reasoningEffort]

    if (reasoningEffort === 'auto') {
      return {
        thinkingConfig: {
          includeThoughts,
          thinkingBudget: -1
        }
      }
    }

    if (reasoningEffort === 'none') {
      return {
        thinkingConfig: {
          includeThoughts,
          ...(GEMINI_FLASH_MODEL_REGEX.test(model.id) ? { thinkingBudget: 0 } : {})
        }
      }
    }

    const { min, max } = findTokenLimit(model.id) || { min: 0, max: 0 }
    const budget = Math.floor((max - min) * effortRatio + min)

    return {
      thinkingConfig: {
        includeThoughts,
        ...(budget > 0 ? { thinkingBudget: budget } : {})
      }
    }
  }
}

/**
 * Get XAI-specific reasoning parameters
 * This function should only be called for XAI provider models
 * @param assistant - The assistant configuration
 * @param model - The model being used
 * @returns XAI-specific reasoning parameters
 */
export function getXAIReasoningParams(
  assistant: Assistant,
  model: Model
): Pick<XaiResponsesProviderOptions, 'reasoningEffort'> {
  const isGrok43 =
    getLowerBaseModelName(model.id).includes('grok-4.3') && !getLowerBaseModelName(model.id).includes('non-reasoning')
  const isGrok46Plus = isGrok46OrNewerModel(model)

  if (!isSupportedReasoningEffortGrokModel(model) && !isGrok43 && !isGrok46Plus) {
    return {}
  }

  const { reasoning_effort: reasoningEffort } = getAssistantSettings(assistant)
  if (!reasoningEffort || reasoningEffort === 'default') return {}

  if (isGrok43) {
    switch (reasoningEffort) {
      case 'none':
      case 'low':
      case 'medium':
      case 'high':
        return { reasoningEffort }
      default:
        return {}
    }
  }

  if (isGrok46Plus) {
    switch (reasoningEffort) {
      case 'low':
      case 'medium':
      case 'high':
      case 'xhigh':
        return { reasoningEffort }
      default:
        return {}
    }
  }

  // Legacy grok models (grok-3-mini, openrouter/grok-4-fast): constrained effort mapping
  switch (reasoningEffort) {
    case 'auto':
    case 'minimal':
    case 'medium':
      return { reasoningEffort: 'low' }
    case 'low':
    case 'high':
      return { reasoningEffort }
    case 'xhigh':
    case 'max':
      return { reasoningEffort: 'high' }
    default:
      return {}
  }
}

/**
 * Get Bedrock reasoning parameters
 */
export function getBedrockReasoningParams(
  assistant: Assistant,
  model: Model
): Pick<BedrockProviderOptions, 'reasoningConfig'> {
  if (!isReasoningModel(model)) {
    return {}
  }

  const reasoningEffort = assistant?.settings?.reasoning_effort

  if (reasoningEffort === undefined || reasoningEffort === 'default') {
    if (isClaudeAdaptiveThinkingByDefaultModel(model)) {
      return { reasoningConfig: { type: 'adaptive', display: 'summarized' } }
    }
    return {}
  }

  if (isErgoReasoningModel(model)) {
    if (reasoningEffort === 'none') return {}
    return ['low', 'medium', 'high', 'xhigh', 'max'].includes(reasoningEffort)
      ? {
          reasoningConfig: {
            type: 'enabled',
            maxReasoningEffort: reasoningEffort as NonNullable<
              BedrockProviderOptions['reasoningConfig']
            >['maxReasoningEffort']
          }
        }
      : {}
  }

  if (reasoningEffort === 'none') {
    // Always-on adaptive Claude models reject thinking.type === 'disabled'
    if (isClaudeAlwaysOnAdaptiveThinkingModel(model)) {
      return {}
    }
    return {
      reasoningConfig: {
        type: 'disabled'
      }
    }
  }

  // Only apply thinking budget for Claude reasoning models
  if (!isSupportedThinkingTokenClaudeModel(model)) {
    return {}
  }

  // Claude 4.6 / Opus 4.7+ / Sonnet 5+ / Fable use adaptive thinking + maxReasoningEffort.
  // Bedrock's maxReasoningEffort enum doesn't yet include 'xhigh', so xhigh falls back to 'max'.
  if (isClaude46SeriesModel(model) || isSupportAdaptiveThinkingClaudeModel(model)) {
    const effortMap = {
      auto: undefined,
      minimal: 'low',
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'max',
      max: 'max'
    } as const satisfies Record<
      Exclude<ReasoningEffortOption, 'none' | 'default'>,
      NonNullable<BedrockProviderOptions['reasoningConfig']>['maxReasoningEffort']
    >
    const maxReasoningEffort = effortMap[reasoningEffort]
    return maxReasoningEffort
      ? { reasoningConfig: { type: 'adaptive', maxReasoningEffort, display: 'summarized' } }
      : { reasoningConfig: { type: 'adaptive', display: 'summarized' } }
  }

  // Other Claude models use enabled + budgetTokens
  const { maxTokens } = getAssistantSettings(assistant)
  const budgetTokens = getThinkingBudget(maxTokens, reasoningEffort, model.id)
  return {
    reasoningConfig: {
      type: 'enabled',
      budgetTokens: budgetTokens
    }
  }
}

/**
 * Get Ollama reasoning parameters
 * Handles the `think` parameter for Ollama models
 *
 * - GPT-OSS models: accept 'low' | 'medium' | 'high' string values
 * - Other models: boolean only (true/false)
 */
export function getOllamaReasoningParams(assistant: Assistant, model: Model): Pick<OllamaProviderOptions, 'think'> {
  const reasoningEffort = assistant.settings?.reasoning_effort

  if (isOpenAIOpenWeightModel(model)) {
    // gpt-oss models accept 'low' | 'medium' | 'high' string values
    if (reasoningEffort === 'low' || reasoningEffort === 'medium' || reasoningEffort === 'high') {
      return { think: reasoningEffort }
    } else if (reasoningEffort === 'none') {
      return { think: false }
    }
    return { think: true }
  }

  // Other models: boolean only. undefined defaults to true (user enabled reasoning)
  return { think: reasoningEffort !== 'none' }
}

/**
 * 获取自定义参数
 * 从 assistant 设置中提取自定义参数
 */
export function getCustomParameters(assistant: Assistant): Record<string, any> {
  return (
    assistant?.settings?.customParameters?.reduce((acc, param) => {
      if (!param.name?.trim()) {
        return acc
      }
      // Parse JSON type parameters
      // Related: src/renderer/src/pages/settings/AssistantSettings/AssistantModelSettings.tsx:133-148
      // The UI stores JSON type params as strings (e.g., '{"key":"value"}')
      // This function parses them into objects before sending to the API
      if (param.type === 'json') {
        const value = param.value as string
        if (value === 'undefined') {
          return { ...acc, [param.name]: undefined }
        }
        try {
          return { ...acc, [param.name]: JSON.parse(value) }
        } catch {
          return { ...acc, [param.name]: value }
        }
      }
      return {
        ...acc,
        [param.name]: param.value
      }
    }, {}) || {}
  )
}

/**
 * @deprecated Prefer `resolveReasoningStreamPolicy` / `resolveReasoningDialectExtractors`.
 * Kept as a thin wrapper for callers that only need the primary XML tag name.
 */
export function getReasoningTagName(modelId: string | undefined): string {
  const xml = resolveReasoningDialectExtractors(modelId).find((e) => e.kind === 'xml-tag')
  return xml && xml.kind === 'xml-tag' ? xml.tagName : 'think'
}
