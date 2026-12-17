import type { Provider } from '@renderer/types'

export const CLOUDFLARE_GATEWAY_ID_HEADER = 'cf-aig-gateway-id'
export const CLOUDFLARE_DEFAULT_GATEWAY_ID = 'default'

const CLOUDFLARE_ACCOUNT_PATH_REGEX = /\/client\/v4\/accounts\/([^/]+)\/ai(?:\/v1)?(?:\/)?$/i

export function buildCloudflareApiHost(accountId: string): string {
  const trimmedAccountId = accountId.trim()
  if (!trimmedAccountId) return ''
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(trimmedAccountId)}/ai/v1#`
}

export function parseCloudflareAccountId(apiHost?: string): string {
  if (!apiHost) return ''
  const match = apiHost.replace(/#$/, '').match(CLOUDFLARE_ACCOUNT_PATH_REGEX)
  if (!match) return ''

  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export function getCloudflareAiBaseUrl(apiHost: string): string {
  const normalizedHost = apiHost.replace(/#$/, '').replace(/\/$/, '')
  return normalizedHost.replace(/\/v1$/, '')
}

export function getCloudflareGatewayId(provider: Provider): string {
  const entries = Object.entries(provider.extra_headers ?? {})
  const gatewayEntry = entries.find(([key]) => key.toLowerCase() === CLOUDFLARE_GATEWAY_ID_HEADER)
  return gatewayEntry?.[1]?.trim() || CLOUDFLARE_DEFAULT_GATEWAY_ID
}

export function withCloudflareGatewayId(
  extraHeaders: Record<string, string> | undefined,
  gatewayId: string
): Record<string, string> {
  const nextHeaders = Object.fromEntries(
    Object.entries(extraHeaders ?? {}).filter(([key]) => key.toLowerCase() !== CLOUDFLARE_GATEWAY_ID_HEADER)
  )
  nextHeaders[CLOUDFLARE_GATEWAY_ID_HEADER] = gatewayId.trim() || CLOUDFLARE_DEFAULT_GATEWAY_ID
  return nextHeaders
}

export function isCloudflareDecisionModelId(modelId: string): boolean {
  const normalized = modelId.toLowerCase()
  return (
    normalized === 'openai/decisions' ||
    normalized === 'google/gemini-decision-1' ||
    normalized.startsWith('typesafe/jev') ||
    /(?:^|\/)clef(?:-[\w.]+)?$/.test(normalized) ||
    /(?:^|\/)clef(?:-[\w.]+)?\//.test(normalized)
  )
}

export function isCloudflareExtractionModelId(modelId: string): boolean {
  return /(?:^|\/)clairic(?:-[\w.]+)?(?:\/|$)/.test(modelId.toLowerCase())
}

export const CLOUDFLARE_FLAT_GATEWAY_KEYS = [
  'byokAlias',
  'cacheKey',
  'cacheTtl',
  'collectLog',
  'eventId',
  'id',
  'metadata',
  'requestTimeoutMs',
  'retries',
  'skipCache',
  'zdr'
] as const

// Metadata is intentionally absent: vendor-native APIs consume it as request
// metadata, so unscoped metadata follows the primary vendor namespace. Users can
// still scope Cloudflare log metadata explicitly under `cloudflare`.
export const CLOUDFLARE_TRANSPORT_OPTION_KEYS = [
  'gateway',
  'headers',
  ...CLOUDFLARE_FLAT_GATEWAY_KEYS.filter((key) => key !== 'metadata')
] as const

export function isCloudflareOpenAIResponsesModelId(modelId: string): boolean {
  const normalized = modelId.toLowerCase()
  if (/^openai\/o\d/.test(normalized)) {
    return true
  }

  const gpt = /^openai\/gpt-(\d+)(?:\.\d+)?(?:-(.+))?$/.exec(normalized)
  return gpt !== null && Number(gpt[1]) >= 5 && !(gpt[2]?.startsWith('chat') ?? false)
}

export function getCloudflareModelGroup(modelId: string): string {
  if (modelId.startsWith('@cf/')) {
    return modelId.split('/')[1] || 'workers-ai'
  }
  return modelId.split('/')[0] || 'cloudflare'
}
