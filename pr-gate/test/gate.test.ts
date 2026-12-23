import { describe, expect, it, vi } from 'vitest'
import { AgentRunError } from '../src/agent/run-opencode.js'
import { runGate } from '../src/gate.js'
import type { GitHubPort, PullInfo, ThreadRef } from '../src/github/port.js'
import type { PrFile } from '../src/size.js'
import { type Finding, type State, decodeState, emptyState, encodeState } from '../src/state.js'
import type { Config, RepoRole } from '../src/types.js'

const HEAD = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const LAST = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const NOW = '2026-12-16T12:00:00Z'
const CONTENTS_WRITE =
  'Finding threads are not resolved automatically: grant the workflow `contents: write` to enable it.'

const baseConfig: Config = {
  openrouterApiKey: 'sk-or-test',
  model: 'openrouter/anthropic/claude-sonnet-5.5',
  githubToken: 'ghs_test',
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
  title: 'Add billing',
  body: 'Body',
  commits: ['Add billing'],
}

const files: PrFile[] = [
  { path: 'src/a.ts', additions: 10, deletions: 2, patch: '@@ -1 +1 @@\n-a\n+b' },
  { path: 'src/b.ts', additions: 5, deletions: 0, patch: '@@ -0,0 +1 @@\n+c' },
]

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

function thread(commentId: number, nodeId: string | null = `T${commentId}`): ThreadRef {
  return { commentId, nodeId, path: 'src/a.ts', level: 'file' }
}

function stateWith(extra: Partial<State>): State {
  return { ...emptyState(), ...extra }
}

function agentText(out: { previous?: unknown[]; findings?: unknown[] }): string {
  return '```json\n' + JSON.stringify({ previous: out.previous ?? [], findings: out.findings ?? [] }) + '\n```'
}

interface FakeOptions {
  pull?: Partial<PullInfo>
  files?: PrFile[]
  /** Bodies returned by successive findSummaryComment calls; the last one repeats. */
  summaries?: (string | null)[]
  compare?: PrFile[] | 'rewritten'
  replies?: Map<number, { author: string; body: string; at: string }[]>
  permissions?: Record<string, RepoRole>
  openThread?: (target: { path: string; line?: number }) => ThreadRef | null
  setResolved?: (nodeId: string, resolved: boolean) => 'ok' | 'forbidden'
  replyInThread?: (root: number) => void
  /** Thrown by the findSummaryComment call with this 1-based index. */
  findSummaryFailsOn?: number
}

function fakeGh(o: FakeOptions = {}) {
  const calls: { method: string; args: unknown[] }[] = []
  const summaries = [...(o.summaries ?? [null])]
  let nextComment = 100
  const record = (method: string, args: unknown[]) => calls.push({ method, args })
  const gh: GitHubPort = {
    async getPull(n) {
      record('getPull', [n])
      return { ...pull, ...o.pull }
    },
    async listFiles(n) {
      record('listFiles', [n])
      return o.files ?? files
    },
    async compare(base, head) {
      record('compare', [base, head])
      return o.compare ?? []
    },
    async findSummaryComment(n) {
      record('findSummaryComment', [n])
      if (o.findSummaryFailsOn === called('findSummaryComment').length) throw new Error('HTTP 502')
      const body = summaries.length > 1 ? summaries.shift()! : summaries[0]!
      return body === null ? null : { id: 1, body }
    },
    async upsertSummaryComment(n, body) {
      record('upsertSummaryComment', [n, body])
      return { id: 1, url: 'https://example/summary' }
    },
    async openThread(n, sha, body, target, fallbackPath) {
      record('openThread', [n, sha, body, target, fallbackPath])
      if (o.openThread) return o.openThread(target)
      const id = nextComment++
      return { commentId: id, nodeId: `T${id}`, path: target.path, level: target.line !== undefined ? 'line' : 'file' }
    },
    async replyInThread(n, root, body) {
      record('replyInThread', [n, root, body])
      o.replyInThread?.(root)
    },
    async setResolved(nodeId, resolved) {
      record('setResolved', [nodeId, resolved])
      return o.setResolved ? o.setResolved(nodeId, resolved) : 'ok'
    },
    async threadReplies(n, ids) {
      record('threadReplies', [n, ids])
      return o.replies ?? new Map()
    },
    threadUrl(n, commentId) {
      return `https://example/pull/${n}#discussion_r${commentId}`
    },
    async permission(login) {
      record('permission', [login])
      return o.permissions?.[login] ?? 'none'
    },
    async replyToComment() {
      throw new Error('not used by the gate')
    },
    async rerunLatestGateRun() {
      throw new Error('not used by the gate')
    },
  }
  const called = (method: string) => calls.filter((c) => c.method === method).map((c) => c.args)
  const upserted = (): string => {
    const all = called('upsertSummaryComment')
    expect(all).toHaveLength(1)
    return all[0]![1] as string
  }
  return { gh, calls, called, upserted, savedState: () => decodeState(upserted()).state }
}

