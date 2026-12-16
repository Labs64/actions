import { describe, expect, it, vi, type Mock } from 'vitest'
import { ConfigError } from '../src/config.js'
import { main, type MainDeps } from '../src/main.js'

const env = {
  PRGATE_OPENROUTER_API_KEY: 'sk-or-secret',
  PRGATE_GITHUB_TOKEN: 'ghs_secret',
  GITHUB_REPOSITORY: 'Labs64/demo',
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_RUN_ID: '4242',
}

type Mocks = Record<'runGate' | 'handleCommand' | 'createPort' | 'runAgent' | 'readFile' | 'writeSummary' | 'setSecret', Mock> & {
  log: Record<'info' | 'warning' | 'error', Mock>
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const port = { fake: 'port' }
  const deps = {
    runGate: vi.fn(async () => ({ verdict: 'pass' as const, summary: 'SUMMARY' })),
    handleCommand: vi.fn(async () => {}),
    createPort: vi.fn(() => port),
    runAgent: vi.fn(),
    readFile: vi.fn(async () => null),
    log: { info: vi.fn(), warning: vi.fn(), error: vi.fn() },
    writeSummary: vi.fn(async () => {}),
    setSecret: vi.fn(),
    ...overrides,
  }
  return { deps: deps as unknown as MainDeps, mocks: deps as unknown as Mocks, port }
}

const prPayload = { action: 'opened', pull_request: { number: 7 } }

describe('main: event routing', () => {
  it('runs gate mode for pull_request and exits 0 on pass', async () => {
    const { deps, mocks, port } = makeDeps()
    expect(await main(env, 'pull_request', prPayload, deps)).toBe(0)
    expect(mocks.runGate).toHaveBeenCalledTimes(1)
    const arg = (mocks.runGate.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(arg.pr).toBe(7)
    expect(arg.gh).toBe(port)
    expect(arg.runAgent).toBe(mocks.runAgent)
    expect(mocks.handleCommand).not.toHaveBeenCalled()
  })

  it('exits 1 when the gate verdict is fail', async () => {
    const { deps } = makeDeps({ runGate: vi.fn(async () => ({ verdict: 'fail' as const, summary: 'S' })) })
    expect(await main(env, 'pull_request', prPayload, deps)).toBe(1)
  })

  it('logs the blocked verdict as an error', async () => {
    const { deps, mocks } = makeDeps({ runGate: vi.fn(async () => ({ verdict: 'fail' as const, summary: 'S' })) })
    await main(env, 'pull_request', prPayload, deps)
    expect(mocks.log.error).toHaveBeenCalledWith('PR Gate verdict: blocked')
  })

  it('exits 0 when the gate is skipped', async () => {
    const { deps } = makeDeps({ runGate: vi.fn(async () => ({ verdict: 'skipped' as const, summary: 'S' })) })
    expect(await main(env, 'pull_request', prPayload, deps)).toBe(0)
  })

  it('writes the job summary through writeSummary', async () => {
    const { deps, mocks } = makeDeps()
    await main(env, 'pull_request', prPayload, deps)
    expect(mocks.writeSummary).toHaveBeenCalledWith('SUMMARY')
  })

  it('masks the key and the token right after reading config', async () => {
    const { deps, mocks } = makeDeps()
    await main(env, 'pull_request', prPayload, deps)
    expect(mocks.setSecret).toHaveBeenCalledWith('sk-or-secret')
    expect(mocks.setSecret).toHaveBeenCalledWith('ghs_secret')
  })

  it('masks only the token when no OpenRouter key is configured', async () => {
    const { deps, mocks } = makeDeps()
    const { PRGATE_OPENROUTER_API_KEY: _, ...noKey } = env
    expect(await main(noKey, 'pull_request', prPayload, deps)).toBe(0)
    expect(mocks.setSecret.mock.calls).toEqual([['ghs_secret']])
  })

  it('passes owner, repo and server url to createPort via env', async () => {
    const { deps, mocks } = makeDeps()
    await main(env, 'pull_request', prPayload, deps)
    const call = mocks.createPort.mock.calls[0] as unknown[]
    expect((call[0] as { githubToken: string }).githubToken).toBe('ghs_secret')
    expect(call[1]).toBe(env)
  })

  it('warns and exits 0 for any other event', async () => {
    const { deps, mocks } = makeDeps()
    expect(await main(env, 'push', {}, deps)).toBe(0)
    expect(mocks.log.warning).toHaveBeenCalledWith(expect.stringContaining('push'))
    expect(mocks.runGate).not.toHaveBeenCalled()
    expect(mocks.handleCommand).not.toHaveBeenCalled()
  })
})

describe('main: command mode', () => {
  const issueComment = {
    action: 'created',
    issue: { number: 9, pull_request: { url: 'x' } },
    comment: { id: 55, body: '/pr-gate rerun', user: { login: 'alice', type: 'User' } },
  }

  it('maps an issue_comment on a pull request', async () => {
    const { deps, mocks } = makeDeps()
    expect(await main(env, 'issue_comment', issueComment, deps)).toBe(0)
    const arg = (mocks.handleCommand.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(arg.event).toBe('issue_comment')
    expect(arg.runId).toBe(4242)
    expect(arg.payload).toEqual({
      prNumber: 9,
      commentId: 55,
      body: '/pr-gate rerun',
      author: 'alice',
      inReplyTo: undefined,
    })
    expect(mocks.runGate).not.toHaveBeenCalled()
  })

  it('leaves prNumber undefined for an issue_comment on a plain issue', async () => {
    const { deps, mocks } = makeDeps()
    await main(env, 'issue_comment', { ...issueComment, issue: { number: 9 } }, deps)
    const arg = (mocks.handleCommand.mock.calls[0] as unknown[])[0] as { payload: { prNumber?: number } }
    expect(arg.payload.prNumber).toBeUndefined()
  })

  it('maps a pull_request_review_comment with its reply parent', async () => {
    const { deps, mocks } = makeDeps()
    const payload = {
      action: 'created',
      pull_request: { number: 3 },
      comment: { id: 8, body: null, in_reply_to_id: 77, user: { login: 'bob', type: 'User' } },
    }
    expect(await main(env, 'pull_request_review_comment', payload, deps)).toBe(0)
    const arg = (mocks.handleCommand.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(arg.event).toBe('pull_request_review_comment')
    expect(arg.payload).toEqual({ prNumber: 3, commentId: 8, body: '', author: 'bob', inReplyTo: 77 })
  })

  it('ignores edited comments', async () => {
    const { deps, mocks } = makeDeps()
    expect(await main(env, 'issue_comment', { ...issueComment, action: 'edited' }, deps)).toBe(0)
    expect(mocks.handleCommand).not.toHaveBeenCalled()
    expect(mocks.log.info).toHaveBeenCalled()
  })

  it('ignores comments from bots', async () => {
    const { deps, mocks } = makeDeps()
    const payload = { ...issueComment, comment: { ...issueComment.comment, user: { login: 'x[bot]', type: 'Bot' } } }
    expect(await main(env, 'issue_comment', payload, deps)).toBe(0)
    expect(mocks.handleCommand).not.toHaveBeenCalled()
  })

  it('reports an unexpected exception and exits 1 regardless of on-error', async () => {
    const { deps, mocks } = makeDeps({ handleCommand: vi.fn(async () => { throw new Error('boom') }) })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'pass' }, 'issue_comment', issueComment, deps)).toBe(1)
    expect(mocks.log.error).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })
})

