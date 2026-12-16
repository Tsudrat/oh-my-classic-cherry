import { formatCitationsFromBlock } from '@renderer/store/messageBlock'
import { WEB_SEARCH_SOURCE } from '@renderer/types'
import { type CitationMessageBlock, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

function createCitationBlock(results: unknown[]): CitationMessageBlock {
  return {
    id: 'citation-1',
    messageId: 'message-1',
    type: MessageBlockType.CITATION,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: MessageBlockStatus.SUCCESS,
    response: { source: WEB_SEARCH_SOURCE.AISDK, results: results as never }
  }
}

describe('formatCitationsFromBlock', () => {
  it('surfaces DeepSeek source snippets and tolerates malformed source URLs', () => {
    const citations = formatCitationsFromBlock(
      createCitationBlock([
        {
          type: 'source',
          sourceType: 'url',
          id: 'source-1',
          url: 'https://example.com/news',
          title: 'Example News',
          providerMetadata: { deepseek: { snippet: 'DeepSeek result snippet' } }
        },
        {
          type: 'source',
          sourceType: 'url',
          id: 'source-2',
          url: 'not a url'
        }
      ])
    )

    expect(citations[0]).toEqual(
      expect.objectContaining({
        url: 'https://example.com/news',
        title: 'Example News',
        content: 'DeepSeek result snippet'
      })
    )
    expect(citations[1]).toEqual(expect.objectContaining({ url: 'not a url', hostname: 'not a url' }))
  })
})
