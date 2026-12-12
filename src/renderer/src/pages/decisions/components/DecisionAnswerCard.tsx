import { InfoCircleOutlined } from '@ant-design/icons'
import type { DecisionAnswer, DecisionQuestion } from '@renderer/types/decision'
import { Tooltip, Typography } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { formatPercent } from '../utils'

interface Props {
  answer: DecisionAnswer
  question?: DecisionQuestion
}

const answerTypeLabelKeys = {
  boolean: 'decisions.question.type.boolean',
  choice: 'decisions.question.type.choice',
  score: 'decisions.question.type.score',
  refusal: 'decisions.result.refusal_type'
} as const

const DecisionAnswerCard: FC<Props> = ({ answer, question }) => {
  const { t } = useTranslation()

  return (
    <Container>
      <Header>
        <QuestionTitle>{answer.questionId}</QuestionTitle>
        <TypeBadge>{t(answerTypeLabelKeys[answer.type])}</TypeBadge>
      </Header>
      {question?.instructions ? <Instructions>{question.instructions}</Instructions> : null}

      {answer.type === 'boolean' && (
        <>
          <MainValue>{formatPercent(answer.probability)}</MainValue>
          <DistributionRow>
            <DistributionLabel>{t('decisions.result.yes')}</DistributionLabel>
            <DistributionTrack>
              <DistributionFill $percent={answer.probability * 100} />
            </DistributionTrack>
            <DistributionValue>{formatPercent(answer.probability)}</DistributionValue>
          </DistributionRow>
          <DistributionRow>
            <DistributionLabel>{t('decisions.result.no')}</DistributionLabel>
            <DistributionTrack>
              <DistributionFill $percent={(1 - answer.probability) * 100} />
            </DistributionTrack>
            <DistributionValue>{formatPercent(1 - answer.probability)}</DistributionValue>
          </DistributionRow>
        </>
      )}

      {answer.type === 'choice' && (
        <>
          <MainValue>{answer.choice}</MainValue>
          {getChoiceEntries(answer, question).map(([label, probability]) => (
            <DistributionRow key={label}>
              <DistributionLabel title={label}>{label}</DistributionLabel>
              <DistributionTrack>
                <DistributionFill $percent={probability * 100} />
              </DistributionTrack>
              <DistributionValue>{formatPercent(probability)}</DistributionValue>
            </DistributionRow>
          ))}
        </>
      )}

      {answer.type === 'score' && (
        <>
          <MainValue>
            {answer.score.toFixed(2)}
            {question?.type === 'score' && question.criteria.length > 0 ? ` / ${question.criteria.length - 1}` : ''}
          </MainValue>
          {getScoreEntries(answer, question).map(([label, probability]) => (
            <DistributionRow key={label}>
              <DistributionLabel title={label}>{label}</DistributionLabel>
              <DistributionTrack>
                <DistributionFill $percent={probability * 100} />
              </DistributionTrack>
              <DistributionValue>{formatPercent(probability)}</DistributionValue>
            </DistributionRow>
          ))}
        </>
      )}

      {answer.type === 'refusal' && <Instructions>{t('decisions.result.refused')}</Instructions>}

      {'confidence' in answer && answer.confidence !== undefined && (
        <ConfidenceText>
          {t('decisions.result.confidence')}: {formatPercent(answer.confidence)}
          <Tooltip title={t('decisions.result.confidence_hint')}>
            <InfoCircleOutlined />
          </Tooltip>
        </ConfidenceText>
      )}
    </Container>
  )
}

function getChoiceEntries(answer: Extract<DecisionAnswer, { type: 'choice' }>, question?: DecisionQuestion) {
  const criteria = question && question.type === 'choice' ? question.criteria : []
  const labels = criteria.length > 0 ? criteria.map((criterion) => criterion.value) : Object.keys(answer.probabilities)
  return labels.map((label): [string, number] => [label, answer.probabilities[label] ?? 0])
}

function getScoreEntries(answer: Extract<DecisionAnswer, { type: 'score' }>, question?: DecisionQuestion) {
  const criteria = question && question.type === 'score' ? question.criteria : []
  if (criteria.length === 0) {
    return Object.entries(answer.probabilities).map(([key, probability]): [string, number] => [
      answer.legend[key] || key,
      probability
    ])
  }
  return criteria.map((criterion, index): [string, number] => [
    criterion.value,
    answer.probabilities[String(index)] ?? answer.probabilities[criterion.value] ?? 0
  ])
}

const Container = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background-soft);
`

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`

const QuestionTitle = styled(Typography.Text)`
  font-weight: 700;
  color: var(--color-text);
`

const TypeBadge = styled.span`
  padding: 2px 7px;
  border-radius: 999px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 11px;
  white-space: nowrap;
`

const Instructions = styled.div`
  color: var(--color-text-2);
  font-size: 12px;
`

const MainValue = styled.div`
  font-size: 24px;
  line-height: 1.2;
  font-weight: 700;
  color: var(--color-text);
  overflow-wrap: anywhere;
`

const DistributionRow = styled.div`
  display: grid;
  grid-template-columns: minmax(80px, 140px) 1fr 52px;
  align-items: center;
  gap: 8px;
`

const DistributionLabel = styled.div`
  color: var(--color-text-2);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const DistributionTrack = styled.div`
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--color-background-mute);
`

const DistributionFill = styled.div<{ $percent: number }>`
  width: ${({ $percent }) => Math.max(0, Math.min(100, $percent))}%;
  height: 100%;
  border-radius: 999px;
  background: var(--color-primary);
`

const DistributionValue = styled.div`
  text-align: right;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
`

const ConfidenceText = styled.div`
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-3);
  font-size: 12px;
`

export default DecisionAnswerCard
