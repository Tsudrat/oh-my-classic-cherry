import type { DecisionRunRecord } from '@renderer/types/decision'
import { Button, Drawer, Empty, Popconfirm, Typography } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  open: boolean
  history: DecisionRunRecord[]
  onClose: () => void
  onClear: () => void
  onSelect: (record: DecisionRunRecord) => void
}

const DecisionHistoryDrawer: FC<Props> = ({ open, history, onClose, onClear, onSelect }) => {
  const { t } = useTranslation()

  return (
    <Drawer
      title={t('decisions.history.title')}
      open={open}
      onClose={onClose}
      width={420}
      extra={
        history.length > 0 ? (
          <Popconfirm
            title={t('common.delete_confirm')}
            okText={t('common.confirm')}
            cancelText={t('common.cancel')}
            onConfirm={onClear}>
            <Button size="small" danger>
              {t('decisions.history.clear')}
            </Button>
          </Popconfirm>
        ) : null
      }>
      {history.length === 0 ? (
        <Empty description={t('decisions.history.empty')} />
      ) : (
        <HistoryList>
          {history.map((record) => (
            <HistoryItem key={record.id} onClick={() => onSelect(record)}>
              <HistoryHeader>
                <Typography.Text strong>{record.recipe.model}</Typography.Text>
                <HistoryTime>{new Date(record.createdAt).toLocaleString()}</HistoryTime>
              </HistoryHeader>
              <HistoryPreview>{record.recipe.stateText || t('decisions.history.no_input')}</HistoryPreview>
              <HistoryMeta>
                {t('decisions.history.question_count', { count: record.recipe.questions.length })} ·{' '}
                {record.response.latencyMs} ms
              </HistoryMeta>
            </HistoryItem>
          ))}
        </HistoryList>
      )}
    </Drawer>
  )
}

const HistoryList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const HistoryItem = styled.div`
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  cursor: pointer;
  transition: border-color 0.15s ease;

  &:hover {
    border-color: var(--color-primary);
  }
`

const HistoryHeader = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
`

const HistoryTime = styled.div`
  color: var(--color-text-3);
  font-size: 12px;
  white-space: nowrap;
`

const HistoryPreview = styled.div`
  margin-top: 6px;
  color: var(--color-text-2);
  font-size: 12px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
`

const HistoryMeta = styled.div`
  margin-top: 6px;
  color: var(--color-text-3);
  font-size: 12px;
`

export default DecisionHistoryDrawer
