import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentRunError, agentEnv, runAgent } from '../src/agent/run-opencode.js'

describe('agentEnv', () => {
  it('keeps only PATH, HOME and OPENCODE_* and disables project config', () => {
    const env = agentEnv({
      PATH: '/bin',
      HOME: '/root',
      OPENCODE_CONFIG: '/etc/opencode/opencode.json',
      OPENCODE_DISABLE_PROJECT_CONFIG: '0',
      GITHUB_TOKEN: 'ghs_x',
      PRGATE_GITHUB_TOKEN: 'ghs_y',
      ACTIONS_RUNTIME_TOKEN: 'rt',
      GITHUB_WORKSPACE: '/github/workspace',
      RUNNER_TEMP: '/tmp',
      INPUT_MODEL: 'm',
      OPENROUTER_API_KEY: 'sk-or',
      EMPTY: undefined,
    })
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/root',
      OPENCODE_CONFIG: '/etc/opencode/opencode.json',
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    })
  })

  it('sets OPENCODE_DISABLE_PROJECT_CONFIG even when nothing else is present', () => {
    expect(agentEnv({})).toEqual({ OPENCODE_DISABLE_PROJECT_CONFIG: '1' })
  })
})

describe('runAgent', () => {
  let dir: string
  let savedPath: string | undefined
  let savedToken: string | undefined

  const fakeOpencode = async (body: string): Promise<void> => {
    const script = join(dir, 'opencode')
    await writeFile(script, `#!/usr/bin/env node\n${body}\n`)
    await chmod(script, 0o755)
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pr-gate-opencode-'))
    savedPath = process.env.PATH
    savedToken = process.env.GITHUB_TOKEN
    process.env.PATH = `${dir}:${savedPath ?? ''}`
    process.env.GITHUB_TOKEN = 'ghs_secret'
  })

  afterEach(async () => {
    process.env.PATH = savedPath
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN
    else process.env.GITHUB_TOKEN = savedToken
    await rm(dir, { recursive: true, force: true })
  })

  const opts = () => ({ model: 'anthropic/claude-sonnet-5.5', apiKey: 'sk-or-test', cwd: dir, timeoutMs: 10_000 })

  it('passes the documented arguments and env, and returns the final text', async () => {
    await fakeOpencode(`
const fs = require('node:fs')
fs.writeFileSync('call.json', JSON.stringify({ args: process.argv.slice(2), env: process.env }))
console.log(JSON.stringify({ type: 'text', part: { text: 'first' } }))
console.log(JSON.stringify({ type: 'text', part: { text: 'final answer' } }))
`)
    const text = await runAgent('review this\nplease', opts())
    expect(text).toBe('final answer')
    const call = JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))
    expect(call.args).toEqual(['run', '--format', 'json', '--model', 'openrouter/anthropic/claude-sonnet-5.5', 'review this\nplease'])
    expect(call.env.OPENROUTER_API_KEY).toBe('sk-or-test')
    expect(call.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('1')
    expect(call.env.GITHUB_TOKEN).toBeUndefined()
  })

  it('kills the process after timeoutMs', async () => {
    await fakeOpencode(`setTimeout(() => {}, 60_000)`)
    const started = Date.now()
    const err = await runAgent('p', { ...opts(), timeoutMs: 200 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toMatch(/timed out after 0\.2 s/)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('redacts the API key from the error message', async () => {
    await fakeOpencode(`
process.stderr.write('auth failed for key ' + process.env.OPENROUTER_API_KEY + ' (' + process.env.OPENROUTER_API_KEY + ')')
process.exit(1)
`)
    const err = await runAgent('p', opts()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).not.toContain('sk-or-test')
    expect((err as Error).message).toContain('auth failed for key *** (***)')
  })

  it('reports the OpenCode error event on a non-zero exit', async () => {
    await fakeOpencode(`
console.log(JSON.stringify({ type: 'error', error: { type: 'provider.quota', message: 'No credits' } }))
process.exit(1)
`)
    const err = await runAgent('p', opts()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).name).toBe('AgentRunError')
    expect((err as Error).message).toContain('provider.quota: No credits')
  })

  it('reports the exit code and stderr tail when there is no error event', async () => {
    await fakeOpencode(`
process.stderr.write('x'.repeat(600) + 'boom at the end')
process.exit(3)
`)
    const err = await runAgent('p', opts()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toMatch(/exit code 3/)
    expect((err as Error).message).toContain('boom at the end')
    expect((err as Error).message).not.toContain('x'.repeat(500))
  })
})
