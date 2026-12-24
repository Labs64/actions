import { describe, expect, it } from 'vitest'
import type { AgentOutput } from '../src/agent/output.js'
import { reconcile } from '../src/reconcile.js'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { renderSummary, SHORTENED_NOTICE } from '../src/render.js'
import { MAX_OPEN_FINDINGS, decodeState, emptyState, encodeState, type Finding, type State, verdict } from '../src/state.js'

const ctx = {
  headSha: 'abcdef1234567890',
  rules: BUILTIN_RULES,
  sizeOverLimit: true,
  size: { lines: 900, limit: 500 },
  now: '2026-12-16T10:00:00Z',
}

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: 'F1',
    rule: 'single-concern',
    title: 'Mixed',
    explanation: 'old',
    location: { path: 'a.ts', line: 3 },
    status: 'open',
    thread: { commentId: 1, nodeId: 'n', path: 'a.ts', level: 'line' },
    history: [{ at: 't0', kind: 'opened', text: 'Mixed' }],
    ...over,
  }
}

function stateWith(...fs: Finding[]): State {
  return { ...emptyState(), nextId: fs.length + 1, findings: fs, forceRerun: true, lastError: 'boom' }
}

describe('reconcile', () => {
  it('adds new findings with the next id and an open action', () => {
    const out: AgentOutput = {
      previous: [],
      findings: [{ rule: 'single-concern', title: 'T', explanation: 'E', anchor: 'a.ts', mechanical: false }],
    }
    const { state, actions } = reconcile(emptyState(), out, ctx)
    expect(state.nextId).toBe(2)
    expect(state.findings).toEqual([
      {
        id: 'F1',
        rule: 'single-concern',
        title: 'T',
        explanation: 'E',
        anchor: 'a.ts',
        mechanical: false,
        status: 'open',
        history: [{ at: ctx.now, sha: ctx.headSha, kind: 'opened', text: 'T' }],
      },
    ])
    expect(actions).toEqual([{ kind: 'open', id: 'F1' }])
  })

  it('drops findings for unknown or inactive rules', () => {
    const out: AgentOutput = {
      previous: [],
      findings: [
        { rule: 'nope', title: 'T', explanation: 'E', anchor: 'a' },
        { rule: 'single-concern', title: 'T', explanation: 'E', anchor: 'a' },
      ],
    }
    const r = reconcile(emptyState(), out, { ...ctx, rules: BUILTIN_RULES.filter((x) => x.id === 'pr-size') })
    expect(r.state.findings).toEqual([])
    expect(r.state.nextId).toBe(1)
    expect(r.actions).toEqual([])
  })

  it('drops new pr-size findings when the size is within the limit', () => {
    const out: AgentOutput = { previous: [], findings: [{ rule: 'pr-size', title: 'T', explanation: 'E', anchor: 'a' }] }
    expect(reconcile(emptyState(), out, { ...ctx, sizeOverLimit: false }).state.findings).toEqual([])
  })

  it('keeps several single-concern findings, new and previous', () => {
    const n = (title: string) => ({ rule: 'single-concern', title, explanation: 'E', anchor: 'a' })
    const out: AgentOutput = { previous: [], findings: [n('Cleanup'), n('Features')] }
    expect(reconcile(emptyState(), out, ctx).state.findings.map((f) => f.title)).toEqual(['Cleanup', 'Features'])
    expect(reconcile(stateWith(finding()), out, ctx).state.findings).toHaveLength(3)
  })

  it('previous open: no action, no history', () => {
    const s = stateWith(finding())
    const { state, actions } = reconcile(s, { previous: [{ id: 'F1', status: 'open', note: '' }], findings: [] }, ctx)
    expect(actions).toEqual([])
    expect(state.findings[0]!.history).toHaveLength(1)
  })

  it('previous updated: replaces fields and replies', () => {
    const s = stateWith(finding({ override: { by: 'u', reason: 'r', at: 't' } }))
    const out: AgentOutput = {
      previous: [{ id: 'F1', status: 'updated', note: 'narrowed', explanation: 'new', location: { path: 'a.ts', line: 9 } }],
      findings: [],
    }
    const { state, actions } = reconcile(s, out, ctx)
    const f = state.findings[0]!
    expect(f.explanation).toBe('new')
    expect(f.location).toEqual({ path: 'a.ts', line: 9 })
    expect(f.override).toEqual({ by: 'u', reason: 'r', at: 't' })
    expect(f.thread).toEqual(s.findings[0]!.thread)
    expect(f.history.at(-1)).toEqual({ at: ctx.now, sha: ctx.headSha, kind: 'updated', text: 'Updated in abcdef1: narrowed' })
    expect(actions).toEqual([{ kind: 'reply', id: 'F1', text: 'Updated in abcdef1: narrowed' }])
  })

  it('updated to a different path emits move instead of reply', () => {
    const s = stateWith(finding())
    const out: AgentOutput = {
      previous: [{ id: 'F1', status: 'updated', note: 'n', location: { path: 'b.ts', line: 1 } }],
      findings: [],
    }
    const { state, actions } = reconcile(s, out, ctx)
    expect(actions).toEqual([{ kind: 'move', id: 'F1', text: 'Moved to b.ts' }])
    expect(state.findings[0]!.id).toBe('F1')
    expect(state.findings[0]!.thread).toEqual(s.findings[0]!.thread)
    expect(state.findings[0]!.history.map((h) => h.kind)).toEqual(['opened', 'updated', 'moved'])
  })

  it('previous fixed: marks fixed and resolves', () => {
    const s = stateWith(finding())
    const { state, actions } = reconcile(s, { previous: [{ id: 'F1', status: 'fixed', note: 'gone' }], findings: [] }, ctx)
    expect(state.findings[0]!.status).toBe('fixed')
    expect(state.findings[0]!.fixedIn).toBe(ctx.headSha)
    expect(actions).toEqual([
      { kind: 'reply', id: 'F1', text: 'Fixed in abcdef1: gone' },
      { kind: 'resolve', id: 'F1' },
    ])
  })

  it('reopened on a fixed finding reopens it', () => {
    const s = stateWith(finding({ status: 'fixed', fixedIn: 'old' }))
    const { state, actions } = reconcile(s, { previous: [{ id: 'F1', status: 'reopened', note: 'back' }], findings: [] }, ctx)
    expect(state.findings[0]!.status).toBe('open')
    expect(state.findings[0]!.fixedIn).toBeUndefined()
    expect(actions).toEqual([
      { kind: 'unresolve', id: 'F1' },
      { kind: 'reply', id: 'F1', text: 'Reopened in abcdef1: back' },
    ])
  })

  it('ignores incompatible verdicts and unknown ids', () => {
    const s = stateWith(finding({ status: 'fixed' }), finding({ id: 'F2' }))
    const out: AgentOutput = {
      previous: [
        { id: 'F1', status: 'fixed', note: 'x' },
        { id: 'F2', status: 'reopened', note: 'x' },
        { id: 'F9', status: 'fixed', note: 'x' },
      ],
      findings: [],
    }
    const r = reconcile(s, out, ctx)
    expect(r.actions).toEqual([])
    expect(r.state.findings.map((f) => f.status)).toEqual(['fixed', 'open'])
  })

  it('keeps an open finding missing from the output', () => {
    const r = reconcile(stateWith(finding()), { previous: [], findings: [] }, ctx)
    expect(r.actions).toEqual([])
    expect(r.state.findings[0]!.status).toBe('open')
  })

  it('auto-fixes an open pr-size finding when under the limit, even without agent output', () => {
    const s = stateWith(finding({ rule: 'pr-size' }))
    const c = { ...ctx, sizeOverLimit: false, size: { lines: 120, limit: 500 } }
    const { state, actions } = reconcile(s, null, c)
    expect(state.findings[0]!.status).toBe('fixed')
    expect(actions).toEqual([
      { kind: 'reply', id: 'F1', text: 'Fixed in abcdef1: now 120 changed lines, under the limit of 500.' },
      { kind: 'resolve', id: 'F1' },
    ])
  })

  it('auto-fix takes precedence over an agent verdict', () => {
    const s = stateWith(finding({ rule: 'pr-size' }))
    const c = { ...ctx, sizeOverLimit: false, size: { lines: 120, limit: 500 } }
    const out: AgentOutput = { previous: [{ id: 'F1', status: 'reopened', note: 'back' }], findings: [] }
    const { state, actions } = reconcile(s, out, c)
    expect(state.findings[0]!.status).toBe('fixed')
    expect(actions).toEqual([
      { kind: 'reply', id: 'F1', text: 'Fixed in abcdef1: now 120 changed lines, under the limit of 500.' },
      { kind: 'resolve', id: 'F1' },
    ])
  })

  it('sets lastReviewedSha and clears forceRerun and lastError', () => {
    const out: AgentOutput = { previous: [{ id: 'F1', status: 'fixed', note: 'x' }], findings: [] }
    const { state } = reconcile(stateWith(finding()), out, ctx)
    expect(state.lastReviewedSha).toBe(ctx.headSha)
    expect(state.forceRerun).toBeUndefined()
    expect(state.lastError).toBeUndefined()
  })

  it('does not mutate its inputs', () => {
    const deepFreeze = <T>(o: T): T => {
      if (o && typeof o === 'object') {
        Object.values(o).forEach(deepFreeze)
        Object.freeze(o)
      }
      return o
    }
    const s = stateWith(
      finding(),
      finding({ id: 'F2', status: 'fixed', fixedIn: 'old', location: undefined, anchor: 'z.ts' }),
    )
    const out: AgentOutput = {
      previous: [
        { id: 'F1', status: 'updated', note: 'n', location: { path: 'b.ts', line: 2 } },
        { id: 'F2', status: 'reopened', note: 'back' },
      ],
      findings: [
        {
          rule: 'single-concern',
          title: 'T',
          explanation: 'E',
          location: { path: 'c.ts', line: 1 },
          split: [{ concern: 'x', files: ['c.ts'] }],
        },
      ],
    }
    const sBefore = structuredClone(s)
    const outBefore = structuredClone(out)
    deepFreeze(s)
    deepFreeze(out)
    const r = reconcile(s, out, ctx)
    expect(s).toEqual(sBefore)
    expect(out).toEqual(outBefore)
    expect(r.state.nextId).toBe(4)
    expect(s.nextId).toBe(3)
    expect(r.state.findings[1]!.fixedIn).toBeUndefined()
    expect(s.findings[1]!.fixedIn).toBe('old')
  })

  it('orders actions by output verdict order, then new findings', () => {
    const s = stateWith(finding(), finding({ id: 'F2' }))
    const out: AgentOutput = {
      previous: [
        { id: 'F2', status: 'fixed', note: 'two' },
        { id: 'F1', status: 'updated', note: 'one' },
      ],
      findings: [{ rule: 'single-concern', title: 'T', explanation: 'E', anchor: 'a' }],
    }
    expect(reconcile(s, out, ctx).actions).toEqual([
      { kind: 'reply', id: 'F2', text: 'Fixed in abcdef1: two' },
      { kind: 'resolve', id: 'F2' },
      { kind: 'reply', id: 'F1', text: 'Updated in abcdef1: one' },
      { kind: 'open', id: 'F3' },
    ])
  })

  it('applies only the first verdict per id', () => {
    const s = stateWith(finding())
    const out: AgentOutput = {
      previous: [
        { id: 'F1', status: 'fixed', note: 'gone' },
        { id: 'F1', status: 'reopened', note: 'back' },
      ],
      findings: [],
    }
    const { state, actions } = reconcile(s, out, ctx)
    expect(state.findings[0]!.status).toBe('fixed')
    expect(actions).toEqual([
      { kind: 'reply', id: 'F1', text: 'Fixed in abcdef1: gone' },
      { kind: 'resolve', id: 'F1' },
    ])
  })

  it('applies only the first of two updated verdicts', () => {
    const out: AgentOutput = {
      previous: [
        { id: 'F1', status: 'updated', note: 'one' },
        { id: 'F1', status: 'updated', note: 'two' },
      ],
      findings: [],
    }
    const { actions } = reconcile(stateWith(finding()), out, ctx)
    expect(actions).toEqual([{ kind: 'reply', id: 'F1', text: 'Updated in abcdef1: one' }])
  })

  it('clears the override of a finding the agent reports fixed', () => {
    const o = { by: 'lead', reason: 'ok', at: 't' }
    const out: AgentOutput = { previous: [{ id: 'F1', status: 'fixed', note: 'gone' }], findings: [] }
    const { state, actions } = reconcile(stateWith(finding({ override: o })), out, ctx)
    expect(state.findings[0]!.override).toBeUndefined()
    expect(state.findings[0]!.history.at(-1)!.text).toBe('Fixed in abcdef1: gone Override cleared.')
    expect(actions[0]).toEqual({ kind: 'reply', id: 'F1', text: 'Fixed in abcdef1: gone' })
  })

  it('clears the override of an auto-fixed pr-size finding', () => {
    const o = { by: 'lead', reason: 'ok', at: 't' }
    const c = { ...ctx, sizeOverLimit: false, size: { lines: 120, limit: 500 } }
    const { state } = reconcile(stateWith(finding({ rule: 'pr-size', override: o })), null, c)
    expect(state.findings[0]!.override).toBeUndefined()
    expect(state.findings[0]!.history.at(-1)!.text).toMatch(/ Override cleared\.$/)
  })
})

