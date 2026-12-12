import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import type { DecisionCriterion, DecisionQuestion, DecisionQuestionType } from '@renderer/types/decision'
import { Button, Input, Select } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  question: DecisionQuestion
  onChange: (question: DecisionQuestion) => void
  onRemove: () => void
}

const QuestionEditor: FC<Props> = ({ question, onChange, onRemove }) => {
  const { t } = useTranslation()

  const updateType = (type: DecisionQuestionType) => {
    if (type === 'boolean') {
      onChange({ id: question.id, instructions: question.instructions, type })
      return
    }
    const existingCriteria = 'criteria' in question ? question.criteria : []
    onChange({
      id: question.id,
      instructions: question.instructions,
      type,
      criteria:
        existingCriteria.length >= 2
          ? existingCriteria
          : [
              { value: type === 'choice' ? 'option_a' : 'Low', description: '' },
              { value: type === 'choice' ? 'option_b' : 'High', description: '' }
            ]
    })
  }

  const updateCriterion = (index: number, patch: Partial<DecisionCriterion>) => {
    if (question.type === 'boolean') return
    onChange({
      ...question,
      criteria: question.criteria.map((criterion, criterionIndex) =>
        criterionIndex === index ? { ...criterion, ...patch } : criterion
      )
    })
  }

  const addCriterion = () => {
    if (question.type === 'boolean') return
    onChange({
      ...question,
      criteria: [...question.criteria, { value: '', description: '' }]
    })
  }

  const removeCriterion = (index: number) => {
    if (question.type === 'boolean' || question.criteria.length <= 2) return
    onChange({
      ...question,
      criteria: question.criteria.filter((_, criterionIndex) => criterionIndex !== index)
    })
  }

  return (
    <Container>
      <Header>
        <TypeSelect
          value={question.type}
          onChange={updateType}
          options={[
            { value: 'boolean', label: t('decisions.question.type.boolean') },
            { value: 'choice', label: t('decisions.question.type.choice') },
            { value: 'score', label: t('decisions.question.type.score') }
          ]}
        />
        <Button type="text" danger icon={<DeleteOutlined />} onClick={onRemove} aria-label={t('common.delete')} />
      </Header>
      <FieldLabel>{t('decisions.question.id')}</FieldLabel>
      <Input
        value={question.id}
        placeholder="is_urgent"
        spellCheck={false}
        onChange={(event) => onChange({ ...question, id: event.target.value })}
      />
      <FieldLabel>{t('decisions.question.instructions')}</FieldLabel>
      <Input.TextArea
        value={question.instructions}
        placeholder={t('decisions.question.instructions_placeholder')}
        autoSize={{ minRows: 2, maxRows: 5 }}
        onChange={(event) => onChange({ ...question, instructions: event.target.value })}
      />
      {question.type !== 'boolean' && (
        <>
          <CriteriaHeader>
            <FieldLabel>
              {question.type === 'choice' ? t('decisions.question.options') : t('decisions.question.levels')}
            </FieldLabel>
            <Button type="text" size="small" icon={<PlusOutlined />} onClick={addCriterion}>
              {t('decisions.question.add_option')}
            </Button>
          </CriteriaHeader>
          {question.criteria.map((criterion, index) => (
            <CriterionRow key={index}>
              <Input
                value={criterion.value}
                placeholder={question.type === 'choice' ? 'billing' : t('decisions.question.level_placeholder')}
                spellCheck={false}
                onChange={(event) => updateCriterion(index, { value: event.target.value })}
              />
              <Input
                value={criterion.description}
                placeholder={t('decisions.question.description_placeholder')}
                onChange={(event) => updateCriterion(index, { description: event.target.value })}
              />
              <Button
                type="text"
                danger
                disabled={question.criteria.length <= 2}
                icon={<DeleteOutlined />}
                onClick={() => removeCriterion(index)}
                aria-label={t('common.delete')}
              />
            </CriterionRow>
          ))}
        </>
      )}
    </Container>
  )
}

const Container = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background-soft);
`

const Header = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
`

const TypeSelect = styled(Select<DecisionQuestionType>)`
  min-width: 130px;
`

const FieldLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-2);
`

const CriteriaHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 2px;
`

const CriterionRow = styled.div`
  display: grid;
  grid-template-columns: minmax(100px, 0.7fr) minmax(160px, 1.3fr) 32px;
  gap: 8px;
  align-items: center;
`

export default QuestionEditor
