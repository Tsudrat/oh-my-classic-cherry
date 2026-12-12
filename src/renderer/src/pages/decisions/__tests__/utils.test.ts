import { describe, expect, it } from 'vitest'

import { createDecisionQuestion, formatPercent, formatTokenCount, parseDecisionStateText } from '../utils'

describe('decision playground utils', () => {
  it('parses valid JSON shared input and otherwise preserves text', () => {
    expect(parseDecisionStateText('{"ticket":{"id":"A-104"}}')).toEqual({ ticket: { id: 'A-104' } })
    expect(parseDecisionStateText('[1,2]')).toEqual([1, 2])
    expect(parseDecisionStateText('{not valid json')).toBe('{not valid json')
    expect(parseDecisionStateText('plain support ticket')).toBe('plain support ticket')
  })

  it('creates typed question templates', () => {
    expect(createDecisionQuestion('boolean', 0)).toEqual({ id: 'boolean_1', type: 'boolean', instructions: '' })
    expect(createDecisionQuestion('choice', 1)).toMatchObject({
      id: 'choice_2',
      type: 'choice',
      criteria: [{ value: 'option_a' }, { value: 'option_b' }]
    })
    expect(createDecisionQuestion('score', 2)).toMatchObject({
      id: 'score_3',
      type: 'score',
      criteria: [{ value: 'Low' }, { value: 'High' }]
    })
  })

  it('formats display values', () => {
    expect(formatPercent(0.875)).toBe('87.5%')
    expect(formatTokenCount(128000)).toBe((128000).toLocaleString())
    expect(formatTokenCount(undefined)).toBe('—')
  })
})
