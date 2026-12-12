import type { Provider } from '@renderer/types'
import type { DecisionRequest } from '@renderer/types/decision'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetRotatedApiKey = vi.hoisted(() => vi.fn())

vi.mock('@renderer/services/ApiService', () => ({
  getRotatedApiKey: mockGetRotatedApiKey
}))

vi.mock('@shared/utils', () => ({
  defaultAppHeaders: () => ({ 'X-App': 'CherryStudio' })
}))

const {
  buildCloudflareDecisionInput,
  buildCloudflareDecisionRunBody,
  discoverCloudflareDecisionModels,
  normalizeCloudflareDecisionResponse,
  runCloudflareDecision,
  unwrapCloudflareRunEnvelope,
  validateCloudflareDecisionRequest
} = await import('../cloudflare')

const makeProvider = (overrides?: Partial<Provider>): Provider => ({
  id: 'cloudflare',
  type: 'openai',
  name: 'Cloudflare',
  apiKey: 'cf-token',
  apiHost: 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1#',
  models: [],
  extra_headers: { 'cf-aig-gateway-id': 'test-gateway' },
  ...overrides
})

const makeRequest = (overrides?: Partial<DecisionRequest>): DecisionRequest => ({
  model: 'typesafe/jev',
  state: 'Checkout has been failing for every customer for the last hour.',
  questions: [
    {
      id: 'urgent',
      type: 'boolean',
      instructions: 'Is this support request urgent?'
    },
    {
      id: 'team',
      type: 'choice',
      instructions: 'Which team should handle this request?',
      criteria: [
        { value: 'billing', description: 'Payments, invoices, and refunds' },
        { value: 'technical', description: 'Outages, errors, and configuration' }
      ]
    },
    {
      id: 'severity',
      type: 'score',
      instructions: 'How severe is the customer impact?',
      criteria: [
        { value: 'No impact' },
        { value: 'Major', description: 'Major customer impact' },
        { value: 'Critical', description: 'Critical customer impact' }
      ]
    }
  ],
  ...overrides
})

