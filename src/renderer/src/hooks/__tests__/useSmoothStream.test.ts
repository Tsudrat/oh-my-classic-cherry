import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSmoothStream } from '../useSmoothStream'

describe('useSmoothStream', () => {
  let frameCallbacks: Map<number, FrameRequestCallback>
  let nextFrameId: number

  const flushFrames = (time: number) => {
    const callbacks = [...frameCallbacks.values()]
    frameCallbacks.clear()
    for (const callback of callbacks) callback(time)
  }

  beforeEach(() => {
    frameCallbacks = new Map()
    nextFrameId = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      nextFrameId += 1
      frameCallbacks.set(nextFrameId, callback)
      return nextFrameId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frameCallbacks.delete(id)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps chunk and reset callbacks stable when the update callback changes', () => {
    const firstUpdate = vi.fn()
    const secondUpdate = vi.fn()
    const { result, rerender } = renderHook(
      ({ onUpdate }) => useSmoothStream({ onUpdate, streamDone: false, minDelay: 0 }),
      { initialProps: { onUpdate: firstUpdate } }
    )

    const firstAddChunk = result.current.addChunk
    const firstReset = result.current.reset

    rerender({ onUpdate: secondUpdate })

    expect(result.current.addChunk).toBe(firstAddChunk)
    expect(result.current.reset).toBe(firstReset)
  })

  it('continues the loop after the queue drains while the stream is still open', () => {
    const onUpdate = vi.fn()
    const { result } = renderHook(() => useSmoothStream({ onUpdate, streamDone: false, minDelay: 0 }))

    act(() => {
      result.current.addChunk('abcd')
    })
    expect(frameCallbacks.size).toBe(1)

    act(() => flushFrames(16))
    act(() => flushFrames(32))
    act(() => flushFrames(48))
    act(() => flushFrames(64))

    expect(onUpdate).toHaveBeenLastCalledWith('abcd')
    expect(frameCallbacks.size).toBe(1)

    act(() => {
      result.current.addChunk('ef')
    })
    act(() => flushFrames(80))

    expect(onUpdate).toHaveBeenLastCalledWith('abcd')

    act(() => flushFrames(128))

    expect(onUpdate).toHaveBeenLastCalledWith('abcdef')
  })

  it('flushes the remaining queue when the stream is done', () => {
    const onUpdate = vi.fn()
    const { result, rerender } = renderHook(
      ({ streamDone }) => useSmoothStream({ onUpdate, streamDone, minDelay: 0 }),
      { initialProps: { streamDone: false } }
    )

    act(() => {
      result.current.addChunk('abcdef')
    })
    rerender({ streamDone: true })
    act(() => flushFrames(16))

    expect(onUpdate).toHaveBeenLastCalledWith('abcdef')
    expect(frameCallbacks.size).toBe(0)
  })

  it('resets displayed text immediately and restarts the loop', () => {
    const onUpdate = vi.fn()
    const { result } = renderHook(() => useSmoothStream({ onUpdate, streamDone: false, minDelay: 0 }))

    act(() => {
      result.current.addChunk('abc')
    })
    act(() => {
      result.current.reset('reset')
    })

    expect(onUpdate).toHaveBeenLastCalledWith('reset')
    expect(frameCallbacks.size).toBe(1)

    act(() => {
      result.current.addChunk('-next')
    })
    act(() => flushFrames(performance.now() + 100))

    expect(onUpdate).toHaveBeenLastCalledWith('reset-')
  })
})
