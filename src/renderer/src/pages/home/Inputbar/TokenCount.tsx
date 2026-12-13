import { HStack, VStack } from '@renderer/components/Layout'
import MaxContextCount from '@renderer/components/MaxContextCount'
import { useSettings } from '@renderer/hooks/useSettings'
import type { NextContextEstimate } from '@renderer/services/TokenService'
import { Divider, Popover } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = {
  estimate: NextContextEstimate
  maxContextCount: number
} & React.HTMLAttributes<HTMLDivElement>

const numberFormat = new Intl.NumberFormat()

function formatTokens(tokens: number): string {
  return numberFormat.format(Math.max(0, Math.round(tokens)))
}

function ringColor(ratio?: number): string {
  if (ratio === undefined) return 'var(--color-text-3)'
  if (ratio >= 0.9) return 'var(--color-error)'
  if (ratio >= 0.7) return 'var(--color-warning)'
  return 'var(--color-primary)'
}

const TokenCount: FC<Props> = ({ estimate, maxContextCount }) => {
  const { t } = useTranslation()
  const { showInputEstimatedTokens } = useSettings()

  if (!showInputEstimatedTokens) {
    return null
  }

  const ratio = estimate.contextWindow ? estimate.totalTokens / estimate.contextWindow : undefined
  const percent = ratio === undefined ? undefined : Math.round(ratio * 100)
  const circumference = 2 * Math.PI * 7.5
  const progress = ratio === undefined ? 0 : Math.min(ratio, 1)
  const color = ringColor(ratio)

  const detailRow = (label: string, value: React.ReactNode, estimated = false) => (
    <HStack justifyContent="space-between" w="100%" gap="16px">
      <DetailLabel>{label}</DetailLabel>
      <DetailValue>
        {estimated && '~'}
        {value}
      </DetailValue>
    </HStack>
  )

  const PopoverContent = () => (
    <VStack w="215px" gap="5px">
      {detailRow(t('chat.input.context_estimate.next_prompt'), formatTokens(estimate.totalTokens), true)}
      <Divider style={{ margin: '3px 0' }} />
      {detailRow(t('chat.input.context_estimate.system_tools'), formatTokens(estimate.systemTokens), true)}
      {detailRow(t('chat.input.context_estimate.history'), formatTokens(estimate.historyTokens), true)}
      {detailRow(t('chat.input.context_estimate.draft'), formatTokens(estimate.draftTokens), true)}
      <Divider style={{ margin: '3px 0' }} />
      {detailRow(
        t('chat.input.context_estimate.context_window'),
        estimate.contextWindow ? formatTokens(estimate.contextWindow) : t('chat.input.context_estimate.unknown')
      )}
      {detailRow(
        t('chat.input.context_estimate.messages'),
        <HStack style={{ alignItems: 'center' }}>
          {estimate.messageCount}
          <SlashSeparatorSpan>/</SlashSeparatorSpan>
          <MaxContextCount maxContext={maxContextCount} size={12} />
        </HStack>
      )}
      {detailRow(
        t('chat.input.context_estimate.basis'),
        estimate.anchored ? t('chat.input.context_estimate.anchored') : t('chat.input.context_estimate.estimated')
      )}
    </VStack>
  )

  return (
    <Container>
      <Popover content={PopoverContent} arrow={false} trigger={['hover', 'click']} placement="topRight">
        <RingButton
          type="button"
          $color={color}
          aria-label={`${t('chat.input.context_estimate.next_prompt')}: ${formatTokens(estimate.totalTokens)}`}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle className="ring-track" cx="10" cy="10" r="7.5" />
            {ratio !== undefined && (
              <circle
                className="ring-progress"
                cx="10"
                cy="10"
                r="7.5"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - progress)}
              />
            )}
          </svg>
          <RingText>{percent === undefined ? '~' : percent > 99 ? '99+' : `${percent}%`}</RingText>
        </RingButton>
      </Popover>
    </Container>
  )
}

const Container = styled.div`
  z-index: 10;
  display: flex;
  align-items: center;
  user-select: none;
  @media (max-width: 800px) {
    display: none;
  }
`

const RingButton = styled.button<{ $color: string }>`
  position: relative;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: ${(props) => props.$color};
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;

  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    transform: rotate(-90deg);
  }

  circle {
    fill: none;
    stroke-width: 2.2;
  }

  .ring-track {
    stroke: var(--color-border);
  }

  .ring-progress {
    stroke: currentColor;
    stroke-linecap: round;
    transition:
      stroke-dashoffset 0.2s ease,
      color 0.2s ease;
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
`

const RingText = styled.span`
  position: relative;
  z-index: 1;
  font-size: 6.5px;
  line-height: 1;
  font-weight: 600;
  letter-spacing: -0.2px;
  color: var(--color-text-2);
  transform: translateY(0.2px);
`

const DetailLabel = styled.div`
  font-size: 12px;
  color: var(--color-text-2);
`

const DetailValue = styled.div`
  font-size: 12px;
  color: var(--color-text-1);
  font-variant-numeric: tabular-nums;
`

const SlashSeparatorSpan = styled.span`
  margin-left: 2px;
  margin-right: 2px;
`

export default TokenCount
