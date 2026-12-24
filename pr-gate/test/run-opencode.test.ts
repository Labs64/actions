import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentRunError, agentEnv, runAgent } from '../src/agent/run-opencode.js'

describe('agentEnv', () => {
  it('keeps only PATH and OPENCODE_* and disables project config', () => {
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

  const opts = () => ({ model: 'openrouter/anthropic/claude-sonnet-5.5', apiKey: 'sk-or-test', cwd: dir, timeoutMs: 10_000 })

  it('passes the documented arguments and env, and returns the final text', async () => {
    await fakeOpencode(`
const fs = require('node:fs')
const stdin = fs.readFileSync(0, 'utf8')
fs.writeFileSync('call.json', JSON.stringify({ args: process.argv.slice(2), env: process.env, stdin }))
console.log(JSON.stringify({ type: 'text', part: { text: 'first' } }))
console.log(JSON.stringify({ type: 'text', part: { text: 'final answer' } }))
`)
    const text = await runAgent('review this\nplease', opts())
    expect(text).toBe('final answer')
    const call = JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))
    expect(call.args).toEqual(['run', '--format', 'json', '--model', 'openrouter/anthropic/claude-sonnet-5.5'])
    expect(call.stdin).toBe('review this\nplease')
    expect(call.env.OPENROUTER_API_KEY).toBe('sk-or-test')
    expect(call.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('1')
    expect(call.env.GITHUB_TOKEN).toBeUndefined()
  })

  it('gives OpenCode a private HOME and removes it afterwards', async () => {
    await fakeOpencode(`
const fs = require('node:fs')
fs.writeFileSync(process.env.HOME + '/session', 'pr content')
fs.writeFileSync('call.json', JSON.stringify({ home: process.env.HOME }))
console.log(JSON.stringify({ type: 'text', part: { text: 'ok' } }))
`)
    const saved = process.env.HOME
    process.env.HOME = dir
    try {
      expect(await runAgent('p', opts())).toBe('ok')
    } finally {
      process.env.HOME = saved
    }
    const { home } = JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))
    expect(home).not.toBe(dir)
    await expect(readFile(join(home, 'session'), 'utf8')).rejects.toThrow(/ENOENT/)
  })

  it('passes an opencode model unchanged and no OpenRouter key when none is configured', async () => {
    await fakeOpencode(`
const fs = require('node:fs')
fs.writeFileSync('call.json', JSON.stringify({ args: process.argv.slice(2), env: process.env }))
console.log(JSON.stringify({ type: 'text', part: { text: 'ok' } }))
`)
    const saved = process.env.OPENROUTER_API_KEY
    process.env.OPENROUTER_API_KEY = 'sk-or-from-runner'
    try {
      expect(await runAgent('p', { ...opts(), model: 'opencode/deepseek-v4.1-flash-free', apiKey: undefined })).toBe('ok')
    } finally {
      if (saved === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = saved
    }
    const call = JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))
    expect(call.args).toEqual(['run', '--format', 'json', '--model', 'opencode/deepseek-v4.1-flash-free'])
    expect('OPENROUTER_API_KEY' in call.env).toBe(false)
  })

  it('gives an opencode model no OpenRouter key even when one is configured, and still redacts it', async () => {
    await fakeOpencode(`
const fs = require('node:fs')
fs.writeFileSync('call.json', JSON.stringify({ env: process.env }))
process.stderr.write('echo sk-or-test')
process.exit(1)
`)
    const err = await runAgent('p', { ...opts(), model: 'opencode/big-pickle' }).catch((e: unknown) => e)
    const call = JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))
    expect('OPENROUTER_API_KEY' in call.env).toBe(false)
    expect((err as Error).message).toBe('OpenCode failed: exit code 1: echo ***')
  })

  it('reports errors unredacted when no key is configured', async () => {
    await fakeOpencode(`
process.stderr.write('model unavailable')
process.exit(1)
`)
    const err = await runAgent('p', { ...opts(), model: 'opencode/big-pickle', apiKey: undefined }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toBe('OpenCode failed: exit code 1: model unavailable')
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

  it('redacts a key that the stderr tail cut would split', async () => {
    const key = 'sk-or-v1-0123456789abcdef'
    // 515 chars: a plain 500-char tail starts inside the key and keeps "6789abcdef".
    await fakeOpencode(`
process.stderr.write(process.env.OPENROUTER_API_KEY + 'p'.repeat(490))
process.exit(1)
`)
    const err = await runAgent('p', { ...opts(), apiKey: key }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    const message = (err as Error).message
    for (let i = 0; i + 8 <= key.length; i++) expect(message).not.toContain(key.slice(i, i + 8))
    expect(message).toContain('***')
  })

  it('redacts a key fragment at the start of the collected window when a later key shrinks the text', async () => {
    const key = 'sk-or-v1-0123456789abcdef'
    // 530 chars: the 525-char window starts inside the first key; redacting the second one
    // shortens the text, so a 500-char tail would reach back into the first key's fragment.
    await fakeOpencode(`
const k = process.env.OPENROUTER_API_KEY
process.stderr.write(k + 'p'.repeat(480) + k)
process.exit(1)
`)
    const err = await runAgent('p', { ...opts(), apiKey: key }).catch((e: unknown) => e)
    const message = (err as Error).message
    for (let i = 0; i + 8 <= key.length; i++) expect(message).not.toContain(key.slice(i, i + 8))
    expect(message).toMatch(/p\*\*\*$/)
  })

  it('redacts the key from an OpenCode error event', async () => {
    await fakeOpencode(`
console.log(JSON.stringify({ type: 'error', error: { message: 'bad key ' + process.env.OPENROUTER_API_KEY } }))
process.exit(1)
`)
    const err = await runAgent('p', opts()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toContain('bad key ***')
    expect((err as Error).message).not.toContain('sk-or-test')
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

  it('passes a prompt over the argv size limit on stdin', async () => {
    await fakeOpencode(`
const data = require('node:fs').readFileSync(0)
console.log(JSON.stringify({ type: 'text', part: { text: 'received ' + data.length } }))
`)
    const prompt = 'x'.repeat(300 * 1024)
    expect(await runAgent(prompt, opts())).toBe(`received ${300 * 1024}`)
  })

  it('does not crash when OpenCode exits without reading stdin', async () => {
    await fakeOpencode(`
console.log(JSON.stringify({ type: 'text', part: { text: 'ignored stdin' } }))
process.exit(0)
`)
    expect(await runAgent('y'.repeat(2 * 1024 * 1024), opts())).toBe('ignored stdin')
  })

  it('turns a missing opencode binary into an AgentRunError', async () => {
    process.env.PATH = dir
    const err = await runAgent('p', opts()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toMatch(/could not be started/)
  })

  it('turns a synchronous spawn failure into a redacted AgentRunError', async () => {
    await fakeOpencode(`console.log('{}')`)
    // A NUL byte in an env value makes spawn throw synchronously.
    const err = await runAgent('p', { ...opts(), apiKey: 'sk-or-\u0000bad' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    expect((err as Error).message).toMatch(/could not be started/)
    expect((err as Error).message).not.toContain('sk-or-\u0000bad')
  })
})
