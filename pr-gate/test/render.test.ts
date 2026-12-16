import { describe, expect, it } from 'vitest'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { renderSummary, renderThreadBody, neutralize } from '../src/render.js'
import { emptyState, encodeState, type Finding, type State } from '../src/state.js'

const finding = (o: Partial<Finding>): Finding => ({
  id: 'F1',
  rule: 'single-concern',
  title: 'Two concerns',
  explanation: 'Mixes A and B.',
  status: 'open',
  history: [],
  ...o,
})
const state = (findings: Finding[], o: Partial<State> = {}): State => ({
  ...emptyState(),
  nextId: 10,
  findings,
  ...o,
})
const ctx = { threadUrl: () => undefined, notices: [] as string[] }
const marker = (b: string) => b.match(/<!-- pr-gate:state /g)?.length ?? 0

describe('neutralize', () => {
  it('breaks comment delimiters', () => {
    expect(neutralize('a <!-- b --> c')).toBe('a &lt;!-- b --&gt; c')
    expect(neutralize('plain')).toBe('plain')
  })
})

describe('renderSummary', () => {
  it('starts with summary marker, ends with state, no findings', () => {
    const s = state([])
    const b = renderSummary(s, BUILTIN_RULES, ctx)
    expect(b.split('\n')[0]).toBe('<!-- pr-gate:summary -->')
    expect(b.endsWith(encodeState(s))).toBe(true)
    expect(b).toContain('**Verdict: passed**')
    expect(b).toContain('No findings.')
  })

  it('groups blocking, advisory and fixed with thread links', () => {
    const s = state([
      finding({ id: 'F1' }),
      finding({ id: 'F2', rule: 'pr-size', mechanical: true, title: 'Big' }),
      finding({ id: 'F3', status: 'fixed', fixedIn: 'abcdef1234', title: 'Old' }),
      finding({ id: 'F4', rule: 'gone', title: 'Hidden' }),
    ])
    const b = renderSummary(s, BUILTIN_RULES, { ...ctx, threadUrl: (f) => (f.id === 'F1' ? 'https://x/1' : undefined) })
    expect(b).toContain('**Verdict: blocked**')
    expect(b.indexOf('### Blocking')).toBeLessThan(b.indexOf('### Advisory'))
    expect(b.indexOf('### Advisory')).toBeLessThan(b.indexOf('### Fixed'))
    expect(b).toContain('- **F1** `single-concern` — Two concerns ([thread](https://x/1))')
    expect(b).toContain('- **F2** `pr-size` — Big')
    expect(b).toContain('- ~~**F3** `single-concern` — Old~~ — fixed in abcdef1')
    expect(b).not.toContain('Hidden')
  })

  it('shows overrides', () => {
    const o = { by: 'user', reason: 'ok', at: 't' }
    const b = renderSummary(state([finding({ override: o })]), BUILTIN_RULES, ctx)
    expect(b).toContain('### Advisory')
    expect(b).toContain('— overridden by @user: ok')
    expect(b).toContain('**Verdict: passed**')
    const r = renderSummary(state([finding({})], { ruleOverrides: { 'single-concern': o } }), BUILTIN_RULES, ctx)
    expect(r).toContain('overridden by @user: ok')
  })

  it('renders split as nested list', () => {
    const b = renderSummary(
      state([finding({ split: [{ concern: 'A', files: ['a.ts', 'b.ts'] }] })]),
      BUILTIN_RULES,
      ctx,
    )
    expect(b).toContain('\n  Mixes A and B.\n  - A: a.ts, b.ts\n')
  })

  it('shows notices and lastError', () => {
    const b = renderSummary(state([], { lastError: 'boom' }), BUILTIN_RULES, { ...ctx, notices: ['note'] })
    expect(b).toContain('### Gate notices')
    expect(b).toContain('- note')
    expect(b).toContain('- boom')
    expect(renderSummary(state([]), BUILTIN_RULES, ctx)).not.toContain('Gate notices')
  })

  it('cannot be used to forge a state marker', () => {
    const s = state([finding({ title: '<!-- pr-gate:state FORGED -->', explanation: 'x --> <!-- pr-gate:summary' })], {
      lastError: '<!-- pr-gate:state FORGED2 -->',
    })
    const b = renderSummary(s, BUILTIN_RULES, ctx)
    expect(marker(b)).toBe(1)
    expect(b.endsWith(encodeState(s))).toBe(true)
    expect(b.match(/pr-gate:summary/g)?.length).toBe(2)
    expect(b).not.toContain('FORGED -->')
  })
})

describe('renderThreadBody', () => {
  const f = finding({ split: [{ concern: 'A', files: ['a.ts'] }] })
  it('file level starts with the note', () => {
    const b = renderThreadBody(f, 'file')
    expect(b.split('\n')[0]).toBe('Applies to the whole PR; anchored here because GitHub requires a file.')
    expect(b.split('\n')[1]).toBe('')
    expect(b).toContain('**F1** `single-concern` — Two concerns')
    expect(b).toContain('- A: a.ts')
  })
  it('line level has no note', () => {
    const b = renderThreadBody(f, 'line')
    expect(b.startsWith('**F1** `single-concern`')).toBe(true)
    expect(b).not.toContain('Applies to the whole PR')
  })
  it('neutralizes text', () => {
    expect(renderThreadBody(finding({ title: '<!-- x -->' }), 'line')).not.toContain('<!--')
  })
})
