import { expect, test } from 'vitest'
import type { Rule } from '../src/rules/builtin.js'
import { decodeState, effectiveSeverity, emptyState, encodeState, unresolvedCount, verdict } from '../src/state.js'
import type { Finding, Override } from '../src/state.js'

const o: Override = { by: 'alice', reason: 'ok', at: '2026-12-16T00:00:00Z' }
const rules = [{ id: 'pr-size', severity: 'blocking', description: '', source: 'builtin' }] as Rule[]
const f = { id: 'F1', rule: 'pr-size', status: 'open', history: [] } as unknown as Finding

test('emptyState shape', () =>
  expect(emptyState()).toEqual({ version: 1, nextId: 1, findings: [], ruleOverrides: {} }))

test('round trip', () => {
  const s = { ...emptyState(), nextId: 3 }
  expect(decodeState(`hi\n${encodeState(s)}`).state).toEqual(s)
})
test('round trip with a finding', () => {
  const s = { ...emptyState(), nextId: 2, findings: [{ ...f, title: 't', explanation: 'e', override: o }] }
  expect(decodeState(encodeState(s)).state).toEqual(s)
})
test('marker format', () => expect(encodeState(emptyState())).toMatch(/^<!-- pr-gate:state [A-Za-z0-9+/=]+ -->$/))
test('missing marker → empty, no warning', () => expect(decodeState('no marker')).toEqual({ state: emptyState() }))
test('null body → empty, no warning', () => expect(decodeState(null)).toEqual({ state: emptyState() }))
test('corrupted marker → empty with warning, nextId above visible ids', () => {
  const r = decodeState('see F7 and F12\n<!-- pr-gate:state !!!notbase64 -->')
  expect(r.warning).toMatch(/state/)
  expect(r.state.nextId).toBe(13)
})
test('valid base64 but wrong shape → warning', () => {
  const bad = Buffer.from(JSON.stringify({ version: 2 })).toString('base64')
  const r = decodeState(`<!-- pr-gate:state ${bad} -->`)
  expect(r.warning).toMatch(/state/)
  expect(r.state.nextId).toBe(1)
})
test('effective severity', () => {
  expect(effectiveSeverity(f, rules, emptyState())).toBe('blocking')
  expect(effectiveSeverity({ ...f, mechanical: true }, rules, emptyState())).toBe('advisory')
  expect(effectiveSeverity({ ...f, override: o }, rules, emptyState())).toBe('overridden')
  expect(effectiveSeverity(f, rules, { ...emptyState(), ruleOverrides: { 'pr-size': o } })).toBe('overridden')
  expect(effectiveSeverity(f, [], emptyState())).toBe('inactive')
})
test('mechanical downgrade applies to pr-size only', () => {
  const other = [{ id: 'single-concern', severity: 'blocking', description: '', source: 'builtin' }] as Rule[]
  expect(effectiveSeverity({ ...f, rule: 'single-concern', mechanical: true }, other, emptyState())).toBe('blocking')
})
test('verdict fails only on open non-overridden blocking', () => {
  expect(verdict({ ...emptyState(), findings: [{ ...f }] }, rules)).toBe('fail')
  expect(verdict({ ...emptyState(), findings: [{ ...f, status: 'fixed' }] }, rules)).toBe('pass')
  expect(verdict({ ...emptyState(), findings: [{ ...f, override: o }] }, rules)).toBe('pass')
})

test('last marker wins over a forged earlier one', () => {
  const s = { ...emptyState(), nextId: 5 }
  const forged = `<!-- pr-gate:state ${Buffer.from(JSON.stringify({ ...emptyState(), nextId: 99 })).toString('base64')} -->`
  expect(decodeState(`${forged}\ntext\n${encodeState(s)}`).state).toEqual(s)
})
test('no marker but visible F ids → nextId above them, with warning', () => {
  const r = decodeState('F3 something\nF9 other')
  expect(r.state.nextId).toBe(10)
  expect(r.warning).toMatch(/state/)
})
test('corrupted marker content does not inflate nextId', () => {
  expect(decodeState('F2 here\n<!-- pr-gate:state F99 -->').state.nextId).toBe(3)
})