describe('cloudflare decision service', () => {
  beforeEach(() => {
    mockGetRotatedApiKey.mockReturnValue('cf-token')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('builds the System One dialect used by Clef and Jev', () => {
    expect(buildCloudflareDecisionInput(makeRequest())).toEqual({
      state: 'Checkout has been failing for every customer for the last hour.',
      questions: {
        urgent: {
          type: 'noul',
          instructions: 'Is this support request urgent?'
        },
        team: {
          type: 'choice',
          instructions: 'Which team should handle this request?',
          criteria: {
            billing: 'Payments, invoices, and refunds',
            technical: 'Outages, errors, and configuration'
          }
        },
        severity: {
          type: 'score',
          instructions: 'How severe is the customer impact?',
          criteria: ['No impact', 'Major: Major customer impact', 'Critical: Critical customer impact']
        }
      }
    })
  })

  it('builds the OpenAI decisions dialect', () => {
    const input = buildCloudflareDecisionInput(makeRequest({ model: 'openai/decisions' }))

    expect(input).toMatchObject({
      input: 'Checkout has been failing for every customer for the last hour.',
      questions: [
        {
          name: 'urgent',
          type: 'predicate'
        },
        {
          name: 'team',
          type: 'choice',
          choices: [
            { value: 'billing', description: 'Payments, invoices, and refunds' },
            { value: 'technical', description: 'Outages, errors, and configuration' }
          ]
        },
        {
          name: 'severity',
          type: 'score',
          levels: [
            { label: 'No impact' },
            { label: 'Major', description: 'Major customer impact' },
            { label: 'Critical', description: 'Critical customer impact' }
          ]
        }
      ]
    })
  })

  it('uses input rather than state for Gemini Decision', () => {
    const input = buildCloudflareDecisionInput(makeRequest({ model: 'google/gemini-decision-1' }))

    expect(input.input).toBe('Checkout has been failing for every customer for the last hour.')
    expect(input.state).toBeUndefined()
  })

  it('includes the Clef variant inside the model-native input', () => {
    const input = buildCloudflareDecisionInput(makeRequest({ model: '@cf/cloudflare/clef-2' }))

    expect(input.model).toBe('clef-2')
  })

  it('keeps structured state for System One and serializes it for OpenAI and Gemini', () => {
    const state = { ticket: { id: 'A-104' } }
    const systemOne = buildCloudflareDecisionInput(makeRequest({ state }))
    const openai = buildCloudflareDecisionInput(makeRequest({ model: 'openai/decisions', state }))
    const gemini = buildCloudflareDecisionInput(makeRequest({ model: 'google/gemini-decision-1', state }))

    expect(systemOne.state).toEqual(state)
    expect(openai.input).toBe(JSON.stringify(state))
    expect(gemini.input).toBe(JSON.stringify(state))
  })

  it('normalizes object-keyed System One and Gemini answers', () => {
    const response = normalizeCloudflareDecisionResponse(
      {
        model: 'jev-1.13.0',
        answers: {
          urgent: { type: 'noul', noul: 0.95 },
          team: {
            type: 'choice',
            choice: 'billing',
            confidence: 0.87,
            probabilities: { billing: 0.87, technical: 0.13 }
          },
          severity: {
            type: 'score',
            score: 1.05,
            confidence: 0.93,
            legend: { '0': 'No impact', '1': 'Major', '2': 'Critical' },
            probabilities: { '0': 0, '1': 0.95, '2': 0.05 }
          }
        },
        usage: { input_tokens: 426, output_tokens: 0 }
      },
      makeRequest(),
      42
    )

    expect(response).toMatchObject({
      model: 'jev-1.13.0',
      latencyMs: 42,
      usage: { inputTokens: 426, outputTokens: 0, totalTokens: 426 },
      answers: [
        { questionId: 'urgent', type: 'boolean', probability: 0.95 },
        { questionId: 'team', type: 'choice', choice: 'billing', confidence: 0.87 },
        { questionId: 'severity', type: 'score', score: 1.05, confidence: 0.93 }
      ]
    })
    expect(response.answers[1]).toMatchObject({
      probabilities: { billing: 0.87, technical: 0.13 }
    })
    expect(response.answers[2]).toMatchObject({
      legend: { '0': 'No impact', '1': 'Major', '2': 'Critical' }
    })
  })

  it('normalizes OpenAI array answers and level legends', () => {
    const response = normalizeCloudflareDecisionResponse(
      {
        model: 'gpt-6-luna',
        answers: [
          { type: 'predicate', name: 'urgent', probability: 1 },
          {
            type: 'choice',
            name: 'team',
            choice: 'billing',
            probabilities: [
              { value: 'billing', probability: 0.87 },
              { value: 'technical', probability: 0.13 }
            ],
            confidence: 0.87
          },
          {
            type: 'score',
            name: 'severity',
            score: 1.05,
            probabilities: [
              { value: 0, label: 'No impact', probability: 0 },
              { value: 1, label: 'Major', probability: 0.95 },
              { value: 2, label: 'Critical', probability: 0.05 }
            ],
            confidence: 0.93
          }
        ],
        usage: { input_tokens: 149, output_tokens: 0, total_tokens: 149 }
      },
      makeRequest({ model: 'openai/decisions' }),
      35
    )

    expect(response.answers[0]).toMatchObject({ type: 'boolean', probability: 1 })
    expect(response.answers[1]).toMatchObject({
      type: 'choice',
      choice: 'billing',
      probabilities: { billing: 0.87, technical: 0.13 }
    })
    expect(response.answers[2]).toMatchObject({
      type: 'score',
      score: 1.05,
      probabilities: { '0': 0, '1': 0.95, '2': 0.05 },
      legend: { '0': 'No impact', '1': 'Major', '2': 'Critical' }
    })
  })

  it('normalizes OpenAI refusals without discarding the run', () => {
    const response = normalizeCloudflareDecisionResponse(
      {
        answers: [
          { type: 'refusal', name: 'urgent' },
          {
            type: 'choice',
            name: 'team',
            choice: 'billing',
            probabilities: [{ value: 'billing', probability: 1 }],
            confidence: 1
          },
          {
            type: 'score',
            name: 'severity',
            score: 1,
            probabilities: [{ value: 1, label: 'Major', probability: 1 }],
            confidence: 1
          }
        ]
      },
      makeRequest({ model: 'openai/decisions' }),
      20
    )

    expect(response.answers[0]).toEqual({ questionId: 'urgent', type: 'refusal' })
    expect(response.answers[1]).toMatchObject({ type: 'choice', choice: 'billing' })
  })

  it('validates duplicate question ids and incomplete criteria', () => {
    expect(() =>
      validateCloudflareDecisionRequest(
        makeRequest({
          questions: [
            { id: 'same', type: 'boolean', instructions: 'One?' },
            { id: 'same', type: 'boolean', instructions: 'Two?' }
          ]
        })
      )
    ).toThrow('duplicated')

    expect(() =>
      validateCloudflareDecisionRequest(
        makeRequest({
          questions: [{ id: 'team', type: 'choice', instructions: 'Which team?', criteria: [{ value: 'billing' }] }]
        })
      )
    ).toThrow('at least two')
  })

  it('applies model-specific question limits without imposing one on Jev', () => {
    const manyQuestions = Array.from({ length: 65 }, (_, index) => ({
      id: `q_${index + 1}`,
      type: 'boolean' as const,
      instructions: `Question ${index + 1}?`
    }))

    expect(() => validateCloudflareDecisionRequest(makeRequest({ questions: manyQuestions }))).not.toThrow()
    expect(() =>
      validateCloudflareDecisionRequest(makeRequest({ model: '@cf/cloudflare/clef-2', questions: manyQuestions }))
    ).toThrow('at most 64')
    expect(() =>
      validateCloudflareDecisionRequest(
        makeRequest({
          model: 'google/gemini-decision-1',
          questions: [{ id: 'invalid.id', type: 'boolean', instructions: 'Is this valid?' }]
        })
      )
    ).toThrow('invalid')
  })

  it('unwraps successful envelopes and surfaces failure messages', () => {
    expect(unwrapCloudflareRunEnvelope({ success: true, result: { answers: {} } })).toEqual({ answers: {} })
    expect(() => unwrapCloudflareRunEnvelope({ success: false, errors: [{ message: 'model failed' }] })).toThrow(
      'model failed'
    )
  })

  it('unwraps the state/result fallback shape returned for model-native answers', () => {
    const answers = { urgent: { type: 'noul', noul: 0.9 } }

    expect(
      unwrapCloudflareRunEnvelope({ state: 'completed', result: { answers, usage: { input_tokens: 10 } } })
    ).toEqual({
      answers,
      usage: { input_tokens: 10 }
    })
    expect(unwrapCloudflareRunEnvelope({ success: true, result: { state: 'completed', result: { answers } } })).toEqual(
      { answers }
    )
  })

  it('includes the unexpected response shape when answers are missing', () => {
    expect(() => normalizeCloudflareDecisionResponse({ state: 'completed', result: {} }, makeRequest(), 10)).toThrow(
      'object keys: state, result'
    )
  })

  it('posts the canonical run body to the modern REST endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: {
            answers: {
              urgent: { type: 'noul', noul: 0.9 },
              team: { type: 'choice', choice: 'billing', probabilities: { billing: 0.9, technical: 0.1 } },
              severity: { type: 'score', score: 1, probabilities: { '1': 1 }, legend: { '1': 'Major' } }
            },
            usage: { input_tokens: 100, output_tokens: 0 }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', mockFetch)

    const response = await runCloudflareDecision(makeProvider(), makeRequest())

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/test-account/ai/run')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer cf-token',
      'cf-aig-gateway-id': 'test-gateway'
    })
    expect(JSON.parse(init.body as string)).toEqual(buildCloudflareDecisionRunBody(makeRequest()))
    expect(response.answers).toHaveLength(3)
    expect(response.usage).toMatchObject({ inputTokens: 100, outputTokens: 0, totalTokens: 100 })
  })

  it('merges catalog-discovered decision models over the built-in catalog', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: [
            {
              model_id: 'acme/future-decision',
              name: 'Future Decision',
              modality: 'text-generation',
              author: 'acme',
              request_formats: null,
              metadata: {
                API: 'Decisions',
                'Input modalities': 'Text, image',
                'Maximum questions': '42'
              },
              pricing: { 'Input tokens (per 1M)': 0.2 },
              context_length: 128000
            }
          ],
          result_info: { count: 1, page: 1, per_page: 100, total_count: 1 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', mockFetch)

    const discovery = await discoverCloudflareDecisionModels()
    const future = discovery.models.find((model) => model.id === 'acme/future-decision')

    expect(future).toMatchObject({
      name: 'Future Decision',
      vendor: 'acme',
      dialect: 'system-one',
      inputModalities: ['text', 'image'],
      maxQuestions: 42,
      contextLength: 128000,
      inputPricePerMillion: 0.2
    })
    expect(discovery.catalogLive).toBe(true)
    expect(discovery.models.some((model) => model.id === '@cf/cloudflare/clef-2')).toBe(true)
  })
})
