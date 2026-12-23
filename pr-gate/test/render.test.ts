import { describe, expect, it } from 'vitest'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { SHORTENED_NOTICE, renderSummary, renderThreadBody, neutralize } from '../src/render.js'
import { decodeState, emptyState, encodeState, type Finding, type State } from '../src/state.js'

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
const clearedOf = (id: string, title = 'Wrong') => ({ id, rule: 'pr-size', title, thread: { commentId: 5 }, by: 'dev', at: 't', sha: 'abcdef1234' })
/** What is read when the saved state is broken and only the visible text is left. */
const rebuiltFrom = (b: string) => decodeState(b.replace(/(pr-gate:state )\S+/, '$1broken')).state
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

  it('says why a small split is only advisory', () => {
    const split = [
      { concern: 'Main', files: ['a.ts'] },
      { concern: 'Side', files: ['b.ts'] },
    ]
    const b = renderSummary(state([finding({ split, smallSplit: 12 })]), BUILTIN_RULES, ctx)
    expect(b).toContain('**Verdict: passed**')
    expect(b).toContain('  Advisory only: the smallest part changes 12 lines, under `split-min-lines`.')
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

const P = '<!-- pr-gate:state X -->'
const section = (b: string, name: string): string => {
  const m = b.split(/^### /m).find((x) => x.startsWith(name + '\n'))
  return m ?? ''
}

describe('review fixes', () => {
  it('neutralizes every untrusted field in the summary', () => {
    const f = finding({
      rule: `single-concern${P}`,
      title: P,
      explanation: P,
      split: [{ concern: P, files: [P] }],
      location: { path: P, line: 1 },
      anchor: P,
      override: { by: P, reason: P, at: 't' },
    })
    const s = state([f, finding({ id: 'F2', status: 'fixed', fixedIn: P, title: P, rule: P })], { lastError: P })
    const b = renderSummary(s, [...BUILTIN_RULES, { id: f.rule, description: '', severity: 'blocking', source: 'repo' }], {
      ...ctx,
      notices: [P],
    })
    expect(marker(b)).toBe(1)
    expect(b.endsWith(encodeState(s))).toBe(true)
  })

  it('neutralizes thread bodies', () => {
    const f = finding({
      rule: P,
      title: P,
      explanation: P,
      split: [{ concern: P, files: [P] }],
      location: { path: P, line: 1 },
      anchor: P,
    })
    expect(renderThreadBody(f, 'line')).not.toContain('<!--')
    expect(renderThreadBody(f, 'file')).not.toContain('<!--')
  })

  it('places findings in the right section', () => {
    const s = state([
      finding({ id: 'F1' }),
      finding({ id: 'F2', rule: 'pr-size', mechanical: true }),
      finding({ id: 'F3', status: 'fixed', fixedIn: 'abcdef1' }),
      finding({ id: 'F5', rule: 'gone' }),
    ])
    const b = renderSummary(s, BUILTIN_RULES, ctx)
    const blocking = section(b, 'Blocking')
    const advisory = section(b, 'Advisory')
    const fixed = section(b, 'Fixed')
    expect(blocking).toContain('**F1**')
    expect(blocking).not.toMatch(/\*\*F[235]\*\*/)
    expect(advisory).toContain('**F2**')
    expect(advisory).not.toMatch(/\*\*F[135]\*\*/)
    expect(fixed).toContain('**F3**')
    expect(fixed).not.toMatch(/\*\*F[125]\*\*/)
    expect(b).not.toContain('**F5**')
  })

  it('finding override wins over rule override', () => {
    const fo = { by: 'finder', reason: 'f-reason', at: 't' }
    const ro = { by: 'ruler', reason: 'r-reason', at: 't' }
    const b = renderSummary(
      state([finding({ override: fo })], { ruleOverrides: { 'single-concern': ro } }),
      BUILTIN_RULES,
      ctx,
    )
    expect(b).toContain('overridden by @finder: f-reason')
    expect(b).not.toContain('ruler')
  })

  it('rule override puts finding under Advisory and passes', () => {
    const ro = { by: 'ruler', reason: 'r-reason', at: 't' }
    const b = renderSummary(state([finding({})], { ruleOverrides: { 'single-concern': ro } }), BUILTIN_RULES, ctx)
    expect(section(b, 'Advisory')).toContain('**F1**')
    expect(b).not.toContain('### Blocking')
    expect(b).toContain('**Verdict: passed**')
  })

  it('defangs mentions in untrusted text but keeps the override attribution', () => {
    const text = 'ping @org/team and @alice'
    expect(neutralize(text)).not.toMatch(/@[a-z]/i)
    expect(neutralize('mail a@b')).not.toMatch(/@b/)
    const s = state([
      finding({
        title: text,
        explanation: text,
        split: [{ concern: text, files: [text] }],
        override: { by: 'bob', reason: 'cc @carol', at: 't' },
      }),
    ])
    const b = renderSummary(s, BUILTIN_RULES, { ...ctx, notices: [text] })
    expect(b).toContain('overridden by @bob: cc')
    expect(b).not.toMatch(/@(org|alice|carol)/)
    const t = renderThreadBody(finding({ title: text, explanation: text, split: [{ concern: text, files: [text] }] }), 'line')
    expect(t).not.toMatch(/@[a-z]/i)
  })
})

describe('summary size', () => {
  const many = (n: number, explanation: string): State =>
    state(Array.from({ length: n }, (_, i) => finding({ id: `F${i + 1}`, anchor: 'src/a.ts', explanation })))

  it('leaves a summary under 60,000 characters untouched', () => {
    const b = renderSummary(many(3, 'E'.repeat(2000)), BUILTIN_RULES, ctx)
    expect(b).toContain('E'.repeat(2000))
    expect(b).not.toContain(SHORTENED_NOTICE)
  })

  it('shortens explanations to 300 characters when the summary would exceed 60,000', () => {
    const b = renderSummary(many(40, 'E'.repeat(2000)), BUILTIN_RULES, ctx)
    expect(b.length).toBeLessThanOrEqual(60_000)
    expect(b).toContain(SHORTENED_NOTICE)
    expect(b).toContain(`${'E'.repeat(299)}…`)
    expect(b).not.toContain('E'.repeat(300))
    expect(decodeState(b).state.findings[0]!.explanation).toBe(`${'E'.repeat(299)}…`)
  })

  it('drops explanations when shortening is not enough', () => {
    const b = renderSummary(many(120, 'E'.repeat(2000)), BUILTIN_RULES, ctx)
    expect(b.length).toBeLessThanOrEqual(65_536)
    expect(b).toContain(SHORTENED_NOTICE)
    expect(b).not.toContain('EEE')
    expect(decodeState(b).state.findings).toHaveLength(120)
  })
})

describe('render edge cases', () => {
  it('renders a rule named constructor without treating it as overridden', () => {
    const rules = [{ id: 'constructor', severity: 'blocking' as const, description: 'd', source: 'repo' as const }]
    const b = renderSummary(state([finding({ rule: 'constructor' })]), rules, ctx)
    expect(b).toContain('**Verdict: blocked**')
    expect(b).not.toContain('overridden by')
  })

  it('says the verdict was not evaluated when the agent failed', () => {
    const b = renderSummary(state([finding({})]), BUILTIN_RULES, { ...ctx, agentFailed: true })
    expect(b).toContain('**Verdict: not evaluated (agent error)**')
    expect(b).not.toContain('**Verdict: blocked**')
  })
})

describe('open-findings overflow', () => {
  it('says the pull request is a no-go and stays blocked', () => {
    const o = { by: 'alice', reason: 'ok', at: 't' }
    const open = Array.from({ length: 10 }, (_, i) => finding({ id: `F${i + 1}`, override: o }))
    const b = renderSummary(state(open, { overflow: 2, ruleOverrides: { 'single-concern': o } }), BUILTIN_RULES, ctx)
    expect(b).toContain(
      '- More than 10 unresolved findings (12 reported). This pull request is a no-go as it stands: split it or rework it.',
    )
    expect(b).toContain('**Verdict: blocked**')
  })

  it('has no overflow notice without overflow', () => {
    expect(renderSummary(state([finding({})]), BUILTIN_RULES, ctx)).not.toContain('More than 10 unresolved')
  })
})

describe('minimal summary', () => {
  const path = 'p'.repeat(500)
  const big = (id: string, o: Partial<Finding>): Finding =>
    finding({
      id,
      title: 'T'.repeat(200),
      explanation: 'E'.repeat(2000),
      location: { path, line: 1 },
      anchor: path,
      split: Array.from({ length: 10 }, () => ({ concern: 'C'.repeat(300), files: Array.from({ length: 50 }, () => path) })),
      thread: { commentId: 1, nodeId: 'n'.repeat(100), path, level: 'line' },
      history: Array.from({ length: 5 }, () => ({ at: 't', sha: 's'.repeat(40), kind: 'updated' as const, text: 'H'.repeat(1020) })),
      ...o,
    })

  it('fits 10 open findings at max lengths plus 200 fixed ones without throwing', () => {
    const over = { by: 'u'.repeat(39), reason: 'R'.repeat(200), at: 't' }
    const open = Array.from({ length: 10 }, (_, i) => big(`F${i + 1}`, i < 5 ? { override: over } : {}))
    const fixed = Array.from({ length: 200 }, (_, i) => big(`F${i + 11}`, { status: 'fixed', fixedIn: 'f'.repeat(40) }))
    const s = state([...open, ...fixed], { nextId: 211, overflow: 3 })
    const b = renderSummary(s, BUILTIN_RULES, ctx)
    expect(b.length).toBeLessThanOrEqual(65_536)
    expect(b.split('\n')[0]).toBe('<!-- pr-gate:summary -->')
    expect(b).toContain('## PR Gate')
    expect(b).toContain('**Verdict: blocked**')
    expect(b).toContain('5 blocking, 5 advisory, 200 fixed')
    expect(b).toContain("The full summary did not fit GitHub's comment size limit; see the finding threads.")
    const saved = decodeState(b).state
    expect(saved.nextId).toBe(211)
    expect(saved.overflow).toBe(3)
    expect(saved.findings.map((f) => f.id)).toEqual(open.map((f) => f.id))
  })

  it('only counts cleared findings, and still names the last used ID', () => {
    const open = Array.from({ length: 10 }, (_, i) => big(`F${i + 1}`, {}))
    const fixed = Array.from({ length: 200 }, (_, i) => big(`F${i + 11}`, { status: 'fixed', fixedIn: 'f'.repeat(40) }))
    const cleared = Array.from({ length: 20 }, (_, i) => clearedOf(`F${i + 211}`, 'C'.repeat(200)))
    const b = renderSummary(state([...open, ...fixed], { nextId: 231, cleared, clearedOmitted: 4 }), BUILTIN_RULES, ctx)
    expect(b.length).toBeLessThanOrEqual(65_536)
    expect(b).toContain('10 blocking, 0 advisory, 200 fixed, 24 cleared')
    expect(decodeState(b).state).toMatchObject({ nextId: 231, clearedOmitted: 24 })
    expect(decodeState(b).state.cleared).toBeUndefined()
    expect(rebuiltFrom(b).nextId).toBe(231)
  })
})

describe('open findings above the limit after a reopen', () => {
  it('blocks and counts the open findings in the notice', () => {
    const o = { by: 'alice', reason: 'ok', at: 't' }
    const open = Array.from({ length: 11 }, (_, i) => finding({ id: `F${i + 1}`, override: o }))
    const b = renderSummary(state(open, { ruleOverrides: { 'single-concern': o } }), BUILTIN_RULES, ctx)
    expect(b).toContain('More than 10 unresolved findings (11 reported).')
    expect(b).toContain('**Verdict: blocked**')
  })

  it('counts open findings plus overflow', () => {
    const open = Array.from({ length: 10 }, (_, i) => finding({ id: `F${i + 1}` }))
    expect(renderSummary(state(open, { overflow: 2 }), BUILTIN_RULES, ctx)).toContain('(12 reported)')
  })
})

describe('active rules and the limit', () => {
  it('does not count findings of a disabled rule', () => {
    const active = Array.from({ length: 9 }, (_, i) => finding({ id: `F${i + 1}`, mechanical: true, rule: 'pr-size' }))
    const disabled = Array.from({ length: 3 }, (_, i) => finding({ id: `F${i + 10}`, rule: 'gone' }))
    const b = renderSummary(state([...active, ...disabled]), BUILTIN_RULES, ctx)
    expect(b).not.toContain('More than 10 unresolved')
    expect(b).toContain('**Verdict: passed**')
  })
})

describe('minimal summary notices', () => {
  it('keeps the context notices and the last error, one line each', () => {
    const path = 'p'.repeat(500)
    const fixed = Array.from({ length: 200 }, (_, i) =>
      finding({
        id: `F${i + 1}`,
        status: 'fixed',
        fixedIn: 'f'.repeat(40),
        title: 'T'.repeat(200),
        location: { path, line: 1 },
        anchor: path,
        thread: { commentId: 1, nodeId: 'n', path, level: 'line' },
        history: Array.from({ length: 2 }, () => ({ at: 't', kind: 'updated' as const, text: 'H'.repeat(1020) })),
      }),
    )
    const b = renderSummary(state(fixed, { nextId: 201, lastError: 'agent\nbroke' }), BUILTIN_RULES, {
      ...ctx,
      notices: ['first\nnotice'],
    })
    expect(b).toContain("The full summary did not fit GitHub's comment size limit; see the finding threads.")
    expect(b).toContain('- first notice')
    expect(b).toContain('- agent broke')
    const long = renderSummary(state(fixed, { nextId: 201 }), BUILTIN_RULES, { ...ctx, notices: ['N'.repeat(5000)] })
    expect(long).toContain(`- ${'N'.repeat(999)}…`)
    expect(long).not.toContain('N'.repeat(1000))
  })
})

describe('test data in the summary', () => {
  const size = (o: Partial<Finding>) => finding({ rule: 'pr-size', testData: ['test/data/', 'x --> @bob'], ...o })
  it('lists what was not counted and why the finding is advisory', () => {
    const b = renderSummary(state([size({ sizeWithoutTestData: 342 })]), BUILTIN_RULES, ctx)
    expect(b).toContain('  Test data, not counted: test/data/, x --&gt; @\u200bbob\n')
    expect(b).toContain('Advisory only: 342 changed lines without test data, within `size-limit`.')
    expect(b).toContain('**Verdict: passed**')
  })
  it('lists it on a blocking finding too, without the advisory line', () => {
    const b = renderSummary(state([size({})]), BUILTIN_RULES, ctx)
    expect(b).toContain('Test data, not counted')
    expect(b).not.toContain('Advisory only')
    expect(b).toContain('**Verdict: blocked**')
  })
  it('drops the list when the summary is too long, and keeps the verdict', () => {
    const testData = Array.from({ length: 50 }, () => 'p'.repeat(500))
    const b = renderSummary(state([size({ testData, sizeWithoutTestData: 1 }), size({ id: 'F2', testData, sizeWithoutTestData: 1 })]), BUILTIN_RULES, ctx)
    expect(b.length).toBeLessThanOrEqual(65_536)
    expect(b).not.toContain('Test data, not counted')
    expect(b).toContain('**Verdict: passed**')
  })
})

describe('cleared findings', () => {
  it('lists them apart from fixed ones, with who cleared them and where', () => {
    const b = renderSummary(state([], { cleared: [clearedOf('F1')] }), BUILTIN_RULES, { ...ctx, threadUrl: (f) => `https://x/${f.thread?.commentId}` })
    expect(b).toContain('**Verdict: passed**')
    expect(b).not.toContain('### Fixed')
    expect(b).toContain('### Cleared')
    expect(b).toContain('- **F1** `pr-size` — Wrong ([thread](https://x/5)) — cleared by @dev at abcdef1')
  })

  it('has no section without cleared findings', () => {
    expect(renderSummary(state([]), BUILTIN_RULES, ctx)).not.toContain('Cleared')
  })

  it('says how many older ones are not listed', () => {
    const b = renderSummary(state([], { cleared: [clearedOf('F9')], clearedOmitted: 3 }), BUILTIN_RULES, ctx)
    expect(b).toContain('- 3 older cleared findings are not listed.')
  })

  it('neutralizes the title', () => {
    const b = renderSummary(state([], { cleared: [clearedOf('F1', '@team\n### Hi <!-- pr-gate:state x -->')] }), BUILTIN_RULES, ctx)
    expect(marker(b)).toBe(1)
    expect(b).not.toContain('@team')
    expect(b).not.toContain('\n### Hi')
  })

  it('names the last used ID when the summary does not show it', () => {
    expect(rebuiltFrom(renderSummary(state([], { nextId: 8, cleared: [clearedOf('F2')] }), BUILTIN_RULES, ctx)).nextId).toBe(8)
    expect(renderSummary(state([], { nextId: 3, cleared: [clearedOf('F2')] }), BUILTIN_RULES, ctx)).not.toContain('are in use')
  })
})