function setup(o: FakeOptions & { config?: Partial<Config>; agent?: string | Error; rulesFile?: string | null } = {}) {
  const fake = fakeGh(o)
  const runAgent = vi.fn(async (_prompt: string, _opts: { model: string; apiKey: string | undefined; cwd: string; timeoutMs: number }) => {
    if (o.agent instanceof Error) throw o.agent
    return o.agent ?? agentText({})
  })
  const readFile = vi.fn(async (_p: string) => (o.rulesFile === undefined ? null : o.rulesFile))
  const log = { info: vi.fn(), warning: vi.fn() }
  const run = () =>
    runGate({
      config: { ...baseConfig, ...o.config },
      gh: fake.gh,
      runAgent,
      readFile,
      pr: 7,
      now: () => NOW,
      log,
    })
  const prompt = (): string => {
    expect(runAgent).toHaveBeenCalledTimes(1)
    return runAgent.mock.calls[0]![0]
  }
  return { ...fake, runAgent, readFile, log, run, prompt }
}

describe('runGate skips', () => {
  it('skips a fork PR without posting anything', async () => {
    const t = setup({ pull: { headRepo: 'someone/demo' } })
    expect(await t.run()).toEqual({ verdict: 'skipped', summary: 'Skipped: pull request from a fork.' })
    expect(t.calls.map((c) => c.method)).toEqual(['getPull'])
    expect(t.runAgent).not.toHaveBeenCalled()
  })

  it('skips a draft PR without posting anything', async () => {
    const t = setup({ pull: { draft: true } })
    expect(await t.run()).toEqual({ verdict: 'skipped', summary: 'Skipped: draft pull request.' })
    expect(t.calls.map((c) => c.method)).toEqual(['getPull'])
    expect(t.runAgent).not.toHaveBeenCalled()
  })
})

describe('runGate first run', () => {
  const agent = agentText({
    findings: [{ rule: 'single-concern', title: 'Two concerns', explanation: 'Billing and docs', anchor: 'src/a.ts' }],
  })

  it('reviews, opens threads, saves state and fails on an open blocking finding', async () => {
    const t = setup({ agent })
    const result = await t.run()

    expect(t.readFile).toHaveBeenCalledWith('/ws/.github/pr-gate-rules.md')
    expect(t.runAgent.mock.calls[0]![1]).toEqual({
      model: 'openrouter/anthropic/claude-sonnet-5.5',
      apiKey: 'sk-or-test',
      cwd: '/ws',
      timeoutMs: 600_000,
    })
    const prompt = t.prompt()
    expect(prompt).not.toContain('## Previous findings')
    expect(prompt).not.toContain('## Changes since last review')
    expect(t.called('compare')).toEqual([])

    expect(t.called('openThread')).toHaveLength(1)
    const state = t.savedState()
    expect(state.lastReviewedSha).toBe(HEAD)
    expect(state.findings.map((f) => [f.id, f.status, f.thread?.commentId])).toEqual([['F1', 'open', 100]])
    expect(result.summary).toContain('**Verdict: blocked**')
    expect(result.verdict).toBe('fail')
    expect(result.summary).toBe(t.upserted())
  })

  it('does not block on size when the rest without test data is within the limit', async () => {
    const run = (testData: string[]) =>
      setup({
        config: { sizeLimit: 12 },
        agent: agentText({ findings: [{ rule: 'pr-size', title: 'Big', explanation: 'x', anchor: 'src/a.ts', testData }] }),
      }).run()
    const ok = await run(['src/b.ts'])
    expect(ok.summary).toContain('Advisory only: 12 changed lines without test data, within `size-limit`.')
    expect(ok.verdict).toBe('pass')
    expect((await run(['missing/'])).verdict).toBe('fail')
  })

  it('does not block on a split whose smallest part is under split-min-lines', async () => {
    const t = setup({
      agent: agentText({
        findings: [
          {
            rule: 'single-concern',
            title: 'Two concerns',
            explanation: 'Billing and docs',
            anchor: 'src/a.ts',
            split: [
              { concern: 'Billing', files: ['src/a.ts'] },
              { concern: 'Docs', files: ['src/b.ts'] },
            ],
          },
        ],
      }),
    })
    const result = await t.run()

    expect(t.prompt()).toContain('smallest part changes fewer than 30 lines')
    expect(t.savedState().findings[0]!.smallSplit).toBe(5)
    expect(result.summary).toContain('Advisory only: the smallest part changes 5 lines, under `split-min-lines`.')
    expect(result.verdict).toBe('pass')
  })

  it('opens file-level and line-level threads with the first changed file as fallback', async () => {
    const t = setup({
      agent: agentText({
        findings: [
          { rule: 'single-concern', title: 'Two concerns', explanation: 'Billing and docs', anchor: 'src/b.ts' },
          { rule: 'reviewable', title: 'Line issue', explanation: 'Hard to read', location: { path: 'src/b.ts', line: 3 } },
        ],
      }),
      rulesFile: '## reviewable (advisory)\nKeep code readable.\n',
    })
    const result = await t.run()

    const opens = t.called('openThread')
    expect(opens).toHaveLength(2)
    expect(opens[0]!.slice(0, 2)).toEqual([7, HEAD])
    expect(opens[0]![2]).toContain('Applies to the whole PR; anchored here because GitHub requires a file.')
    expect(opens[0]![2]).toContain('**F1**')
    expect(opens[0]![3]).toEqual({ path: 'src/b.ts' })
    expect(opens[0]![4]).toBe('src/a.ts')
    expect(opens[1]![2]).not.toContain('Applies to the whole PR')
    expect(opens[1]![3]).toEqual({ path: 'src/b.ts', line: 3 })
    expect(opens[1]![4]).toBe('src/a.ts')

    const state = t.savedState()
    expect(state.findings.map((f) => [f.id, f.thread?.commentId, f.thread?.nodeId])).toEqual([
      ['F1', 100, 'T100'],
      ['F2', 101, 'T101'],
    ])
    expect(state.nextId).toBe(3)
    expect(result.summary).toContain('discussion_r100')
    expect(result.summary).toContain('discussion_r101')
    expect(result.verdict).toBe('fail')
  })

  it('passes when the agent finds nothing', async () => {
    const t = setup()
    const result = await t.run()
    expect(result.verdict).toBe('pass')
    expect(result.summary).toContain('No findings.')
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
  })

  it('keeps a finding without a thread when openThread returns null and still lists it', async () => {
    const t = setup({
      agent: agentText({ findings: [{ rule: 'single-concern', title: 'Two concerns', explanation: 'x', anchor: 'src/a.ts' }] }),
      openThread: () => null,
    })
    const result = await t.run()
    const state = t.savedState()
    expect(state.findings).toHaveLength(1)
    expect(state.findings[0]!.thread).toBeUndefined()
    expect(result.summary).toContain('**F1**')
    expect(result.summary).not.toContain('[thread]')
  })
})