describe('main: errors', () => {
  it('exits 1 with the message on ConfigError, in every mode', async () => {
    for (const event of ['pull_request', 'issue_comment', 'push']) {
      const { deps, mocks } = makeDeps()
      expect(await main({ PRGATE_MODEL: 'openrouter/x/y' }, event, prPayload, deps)).toBe(1)
      expect(mocks.log.error).toHaveBeenCalledWith(expect.stringContaining('openrouter-api-key'))
    }
  })

  it('exits 1 when createPort throws a ConfigError', async () => {
    const { deps, mocks } = makeDeps({ createPort: vi.fn(() => { throw new ConfigError('bad repo') }) })
    expect(await main(env, 'pull_request', prPayload, deps)).toBe(1)
    expect(mocks.log.error).toHaveBeenCalledWith('bad repo')
  })

  it('passes on an unexpected gate exception with on-error pass, and writes a failure summary', async () => {
    const { deps, mocks } = makeDeps({ runGate: vi.fn(async () => { throw new Error('boom') }) })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'pass' }, 'pull_request', prPayload, deps)).toBe(0)
    expect(mocks.log.error).toHaveBeenCalledWith(expect.stringContaining('boom'))
    expect(mocks.log.warning).toHaveBeenCalled()
    expect(mocks.writeSummary).toHaveBeenCalledWith('PR Gate failed: boom')
  })

  it('fails on an unexpected gate exception with on-error fail', async () => {
    const { deps, mocks } = makeDeps({ runGate: vi.fn(async () => { throw new Error('boom') }) })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'fail' }, 'pull_request', prPayload, deps)).toBe(1)
    expect(mocks.log.error).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })

  it('keeps a fail verdict when the job summary cannot be written', async () => {
    const { deps, mocks } = makeDeps({
      runGate: vi.fn(async () => ({ verdict: 'fail' as const, summary: 'S' })),
      writeSummary: vi.fn(async () => { throw new Error('disk full') }),
    })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'pass' }, 'pull_request', prPayload, deps)).toBe(1)
    expect(mocks.log.warning).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('keeps a pass verdict when the job summary cannot be written', async () => {
    const { deps, mocks } = makeDeps({ writeSummary: vi.fn(async () => { throw new Error('disk full') }) })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'fail' }, 'pull_request', prPayload, deps)).toBe(0)
    expect(mocks.log.warning).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('still passes on a gate exception when the failure summary cannot be written', async () => {
    const { deps, mocks } = makeDeps({
      runGate: vi.fn(async () => { throw new Error('boom') }),
      writeSummary: vi.fn(async () => { throw new Error('disk full') }),
    })
    expect(await main({ ...env, PRGATE_ON_ERROR: 'pass' }, 'pull_request', prPayload, deps)).toBe(0)
    expect(mocks.log.warning).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('reports a pull_request event without a pull_request payload', async () => {
    const { deps, mocks } = makeDeps()
    expect(await main({ ...env, PRGATE_ON_ERROR: 'fail' }, 'pull_request', {}, deps)).toBe(1)
    expect(mocks.log.error).toHaveBeenCalledWith('pull_request event without pull_request payload')
    expect(mocks.runGate).not.toHaveBeenCalled()
  })
})
