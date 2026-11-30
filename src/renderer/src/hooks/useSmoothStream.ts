import { useCallback, useEffect, useRef } from 'react'

interface UseSmoothStreamOptions {
  onUpdate: (text: string) => void
  streamDone: boolean
  minDelay?: number
  initialText?: string
}

const languages = ['en-US', 'de-DE', 'es-ES', 'zh-CN', 'zh-TW', 'ja-JP', 'ru-RU', 'el-GR', 'fr-FR', 'pt-PT', 'ro-RO']
const segmenter = new Intl.Segmenter(languages)

const commitIntervalForLength = (length: number) => {
  if (length < 2_000) return 48
  if (length < 8_000) return 100
  if (length < 20_000) return 160
  return 240
}

export const useSmoothStream = ({ onUpdate, streamDone, minDelay = 10, initialText = '' }: UseSmoothStreamOptions) => {
  const chunkQueueRef = useRef<string[]>([])
  const queueStartRef = useRef(0)
  const animationFrameRef = useRef<number | null>(null)
  const displayedTextRef = useRef<string>(initialText)
  const lastUpdateTimeRef = useRef<number>(0)
  const lastCommitTimeRef = useRef<number>(Number.NEGATIVE_INFINITY)
  const lastCommittedTextRef = useRef<string>(initialText)
  const onUpdateRef = useRef(onUpdate)
  const streamDoneRef = useRef(streamDone)
  const minDelayRef = useRef(minDelay)

  useEffect(() => {
    onUpdateRef.current = onUpdate
    streamDoneRef.current = streamDone
    minDelayRef.current = minDelay
  })

  const queueLength = useCallback(() => chunkQueueRef.current.length - queueStartRef.current, [])

  const compactQueue = useCallback(() => {
    const queue = chunkQueueRef.current
    const start = queueStartRef.current
    if (start >= queue.length) {
      queue.length = 0
      queueStartRef.current = 0
    } else if (start > 512 && start * 2 >= queue.length) {
      queue.splice(0, start)
      queueStartRef.current = 0
    }
  }, [])

  const commitDisplayedText = useCallback((currentTime: number) => {
    const text = displayedTextRef.current
    if (text === lastCommittedTextRef.current) return
    onUpdateRef.current(text)
    lastCommittedTextRef.current = text
    lastCommitTimeRef.current = currentTime
  }, [])

  const renderLoop = useCallback(
    function renderFrame(currentTime: number) {
      animationFrameRef.current = null

      const available = queueLength()

      if (available === 0) {
        if (streamDoneRef.current) {
          commitDisplayedText(currentTime)
          return
        }
        if (currentTime - lastCommitTimeRef.current >= commitIntervalForLength(displayedTextRef.current.length)) {
          commitDisplayedText(currentTime)
        }
        animationFrameRef.current = requestAnimationFrame(renderFrame)
        return
      }

      if (currentTime - lastUpdateTimeRef.current < minDelayRef.current) {
        animationFrameRef.current = requestAnimationFrame(renderFrame)
        return
      }
      lastUpdateTimeRef.current = currentTime

      let charsToRenderCount = Math.max(1, Math.floor(available / 5))
      if (streamDoneRef.current) {
        charsToRenderCount = available
      }
      charsToRenderCount = Math.min(charsToRenderCount, available)

      const queue = chunkQueueRef.current
      const start = queueStartRef.current
      displayedTextRef.current += queue.slice(start, start + charsToRenderCount).join('')
      queueStartRef.current = start + charsToRenderCount
      compactQueue()

      const isFinalUpdate = streamDoneRef.current && queueLength() === 0
      const commitInterval = commitIntervalForLength(displayedTextRef.current.length)
      if (isFinalUpdate || currentTime - lastCommitTimeRef.current >= commitInterval) {
        commitDisplayedText(currentTime)
      }

      if (queueLength() > 0 || !streamDoneRef.current) {
        animationFrameRef.current = requestAnimationFrame(renderFrame)
      }
    },
    [commitDisplayedText, compactQueue, queueLength]
  )

  const ensureLoop = useCallback(() => {
    if (animationFrameRef.current === null) {
      animationFrameRef.current = requestAnimationFrame(renderLoop)
    }
  }, [renderLoop])

  const addChunk = useCallback(
    (chunk: string) => {
      const chars = Array.from(segmenter.segment(chunk), (part) => part.segment)
      if (chars.length === 0) return
      chunkQueueRef.current.push(...chars)
      ensureLoop()
    },
    [ensureLoop]
  )

  const reset = useCallback(
    (newText = '') => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current)
        animationFrameRef.current = null
      }
      chunkQueueRef.current = []
      queueStartRef.current = 0
      displayedTextRef.current = newText
      lastUpdateTimeRef.current = 0
      lastCommitTimeRef.current = performance.now()
      lastCommittedTextRef.current = newText
      onUpdateRef.current(newText)
      ensureLoop()
    },
    [ensureLoop]
  )

  useEffect(() => {
    ensureLoop()
    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current)
        animationFrameRef.current = null
      }
    }
  }, [ensureLoop])

  return { addChunk, reset }
}