describe('runGate same head SHA', () => {
  const reviewed = stateWith({
    lastReviewedSha: HEAD,
    nextId: 3,
    findings: [
      finding('F1', { override: { by: 'lead', reason: 'Agreed', at: NOW } }),
      finding('F2', { rule: 'single-concern' }),
    ],
    ruleOverrides: { 'single-concern': { by: 'lead', reason: 'Fine here', at: NOW } },
  })

  it('does not call the agent and applies the overrides in state', async () => {
    const t = setup({ summaries: [encodeState(reviewed)] })
    const result = await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(t.called('openThread')).toEqual([])
    expect(t.called('compare')).toEqual([])
    expect(result.verdict).toBe('pass')
    expect(t.savedState()).toEqual(reviewed)
    expect(t.log.info).toHaveBeenCalled()
  })

  it('fails on a blocking finding without an override', async () => {
    const t = setup({ summaries: [encodeState({ ...reviewed, ruleOverrides: {} })] })
    expect((await t.run()).verdict).toBe('fail')
    expect(t.runAgent).not.toHaveBeenCalled()
  })

  it('calls the agent when forceRerun is set, and clears it', async () => {
    const t = setup({ summaries: [encodeState({ ...reviewed, forceRerun: true })] })
    await t.run()
    expect(t.runAgent).toHaveBeenCalledTimes(1)
    // Same SHA as last reviewed: nothing to compare against.
    expect(t.called('compare')).toEqual([])
    expect(t.savedState().forceRerun).toBeUndefined()
  })
})

describe('runGate follow-up run', () => {
  const previous = stateWith({
    lastReviewedSha: LAST,
    nextId: 3,
    findings: [finding('F1', { thread: thread(10) }), finding('F2', { rule: 'single-concern' })],
  })

  it('compares since the last review and passes replies with canOverride', async () => {
    const t = setup({
      summaries: [encodeState(previous)],
      compare: [{ path: 'src/a.ts', additions: 1, deletions: 0, patch: '@@ +x' }],
      replies: new Map([
        [
          10,
          [
            { author: 'alice', body: 'Split is planned', at: NOW },
            { author: 'bob', body: 'Agree', at: NOW },
            { author: 'alice', body: 'Ping', at: NOW },
          ],
        ],
      ]),
      permissions: { alice: 'write', bob: 'read' },
      agent: agentText({ previous: [{ id: 'F1', status: 'open', note: '' }, { id: 'F2', status: 'open', note: '' }] }),
    })
    await t.run()

    expect(t.called('compare')).toEqual([[LAST, HEAD]])
    expect(t.called('threadReplies')).toEqual([[7, [10]]])
    expect(t.called('permission')).toEqual([['alice'], ['bob']])
    const prompt = t.prompt()
    expect(prompt).toContain('## Previous findings')
    expect(prompt).toContain('### F1 [open]')
    expect(prompt).toContain('### F2 [open]')
    expect(prompt).toContain('@alice (may override):')
    expect(prompt).toContain('@bob:\n')
    expect(prompt).not.toContain('@bob (may override)')
    expect(prompt).toContain(`Changes since the last reviewed commit (${LAST})`)
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
  })

  it('tells the agent when the history was rewritten and continues', async () => {
    const t = setup({ summaries: [encodeState(previous)], compare: 'rewritten' })
    const result = await t.run()
    expect(t.prompt()).toContain('The branch history was rewritten')
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
    expect(result.verdict).toBe('fail')
  })

  it('replies and resolves when the agent reports a finding fixed', async () => {
    const t = setup({
      summaries: [encodeState(previous)],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'Split out' }] }),
    })
    await t.run()
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Fixed in bbbbbbb: Split out']])
    expect(t.called('setResolved')).toEqual([['T10', true]])
    expect(t.savedState().findings[0]!.status).toBe('fixed')
  })

  it('unresolves and replies when a fixed finding is reopened', async () => {
    const fixed = stateWith({
      lastReviewedSha: LAST,
      nextId: 2,
      findings: [finding('F1', { thread: thread(10), status: 'fixed', fixedIn: LAST })],
    })
    const t = setup({
      summaries: [encodeState(fixed)],
      agent: agentText({ previous: [{ id: 'F1', status: 'reopened', note: 'Back again' }] }),
    })
    expect((await t.run()).verdict).toBe('fail')
    expect(t.called('setResolved')).toEqual([['T10', false]])
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Reopened in bbbbbbb: Back again']])
  })

  it('moves a finding: replies and resolves in the old thread, then opens a new one', async () => {
    const located = stateWith({
      lastReviewedSha: LAST,
      nextId: 2,
      findings: [
        finding('F1', {
          rule: 'single-concern',
          anchor: undefined,
          location: { path: 'src/a.ts', line: 3 },
          thread: { commentId: 10, nodeId: 'T10', path: 'src/a.ts', level: 'line' },
        }),
      ],
    })
    const t = setup({
      summaries: [encodeState(located)],
      agent: agentText({
        previous: [{ id: 'F1', status: 'updated', note: 'Moved', location: { path: 'src/b.ts', line: 5 } }],
      }),
    })
    await t.run()
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Moved to src/b.ts']])
    expect(t.called('setResolved')).toEqual([['T10', true]])
    const opens = t.called('openThread')
    expect(opens).toHaveLength(1)
    expect(opens[0]![3]).toEqual({ path: 'src/b.ts', line: 5 })
    expect(opens[0]![4]).toBe('src/a.ts')
    expect(t.savedState().findings[0]!.thread).toEqual({ commentId: 100, nodeId: 'T100', path: 'src/b.ts', level: 'line' })
  })

  it('drops the thread of a moved finding when the new thread cannot be opened', async () => {
    const t = setup({
      summaries: [encodeState(stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { thread: thread(10) })] }))],
      agent: agentText({ previous: [{ id: 'F1', status: 'updated', note: 'Elsewhere', anchor: 'src/b.ts' }] }),
      openThread: () => null,
    })
    await t.run()
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Moved to src/b.ts']])
    expect(t.savedState().findings[0]!.thread).toBeUndefined()
  })
})

