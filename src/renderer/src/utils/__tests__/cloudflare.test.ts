import type { Provider } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import {
  buildCloudflareApiHost,
  getCloudflareAiBaseUrl,
  getCloudflareGatewayId,
  getCloudflareModelGroup,
  isCloudflareDecisionModelId,
  parseCloudflareAccountId,
  withCloudflareGatewayId
} from '../cloudflare'

const makeProvider = (extraHeaders?: Record<string, string>): Provider => ({
  id: 'cloudflare',
  type: 'openai',
  name: 'Cloudflare',
  apiKey: '',
  apiHost: '',
  models: [],
  extra_headers: extraHeaders
})

describe('cloudflare utils', () => {
  it('builds and parses the canonical modern REST host', () => {
    const host = buildCloudflareApiHost('test-account')

    expect(host).toBe('https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1#')
    expect(parseCloudflareAccountId(host)).toBe('test-account')
    expect(parseCloudflareAccountId(host.replace('#', ''))).toBe('test-account')
    expect(getCloudflareAiBaseUrl(host)).toBe('https://api.cloudflare.com/client/v4/accounts/test-account/ai')
  })

  it('stores the gateway id as a header while preserving unrelated headers', () => {
    expect(withCloudflareGatewayId({ 'x-custom': '1', 'CF-AIG-GATEWAY-ID': 'old' }, 'new-gateway')).toEqual({
      'x-custom': '1',
      'cf-aig-gateway-id': 'new-gateway'
    })
    expect(getCloudflareGatewayId(makeProvider({ 'CF-AIG-GATEWAY-ID': 'case-insensitive' }))).toBe('case-insensitive')
    expect(getCloudflareGatewayId(makeProvider())).toBe('default')
  })

  it('classifies decision model ids across supported families', () => {
    expect(isCloudflareDecisionModelId('@cf/cloudflare/clef-2')).toBe(true)
    expect(isCloudflareDecisionModelId('@cf/cloudflare/clef-flash')).toBe(true)
    expect(isCloudflareDecisionModelId('typesafe/jev-1.14.0')).toBe(true)
    expect(isCloudflareDecisionModelId('openai/decisions')).toBe(true)
    expect(isCloudflareDecisionModelId('google/gemini-decision-1')).toBe(true)
    expect(isCloudflareDecisionModelId('openai/gpt-4.1')).toBe(false)
  })

  it('uses useful model groups for Workers AI and catalog ids', () => {
    expect(getCloudflareModelGroup('@cf/meta/llama-3.3-70b-instruct-fp8-fast')).toBe('meta')
    expect(getCloudflareModelGroup('openai/gpt-4.1')).toBe('openai')
  })
})
