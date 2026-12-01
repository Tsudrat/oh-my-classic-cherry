/* eslint-disable no-undef -- browser globals are used inside page.evaluate callbacks */
import fs from 'node:fs'
import path from 'node:path'

import { chromium } from '@playwright/test'

const CDP_URL = process.env.CDP_URL || 'http://127.0.0.1:9222'
const PAGE_URL_PART = process.env.PAGE_URL_PART || 'localhost:5173'
const SCENARIOS = process.env.SCENARIOS || 'baseline,single-rich,triple-rich,single-plain,single-code'
const OUT_DIR = process.env.OUT_DIR || '/tmp/omcc-stream-profile'
const LENGTH = Number(process.env.LENGTH || 10_000)
const STREAM_MS = Number(process.env.STREAM_MS || 5_000)
const UPDATE_MS = Number(process.env.UPDATE_MS || 150)
const DRAIN_MS = Number(process.env.DRAIN_MS || 4_000)

fs.mkdirSync(OUT_DIR, { recursive: true })

function repeatToLength(unit, length) {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
}

function terminateFixture(unit, length) {
  const suffix = '\n\nPERF_STREAM_END_0123456789'
  const bodyLength = Math.max(0, length - suffix.length)
  const fullUnits = Math.floor(bodyLength / unit.length)
  const paddingLength = bodyLength - fullUnits * unit.length
  const padding = repeatToLength('abcdefghijklmnopqrstuvwxyz0123456789', paddingLength)
  return unit.repeat(fullUnits) + padding + suffix
}

function fixture(kind, length) {
  if (kind === 'plain') {
    return terminateFixture('这是一段用于测试的连续中文文本。This is plain streaming text. ', length)
  }
  if (kind === 'code') {
    const unit =
      '\n\n```ts\nexport function example(input: number): number {\n  const value = input * 2 + Math.random()\n  return value\n}\n```\n\n一些解释文字 **加粗** 和 `inline code`。\n'
    return terminateFixture(unit, length)
  }
  if (kind === 'math') {
    const unit = '\n\n数学公式：\\[x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}\\]，还有内联 \\(e^{i\\pi}+1=0\\)。\n'
    return terminateFixture(unit, length)
  }
  const unit =
    '\n\n## 标题 Heading\n\n- 列表项目 **bold** 和 *italic*\n- [链接](https://example.com) 与 `inline code`\n\n> 引用一段内容，包含 **格式**。\n\n| A | B | C |\n|---|---:|---|\n| 1 | 2 | 3 |\n\n```ts\nconst x: number = 42\n```\n'
  return terminateFixture(unit, length)
}

function summarizeProfile(profile) {
  if (!profile?.nodes || !profile.samples || !profile.timeDeltas) return { totalMs: 0, categories: [], top: [] }
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const selfUs = new Map()
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i]
    const delta = profile.timeDeltas[i] || 0
    selfUs.set(id, (selfUs.get(id) || 0) + delta)
  }

  const classify = (node) => {
    const text = `${node.callFrame.functionName} ${node.callFrame.url}`.toLowerCase()
    if (/micromark|mdast|remark-|rehype-|react-markdown|unified|hast|katex|mathjax|markdown/.test(text))
      return 'markdown_parse_transform'
    if (/shiki|highlight/.test(text)) return 'syntax_highlight'
    if (/react-dom|react\.js|reconcile|renderwithhooks|commitroot|performunitofwork|workloop/.test(text))
      return 'react_render_commit'
    if (/redux|immer|messageblock|newmessage|configurestore|dispatch/.test(text)) return 'redux_state'
    if (/dexie|indexeddb/.test(text)) return 'indexeddb_dexie'
    if (/intl|segmenter|usesmoothstream|array\.from|slice/.test(text)) return 'smooth_stream_text'
    if (/gc|garbage|scavenge|markcompact/.test(text)) return 'gc_or_vm'
    if (/vite|hmr|sourcemap/.test(text)) return 'dev_tooling'
    if (!node.callFrame.url) return 'vm_or_native'
    return 'other_app'
  }

  const categories = new Map()
  const rows = []
  let totalUs = 0
  for (const [id, us] of selfUs) {
    const node = nodes.get(id)
    if (!node) continue
    totalUs += us
    const category = classify(node)
    categories.set(category, (categories.get(category) || 0) + us)
    rows.push({
      category,
      functionName: node.callFrame.functionName || '(anonymous)',
      url: node.callFrame.url,
      lineNumber: node.callFrame.lineNumber,
      selfMs: us / 1000
    })
  }

  return {
    totalMs: totalUs / 1000,
    categories: [...categories.entries()]
      .map(([category, us]) => ({ category, ms: us / 1000, pct: totalUs ? (us / totalUs) * 100 : 0 }))
      .sort((a, b) => b.ms - a.ms),
    top: rows.sort((a, b) => b.selfMs - a.selfMs).slice(0, 80)
  }
}