describe('runGate thread resolving', () => {
  const two = stateWith({
    lastReviewedSha: LAST,
    nextId: 3,
    findings: [finding('F1', { thread: thread(10) }), finding('F2', { thread: thread(11) })],
  })
  const bothFixed = agentText({
    previous: [
      { id: 'F1', status: 'fixed', note: 'Done' },
      { id: 'F2', status: 'fixed', note: 'Done too' },
    ],
  })

  it('still replies and fixes when resolving is forbidden, with the notice once', async () => {
    const t = setup({ summaries: [encodeState(two)], agent: bothFixed, setResolved: () => 'forbidden' })
    const result = await t.run()
    expect(t.called('setResolved')).toEqual([
      ['T10', true],
      ['T11', true],
    ])
    expect(t.called('replyInThread')).toEqual([
      [7, 10, 'Fixed in bbbbbbb: Done'],
      [7, 11, 'Fixed in bbbbbbb: Done too'],
    ])
    expect(t.savedState().findings.map((f) => f.status)).toEqual(['fixed', 'fixed'])
    expect(result.summary).toContain('### Gate notices')
    expect(result.summary.split(CONTENTS_WRITE)).toHaveLength(2)
    expect(result.verdict).toBe('pass')
  })

  it('skips resolving a thread without a node id and adds no notice', async () => {
    const t = setup({
      summaries: [encodeState({ ...two, findings: [finding('F1', { thread: thread(10, null) })] })],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'Done' }] }),
    })
    const result = await t.run()
    expect(t.called('setResolved')).toEqual([])
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Fixed in bbbbbbb: Done']])
    expect(result.summary).not.toContain(CONTENTS_WRITE)
  })

  it('skips replies and resolving for a finding without a thread', async () => {
    const t = setup({
      summaries: [encodeState({ ...two, findings: [finding('F1')] })],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'Done' }] }),
    })
    await t.run()
    expect(t.called('setResolved')).toEqual([])
    expect(t.called('replyInThread')).toEqual([])
    expect(t.savedState().findings[0]!.status).toBe('fixed')
  })
})

describe('runGate agent failure', () => {
  it('keeps the agent error intact when no OpenRouter key is configured', async () => {
    const t = setup({
      config: { openrouterApiKey: undefined, model: 'opencode/big-pickle' },
      agent: new AgentRunError('Model unavailable'),
    })
    await t.run()
    expect(t.runAgent.mock.calls[0]![1]).toMatchObject({ model: 'opencode/big-pickle', apiKey: undefined })
    expect(t.savedState().lastError).toBe('Model unavailable')
  })

  const previous = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { thread: thread(10) })] })

  it('keeps findings and lastReviewedSha, records lastError and passes with on-error pass', async () => {
    const t = setup({ summaries: [encodeState(previous)], agent: new AgentRunError('opencode timed out after 600 s') })
    const result = await t.run()
    expect(result.verdict).toBe('pass')
    const state = t.savedState()
    expect(state.findings).toEqual(previous.findings)
    expect(state.lastReviewedSha).toBe(LAST)
    expect(state.lastError).toContain('opencode timed out after 600 s')
    expect(result.summary).toContain('### Gate notices')
    expect(result.summary).toContain('opencode timed out after 600 s')
    expect(t.called('openThread')).toEqual([])
    expect(t.called('replyInThread')).toEqual([])
    expect(t.log.warning).toHaveBeenCalled()
  })

  it('says the verdict was not evaluated', async () => {
    const t = setup({ summaries: [encodeState(previous)], agent: new AgentRunError('boom') })
    const result = await t.run()
    expect(result.summary).toContain('**Verdict: not evaluated (agent error)**')
  })

  it('fails with on-error fail', async () => {
    const t = setup({
      summaries: [encodeState({ ...previous, findings: [] })],
      agent: new AgentRunError('opencode exited with exit code 1'),
      config: { onError: 'fail' },
    })
    expect((await t.run()).verdict).toBe('fail')
  })

  it('treats unparsable agent output as a failure and keeps forceRerun', async () => {
    const t = setup({ summaries: [encodeState({ ...previous, forceRerun: true })], agent: 'I could not decide.' })
    const result = await t.run()
    const state = t.savedState()
    expect(state.findings).toEqual(previous.findings)
    expect(state.lastReviewedSha).toBe(LAST)
    expect(state.forceRerun).toBe(true)
    expect(state.lastError).toMatch(/not valid JSON/)
    expect(result.verdict).toBe('pass')
  })

  it('propagates other errors', async () => {
    const t = setup({ agent: new Error('bug') })
    await expect(t.run()).rejects.toThrow('bug')
    expect(t.called('upsertSummaryComment')).toEqual([])
  })
})

