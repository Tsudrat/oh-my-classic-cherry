import { LegacyOpenTelemetry } from '@ai-sdk/otel'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import type { Span, SpanOptions, Tracer } from '@opentelemetry/api'
import { streamText } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'

type RecordedSpan = Span & {
  attributes: Record<string, unknown>
  ended: boolean
}

function createSpan(name: string, options: SpanOptions | undefined, spans: RecordedSpan[]): RecordedSpan {
  const attributes: Record<string, unknown> = { ...options?.attributes }
  const events: Array<{ name: string; attrs?: unknown }> = []
  const state = { ended: false }
  const span = {
    name,
    attributes,
    events,
    get ended() {
      return state.ended
    },
    spanContext: () => ({ traceId: 'trace-id', spanId: `span-${spans.length + 1}`, traceFlags: 1 }),
    setAttribute(key: string, value: unknown) {
      attributes[key] = value
    },
    setAttributes(nextAttributes: Record<string, unknown>) {
      Object.assign(attributes, nextAttributes)
    },
    addEvent(eventName: string, attrs?: unknown) {
      events.push({ name: eventName, attrs })
    },
    setStatus() {},
    recordException() {},
    updateName() {},
    isRecording() {
      return !state.ended
    },
    end() {
      state.ended = true
    }
  } as unknown as RecordedSpan
  spans.push(span)
  return span
}

function createTracer(spans: RecordedSpan[]): Tracer {
  return {
    startSpan: (name: string, options?: SpanOptions) => createSpan(name, options, spans),
    startActiveSpan: (
      name: string,
      optionsOrFn: SpanOptions | ((span: Span) => unknown),
      maybeFn?: (span: Span) => unknown
    ) => {
      const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn
      const options = typeof optionsOrFn === 'function' ? undefined : optionsOrFn
      return fn?.(createSpan(name, options, spans))
    }
  } as unknown as Tracer
}

describe('AI SDK 7 telemetry integration', () => {
  it('emits legacy-compatible spans with token usage through LegacyOpenTelemetry', async () => {
    const spans: RecordedSpan[] = []
    const model = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-model',
      doStream: {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            controller.enqueue({
              type: 'response-metadata',
              id: 'response-id',
              modelId: 'mock-model',
              timestamp: new Date(0)
            })
            controller.enqueue({ type: 'text-start', id: 'text-1' })
            controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'hello' })
            controller.enqueue({ type: 'text-end', id: 'text-1' })
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 2, text: 2, reasoning: 0 }
              }
            })
            controller.close()
          }
        })
      }
    })

    const result = streamText({
      model,
      prompt: 'Say hello',
      telemetry: {
        isEnabled: true,
        functionId: 'test',
        integrations: new LegacyOpenTelemetry({ tracer: createTracer(spans) })
      }
    })

    for await (const part of result.stream) void part
    await result.usage

    expect(spans.map((span) => span.attributes['ai.operationId'])).toEqual(['ai.streamText', 'ai.streamText.doStream'])
    expect(spans[1].attributes['gen_ai.usage.input_tokens']).toBe(3)
    expect(spans[1].attributes['gen_ai.usage.output_tokens']).toBe(2)
    expect(spans.every((span) => span.ended)).toBe(true)
  })
})
