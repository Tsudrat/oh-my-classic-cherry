import { SettingHelpText, SettingHelpTextRow, SettingSubtitle } from '@renderer/pages/settings'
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
    <>
      <SettingSubtitle>{t('settings.provider.cloudflare.account_id')}</SettingSubtitle>
      <Input
        value={accountId}
        placeholder={t('settings.provider.cloudflare.account_id_placeholder')}
        onChange={(event) => setAccountId(event.target.value)}
        onBlur={() => commit()}
        spellCheck={false}
        style={{ marginTop: 5 }}
      />
      <SettingHelpTextRow>
        <SettingHelpText>{t('settings.provider.cloudflare.account_id_help')}</SettingHelpText>
      </SettingHelpTextRow>

      <SettingSubtitle style={{ marginTop: 12 }}>{t('settings.provider.cloudflare.gateway_id')}</SettingSubtitle>
      <Input
        value={gatewayId}
        placeholder={CLOUDFLARE_DEFAULT_GATEWAY_ID}
        onChange={(event) => setGatewayId(event.target.value)}
        onBlur={() => commit()}
        spellCheck={false}
        style={{ marginTop: 5 }}
      />
      <SettingHelpTextRow>
        <SettingHelpText>{t('settings.provider.cloudflare.gateway_id_help')}</SettingHelpText>
      </SettingHelpTextRow>
    </>
  )
}

export default CloudflareSettings