describe('runGate model need', () => {
  it('does not call the agent when every rule is off', async () => {
    const t = setup({
      config: {
        ruleSettings: new Map([
          ['pr-size', 'off'],
          ['single-concern', 'off'],
        ]),
      },
    })
    const result = await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(result.verdict).toBe('pass')
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
  })

  it('does not call the agent when only pr-size is on and the PR is under the limit, and auto-fixes it', async () => {
    const t = setup({
      config: { ruleSettings: new Map([['single-concern', 'off']]) },
      summaries: [
        encodeState(
          stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { rule: 'pr-size', thread: thread(10) })] }),
        ),
      ],
    })
    const result = await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(t.called('replyInThread')).toEqual([
      [7, 10, 'Fixed in bbbbbbb: now 17 changed lines, under the limit of 400.'],
    ])
    expect(t.savedState().findings[0]!.status).toBe('fixed')
    expect(result.verdict).toBe('pass')
  })

  it('does not call the agent for a pull request without changed files', async () => {
    const t = setup({ files: [] })
    const result = await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(result.verdict).toBe('pass')
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
  })

  it('calls the agent for pr-size alone when the PR is over the limit', async () => {
    const t = setup({
      config: { sizeLimit: 10, ruleSettings: new Map([['single-concern', 'off']]) },
    })
    await t.run()
    expect(t.prompt()).toContain('17 changed lines in 2 files; limit 10')
  })

  it('leaves pr-size out of the prompt when the PR is under the limit', async () => {
    const t = setup()
    await t.run()
    expect(t.prompt()).not.toContain('- pr-size (')
    expect(t.prompt()).toContain('- single-concern (')
  })
})

describe('runGate prompt content', () => {
  it('omits the patches of size-excluded files', async () => {
    const t = setup({
      config: { sizeExclude: ['*.lock'] },
      files: [...files, { path: 'yarn.lock', additions: 900, deletions: 0, patch: 'LOCK-PATCH' }],
    })
    await t.run()
    expect(t.prompt()).toContain('- yarn.lock (excluded from size; patch omitted)')
    expect(t.prompt()).not.toContain('LOCK-PATCH')
  })
})

describe('runGate output caps', () => {
  it('keeps at most 10 open findings and blocks on the rest', async () => {
    const t = setup({
      agent: agentText({
        findings: Array.from({ length: 25 }, (_, i) => ({ rule: 'single-concern', title: `T${i}`, explanation: 'x', anchor: 'src/a.ts' })),
      }),
    })
    const result = await t.run()
    expect(t.savedState().findings.map((f) => f.title)).toEqual(Array.from({ length: 10 }, (_, i) => `T${i}`))
    expect(t.savedState().overflow).toBe(15)
    expect(t.called('openThread')).toHaveLength(10)
    expect(result.summary).toContain('More than 10 unresolved findings (25 reported).')
    expect(result.summary).not.toContain('only the first')
    expect(result.verdict).toBe('fail')
  })

  it('keeps the stored overflow when the head was already reviewed', async () => {
    const o = { by: 'alice', reason: 'ok', at: NOW }
    const stored = stateWith({
      lastReviewedSha: HEAD,
      nextId: 11,
      overflow: 2,
      findings: Array.from({ length: 10 }, (_, i) => finding(`F${i + 1}`, { override: o })),
      ruleOverrides: { 'single-concern': o },
    })
    const t = setup({ summaries: [encodeState(stored)] })
    const result = await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(t.savedState().overflow).toBe(2)
    expect(result.verdict).toBe('fail')
    expect(result.summary).toContain('**Verdict: blocked**')
  })

  it('shortens finding details to fit the comment size limit', async () => {
    const big = stateWith({
      lastReviewedSha: HEAD,
      nextId: 41,
      findings: Array.from({ length: 40 }, (_, i) => finding(`F${i + 1}`, { explanation: 'E'.repeat(2000) })),
    })
    const t = setup({ summaries: [encodeState(big)] })
    const result = await t.run()
    expect(result.summary.length).toBeLessThanOrEqual(60_000)
    expect(result.summary).toContain("Finding details were shortened to fit GitHub's comment size limit.")
  })
})

