import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const normalizeThinkingTime = (value?: number) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

const splitThinkingLabel = (label: string) => {
  const match = label.match(/^(.*?)(\s*[\uFF08(].*[\uFF09)])$/)
  return match ? { title: match[1], meta: match[2] } : { title: label, meta: '' }
}

export const ThinkingTimeSeconds = memo(
  ({ blockThinkingTime, isThinking }: { blockThinkingTime: number; isThinking: boolean }) => {
    const { t } = useTranslation()
    const [displayTime, setDisplayTime] = useState(() => normalizeThinkingTime(blockThinkingTime))
    const latestThinkingTimeRef = useRef(normalizeThinkingTime(blockThinkingTime))
    const timerBaseRef = useRef<{ elapsed: number; startedAt: number } | null>(null)

    useEffect(() => {
      latestThinkingTimeRef.current = normalizeThinkingTime(blockThinkingTime)
    }, [blockThinkingTime])

    useEffect(() => {
      if (!isThinking) {
        timerBaseRef.current = null
        setDisplayTime(latestThinkingTimeRef.current)
        return
      }

      if (!timerBaseRef.current) {
        const elapsed = latestThinkingTimeRef.current
        timerBaseRef.current = {
          elapsed,
          startedAt: performance.now()
        }
      }

      const updateDisplayTime = () => {
        const base = timerBaseRef.current
        if (!base) return
        setDisplayTime(base.elapsed + performance.now() - base.startedAt)
      }

      updateDisplayTime()
      const timer = window.setInterval(updateDisplayTime, 100)

      return () => {
        window.clearInterval(timer)
      }
    }, [isThinking])

    const thinkingTimeSeconds = useMemo(() => {
      const safeTime = normalizeThinkingTime(displayTime)
      return ((safeTime < 1000 ? 100 : safeTime) / 1000).toFixed(1)
    }, [displayTime])

    const label = isThinking
      ? t('chat.thinking', {
          seconds: thinkingTimeSeconds
        })
      : t('chat.deeply_thought', {
          seconds: thinkingTimeSeconds
        })
    const { title, meta } = splitThinkingLabel(label)

    if (!meta) {
      return label
    }

    return (
      <>
        <span className="thinking-title-main">{title}</span>
        {meta && <span className="thinking-title-meta">{meta}</span>}
      </>
    )
  }
)

ThinkingTimeSeconds.displayName = 'ThinkingTimeSeconds'
