import type {
  DecisionQuestion,
  DecisionQuestionType,
  DecisionRecipe,
  DecisionRunRecord
} from '@renderer/types/decision'

export const DECISION_RECIPE_KEY = 'decision:playground:recipe'
export const DECISION_HISTORY_KEY = 'decision:playground:history'
export const DECISION_HISTORY_LIMIT = 20

export function createDecisionQuestion(type: DecisionQuestionType, index: number): DecisionQuestion {
  const id = `${type}_${index + 1}`
  if (type === 'boolean') {
    return {
      id,
      type,
      instructions: ''
    }
  }
  return {
    id,
    type,
    instructions: '',
    criteria:
      type === 'choice'
        ? [
            { value: 'option_a', description: '' },
            { value: 'option_b', description: '' }
          ]
        : [
            { value: 'Low', description: '' },
            { value: 'High', description: '' }
          ]
  }
}

export function createDefaultDecisionRecipe(): DecisionRecipe {
  return {
    model: '@cf/cloudflare/clef-2',
    stateText: '',
    questions: [createDecisionQuestion('boolean', 0)]
  }
}

export function parseDecisionStateText(stateText: string): unknown {
  const trimmed = stateText.trim()
  if (!trimmed) return ''
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return stateText
  try {
    return JSON.parse(trimmed)
  } catch {
    return stateText
  }
}

export function loadDecisionRecipe(): DecisionRecipe {
  const fallback = createDefaultDecisionRecipe()
  try {
    const stored = window.keyv.get(DECISION_RECIPE_KEY) as DecisionRecipe | undefined
    if (!stored || typeof stored !== 'object') return fallback
    return {
      model: typeof stored.model === 'string' && stored.model ? stored.model : fallback.model,
      stateText: typeof stored.stateText === 'string' ? stored.stateText : '',
      questions: Array.isArray(stored.questions) && stored.questions.length > 0 ? stored.questions : fallback.questions
    }
  } catch {
    return fallback
  }
}

export function saveDecisionRecipe(recipe: DecisionRecipe): void {
  window.keyv.set(DECISION_RECIPE_KEY, recipe)
}

export function loadDecisionHistory(): DecisionRunRecord[] {
  try {
    const stored = window.keyv.get(DECISION_HISTORY_KEY)
    return Array.isArray(stored) ? (stored as DecisionRunRecord[]) : []
  } catch {
    return []
  }
}

export function appendDecisionHistory(record: DecisionRunRecord): DecisionRunRecord[] {
  const next = [record, ...loadDecisionHistory()].slice(0, DECISION_HISTORY_LIMIT)
  window.keyv.set(DECISION_HISTORY_KEY, next)
  return next
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

export function formatTokenCount(value: number | undefined): string {
  return value === undefined ? '—' : value.toLocaleString()
}