describe('runGate notices', () => {
  it('adds no warning when the rules file is missing', async () => {
    const t = setup({ rulesFile: null })
    const result = await t.run()
    expect(result.summary).not.toContain('### Gate notices')
  })

  it('shows rules-file and rule-setting warnings in the summary notices', async () => {
    const t = setup({
      rulesFile: '## Not A Rule\ntext\n## pr-size (advisory)\nDuplicate of a built-in.\n',
      config: { ruleSettings: new Map([['ghost', 'off']]) },
    })
    const result = await t.run()
    expect(result.summary).toContain('### Gate notices')
    expect(result.summary).toContain('is not a valid rule heading')
    expect(result.summary).toContain('same ID as a built-in rule')
    expect(result.summary).toContain('Setting for unknown rule "ghost"')
  })

  it('shows the state warning when the saved state is unreadable', async () => {
    const t = setup({ summaries: ['<!-- pr-gate:summary -->\nF4\n<!-- pr-gate:state !!! -->'] })
    const result = await t.run()
    expect(result.summary).toContain('state was unreadable')
  })
})

describe('runGate merge before write', () => {
  const before = stateWith({
    lastReviewedSha: LAST,
    nextId: 3,
    findings: [finding('F1', { thread: thread(10) }), finding('F2', { override: { by: 'lead', reason: 'Old', at: NOW } })],
  })

  it('keeps overrides a command wrote while the gate was running, newer wins', async () => {
    const o = { by: 'lead', reason: 'Accepted', at: '2026-12-16T12:01:00Z' }
    const during: State = {
      ...before,
      findings: [{ ...before.findings[0]!, override: o }, { ...before.findings[1]! }],
      ruleOverrides: { 'pr-size': o },
    }
    delete during.findings[1]!.override
    const t = setup({
      summaries: [encodeState(before), encodeState(during)],
      agent: agentText({
        previous: [
          { id: 'F1', status: 'open', note: '' },
          { id: 'F2', status: 'open', note: '' },
        ],
        findings: [{ rule: 'single-concern', title: 'New', explanation: 'x', anchor: 'src/b.ts' }],
      }),
    })
    const result = await t.run()
    expect(t.called('findSummaryComment')).toHaveLength(2)
    const state = t.savedState()
    expect(state.findings.find((f) => f.id === 'F1')!.override).toEqual(o)
    expect(state.findings.find((f) => f.id === 'F2')!.override).toBeUndefined()
    expect(state.findings.find((f) => f.id === 'F3')!.override).toBeUndefined()
    expect(state.ruleOverrides).toEqual({ 'pr-size': o })
    expect(state.lastReviewedSha).toBe(HEAD)
    expect(result.verdict).toBe('fail')
  })

  it('applies a fresh override to the verdict on a same-SHA run', async () => {
    const reviewed = stateWith({ lastReviewedSha: HEAD, nextId: 2, findings: [finding('F1')] })
    const overridden = { ...reviewed, findings: [finding('F1', { override: { by: 'lead', reason: 'ok', at: NOW } })] }
    const t = setup({ summaries: [encodeState(reviewed), encodeState(overridden)] })
    expect((await t.run()).verdict).toBe('pass')
  })
})

describe('runGate overrides across fix and reopen', () => {
  const o = { by: 'lead', reason: 'Accepted', at: NOW }

  it('does not restore an override that this run cleared on fix', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { thread: thread(10), override: o })] })
    const t = setup({
      summaries: [encodeState(before), encodeState(before)],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'Split out' }] }),
    })
    await t.run()
    const f1 = t.savedState().findings[0]!
    expect(f1.status).toBe('fixed')
    expect(f1.override).toBeUndefined()
  })

  it('keeps an override a command added during the run', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1')], ruleOverrides: {} })
    const during = { ...before, findings: [finding('F1', { override: o })], ruleOverrides: { 'single-concern': o } }
    const t = setup({ summaries: [encodeState(before), encodeState(during)] })
    await t.run()
    expect(t.savedState().findings[0]!.override).toEqual(o)
    expect(t.savedState().ruleOverrides).toEqual({ 'single-concern': o })
  })

  it('reads a state with the former ID no-mixed-cleanup, reviews it and saves it under single-concern', async () => {
    const old = stateWith({
      lastReviewedSha: LAST,
      nextId: 2,
      findings: [finding('F1', { rule: 'no-mixed-cleanup', thread: thread(10) })],
      ruleOverrides: { 'no-mixed-cleanup': o },
    })
    const t = setup({
      summaries: [encodeState(old)],
      agent: agentText({ previous: [{ id: 'F1', status: 'open', note: '' }] }),
    })
    expect((await t.run()).verdict).toBe('pass')
    expect(t.prompt()).not.toContain('no-mixed-cleanup')
    expect(t.savedState().findings).toMatchObject([{ id: 'F1', rule: 'single-concern', status: 'open', thread: thread(10) }])
    expect(t.upserted()).toContain('`single-concern`')
    expect(t.savedState().ruleOverrides).toEqual({ 'single-concern': o })
  })

  it('keeps a revoke of an override that was saved under the former ID', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1')], ruleOverrides: { 'no-mixed-cleanup': o } })
    const t = setup({ summaries: [encodeState(before), encodeState({ ...before, ruleOverrides: {} })] })
    expect((await t.run()).verdict).toBe('fail')
    expect(t.savedState().ruleOverrides).toEqual({})
  })

  it('keeps a revoke a command made during the run', async () => {
    const before = stateWith({
      lastReviewedSha: LAST,
      nextId: 2,
      findings: [finding('F1', { override: o })],
      ruleOverrides: { 'single-concern': o },
    })
    const during = { ...before, findings: [finding('F1')], ruleOverrides: {} }
    const t = setup({ summaries: [encodeState(before), encodeState(during)] })
    await t.run()
    expect(t.savedState().findings[0]!.override).toBeUndefined()
    expect(t.savedState().ruleOverrides).toEqual({})
  })
})

