export type DecisionQuestionType = 'boolean' | 'choice' | 'score'

export type DecisionCriterion = {
  value: string
  description?: string
}

export type DecisionQuestionBase = {
  id: string
  instructions: string
}

export type DecisionBooleanQuestion = DecisionQuestionBase & {
  type: 'boolean'
}

export type DecisionChoiceQuestion = DecisionQuestionBase & {
  type: 'choice'
  criteria: DecisionCriterion[]
}

export type DecisionScoreQuestion = DecisionQuestionBase & {
  type: 'score'
  criteria: DecisionCriterion[]
}

export type DecisionQuestion = DecisionBooleanQuestion | DecisionChoiceQuestion | DecisionScoreQuestion

export type DecisionRequest = {
  model: string
  state: unknown
  questions: DecisionQuestion[]
}

export type DecisionBooleanAnswer = {
  questionId: string
  type: 'boolean'
  probability: number
  confidence?: number
}

export type DecisionChoiceAnswer = {
  questionId: string
  type: 'choice'
  choice: string
  probabilities: Record<string, number>
  confidence?: number
}

export type DecisionScoreAnswer = {
  questionId: string
  type: 'score'
  score: number
  probabilities: Record<string, number>
  legend: Record<string, string>
  confidence?: number
}

export type DecisionRefusalAnswer = {
  questionId: string
  type: 'refusal'
}

export type DecisionAnswer = DecisionBooleanAnswer | DecisionChoiceAnswer | DecisionScoreAnswer | DecisionRefusalAnswer

export type DecisionUsage = {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export type DecisionResponse = {
  model: string
  requestModel: string
  answers: DecisionAnswer[]
  usage?: DecisionUsage
  latencyMs: number
  raw: unknown
}

export type DecisionDialect = 'system-one' | 'openai' | 'gemini'

export type DecisionModelDefinition = {
  id: string
  name: string
  vendor: string
  dialect: DecisionDialect
  description?: string
  inputModalities: string[]
  maxQuestions?: number
  contextLength?: number
  inputPricePerMillion?: number
}

export type DecisionRecipe = {
  model: string
  stateText: string
  questions: DecisionQuestion[]
}

export type DecisionRunRecord = {
  id: string
  createdAt: number
  recipe: DecisionRecipe
  response: DecisionResponse
}
