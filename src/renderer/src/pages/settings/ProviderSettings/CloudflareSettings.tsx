import type { Provider } from '@renderer/types'
import {
  buildCloudflareApiHost,
  CLOUDFLARE_DEFAULT_GATEWAY_ID,
  getCloudflareGatewayId,
  parseCloudflareAccountId,
  withCloudflareGatewayId
} from '@renderer/utils/cloudflare'
import { Input } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  provider: Provider
  updateProvider: (updates: Partial<Provider>) => void
}

const CloudflareSettings: FC<Props> = ({ provider, updateProvider }) => {
  const { t } = useTranslation()
  const [accountId, setAccountId] = useState(() => parseCloudflareAccountId(provider.apiHost))
  const [gatewayId, setGatewayId] = useState(() => getCloudflareGatewayId(provider))

  useEffect(() => {
    setAccountId(parseCloudflareAccountId(provider.apiHost))
    setGatewayId(getCloudflareGatewayId(provider))
  }, [provider])

  const commit = (nextAccountId = accountId, nextGatewayId = gatewayId) => {
    const trimmedAccountId = nextAccountId.trim()
    const trimmedGatewayId = nextGatewayId.trim() || CLOUDFLARE_DEFAULT_GATEWAY_ID

    updateProvider({
      apiHost: buildCloudflareApiHost(trimmedAccountId),
      extra_headers: withCloudflareGatewayId(provider.extra_headers, trimmedGatewayId)
    })
  }

  return (
    <Fields>
      <Field>
        <FieldLabel>{t('settings.provider.cloudflare.account_id')}</FieldLabel>
        <Input
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
          onBlur={() => commit()}
          spellCheck={false}
        />
      </Field>
      <Field>
        <FieldLabel>{t('settings.provider.cloudflare.gateway_id')}</FieldLabel>
        <Input
          value={gatewayId}
          placeholder={CLOUDFLARE_DEFAULT_GATEWAY_ID}
          onChange={(event) => setGatewayId(event.target.value)}
          onBlur={() => commit()}
          spellCheck={false}
        />
      </Field>
    </Fields>
  )
}

const Fields = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(140px, 0.6fr);
  gap: 10px;
  margin-top: 5px;

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
`

const Field = styled.label`
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
`

const FieldLabel = styled.span`
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-2);
`

export default CloudflareSettings