describe('runGate untrusted agent text', () => {
  const previous = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { thread: thread(10) })] })

  it('neutralizes mentions and comment delimiters in thread replies', async () => {
    const t = setup({
      summaries: [encodeState(previous)],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'ping @team <!-- x -->' }] }),
    })
    await t.run()
    expect(t.called('replyInThread')).toEqual([[7, 10, 'Fixed in bbbbbbb: ping @\u200bteam &lt;!-- x --&gt;']])
  })

  it('redacts the API key and the GitHub token from the agent text', async () => {
    const t = setup({
      agent: agentText({
        findings: [{ rule: 'single-concern', title: 'Leak sk-or-test', explanation: 'token ghs_test here', anchor: 'src/a.ts' }],
      }),
    })
    const result = await t.run()
    const f = t.savedState().findings[0]!
    expect(f.title).toBe('Leak ***')
    expect(f.explanation).toBe('token *** here')
    expect(result.summary).not.toMatch(/sk-or-test|ghs_test/)
  })

  it('redacts secrets from an unparsable agent answer in the error', async () => {
    const t = setup({ agent: 'ghs_test leaked' })
    const result = await t.run()
    expect(t.savedState().lastError).toBeDefined()
    expect(result.summary).not.toMatch(/sk-or-test|ghs_test/)
  })
})

const THREADS_NOT_UPDATED = 'Some finding threads could not be updated; see the workflow log for details.'

describe('runGate GitHub errors', () => {
  it('contains a failed thread action, keeps opened threads and still writes the summary', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 3, findings: [finding('F2', { thread: thread(10) })] })
    const t = setup({
      summaries: [encodeState(before)],
      agent: agentText({
        previous: [{ id: 'F2', status: 'fixed', note: 'Done' }],
        findings: [{ rule: 'single-concern', title: 'New', explanation: 'x', anchor: 'src/b.ts' }],
      }),
      replyInThread: (root) => {
        if (root === 10) throw new Error('HTTP 500')
      },
    })
    const result = await t.run()
    const state = t.savedState()
    expect(state.findings.find((f) => f.id === 'F3')!.thread).toEqual({ commentId: 100, nodeId: 'T100', path: 'src/b.ts', level: 'file' })
    expect(state.findings.find((f) => f.id === 'F2')!.status).toBe('fixed')
    expect(result.summary.split(THREADS_NOT_UPDATED)).toHaveLength(2)
    expect(t.log.warning).toHaveBeenCalledWith(expect.stringContaining('HTTP 500'))
  })

  it('treats a thrown openThread as no thread', async () => {
    const t = setup({
      agent: agentText({ findings: [{ rule: 'single-concern', title: 'New', explanation: 'x', anchor: 'src/b.ts' }] }),
      openThread: () => {
        throw new Error('HTTP 500')
      },
    })
    const result = await t.run()
    expect(t.savedState().findings[0]!.thread).toBeUndefined()
    expect(result.summary).toContain(THREADS_NOT_UPDATED)
  })

  it('contains a thrown setResolved', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 2, findings: [finding('F1', { thread: thread(10) })] })
    const t = setup({
      summaries: [encodeState(before)],
      agent: agentText({ previous: [{ id: 'F1', status: 'fixed', note: 'Done' }] }),
      setResolved: () => {
        throw new Error('HTTP 500')
      },
    })
    const result = await t.run()
    expect(t.savedState().findings[0]!.status).toBe('fixed')
    expect(result.summary).toContain(THREADS_NOT_UPDATED)
    expect(result.summary).not.toContain(CONTENTS_WRITE)
  })

  it('writes the unmerged state when the re-read before writing fails', async () => {
    const t = setup({ findSummaryFailsOn: 2 })
    const result = await t.run()
    expect(t.savedState().lastReviewedSha).toBe(HEAD)
    expect(result.verdict).toBe('pass')
    expect(t.log.warning).toHaveBeenCalledWith(expect.stringContaining('HTTP 502'))
  })
})

describe('runGate rerun during the run', () => {
  it('keeps a forceRerun a command set while the gate was running', async () => {
    const before = stateWith({ lastReviewedSha: LAST, nextId: 1 })
    const t = setup({ summaries: [encodeState(before), encodeState({ ...before, forceRerun: true })] })
    await t.run()
    const state = t.savedState()
    expect(state.lastReviewedSha).toBe(HEAD)
    expect(state.forceRerun).toBe(true)
  })

  it('clears a forceRerun that was already set when the run started', async () => {
    const before = stateWith({ lastReviewedSha: HEAD, nextId: 1, forceRerun: true })
    const t = setup({ summaries: [encodeState(before)] })
    await t.run()
    expect(t.runAgent).toHaveBeenCalledTimes(1)
    expect(t.savedState().forceRerun).toBeUndefined()
  })
})

