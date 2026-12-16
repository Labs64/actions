import { describe, expect, it } from 'vitest'
import type { AgentOutput } from '../src/agent/output.js'
import { reconcile } from '../src/reconcile.js'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { emptyState, type Finding, type State } from '../src/state.js'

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
      findings: [{ rule: 'nope', title: 'T', explanation: 'E', anchor: 'a' }],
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

  it('drops single-concern when no-mixed-cleanup is in the same output', () => {
    const out: AgentOutput = {
      previous: [],
      findings: [
        { rule: 'single-concern', title: 'S', explanation: 'E', anchor: 'a' },
        { rule: 'no-mixed-cleanup', title: 'M', explanation: 'E', anchor: 'a' },
      ],
    }
    const { state, actions } = reconcile(emptyState(), out, ctx)
    expect(state.findings.map((f) => f.rule)).toEqual(['no-mixed-cleanup'])
    expect(actions).toEqual([{ kind: 'open', id: 'F1' }])
  })

  it('drops single-concern when state has an open no-mixed-cleanup finding', () => {
    const s = stateWith(finding({ rule: 'no-mixed-cleanup' }))
    const out: AgentOutput = { previous: [], findings: [{ rule: 'single-concern', title: 'S', explanation: 'E', anchor: 'a' }] }
    expect(reconcile(s, out, ctx).state.findings).toHaveLength(1)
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
    const { actions } = reconcile(s, { previous: [{ id: 'F1', status: 'updated', note: 'n' }], findings: [] }, c)
    expect(actions).toHaveLength(2)
  })

  it('sets lastReviewedSha, clears forceRerun and lastError, and does not mutate input', () => {
    const s = stateWith(finding())
    const snapshot = structuredClone(s)
    const out: AgentOutput = { previous: [{ id: 'F1', status: 'fixed', note: 'x' }], findings: [] }
    const { state } = reconcile(s, out, ctx)
    expect(state.lastReviewedSha).toBe(ctx.headSha)
    expect(state.forceRerun).toBeUndefined()
    expect(state.lastError).toBeUndefined()
    expect(s).toEqual(snapshot)
  })
})
