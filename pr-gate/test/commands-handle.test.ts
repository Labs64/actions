import { describe, expect, it, vi } from 'vitest'
import { handleCommand } from '../src/commands/handle.js'
import type { GitHubPort, PullInfo } from '../src/github/port.js'
import { type Finding, type State, decodeState, emptyState, encodeState } from '../src/state.js'
import type { Config, RepoRole } from '../src/types.js'

const HEAD = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const NOW = '2026-12-16T12:00:00Z'

const config: Config = {
  openrouterApiKey: 'sk-or-test',
  model: 'm',
  githubToken: 't',
  ruleSettings: new Map(),
  rulesFile: '.github/pr-gate-rules.md',
  sizeLimit: 400,
  sizeExclude: [],
  splitMinLines: 30,
  timeoutMinutes: 10,
  onError: 'pass',
  overridePermission: 'write',
  repoDir: '/ws',
}

const pull: PullInfo = {
  number: 7,
  headSha: HEAD,
  headRepo: 'Labs64/demo',
  baseRepo: 'Labs64/demo',
  draft: false,
  author: 'dev',
  title: 'T',
  body: 'B',
  commits: [],
}

function finding(id: string, extra: Partial<Finding> = {}): Finding {
  return {
    id,
    rule: 'single-concern',
    title: `Title ${id}`,
    explanation: `Explanation ${id}`,
    anchor: 'src/a.ts',
    status: 'open',
    history: [{ at: NOW, kind: 'opened', text: `Title ${id}` }],
    ...extra,
  }
}

const thread2 = { commentId: 200, nodeId: 'T2', path: 'src/a.ts', level: 'file' as const }

function stateWith(extra: Partial<State>): State {
  return { ...emptyState(), nextId: 5, ...extra }
}

function summaryOf(s: State): string {
  return `<!-- pr-gate:summary -->\nSummary\n${encodeState(s)}`
}

interface Opts {
  pull?: Partial<PullInfo>
  summaries?: (string | null)[]
  role?: RepoRole
  rerun?: 'rerun' | 'in-progress' | 'none'
  replyInThreadFails?: boolean
  rulesFile?: string
}

function setup(o: Opts = {}) {
  const calls: { name: string; args: unknown[] }[] = []
  const summaries = o.summaries ?? [summaryOf(stateWith({ findings: [finding('F1'), finding('F2', { thread: thread2 })] }))]
  let reads = 0
  const written: string[] = []
  const rec =
    <T>(name: string, ret: T) =>
    async (...args: unknown[]): Promise<T> => {
      calls.push({ name, args })
      return ret
    }
  const gh = {
    getPull: rec('getPull', { ...pull, ...o.pull }),
    findSummaryComment: async (...args: unknown[]) => {
      calls.push({ name: 'findSummaryComment', args })
      const body = summaries[Math.min(reads++, summaries.length - 1)]
      return body === null || body === undefined ? null : { id: 1, body }
    },
    upsertSummaryComment: async (...args: unknown[]) => {
      calls.push({ name: 'upsertSummaryComment', args })
      written.push(args[1] as string)
      return { id: 1, url: 'u' }
    },
    replyInThread: async (...args: unknown[]) => {
      calls.push({ name: 'replyInThread', args })
      if (o.replyInThreadFails) throw new Error('HTTP 500')
    },
    replyToComment: rec('replyToComment', undefined),
    permission: rec('permission', o.role ?? ('write' as RepoRole)),
    rerunLatestGateRun: rec('rerunLatestGateRun', o.rerun ?? 'rerun'),
    threadUrl: (n: number, id: number) => `https://x/${n}/${id}`,
  } as unknown as GitHubPort
  const warn = vi.fn()
  const run = (body: string, extra: { author?: string; inReplyTo?: number; prNumber?: number | null; event?: 'issue_comment' | 'pull_request_review_comment' } = {}) =>
    handleCommand({
      config,
      gh,
      event: extra.event ?? 'issue_comment',
      payload: {
        ...(extra.prNumber === null ? {} : { prNumber: extra.prNumber ?? 7 }),
        commentId: 900,
        body,
        author: extra.author ?? 'alice',
        ...(extra.inReplyTo !== undefined ? { inReplyTo: extra.inReplyTo } : {}),
      },
      runId: 55,
      now: () => NOW,
      readFile: async () => o.rulesFile ?? null,
      log: { info: () => {}, warning: warn },
    })
  const names = () => calls.map((c) => c.name)
  const to = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args)
  const lastState = () => decodeState(written[written.length - 1]!).state
  return { run, calls, names, to, written, lastState, warn }
}