describe('runGate reset', () => {
  const reset = { by: 'dev', at: '2026-12-16T11:00:00Z' }
  const o = { by: 'lead', reason: 'Fine', at: NOW }
  const before = stateWith({
    lastReviewedSha: HEAD,
    nextId: 5,
    overflow: 2,
    reset,
    findings: [
      finding('F1', { thread: thread(10) }),
      finding('F2', { override: o }),
      finding('F3', { status: 'fixed', fixedIn: LAST, thread: thread(30) }),
    ],
    ruleOverrides: { 'pr-size': o },
  })
  const fresh = { rule: 'single-concern', title: 'New', explanation: 'E', anchor: 'src/b.ts' }

  it('reviews the same commit without anything from earlier reviews', async () => {
    const t = setup({
      summaries: [encodeState({ ...before, lastReviewedSha: LAST })],
      replies: new Map([[10, [{ author: 'dev', body: 'Please drop this', at: NOW }]]]),
    })
    await t.run()
    for (const s of ['F1', 'Title F', 'Explanation F', 'Please drop this', '## Previous findings', '## Changes since', LAST]) {
      // The output format shows sample IDs, so only the part before it counts.
      expect(t.prompt().split('## Output format')[0]).not.toContain(s)
    }
    expect(t.called('compare')).toEqual([])
    expect(t.called('threadReplies')).toEqual([])
  })

  it('clears open findings, keeps rule overrides and never reuses an ID', async () => {
    const t = setup({ summaries: [encodeState(before)], agent: agentText({ findings: [fresh] }) })
    expect((await t.run()).verdict).toBe('fail')
    const state = t.savedState()
    expect(state.findings.map((f) => [f.id, f.title])).toEqual([['F5', 'New']])
    expect(state.ruleOverrides).toEqual({ 'pr-size': o })
    expect(state.overflow).toBeUndefined()
    expect(state.reset).toBeUndefined()
    expect(state.lastReviewedSha).toBe(HEAD)
    expect(state.cleared).toEqual([
      { id: 'F1', rule: 'single-concern', title: 'Title F1', thread: { commentId: 10 }, by: 'dev', at: reset.at, sha: HEAD },
      { id: 'F2', rule: 'single-concern', title: 'Title F2', by: 'dev', at: reset.at, sha: HEAD },
    ])
    expect(t.called('setResolved')).toEqual([['T10', true]])
    expect(t.called('replyInThread')).toHaveLength(1)
    expect(t.called('replyInThread')[0]![2]).toMatch(/^Cleared in bbbbbbb: .*dev asked for a review/)
    expect(t.called('openThread')).toHaveLength(1)
  })

  it('passes when the review finds nothing', async () => {
    const t = setup({ summaries: [encodeState(before)] })
    expect((await t.run()).verdict).toBe('pass')
    expect(t.upserted()).toContain('### Cleared')
  })

  it('keeps everything when the agent fails, and clears on the next run', async () => {
    const t = setup({ summaries: [encodeState(before)], agent: new AgentRunError('down') })
    await t.run()
    const state = t.savedState()
    expect(state).toEqual({ ...before, lastError: 'down' })
    expect(t.called('replyInThread')).toEqual([])
    expect(t.called('setResolved')).toEqual([])

    const next = setup({ summaries: [encodeState(state)] })
    await next.run()
    expect(next.savedState().findings).toEqual([])
    expect(next.savedState().cleared).toHaveLength(2)
  })

  it('clears without a model call when no rule needs the model', async () => {
    const t = setup({ summaries: [encodeState(before)], config: { ruleSettings: new Map([['single-concern', 'off']]) } })
    await t.run()
    expect(t.runAgent).not.toHaveBeenCalled()
    expect(t.savedState().findings).toEqual([])
    expect(t.savedState().reset).toBeUndefined()
  })

  it('adds to what earlier resets cleared', async () => {
    const old = { id: 'F0', rule: 'pr-size', title: 'Old', by: 'x', at: NOW, sha: LAST }
    const t = setup({ summaries: [encodeState({ ...before, cleared: [old] })] })
    await t.run()
    expect(t.savedState().cleared!.map((c) => c.id)).toEqual(['F0', 'F1', 'F2'])
  })

  it('saves the result when a thread cannot be updated', async () => {
    const t = setup({
      summaries: [encodeState(before)],
      setResolved: () => 'forbidden',
      replyInThread: () => {
        throw new Error('HTTP 500')
      },
    })
    await t.run()
    expect(t.savedState().cleared).toHaveLength(2)
    expect(t.upserted()).toContain(CONTENTS_WRITE)
    expect(t.upserted()).toContain('Some finding threads could not be updated')
  })

  it('keeps a reset requested during the run, but not the one it handled', async () => {
    const later = { by: 'lead', at: NOW }
    const { reset: _, ...plain } = before
    const during = setup({ summaries: [encodeState({ ...plain, lastReviewedSha: LAST }), encodeState({ ...plain, reset: later })] })
    await during.run()
    expect(during.savedState().reset).toEqual(later)
    expect(during.savedState().findings.map((f) => f.id)).toContain('F1')

    const again = setup({ summaries: [encodeState(before), encodeState({ ...before, reset: later })] })
    await again.run()
    expect(again.savedState().reset).toEqual(later)
    expect(again.savedState().findings).toEqual([])
  })
})