describe('reconcile open-findings limit', () => {
  const newFinding = (i: number) => ({ rule: 'single-concern', title: `T${i}`, explanation: 'E', anchor: 'a.ts' })

  it('stores at most 10 open findings and counts the rest as overflow', () => {
    const out: AgentOutput = { previous: [], findings: Array.from({ length: 12 }, (_, i) => newFinding(i)) }
    const { state, actions } = reconcile(emptyState(), out, ctx)
    expect(MAX_OPEN_FINDINGS).toBe(10)
    expect(state.findings.map((f) => f.title)).toEqual(Array.from({ length: 10 }, (_, i) => `T${i}`))
    expect(state.nextId).toBe(11)
    expect(state.overflow).toBe(2)
    expect(actions).toHaveLength(10)
  })

  it('blocks on overflow even with every finding and the rule overridden', () => {
    const out: AgentOutput = { previous: [], findings: Array.from({ length: 12 }, (_, i) => newFinding(i)) }
    const o = { by: 'alice', reason: 'ok', at: 't' }
    const { state } = reconcile(emptyState(), out, ctx)
    const overridden: State = {
      ...state,
      findings: state.findings.map((f) => ({ ...f, override: o })),
      ruleOverrides: { 'single-concern': o },
    }
    expect(verdict(overridden, BUILTIN_RULES)).toBe('fail')
  })

  it('counts existing open findings, not fixed ones, against the limit', () => {
    const open = Array.from({ length: 9 }, (_, i) => finding({ id: `F${i + 1}` }))
    const fixed = finding({ id: 'F10', status: 'fixed', fixedIn: 'x' })
    const out: AgentOutput = { previous: [], findings: [newFinding(0), newFinding(1), newFinding(2)] }
    const { state } = reconcile(stateWith(...open, fixed), out, ctx)
    expect(state.findings.filter((f) => f.status === 'open')).toHaveLength(10)
    expect(state.findings.map((f) => f.id)).toContain('F11')
    expect(state.overflow).toBe(2)
  })

  it('clears the overflow on the next run with fewer findings', () => {
    const open = Array.from({ length: 10 }, (_, i) => finding({ id: `F${i + 1}` }))
    const out: AgentOutput = {
      previous: [{ id: 'F1', status: 'fixed', note: 'done' }],
      findings: [newFinding(0)],
    }
    const { state } = reconcile({ ...stateWith(...open), overflow: 2 }, out, ctx)
    expect(state.overflow ?? 0).toBe(0)
    expect(state.findings.filter((f) => f.status === 'open')).toHaveLength(10)
  })
})