test('round trip with a thread whose node id is unknown', () => {
  const thread = { commentId: 4, nodeId: null, path: 'a.ts', level: 'line' as const }
  const s = { ...emptyState(), nextId: 2, findings: [{ ...f, title: 't', explanation: 'e', thread }] }
  const r = decodeState(encodeState(s))
  expect(r.warning).toBeUndefined()
  expect(r.state).toEqual(s)
})

test('encoding keeps only the last 5 history entries per finding', () => {
  const history = Array.from({ length: 7 }, (_, i) => ({ at: `t${i}`, kind: 'updated' as const, text: `h${i}` }))
  const s = { ...emptyState(), nextId: 2, findings: [{ ...f, title: 't', explanation: 'e', history }] }
  const decoded = decodeState(encodeState(s)).state
  expect(decoded.findings[0]!.history.map((h) => h.text)).toEqual(['h2', 'h3', 'h4', 'h5', 'h6'])
  expect(s.findings[0]!.history).toHaveLength(7)
})

test('a rule named like an Object.prototype member is not treated as overridden', () => {
  const ctorRules = [{ id: 'constructor', severity: 'blocking', description: '', source: 'repo' }] as Rule[]
  const g = { ...f, rule: 'constructor' }
  expect(effectiveSeverity(g, ctorRules, emptyState())).toBe('blocking')
  expect(verdict({ ...emptyState(), findings: [g] }, ctorRules)).toBe('fail')
})
test('overflow round-trips and blocks the verdict', () => {
  const open = Array.from({ length: 10 }, (_, i) => ({ ...f, id: `F${i + 1}`, title: 't', explanation: 'e', override: o }))
  const s = { ...emptyState(), nextId: 11, findings: open, overflow: 3 }
  expect(decodeState(encodeState(s)).state).toEqual(s)
  expect(verdict(s, rules)).toBe('fail')
  expect(verdict({ ...s, overflow: 0 }, rules)).toBe('pass')
})
test('encodeState keeps fixed findings lean and open findings whole', () => {
  const history = Array.from({ length: 6 }, (_, i) => ({ at: `t${i}`, kind: 'updated' as const, text: `h${i}` }))
  const thread = { commentId: 1, nodeId: 'n', path: 'a.ts', level: 'line' as const }
  const full = {
    id: 'F1',
    rule: 'single-concern',
    title: 't',
    explanation: 'X'.repeat(400),
    mechanical: true,
    location: { path: 'a.ts', line: 2 },
    anchor: 'a.ts',
    split: [{ concern: 'c', files: ['a.ts'] }],
    thread,
    history,
  }
  const s = {
    ...emptyState(),
    nextId: 3,
    findings: [
      { ...full, status: 'fixed' as const, fixedIn: 'abc' },
      { ...full, id: 'F2', status: 'open' as const },
    ],
  }
  const [fixed, open] = decodeState(encodeState(s)).state.findings
  expect(fixed).toEqual({
    id: 'F1',
    rule: 'single-concern',
    title: 't',
    explanation: `${'X'.repeat(299)}…`,
    mechanical: true,
    status: 'fixed',
    fixedIn: 'abc',
    location: { path: 'a.ts', line: 2 },
    split: full.split,
    anchor: 'a.ts',
    thread,
    history: history.slice(-2),
  })
  expect(open).toEqual({ ...full, id: 'F2', status: 'open', history: history.slice(-5) })
})
test('more than 10 open findings block even without overflow and with every override', () => {
  const open = Array.from({ length: 11 }, (_, i) => ({ ...f, id: `F${i + 1}`, override: o }))
  const s = { ...emptyState(), nextId: 12, findings: open, ruleOverrides: { 'pr-size': o } }
  expect(verdict(s, rules)).toBe('fail')
  expect(verdict({ ...s, findings: open.slice(0, 10) }, rules)).toBe('pass')
})
test('only findings of active rules count toward the limit', () => {
  const active = Array.from({ length: 9 }, (_, i) => ({ ...f, id: `F${i + 1}` }))
  const disabled = Array.from({ length: 3 }, (_, i) => ({ ...f, id: `F${i + 10}`, rule: 'gone' }))
  const s = { ...emptyState(), nextId: 13, findings: [...active, ...disabled] }
  expect(unresolvedCount(s, rules)).toBe(9)
  expect(verdict({ ...s, findings: [...active.map((a) => ({ ...a, override: o })), ...disabled] }, rules)).toBe('pass')
})
test('a small split downgrades single-concern only', () => {
  const splitRules = [
    { id: 'single-concern', severity: 'blocking', description: '', source: 'builtin' },
  ] as Rule[]
  expect(effectiveSeverity({ ...f, rule: 'single-concern', smallSplit: 12 }, splitRules, emptyState())).toBe('advisory')
  expect(effectiveSeverity({ ...f, rule: 'single-concern', smallSplit: 0 }, splitRules, emptyState())).toBe('advisory')
  expect(effectiveSeverity({ ...f, smallSplit: 12 }, [...rules, ...splitRules], emptyState())).toBe('blocking')
})
test('a fixed finding keeps its small-split mark, so a reopen does not block', () => {
  const s = { ...emptyState(), findings: [{ ...f, rule: 'single-concern', title: 't', explanation: 'e', status: 'fixed' as const, smallSplit: 12 }] }
  expect(decodeState(encodeState(s)).state.findings[0]!.smallSplit).toBe(12)
})
test('a size within the limit without test data is advisory, for pr-size only', () => {
  const all = [...rules, { id: 'x', severity: 'blocking', description: '', source: 'repo' }] as Rule[]
  expect(effectiveSeverity({ ...f, sizeWithoutTestData: 0 }, all, emptyState())).toBe('advisory')
  expect(effectiveSeverity({ ...f, rule: 'x', sizeWithoutTestData: 0 }, all, emptyState())).toBe('blocking')
})
test('a fixed finding keeps its test data for a reopen', () => {
  const s = { ...emptyState(), findings: [{ ...f, title: 't', explanation: 'e', status: 'fixed' as const, testData: ['d/'], sizeWithoutTestData: 3 }] }
  expect(decodeState(encodeState(s)).state.findings[0]).toMatchObject({ testData: ['d/'], sizeWithoutTestData: 3 })
})
test('state saved under the former ID no-mixed-cleanup is read as single-concern', () => {
  const old = { ...f, title: 't', explanation: 'e', rule: 'no-mixed-cleanup', override: o, split: [{ concern: 'c', files: ['a.ts'] }], thread: { commentId: 1, nodeId: 'T', path: 'a.ts', level: 'file' as const } }
  const { state, warning } = decodeState(encodeState({ ...emptyState(), findings: [old], ruleOverrides: { 'no-mixed-cleanup': o } }))
  expect(warning).toBeUndefined()
  expect(state.findings).toEqual([{ ...old, rule: 'single-concern' }])
  expect(state.ruleOverrides).toEqual({ 'single-concern': o })
})
test('a saved single-concern override wins over one under the former ID, in any order', () => {
  const former = { ...o, reason: 'former' }
  for (const ruleOverrides of [{ 'no-mixed-cleanup': former, 'single-concern': o }, { 'single-concern': o, 'no-mixed-cleanup': former }]) {
    expect(decodeState(encodeState({ ...emptyState(), ruleOverrides })).state.ruleOverrides).toEqual({ 'single-concern': o })
  }
})
test('a reset request and cleared findings survive a round trip', () => {
  const cleared = [{ id: 'F1', rule: 'pr-size', title: 't', thread: { commentId: 1 }, by: 'a', at: 'x', sha: 's' }]
  const s = { ...emptyState(), nextId: 2, reset: { by: 'a', at: 'x' }, cleared, clearedOmitted: 3 }
  expect(decodeState(encodeState(s)).state).toEqual(s)
})
test('cleared findings do not count or block', () => {
  const cleared = [{ id: 'F1', rule: 'pr-size', title: 't', by: 'a', at: 'x', sha: 's' }]
  const s = { ...emptyState(), cleared, clearedOmitted: 30 }
  expect(unresolvedCount(s, rules)).toBe(0)
  expect(verdict(s, rules)).toBe('pass')
})
