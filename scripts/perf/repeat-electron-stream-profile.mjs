import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPEAT = Number(process.env.REPEAT || 3)
const OUT_DIR = process.env.OUT_DIR || '/tmp/omcc-stream-profile-repeat'
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'electron-stream-profile.mjs')

const metricGetters = {
  scriptSeconds: (scenario) => scenario.metricDelta.ScriptDuration,
  taskSeconds: (scenario) => scenario.metricDelta.TaskDuration,
  rafGapP95Ms: (scenario) => scenario.browserResult.probe.rafGapP95,
  timerLagP95Ms: (scenario) => scenario.browserResult.probe.timerLagP95,
  longTaskSeconds: (scenario) => scenario.browserResult.probe.longTaskTotalMs / 1000,
  heapDeltaMb: (scenario) => scenario.metricDelta.JSHeapUsedSize / 1e6,
  wallSeconds: (scenario) => scenario.wallMs / 1000
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const round = (value) => Number(value.toFixed(3))

fs.rmSync(OUT_DIR, { recursive: true, force: true })
fs.mkdirSync(OUT_DIR, { recursive: true })

const runs = []
for (let index = 0; index < REPEAT; index++) {
  const runOutDir = path.join(OUT_DIR, `run-${index + 1}`)
  const result = spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, OUT_DIR: runOutDir, RELOAD: '1' },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })

  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout)
    throw new Error(`profile run ${index + 1} failed with exit code ${result.status}`)
  }

  const summary = JSON.parse(fs.readFileSync(path.join(runOutDir, 'summary.json'), 'utf8'))
  runs.push(summary)
}

const byScenario = new Map()
for (const [runIndex, summary] of runs.entries()) {
  for (const scenario of summary.scenarios) {
    if (!byScenario.has(scenario.name)) byScenario.set(scenario.name, [])
    byScenario.get(scenario.name).push({ runIndex: runIndex + 1, scenario })
  }
}

const scenarios = [...byScenario.entries()].map(([name, entries]) => {
  const metrics = Object.fromEntries(
    Object.entries(metricGetters).map(([metricName, get]) => {
      const values = entries.map(({ scenario }) => get(scenario))
      return [
        metricName,
        {
          median: round(median(values)),
          min: round(Math.min(...values)),
          max: round(Math.max(...values)),
          runs: values.map(round)
        }
      ]
    })
  )
  return { name, repeats: entries.length, metrics }
})

const output = {
  meta: {
    repeat: REPEAT,
    outDir: OUT_DIR,
    note: 'Each repeat reloads the renderer before injecting the deterministic streaming workload. Values are seconds/MB/milliseconds as named.'
  },
  scenarios
}

fs.writeFileSync(path.join(OUT_DIR, 'aggregate.json'), JSON.stringify(output, null, 2))
console.log(JSON.stringify(output, null, 2))