describe('reconcile reopen above the limit', () => {
  it('blocks when a reopen takes 10 open findings to 11, with every override', () => {
    const o = { by: 'alice', reason: 'ok', at: 't' }
    const open = Array.from({ length: 10 }, (_, i) => finding({ id: `F${i + 1}`, override: o }))
    const fixed = finding({ id: 'F11', status: 'fixed', fixedIn: 'x' })
    const out: AgentOutput = { previous: [{ id: 'F11', status: 'reopened', note: 'back' }], findings: [] }
    const { state } = reconcile({ ...stateWith(...open, fixed), ruleOverrides: { 'single-concern': o } }, out, ctx)
    expect(state.findings.filter((f) => f.status === 'open')).toHaveLength(11)
    expect(state.overflow ?? 0).toBe(0)
    expect(verdict({ ...state, findings: state.findings.map((f) => ({ ...f, override: o })) }, BUILTIN_RULES)).toBe('fail')
  })
})

describe('reconcile limit with inactive rules', () => {
  it('does not count open findings of inactive rules', () => {
    const active = Array.from({ length: 9 }, (_, i) => finding({ id: `F${i + 1}` }))
    const inactive = Array.from({ length: 3 }, (_, i) => finding({ id: `F${i + 10}`, rule: 'gone' }))
    const out: AgentOutput = { previous: [], findings: [{ rule: 'single-concern', title: 'N', explanation: 'E', anchor: 'a.ts' }] }
    const { state } = reconcile(stateWith(...active, ...inactive), out, ctx)
    expect(state.findings.map((f) => f.title)).toContain('N')
    expect(state.overflow ?? 0).toBe(0)
  })
})

