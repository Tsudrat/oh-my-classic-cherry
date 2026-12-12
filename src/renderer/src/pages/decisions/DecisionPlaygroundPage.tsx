import { CopyOutlined, PlayCircleOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons'
import { loggerService } from '@logger'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import { useProvider } from '@renderer/hooks/useProvider'
import {
  buildCloudflareDecisionRunBody,
  CLOUDFLARE_DECISION_MODELS,
  discoverCloudflareDecisionModels,
  getCloudflareDecisionModel,
  runCloudflareDecision
} from '@renderer/services/decision/cloudflare'
import { SystemProviderIds } from '@renderer/types'
import type {
  DecisionModelDefinition,
  DecisionQuestion,
  DecisionQuestionType,
  DecisionResponse,
  DecisionRunRecord
} from '@renderer/types/decision'
import { uuid } from '@renderer/utils'
import { parseCloudflareAccountId } from '@renderer/utils/cloudflare'
import { isAbortError } from '@renderer/utils/error'
import { Alert, AutoComplete, Button, Collapse, Empty, Input, Tooltip, Typography } from 'antd'
import { CirclePause, FolderClock } from 'lucide-react'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

import DecisionAnswerCard from './components/DecisionAnswerCard'
import DecisionHistoryDrawer from './components/DecisionHistoryDrawer'
import QuestionEditor from './components/QuestionEditor'
import {
  appendDecisionHistory,
  createDecisionQuestion,
  DECISION_HISTORY_KEY,
  formatTokenCount,
  loadDecisionHistory,
  loadDecisionRecipe,
  parseDecisionStateText,
  saveDecisionRecipe
} from './utils'

const logger = loggerService.withContext('DecisionPlaygroundPage')

const DecisionPlaygroundPage: FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { provider } = useProvider(SystemProviderIds.cloudflare)

  const initialRecipe = useMemo(() => loadDecisionRecipe(), [])
  const [modelId, setModelId] = useState(initialRecipe.model)
  const [stateText, setStateText] = useState(initialRecipe.stateText)
  const [questions, setQuestions] = useState<DecisionQuestion[]>(initialRecipe.questions)
  const [models, setModels] = useState<DecisionModelDefinition[]>(CLOUDFLARE_DECISION_MODELS)
  const [response, setResponse] = useState<DecisionResponse | null>(null)
  const [responseQuestions, setResponseQuestions] = useState<DecisionQuestion[]>([])
  const [history, setHistory] = useState<DecisionRunRecord[]>(() => loadDecisionHistory())
  const [historyOpen, setHistoryOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const configured = Boolean(parseCloudflareAccountId(provider.apiHost) && provider.apiKey?.trim())

  useEffect(() => {
    const timer = setTimeout(() => saveDecisionRecipe({ model: modelId, stateText, questions }), 300)
    return () => clearTimeout(timer)
  }, [modelId, questions, stateText])

  useEffect(() => {
    const abortController = new AbortController()
    discoverCloudflareDecisionModels(provider, abortController.signal)
      .then((discoveredModels) => {
        if (!abortController.signal.aborted) setModels(discoveredModels)
      })
      .catch((discoveryError) => {
        if (!abortController.signal.aborted) {
          logger.warn('Failed to refresh Cloudflare decision models', { error: discoveryError })
        }
      })
    return () => abortController.abort()
  }, [provider])

  const selectedModel = useMemo(
    () => models.find((model) => model.id === modelId) ?? getCloudflareDecisionModel(modelId),
    [modelId, models]
  )

  const modelOptions = useMemo(
    () =>
      models.map((model) => ({
        value: model.id,
        label: (
          <ModelOption>
            <ModelOptionName>{model.name}</ModelOptionName>
            <ModelOptionId>{model.id}</ModelOptionId>
          </ModelOption>
        )
      })),
    [models]
  )

  const stateValue = useMemo(() => parseDecisionStateText(stateText), [stateText])
  const requestPreview = useMemo(
    () =>
      buildCloudflareDecisionRunBody({
        model: modelId.trim(),
        state: stateValue,
        questions
      }),
    [modelId, questions, stateValue]
  )

  const responseQuestionMap = useMemo(
    () => new Map(responseQuestions.map((question) => [question.id, question])),
    [responseQuestions]
  )

  const addQuestion = useCallback((type: DecisionQuestionType) => {
    setQuestions((current) => {
      let index = current.length
      const existing = new Set(current.map((question) => question.id))
      while (existing.has(`${type}_${index + 1}`)) index += 1
      return [...current, createDecisionQuestion(type, index)]
    })
  }, [])

  const updateQuestion = useCallback((index: number, question: DecisionQuestion) => {
    setQuestions((current) => current.map((item, itemIndex) => (itemIndex === index ? question : item)))
  }, [])

  const removeQuestion = useCallback((index: number) => {
    setQuestions((current) => current.filter((_, itemIndex) => itemIndex !== index))
  }, [])

  const runDecision = useCallback(async () => {
    if (running) return
    const recipe = { model: modelId.trim(), stateText, questions }
    const abortController = new AbortController()
    abortControllerRef.current = abortController
    setRunning(true)
    setError(null)

    try {
      const result = await runCloudflareDecision(
        provider,
        {
          model: recipe.model,
          state: stateValue,
          questions
        },
        { signal: abortController.signal }
      )
      setResponse(result)
      setResponseQuestions(questions)
      const record: DecisionRunRecord = {
        id: uuid(),
        createdAt: Date.now(),
        recipe,
        response: result
      }
      setHistory(appendDecisionHistory(record))
    } catch (runError) {
      if (isAbortError(runError)) {
        setError(t('decisions.error.aborted'))
      } else {
        logger.error('Failed to run decision', runError as Error)
        setError(runError instanceof Error ? runError.message : String(runError))
      }
    } finally {
      abortControllerRef.current = null
      setRunning(false)
    }
  }, [modelId, provider, questions, running, stateText, stateValue, t])

  const stopDecision = useCallback(() => {
    abortControllerRef.current?.abort()
  }, [])

  const copyJson = useCallback(
    async (value: unknown) => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(value, null, 2))
        window.toast.success(t('common.copied'))
      } catch (copyError) {
        logger.error('Failed to copy decision JSON', copyError as Error)
        window.toast.error(t('common.copy_failed'))
      }
    },
    [t]
  )

  const restoreHistoryRecord = useCallback((record: DecisionRunRecord) => {
    setModelId(record.recipe.model)
    setStateText(record.recipe.stateText)
    setQuestions(record.recipe.questions)
    setResponse(record.response)
    setResponseQuestions(record.recipe.questions)
    setError(null)
    setHistoryOpen(false)
  }, [])

  const clearHistory = useCallback(() => {
    window.keyv.set(DECISION_HISTORY_KEY, [])
    setHistory([])
  }, [])

  const estimatedCost = useMemo(() => {
    const responseModel = response ? models.find((model) => model.id === response.requestModel) : undefined
    if (!response?.usage?.inputTokens || !responseModel?.inputPricePerMillion) return undefined
    return (response.usage.inputTokens / 1_000_000) * responseModel.inputPricePerMillion
  }, [models, response])

  return (
    <Container>
      <Navbar>
        <NavbarCenter style={{ borderRight: 'none' }}>{t('decisions.title')}</NavbarCenter>
      </Navbar>
      <Content>
        <Toolbar>
          <ToolbarGroup>
            <Button
              type="text"
              icon={<FolderClock size={18} />}
              onClick={() => setHistoryOpen(true)}
              aria-label={t('decisions.history.title')}
            />
            <Tooltip title={t('decisions.model.manual_help')}>
              <ModelAutoComplete
                value={modelId}
                options={modelOptions}
                placeholder={t('decisions.model.placeholder')}
                filterOption={(input, option) =>
                  String(option?.value ?? '')
                    .toLowerCase()
                    .includes(input.toLowerCase())
                }
                onChange={(value) => setModelId(String(value))}
              />
            </Tooltip>
            {selectedModel && (
              <ModelMeta>
                {selectedModel.vendor}
                {selectedModel.maxQuestions !== undefined
                  ? ` · ${t('decisions.model.max_questions', { count: selectedModel.maxQuestions })}`
                  : ''}
                {selectedModel.contextLength ? ` · ${formatTokenCount(selectedModel.contextLength)} ctx` : ''}
                {selectedModel.inputPricePerMillion !== undefined ? ` · $${selectedModel.inputPricePerMillion}/M` : ''}
              </ModelMeta>
            )}
          </ToolbarGroup>
          <ToolbarGroup>
            {!running ? (
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                disabled={!configured}
                loading={running}
                onClick={runDecision}>
                {t('decisions.run')}
              </Button>
            ) : (
              <Button danger type="primary" icon={<CirclePause size={14} />} onClick={stopDecision}>
                {t('common.stop')}
              </Button>
            )}
          </ToolbarGroup>
        </Toolbar>

        {!configured && (
          <Alert
            type="warning"
            showIcon
            message={t('decisions.provider.not_configured')}
            action={
              <Button
                size="small"
                icon={<SettingOutlined />}
                onClick={() => navigate('/settings/provider?id=cloudflare')}>
                {t('decisions.provider.configure')}
              </Button>
            }
          />
        )}

        <Workspace>
          <EditorPanel>
            <PanelSection>
              <SectionHeader>
                <SectionTitle>{t('decisions.input.title')}</SectionTitle>
                <SectionHint>{t('decisions.input.hint')}</SectionHint>
              </SectionHeader>
              <Input.TextArea
                value={stateText}
                placeholder={t('decisions.input.placeholder')}
                autoSize={{ minRows: 8, maxRows: 18 }}
                spellCheck={false}
                onChange={(event) => setStateText(event.target.value)}
              />
            </PanelSection>

            <PanelSection>
              <SectionHeader>
                <SectionTitle>{t('decisions.questions.title')}</SectionTitle>
                <AddQuestionButtons>
                  <Button size="small" icon={<PlusOutlined />} onClick={() => addQuestion('boolean')}>
                    {t('decisions.question.type.boolean')}
                  </Button>
                  <Button size="small" icon={<PlusOutlined />} onClick={() => addQuestion('choice')}>
                    {t('decisions.question.type.choice')}
                  </Button>
                  <Button size="small" icon={<PlusOutlined />} onClick={() => addQuestion('score')}>
                    {t('decisions.question.type.score')}
                  </Button>
                </AddQuestionButtons>
              </SectionHeader>
              <QuestionsList>
                {questions.map((question, index) => (
                  <QuestionEditor
                    key={index}
                    question={question}
                    onChange={(nextQuestion) => updateQuestion(index, nextQuestion)}
                    onRemove={() => removeQuestion(index)}
                  />
                ))}
              </QuestionsList>
            </PanelSection>

            <Collapse
              ghost
              items={[
                {
                  key: 'request',
                  label: t('decisions.request_preview'),
                  extra: (
                    <Button
                      type="text"
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={(event) => {
                        event.stopPropagation()
                        void copyJson(requestPreview)
                      }}
                    />
                  ),
                  children: <JsonPreview>{JSON.stringify(requestPreview, null, 2)}</JsonPreview>
                }
              ]}
            />
          </EditorPanel>

          <ResultsPanel>
            {error && <Alert type="error" showIcon message={error} />}
            {!response && !error && (
              <EmptyResults>
                <Empty description={t('decisions.result.empty')} />
              </EmptyResults>
            )}
            {response && (
              <>
                <ResultSummary>
                  <SummaryItem>
                    <SummaryLabel>{t('decisions.result.model')}</SummaryLabel>
                    <SummaryValue>{response.model}</SummaryValue>
                  </SummaryItem>
                  <SummaryItem>
                    <SummaryLabel>{t('decisions.result.latency')}</SummaryLabel>
                    <SummaryValue>{response.latencyMs} ms</SummaryValue>
                  </SummaryItem>
                  <SummaryItem>
                    <SummaryLabel>{t('decisions.result.input_tokens')}</SummaryLabel>
                    <SummaryValue>{formatTokenCount(response.usage?.inputTokens)}</SummaryValue>
                  </SummaryItem>
                  <SummaryItem>
                    <SummaryLabel>{t('decisions.result.output_tokens')}</SummaryLabel>
                    <SummaryValue>{formatTokenCount(response.usage?.outputTokens)}</SummaryValue>
                  </SummaryItem>
                  {estimatedCost !== undefined && (
                    <SummaryItem>
                      <SummaryLabel>{t('decisions.result.estimated_cost')}</SummaryLabel>
                      <SummaryValue>
                        ${estimatedCost < 0.01 ? estimatedCost.toFixed(6) : estimatedCost.toFixed(4)}
                      </SummaryValue>
                    </SummaryItem>
                  )}
                </ResultSummary>
                <AnswersList>
                  {response.answers.map((answer) => (
                    <DecisionAnswerCard
                      key={answer.questionId}
                      answer={answer}
                      question={responseQuestionMap.get(answer.questionId)}
                    />
                  ))}
                </AnswersList>
                <Collapse
                  ghost
                  items={[
                    {
                      key: 'raw',
                      label: t('decisions.raw_response'),
                      extra: (
                        <Button
                          type="text"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={(event) => {
                            event.stopPropagation()
                            void copyJson(response.raw)
                          }}
                        />
                      ),
                      children: <JsonPreview>{JSON.stringify(response.raw, null, 2)}</JsonPreview>
                    }
                  ]}
                />
              </>
            )}
          </ResultsPanel>
        </Workspace>
      </Content>
      <DecisionHistoryDrawer
        open={historyOpen}
        history={history}
        onClose={() => setHistoryOpen(false)}
        onClear={clearHistory}
        onSelect={restoreHistoryRecord}
      />
    </Container>
  )
}