async function metricSnapshot(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]))
}

function metricDelta(before, after) {
  const keys = [
    'TaskDuration',
    'ScriptDuration',
    'LayoutDuration',
    'RecalcStyleDuration',
    'JSHeapUsedSize',
    'JSHeapTotalSize',
    'Nodes',
    'Documents'
  ]
  return Object.fromEntries(keys.map((key) => [key, (after[key] ?? 0) - (before[key] ?? 0)]))
}

async function main() {
  const browser = await chromium.connectOverCDP(CDP_URL)
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().includes(PAGE_URL_PART))
  if (!page) throw new Error('Cherry Studio renderer page not found on CDP')

  if (process.env.RELOAD === '1') {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.store?.getState?.()?.runtime?.chat?.activeTopic?.id)
    await page.waitForTimeout(1_000)
  }

  if (await page.locator('text=Skip').count()) {
    await page
      .locator('text=Skip')
      .first()
      .click()
      .catch(() => {})
    await page.waitForTimeout(1000)
  }
  if (await page.locator('text=Default Assistant').count()) {
    await page
      .locator('text=Default Assistant')
      .first()
      .click()
      .catch(() => {})
    await page.waitForTimeout(1000)
  }

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Performance.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('HeapProfiler.enable')

  await page.evaluate(() => {
    if (!window.__perfProbe) {
      const probe = {
        longTasks: [],
        frames: 0,
        rafGaps: [],
        timerLags: [],
        reset() {
          this.longTasks = []
          this.frames = 0
          this.rafGaps = []
          this.timerLags = []
        },
        snapshot() {
          return {
            longTaskCount: this.longTasks.length,
            longTaskTotalMs: this.longTasks.reduce((sum, item) => sum + item.duration, 0),
            longTaskMaxMs: Math.max(0, ...this.longTasks.map((item) => item.duration)),
            frames: this.frames,
            rafGapP95: this.rafGaps.slice().sort((a, b) => a - b)[Math.floor(this.rafGaps.length * 0.95)] || 0,
            rafGapMax: Math.max(0, ...this.rafGaps),
            timerLagP95: this.timerLags.slice().sort((a, b) => a - b)[Math.floor(this.timerLags.length * 0.95)] || 0,
            timerLagMax: Math.max(0, ...this.timerLags)
          }
        }
      }
      window.__perfProbe = probe
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          probe.longTasks.push({ duration: entry.duration, startTime: entry.startTime })
      }).observe({ entryTypes: ['longtask'] })
      let lastRaf = performance.now()
      const rafLoop = (now) => {
        probe.frames += 1
        probe.rafGaps.push(now - lastRaf)
        lastRaf = now
        requestAnimationFrame(rafLoop)
      }
      requestAnimationFrame(rafLoop)
      let expected = performance.now() + 100
      setInterval(() => {
        const now = performance.now()
        probe.timerLags.push(now - expected)
        expected = now + 100
      }, 100)
    }
  })

  async function idbBenchmark() {
    return page.evaluate(async () => {
      async function openDb() {
        return new Promise((resolve, reject) => {
          const request = indexedDB.open('omcc-perf-idb', 1)
          request.onupgradeneeded = () => request.result.createObjectStore('blocks', { keyPath: 'id' })
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      }
      const db = await openDb()
      const rows = []
      for (const size of [1_000, 10_000, 50_000]) {
        const content = 'x'.repeat(size)
        const started = performance.now()
        for (let i = 0; i < 30; i++) {
          await new Promise((resolve, reject) => {
            const tx = db.transaction('blocks', 'readwrite')
            tx.objectStore('blocks').put({
              id: `block-${size}`,
              content: content.slice(0, Math.max(1, Math.floor((size * (i + 1)) / 30))),
              status: 'streaming'
            })
            tx.oncomplete = resolve
            tx.onerror = () => reject(tx.error)
          })
        }
        rows.push({ size, writes: 30, wallMs: performance.now() - started })
      }
      db.close()
      return rows
    })
  }

  async function runScenario(name, kind, streamCount, durationMs) {
    const text = fixture(kind, LENGTH)
    await page.evaluate(() => window.__perfProbe.reset())
    await page.evaluate(
      ({ streamCount }) => {
        const topicId = window.store.getState().runtime.chat.activeTopic.id
        const now = new Date().toISOString()
        const messages = []
        const blocks = []
        const user = {
          id: 'perf-user',
          role: 'user',
          assistantId: 'default',
          topicId,
          createdAt: now,
          status: 'success',
          blocks: []
        }
        messages.push(user)
        for (let i = 0; i < streamCount; i++) {
          const messageId = `perf-assistant-${i}`
          const blockId = `perf-block-${i}`
          messages.push({
            id: messageId,
            role: 'assistant',
            assistantId: 'default',
            topicId,
            createdAt: now,
            status: 'processing',
            askId: user.id,
            blocks: [blockId]
          })
          blocks.push({ id: blockId, messageId, type: 'main_text', createdAt: now, status: 'streaming', content: '' })
        }
        window.store.dispatch({ type: 'messageBlocks/removeAllBlocks' })
        window.store.dispatch({ type: 'messageBlocks/upsertManyBlocks', payload: blocks })
        window.store.dispatch({ type: 'newMessages/messagesReceived', payload: { topicId, messages } })
      },
      { streamCount }
    )

    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(100)

    const before = await metricSnapshot(cdp)
    await cdp.send('Profiler.start')
    const startedAt = Date.now()
    const browserResult = await page.evaluate(
      async ({ text, streamCount, durationMs, updateMs, drainMs }) => {
        const started = performance.now()
        const updates = Math.max(1, Math.ceil(durationMs / updateMs))
        const charsPerUpdate = Math.ceil(text.length / updates)
        for (let step = 1; step <= updates; step++) {
          const content = text.slice(0, step * charsPerUpdate)
          for (let i = 0; i < streamCount; i++) {
            window.store.dispatch({
              type: 'messageBlocks/updateOneBlock',
              payload: {
                id: `perf-block-${i}`,
                changes: { content, status: step === updates ? 'success' : 'streaming' }
              }
            })
          }
          if (step < updates) await new Promise((resolve) => setTimeout(resolve, updateMs))
        }
        await new Promise((resolve) => setTimeout(resolve, drainMs))
        return {
          elapsedMs: performance.now() - started,
          probe: window.__perfProbe.snapshot(),
          finalTextPresent: document.body.innerText.includes(text.slice(-30))
        }
      },
      { text, streamCount, durationMs, updateMs: UPDATE_MS, drainMs: DRAIN_MS }
    )
    const { profile } = await cdp.send('Profiler.stop')
    const after = await metricSnapshot(cdp)
    const summary = summarizeProfile(profile)
    const result = {
      name,
      kind,
      streamCount,
      length: LENGTH,
      durationMs,
      updateMs: UPDATE_MS,
      wallMs: Date.now() - startedAt,
      browserResult,
      metricDelta: metricDelta(before, after),
      profile: summary
    }
    fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), JSON.stringify({ result, rawProfile: profile }, null, 2))
    return result
  }

  const idb = await idbBenchmark()
  const lengthLabel = LENGTH >= 1_000 ? `${Math.round(LENGTH / 1_000)}k` : String(LENGTH)
  const scenarios = []
  if (SCENARIOS.includes('baseline')) scenarios.push(await runScenario('baseline-idle', 'plain', 0, 3_000))
  if (SCENARIOS.includes('single-rich'))
    scenarios.push(await runScenario(`single-rich-${lengthLabel}`, 'rich', 1, STREAM_MS))
  if (SCENARIOS.includes('triple-rich'))
    scenarios.push(await runScenario(`triple-rich-${lengthLabel}`, 'rich', 3, STREAM_MS))
  if (SCENARIOS.includes('single-plain'))
    scenarios.push(await runScenario(`single-plain-${lengthLabel}`, 'plain', 1, STREAM_MS))
  if (SCENARIOS.includes('single-code'))
    scenarios.push(await runScenario(`single-code-${lengthLabel}`, 'code', 1, STREAM_MS))

  const output = {
    meta: {
      cdpUrl: CDP_URL,
      mode: PAGE_URL_PART === 'index.html' ? 'electron production build' : 'electron-vite development build',
      length: LENGTH,
      streamMs: STREAM_MS,
      updateMs: UPDATE_MS,
      drainMs: DRAIN_MS,
      caveat: `Direct Redux injection measures render/state pipeline but bypasses provider adapter and Dexie persistence.${
        PAGE_URL_PART === 'index.html' ? '' : ' Development React/build overhead included.'
      }`
    },
    idb,
    scenarios: scenarios.map(({ profile, ...scenario }) => ({
      ...scenario,
      profileCategories: profile.categories.slice(0, 10),
      profileTotalMs: profile.totalMs,
      topFunctions: profile.top.slice(0, 20)
    }))
  }
  fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(output, null, 2))
  console.log(JSON.stringify(output, null, 2))
  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