describe('reconcile split threshold', () => {
  const sizes: Record<string, number> = { 'a.ts': 100, 'b.ts': 12, 'c.ts': 40 }
  const split = {
    smallestPart: (parts: { files: string[] }[]) => Math.min(...parts.map((p) => p.files.reduce((n, f) => n + (sizes[f] ?? 0), 0))),
    minLines: 30,
  }
  const parts = (small: string) => [
    { concern: 'Main', files: ['a.ts'] },
    { concern: 'Side', files: [small] },
  ]
  const out = (small: string): AgentOutput => ({
    previous: [],
    findings: [{ rule: 'single-concern', title: 'T', explanation: 'E', anchor: 'a.ts', split: parts(small) }],
  })

  it('marks a new split finding whose smallest part is under the threshold, so it does not block', () => {
    const { state } = reconcile(emptyState(), out('b.ts'), { ...ctx, split })
    expect(state.findings[0]!.smallSplit).toBe(12)
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })

  it('leaves a split at or over the threshold blocking', () => {
    const { state } = reconcile(emptyState(), out('c.ts'), { ...ctx, split })
    expect(state.findings[0]!.smallSplit).toBeUndefined()
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })

  it('re-measures open findings, so a part that grew blocks again', () => {
    const s = stateWith(finding({ split: parts('c.ts'), smallSplit: 12 }))
    const { state } = reconcile(s, { previous: [], findings: [] }, { ...ctx, split })
    expect(state.findings[0]!.smallSplit).toBeUndefined()
  })

  it('does not mark findings of other rules or without a measurable split', () => {
    const s = stateWith(finding({ id: 'F1', rule: 'pr-size', split: parts('b.ts') }), finding({ id: 'F2' }))
    const { state } = reconcile(s, { previous: [], findings: [] }, { ...ctx, split })
    expect(state.findings.map((f) => f.smallSplit)).toEqual([undefined, undefined])
  })

  const verdictOn = (status: 'fixed' | 'reopened'): AgentOutput => ({ previous: [{ id: 'F1', status, note: 'x' }], findings: [] })
  /** Fixes the finding, saves and reads the state, and reopens it with the given file sizes. */
  const reopened = (small: string, measure = split): State => {
    const first = reconcile(emptyState(), out(small), { ...ctx, split }).state
    const fixed = reconcile(first, verdictOn('fixed'), { ...ctx, split }).state
    return reconcile(decodeState(encodeState(fixed)).state, verdictOn('reopened'), { ...ctx, split: measure }).state
  }

  it('keeps the split of a fixed finding, so a small one stays advisory after a reopen', () => {
    const state = reopened('b.ts')
    expect(state.findings[0]).toMatchObject({ status: 'open', smallSplit: 12, split: parts('b.ts') })
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })

  it('measures a reopened split again, so a part that grew blocks', () => {
    const state = reopened('b.ts', { ...split, smallestPart: () => 40 })
    expect(state.findings[0]!.smallSplit).toBeUndefined()
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })

  it('keeps the last measured size when a shortened summary dropped the split', () => {
    const long = (small: string, i: number) => ({
      ...out(small).findings[0]!,
      title: `T${i}`,
      explanation: 'e'.repeat(2000),
      split: parts(small).map((p) => ({ concern: 'c'.repeat(300), files: [...p.files, ...Array.from({ length: 40 }, () => 'p'.repeat(100))] })),
    })
    const findings = Array.from({ length: MAX_OPEN_FINDINGS }, (_, i) => long('b.ts', i))
    const before = reconcile(emptyState(), { previous: [], findings }, { ...ctx, split }).state
    const summary = renderSummary(before, BUILTIN_RULES, { threadUrl: () => undefined, notices: [] })
    expect(summary).toContain(SHORTENED_NOTICE)
    const saved = decodeState(summary).state
    expect(saved.findings.some((f) => f.split !== undefined)).toBe(false)
    const { state } = reconcile(saved, { previous: [], findings: [] }, { ...ctx, split })
    expect(state.findings.map((f) => f.smallSplit)).toEqual(findings.map(() => 12))
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })
})

