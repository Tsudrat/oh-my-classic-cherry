import type { WebSearchToolInput, WebSearchToolOutput } from '@renderer/aiCore/tools/WebSearchTool'
import Spinner from '@renderer/components/Spinner'
import type { NormalToolResponse } from '@renderer/types'
import { Typography } from 'antd'
import { BookOpen, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const { Text } = Typography

export const MessageWebSearchToolTitle = ({ toolResponse }: { toolResponse: NormalToolResponse }) => {
  const { t } = useTranslation()
  const toolInput = toolResponse.arguments as WebSearchToolInput
  const toolOutput = toolResponse.response as WebSearchToolOutput

  return toolResponse.status !== 'done' ? (
    <Spinner
      text={
        <PrepareToolWrapper>
          {t('message.searching')}
          <span>{toolInput?.additionalContext ?? ''}</span>
        </PrepareToolWrapper>
      }
    />
  ) : (
    <MessageWebSearchToolTitleTextWrapper type="secondary">
      <Search size={16} style={{ color: 'unset' }} />
      {t('message.websearch.fetch_complete', {
        count: toolOutput?.results?.length ?? 0
      })}
    </MessageWebSearchToolTitleTextWrapper>
  )
}

const compactText = (value: unknown, maxLength = 72) => {
  if (typeof value !== 'string' || !value) return ''
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value
}

const compactUrl = (value: unknown) => {
  if (typeof value !== 'string' || !value) return ''
  try {
    return new URL(value).hostname.replace(/^www\./, '')
  } catch {
    return compactText(value, 48)
  }
}

export const MessageWebResearchToolTitle = ({ toolResponse }: { toolResponse: NormalToolResponse }) => {
  const { t } = useTranslation()
  const input = (toolResponse.arguments ?? {}) as Record<string, unknown>
  const output = (toolResponse.response ?? {}) as Record<string, unknown>
  const query = compactText(input.query)
  const target = compactUrl(input.url)

  let runningText = t('message.websearch.searching_query', { query })
  let doneText = t('message.websearch.search_complete', {
    count: Array.isArray(output.results) ? output.results.length : 0
  })
  let icon = <Search size={16} style={{ color: 'unset' }} />

  if (toolResponse.tool.name === 'web_open') {
    runningText = t('message.websearch.opening_page', { target })
    doneText = t('message.websearch.open_complete')
    icon = <BookOpen size={16} style={{ color: 'unset' }} />
  } else if (toolResponse.tool.name === 'web_read_more') {
    runningText = t('message.websearch.reading_more')
    doneText = t('message.websearch.read_more_complete')
  } else if (toolResponse.tool.name === 'web_find_in_page') {
    runningText = t('message.websearch.finding_in_page', { query })
    doneText = t('message.websearch.find_in_page_complete')
  }

  return toolResponse.status !== 'done' ? (
    <Spinner text={<PrepareToolWrapper>{runningText}</PrepareToolWrapper>} />
  ) : (
    <MessageWebSearchToolTitleTextWrapper type="secondary">
      {icon}
      {doneText}
    </MessageWebSearchToolTitleTextWrapper>
  )
}

// export const MessageWebSearchToolBody = ({ toolResponse }: { toolResponse: MCPToolResponse }) => {
//   const toolOutput = toolResponse.response as WebSearchToolOutput

//   return toolResponse.status === 'done'
//     ? toolOutput?.results?.map((result, index) => (
//         <MessageWebSearchToolBodyUlWrapper key={result?.query ?? '' + index}>
//           {result.results.map((item, index) => (
//             <li key={item.url + index}>
//               <Link href={item.url}>{item.title}</Link>
//             </li>
//           ))}
//         </MessageWebSearchToolBodyUlWrapper>
//       ))
//     : null
// }

const PrepareToolWrapper = styled.span`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  padding: 5px;
  padding-left: 0;
`

const MessageWebSearchToolTitleTextWrapper = styled(Text)`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
`

// const MessageWebSearchToolBodyUlWrapper = styled.ul`
//   display: flex;
//   flex-direction: column;
//   gap: 4px;
//   padding: 0;
// `