describe('handleCommand', () => {
  it('ignores comments on a plain issue', async () => {
    const t = setup()
    await t.run('/pr-gate rerun', { prNumber: null })
    expect(t.calls).toEqual([])
  })

  it('ignores non-command comments', async () => {
    const t = setup()
    await t.run('looks good to me')
    expect(t.calls).toEqual([])
  })

  it('stays silent on fork pull requests', async () => {
    const t = setup({ pull: { headRepo: 'fork/demo' } })
    await t.run('/pr-gate rerun')
    expect(t.names()).toEqual(['getPull'])
  })

  it('replies with the parser message for an invalid command', async () => {
    const t = setup()
    await t.run('/pr-gate frobnicate')
    expect(t.to('replyToComment')[0]![3]).toContain('Unknown /pr-gate command')
    expect(t.written).toEqual([])
  })

  it('rejects revoke from the pull request author', async () => {
    const t = setup()
    await t.run('/pr-gate revoke F1', { author: 'dev' })
    expect(t.to('replyToComment')[0]![3]).toBe('@dev, the pull request author cannot use /pr-gate revoke.')
    expect(t.written).toEqual([])
    expect(t.names()).not.toContain('rerunLatestGateRun')
  })

  it('lets the pull request author re-run the gate', async () => {
    const t = setup()
    await t.run('/pr-gate rerun', { author: 'dev' })
    expect(t.lastState().forceRerun).toBe(true)
    expect(t.to('rerunLatestGateRun')).toEqual([[55, HEAD]])
  })

  it('rejects a re-run from an author without enough permission', async () => {
    const t = setup({ role: 'read' })
    await t.run('/pr-gate rerun', { author: 'dev' })
    expect(t.to('replyToComment')[0]![3]).toContain('need `write` permission')
    expect(t.written).toEqual([])
    expect(t.names()).not.toContain('rerunLatestGateRun')
  })

  it.each(['alice', 'dev'])('records a reset by %s, the author included, and keeps the findings until the review', async (author) => {
    const t = setup()
    await t.run('/pr-gate reset', { author })
    expect(t.lastState().reset).toEqual({ by: author, at: NOW })
    expect(t.lastState().findings.map((f) => f.id)).toEqual(['F1', 'F2'])
    expect(t.to('rerunLatestGateRun')).toEqual([[55, HEAD]])
    expect(t.to('replyInThread')).toEqual([])
    expect(t.to('replyToComment')[0]![3]).toBe(
      'Reset requested: the open findings are cleared once a new review succeeds. The gate is re-running.',
    )
  })

  it('rejects a reset without enough permission', async () => {
    const t = setup({ role: 'read' })
    await t.run('/pr-gate reset', { author: 'dev' })
    expect(t.to('replyToComment')[0]![3]).toContain('need `write` permission')
    expect(t.written).toEqual([])
  })

  it('asks to comment reset again when a gate run is in progress', async () => {
    const t = setup({ rerun: 'in-progress' })
    await t.run('/pr-gate reset')
    expect(t.to('replyToComment')[0]![3]).toBe('A gate run is in progress; comment /pr-gate reset again after it finishes.')
  })

  it('rejects override from the pull request author', async () => {
    const t = setup()
    await t.run('/pr-gate override F1: ok', { author: 'dev' })
    expect(t.to('replyToComment')[0]![3]).toBe('@dev, the pull request author cannot use /pr-gate override.')
    expect(t.written).toEqual([])
    expect(t.names()).not.toContain('permission')
  })

  it('rejects a commenter below the override permission', async () => {
    const t = setup({ role: 'read' })
    await t.run('/pr-gate override F1: ok')
    expect(t.to('replyToComment')[0]![3]).toBe(
      '@alice, /pr-gate commands need `write` permission or higher on this repository.',
    )
    expect(t.written).toEqual([])
    expect(t.names()).not.toContain('rerunLatestGateRun')
  })

  it('rejects an unknown finding', async () => {
    const t = setup()
    await t.run('/pr-gate override F9: ok')
    expect(t.to('replyToComment')[0]![3]).toBe('Unknown finding F9.')
    expect(t.written).toEqual([])
  })

  it('rejects an unknown rule', async () => {
    const t = setup()
    await t.run('/pr-gate override nope: ok')
    expect(t.to('replyToComment')[0]![3]).toBe('Unknown or disabled rule `nope`.')
    expect(t.written).toEqual([])
  })

  it('rejects a top-level comment without a target', async () => {
    const t = setup()
    await t.run('/pr-gate override')
    expect(t.to('replyToComment')[0]![3]).toBe('Name a target: /pr-gate override F<n> or /pr-gate override <rule>.')
    await t.run('/pr-gate revoke')
    expect(t.to('replyToComment')[1]![3]).toBe('Name a target: /pr-gate revoke F<n> or /pr-gate revoke <rule>.')
    expect(t.written).toEqual([])
  })

  it('rejects an inline reply that is not on a finding thread', async () => {
    const t = setup()
    await t.run('/pr-gate override: why', { event: 'pull_request_review_comment', inReplyTo: 999 })
    expect(t.to('replyToComment')[0]![3]).toBe('This thread is not a pr-gate finding; name a target.')
  })

  it('overrides a finding', async () => {
    const t = setup()
    await t.run('/pr-gate override F2: it is fine')
    const f = t.lastState().findings.find((x) => x.id === 'F2')!
    expect(f.override).toEqual({ by: 'alice', reason: 'it is fine', at: NOW })
    expect(f.history.at(-1)).toEqual({ at: NOW, sha: HEAD, kind: 'overridden', text: 'it is fine', by: 'alice' })
    expect(t.to('replyInThread')).toEqual([[7, 200, 'Overridden by @alice: it is fine']])
    const confirm = t.to('replyToComment')[0]!
    expect(confirm.slice(0, 3)).toEqual(['issue_comment', 7, 900])
    expect(confirm[3]).toBe('Override recorded for F2. The gate is re-running.')
    expect(t.to('rerunLatestGateRun')).toEqual([[55, HEAD]])
    expect(t.names().indexOf('upsertSummaryComment')).toBeLessThan(t.names().indexOf('replyInThread'))
  })

  it('overrides a finding without a reason', async () => {
    const t = setup()
    await t.run('/pr-gate override F2')
    expect(t.to('replyInThread')[0]![2]).toBe('Overridden by @alice')
  })

  it('does not reply in a thread when the finding has none', async () => {
    const t = setup()
    await t.run('/pr-gate override F1: x')
    expect(t.to('replyInThread')).toEqual([])
    expect(t.lastState().findings[0]!.override?.by).toBe('alice')
  })

  it('resolves the target of an inline reply from inReplyTo', async () => {
    const t = setup()
    await t.run('/pr-gate override: because', { event: 'pull_request_review_comment', inReplyTo: 200 })
    expect(t.lastState().findings.find((x) => x.id === 'F2')!.override?.reason).toBe('because')
    expect(t.to('replyToComment')[0]![0]).toBe('pull_request_review_comment')
  })

  it('prefers an explicit target over inReplyTo', async () => {
    const t = setup()
    await t.run('/pr-gate override F1: x', { event: 'pull_request_review_comment', inReplyTo: 200 })
    expect(t.lastState().findings.find((x) => x.id === 'F1')!.override).toBeDefined()
    expect(t.lastState().findings.find((x) => x.id === 'F2')!.override).toBeUndefined()
  })

  it('overrides a rule', async () => {
    const t = setup()
    await t.run('/pr-gate override single-concern: ok')
    expect(t.lastState().ruleOverrides['single-concern']).toEqual({ by: 'alice', reason: 'ok', at: NOW })
    expect(t.to('replyToComment')[0]![3]).toBe('Override recorded for rule `single-concern`. The gate is re-running.')
    expect(t.to('replyInThread')).toEqual([])
  })

  it('rejects overriding a fixed finding', async () => {
    const t = setup({ summaries: [summaryOf(stateWith({ findings: [finding('F1', { status: 'fixed' })] }))] })
    await t.run('/pr-gate override F1: x')
    expect(t.to('replyToComment')[0]![3]).toBe('F1 is not open.')
    expect(t.written).toEqual([])
  })

  it('revokes a finding override', async () => {
    const ov = { by: 'bob', reason: 'r', at: NOW }
    const t = setup({ summaries: [summaryOf(stateWith({ findings: [finding('F2', { thread: thread2, override: ov })] }))] })
    await t.run('/pr-gate revoke F2')
    const f = t.lastState().findings[0]!
    expect(f.override).toBeUndefined()
    expect(f.history.at(-1)).toMatchObject({ kind: 'revoked', by: 'alice' })
    expect(t.to('replyInThread')).toEqual([[7, 200, 'Override revoked by @alice']])
    expect(t.to('replyToComment')[0]![3]).toBe('Override revoked for F2. The gate is re-running.')
  })

  it('revokes a rule override', async () => {
    const ov = { by: 'bob', reason: 'r', at: NOW }
    const t = setup({ summaries: [summaryOf(stateWith({ ruleOverrides: { 'pr-size': ov } }))] })
    await t.run('/pr-gate revoke pr-size')
    expect(t.lastState().ruleOverrides).toEqual({})
    expect(t.to('replyToComment')[0]![3]).toBe('Override revoked for rule `pr-size`. The gate is re-running.')
  })

  it('rejects revoking when nothing is overridden', async () => {
    const t = setup()
    await t.run('/pr-gate revoke F1')
    expect(t.to('replyToComment')[0]![3]).toBe('Nothing to revoke for F1.')
    expect(t.written).toEqual([])
  })

  it('sets forceRerun on rerun', async () => {
    const t = setup()
    await t.run('/pr-gate rerun')
    expect(t.lastState().forceRerun).toBe(true)
    expect(t.to('replyToComment')[0]![3]).toBe('Re-run requested. The gate is re-running.')
    expect(t.to('rerunLatestGateRun')).toEqual([[55, HEAD]])
  })

  it('asks to comment rerun again when a gate run is in progress', async () => {
    const t = setup({ rerun: 'in-progress' })
    await t.run('/pr-gate rerun')
    expect(t.to('replyToComment')[0]![3]).toBe(
      'A gate run is in progress; comment /pr-gate rerun again after it finishes.',
    )
  })

  it('says the running gate will pick up an override', async () => {
    const t = setup({ rerun: 'in-progress' })
    await t.run('/pr-gate override F1: ok')
    expect(t.to('replyToComment')[0]![3]).toBe(
      'Override recorded for F1. A gate run is in progress; it will pick this up when it saves its results.',
    )
  })

  it('still re-runs and confirms when the thread reply fails', async () => {
    const t = setup({ replyInThreadFails: true })
    await t.run('/pr-gate override F2: ok')
    expect(t.warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 500'))
    expect(t.to('rerunLatestGateRun')).toEqual([[55, HEAD]])
    expect(t.to('replyToComment')[0]![3]).toBe('Override recorded for F2. The gate is re-running.')
  })

  it('applies an override of the former ID no-mixed-cleanup to single-concern', async () => {
    const t = setup()
    await t.run('/pr-gate override no-mixed-cleanup: fine')
    expect(t.lastState().ruleOverrides).toEqual({ 'single-concern': { by: 'alice', reason: 'fine', at: NOW } })
    expect(t.to('replyToComment')[0]![3]).toBe('Override recorded for rule `single-concern`. The gate is re-running.')
  })

  it.each(['no-mixed-cleanup', 'single-concern'])('revokes an override saved under the former ID with %s', async (id) => {
    const o = { by: 'alice', reason: 'fine', at: NOW }
    const t = setup({ summaries: [summaryOf(stateWith({ ruleOverrides: { 'no-mixed-cleanup': o } }))] })
    await t.run(`/pr-gate revoke ${id}`)
    expect(t.written[0]).toBeDefined()
    expect(t.lastState().ruleOverrides).toEqual({})
    expect(t.to('replyToComment')[0]![3]).toBe('Override revoked for rule `single-concern`. The gate is re-running.')
  })

  it('does not mistake Object.prototype members for rule overrides', async () => {
    const t = setup({ rulesFile: '## constructor (blocking)\nA rule.\n' })
    await t.run('/pr-gate revoke constructor')
    expect(t.to('replyToComment')[0]![3]).toBe('Nothing to revoke for constructor.')
  })

  it('says it applies on the next run when there is no gate run', async () => {
    const t = setup({ rerun: 'none' })
    await t.run('/pr-gate rerun')
    expect(t.to('replyToComment')[0]![3]).toBe('Re-run requested. It applies on the next gate run.')
  })

  it('takes the actor from the comment author, not the body', async () => {
    const t = setup()
    await t.run('/pr-gate override F1: by @mallory', { author: 'alice' })
    expect(t.lastState().findings[0]!.override?.by).toBe('alice')
  })

  it('neutralizes the reason in the thread reply', async () => {
    const t = setup()
    await t.run('/pr-gate override F2: ping @team <!-- x -->')
    const text = t.to('replyInThread')[0]![2] as string
    expect(text).not.toContain('@team')
    expect(text).not.toContain('<!--')
    expect(text.startsWith('Overridden by @alice: ')).toBe(true)
  })

  it('re-reads the summary right before writing', async () => {
    const first = summaryOf(stateWith({ findings: [finding('F1'), finding('F2', { thread: thread2 })] }))
    const second = summaryOf(stateWith({ findings: [finding('F1'), finding('F2', { thread: thread2 }), finding('F3')] }))
    const t = setup({ summaries: [first, second] })
    await t.run('/pr-gate override F1: x')
    const ids = t.lastState().findings.map((f) => f.id)
    expect(ids).toEqual(['F1', 'F2', 'F3'])
    expect(t.lastState().findings[0]!.override).toBeDefined()
  })

  it('creates the summary for a rule override when none exists', async () => {
    const t = setup({ summaries: [null] })
    await t.run('/pr-gate override pr-size: big on purpose')
    expect(t.lastState().ruleOverrides['pr-size']?.reason).toBe('big on purpose')
  })

  it('rejects a finding override when there is no summary', async () => {
    const t = setup({ summaries: [null] })
    await t.run('/pr-gate override F1: x')
    expect(t.to('replyToComment')[0]![3]).toBe('Unknown finding F1.')
    expect(t.written).toEqual([])
  })

  it('allows rerun when there is no summary', async () => {
    const t = setup({ summaries: [null] })
    await t.run('/pr-gate rerun')
    expect(t.lastState().forceRerun).toBe(true)
  })
})