describe('test data in a size finding', () => {
  const measured = { ...ctx, linesWithoutTestData: (t: string[]) => (t.includes('test/data/') ? 500 : 900) }
  const size = (testData?: string[]): AgentOutput => ({
    previous: [],
    findings: [{ rule: 'pr-size', title: 'Big', explanation: 'E', anchor: 'a.ts', ...(testData ? { testData } : {}) }],
  })
  const open = finding({ rule: 'pr-size', testData: ['test/data/'], sizeWithoutTestData: 400 })

  it('does not block when the rest is within the limit', () => {
    const { state } = reconcile(emptyState(), size(['test/data/']), measured)
    expect(state.findings[0]).toMatchObject({ testData: ['test/data/'], sizeWithoutTestData: 500 })
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })

  it('blocks when the rest is over the limit or no test data is named', () => {
    for (const out of [size(['other/']), size([]), size()]) {
      const { state } = reconcile(emptyState(), out, measured)
      expect(state.findings[0]!.sizeWithoutTestData).toBeUndefined()
      expect(verdict(state, BUILTIN_RULES)).toBe('fail')
    }
  })

  it('measures an open finding again, so code that grew blocks again', () => {
    const { state } = reconcile(stateWith(open), { previous: [], findings: [] }, { ...ctx, linesWithoutTestData: () => 501 })
    expect(state.findings[0]!.sizeWithoutTestData).toBeUndefined()
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })

  it.each(['open', 'updated'] as const)('takes the test data of an "%s" verdict', (status) => {
    const previous = [{ id: 'F1', status, note: '', testData: ['test/data/'] }]
    const { state } = reconcile(stateWith(finding({ rule: 'pr-size' })), { previous, findings: [] }, measured)
    expect(state.findings[0]!.sizeWithoutTestData).toBe(500)
  })

  it('ignores test data of other rules', () => {
    const out = size(['test/data/'])
    out.findings[0]!.rule = 'single-concern'
    const { state } = reconcile(emptyState(), out, measured)
    expect(state.findings[0]!.testData).toBeUndefined()
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })
})