const Container = styled.div`
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--color-background);
`

const Content = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px 16px;
  overflow: hidden;
`

const Toolbar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
`

const ToolbarGroup = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
`

const ModelAutoComplete = styled(AutoComplete)`
  width: min(420px, 44vw);
`

const ModelOption = styled.div`
  display: flex;
  flex-direction: column;
`

const ModelOptionName = styled.span`
  font-weight: 600;
`

const ModelOptionId = styled.span`
  color: var(--color-text-3);
  font-size: 11px;
`

const ModelMeta = styled(Typography.Text)`
  color: var(--color-text-3);
  font-size: 12px;
  white-space: nowrap;
`

const Workspace = styled.div`
  display: grid;
  grid-template-columns: minmax(380px, 0.95fr) minmax(380px, 1.05fr);
  gap: 14px;
  flex: 1;
  min-height: 0;

  @media (max-width: 980px) {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
`

const Panel = styled.div`
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-background);
  padding: 14px;
`

const EditorPanel = styled(Panel)`
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const ResultsPanel = styled(Panel)`
  display: flex;
  flex-direction: column;
  gap: 12px;
`

const PanelSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 9px;
`

const SectionHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
`

const SectionTitle = styled.div`
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text);
`

const SectionHint = styled.div`
  color: var(--color-text-3);
  font-size: 12px;
`

const AddQuestionButtons = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
`

const QuestionsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const JsonPreview = styled.pre`
  margin: 0;
  padding: 12px;
  overflow: auto;
  border-radius: 8px;
  background: var(--color-background-mute);
  color: var(--color-text);
  font-size: 12px;
  line-height: 1.5;
`

const EmptyResults = styled.div`
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
`

const ResultSummary = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 8px;
`

const SummaryItem = styled.div`
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px;
  border-radius: 8px;
  background: var(--color-background-soft);
  min-width: 0;
`

const SummaryLabel = styled.div`
  color: var(--color-text-3);
  font-size: 11px;
`

const SummaryValue = styled.div`
  color: var(--color-text);
  font-size: 13px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const AnswersList = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;
  align-items: start;
`

export default DecisionPlaygroundPage
