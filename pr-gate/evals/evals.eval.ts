import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL } from '../src/config.js'
import { loadCases } from './case.js'
import { mismatches, runCase } from './run-case.js'

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const positiveInt = (name: string, fallback: number): number => {
  const n = Number(process.env[name] || fallback)
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive integer`)
  return n
}

const model = process.env.EVAL_MODEL || DEFAULT_MODEL
const runs = positiveInt('EVAL_RUNS', 3)
const timeoutMinutes = positiveInt('EVAL_TIMEOUT_MINUTES', 5)
const apiKey = process.env.OPENROUTER_API_KEY || undefined
if (model.startsWith('openrouter/') && !apiKey) throw new Error(`EVAL_MODEL=${model} needs OPENROUTER_API_KEY`)

// Another OpenCode version can behave differently, so results would not hold for the released image.
const pinned = /@opencode\/cli@(\S+)/.exec(readFileSync(path('../Dockerfile'), 'utf8'))?.[1]
const installed = execFileSync('opencode', ['--version'], { encoding: 'utf8' }).trim().replace(/^opencode v/, '')
if (installed !== pinned) throw new Error(`opencode is ${installed}; the Dockerfile pins ${pinned}`)

// The image installs this file system-wide. Without it the agent could write files and run commands here.
process.env.OPENCODE_CONFIG = path('../opencode/opencode.json')

describe.concurrent(model, () => {
  for (const c of loadCases()) {
    describe(c.name, () => {
      for (let run = 1; run <= runs; run++) {
        it(`run ${run}`, { timeout: (timeoutMinutes + 1) * 60_000 }, async () => {
          expect(mismatches(c, await runCase(c, { model, apiKey, timeoutMinutes }))).toEqual([])
        })
      }
    })
  }
})