describe('one open size finding', () => {
  const big = (id: string, over: Partial<Finding> = {}) => finding({ id, rule: 'pr-size', title: `Big ${id}`, ...over })
  const again = (over: Partial<AgentOutput['findings'][number]> = {}) => ({ rule: 'pr-size', title: 'Again', explanation: 'New', anchor: 'b.ts', ...over })
  const out = (...findings: AgentOutput['findings']): AgentOutput => ({ previous: [], findings })
  const o = { by: 'bob', reason: 'fine', at: 't' }
  const openIds = (s: State) => s.findings.filter((f) => f.status === 'open').map((f) => f.id)

  it('folds a repeated size finding into the open one, without a new ID or comment', () => {
    const { state, actions } = reconcile(stateWith(big('F1')), out(again()), ctx)
    expect(state.findings).toEqual([big('F1')])
    expect(state.nextId).toBe(2)
    expect(actions).toEqual([])
  })

  it('keeps the override of the open one', () => {
    const { state } = reconcile(stateWith(big('F1', { override: o })), out(again()), ctx)
    expect(state.findings).toHaveLength(1)
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })

  it('stores only one of several new size findings, blocking when one of them is not mechanical', () => {
    for (const pair of [[again({ mechanical: true }), again()], [again(), again({ mechanical: true })]]) {
      const { state, actions } = reconcile(emptyState(), out(...pair), ctx)
      expect(openIds(state)).toEqual(['F1'])
      expect(actions.filter((a) => a.kind === 'open')).toHaveLength(1)
      expect(verdict(state, BUILTIN_RULES)).toBe('fail')
    }
  })

  it('blocks again with the new reason when a mechanical size is reported as real', () => {
    const { state, actions } = reconcile(stateWith(big('F1', { mechanical: true })), out(again()), ctx)
    expect(state.findings[0]).toMatchObject({ id: 'F1', title: 'Again', explanation: 'New' })
    expect(state.findings[0]!.history.at(-1)!.kind).toBe('updated')
    expect(actions).toEqual([{ kind: 'reply', id: 'F1', text: 'Updated in abcdef1: the size is no longer mechanical.' }])
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })

  it('does not turn a blocking size advisory', () => {
    const { state } = reconcile(stateWith(big('F1')), out(again({ mechanical: true })), ctx)
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
  })

  it('takes over newly named test data and keeps the known test data without any', () => {
    const measured = { ...ctx, linesWithoutTestData: (t: string[]) => (t.includes('test/data/') ? 500 : 900) }
    const named = reconcile(stateWith(big('F1')), out(again({ testData: ['test/data/'] })), measured).state
    expect(named.findings[0]).toMatchObject({ testData: ['test/data/'], sizeWithoutTestData: 500 })
    expect(reconcile(named, out(again()), measured).state.findings[0]!.sizeWithoutTestData).toBe(500)
  })

  it('merges saved duplicates into the oldest, even without agent output', () => {
    const { state, actions } = reconcile(stateWith(big('F1', { mechanical: true }), big('F2'), big('F3')), null, ctx)
    expect(openIds(state)).toEqual(['F1'])
    expect(verdict(state, BUILTIN_RULES)).toBe('fail')
    expect(state.findings[0]).toMatchObject({ title: 'Big F2' })
    expect(actions).toContainEqual({ kind: 'reply', id: 'F2', text: 'Merged into F1: a pull request has one size.' })
    expect(actions).toContainEqual({ kind: 'resolve', id: 'F3' })
  })

  it('merges saved duplicates into an overridden one, so the accepted size stays accepted', () => {
    const { state } = reconcile(stateWith(big('F1'), big('F2', { override: o })), null, ctx)
    expect(openIds(state)).toEqual(['F2'])
    expect(state.findings[1]!.override).toEqual(o)
    expect(verdict(state, BUILTIN_RULES)).toBe('pass')
  })

  it('merges a reopened size finding into the open one', () => {
    const s = stateWith(big('F1', { status: 'fixed', fixedIn: 'x' }), big('F2'))
    const { state } = reconcile(s, { previous: [{ id: 'F1', status: 'reopened', note: 'n' }], findings: [] }, ctx)
    expect(openIds(state)).toEqual(['F1'])
  })

  it('stores a new one when the open one is reported fixed', () => {
    const { state } = reconcile(stateWith(big('F1')), { previous: [{ id: 'F1', status: 'fixed', note: 'n' }], findings: [again()] }, ctx)
    expect(openIds(state)).toEqual(['F2'])
  })

  it('does not count a repeated size finding against the limit of open findings', () => {
    const others = Array.from({ length: MAX_OPEN_FINDINGS - 1 }, (_, i) => finding({ id: `F${i + 2}` }))
    const { state } = reconcile(stateWith(big('F1'), ...others), out(again()), ctx)
    expect(state.overflow).toBeUndefined()
  })

  it('leaves duplicates of an inactive rule and of other rules alone', () => {
    const rules = BUILTIN_RULES.filter((r) => r.id !== 'pr-size')
    expect(openIds(reconcile(stateWith(big('F1'), big('F2')), null, { ...ctx, rules }).state)).toEqual(['F1', 'F2'])
    expect(openIds(reconcile(stateWith(finding(), finding({ id: 'F2' })), null, ctx).state)).toEqual(['F1', 'F2'])
  })
})
