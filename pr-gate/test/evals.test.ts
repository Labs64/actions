import { afterEach, describe, expect, it } from 'vitest'
import { type Checkout, checkout, loadCases } from '../evals/case.js'
import { mismatches, runCase, SPLIT_MIN_LINES } from '../evals/run-case.js'
import { DEFAULT_SIZE_EXCLUDE } from '../src/config.js'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { countSize, smallestPartLines } from '../src/size.js'

// Checks the evaluation cases themselves, without a model. `npm run evals` runs them against one.
const cases = loadCases()
const ruleIds = BUILTIN_RULES.map((r) => r.id)
let repo: Checkout | undefined
afterEach(() => repo?.remove())

describe.each(cases)('evaluation case $name', (c) => {
  it('is consistent with its files', () => {
    repo = checkout(c)
    const size = countSize(repo.files, DEFAULT_SIZE_EXCLUDE).lines
    expect(repo.files.every((f) => f.patch?.startsWith('@@'))).toBe(true)
    for (const id of [...c.expect.blocking, ...c.expect.absent, ...c.previous.map((f) => f.rule)]) expect(ruleIds).toContain(id)
    const previousIds = c.previous.map((_, i) => `F${i + 1}`)
    for (const id of Object.keys(c.expect.previous)) expect(previousIds).toContain(id)
    // Otherwise the size rule would never reach the model, or would disturb a case about something else.
    expect(size > c.sizeLimit).toBe(c.name.startsWith('size-'))

    if (c.parts === undefined) return
    expect(c.parts.flat().sort()).toEqual(repo.files.map((f) => f.path).sort())
    // A part under the threshold makes any split advisory, which would hide a wrong finding.
    const smallest = smallestPartLines(c.parts.map((files) => ({ files })), repo.files, DEFAULT_SIZE_EXCLUDE)!
    expect(smallest < SPLIT_MIN_LINES).toBe(c.belowThreshold)
  })
})

describe('evaluation result', () => {
  const twoFeatures = cases.find((c) => c.name === 'two-features')!
  const sweep = cases.find((c) => c.name === 'sweep-same-bug')!
  const answer = (split: string[][]) => async () =>
    JSON.stringify({
      previous: [],
      findings: [
        {
          rule: 'single-concern',
          title: 'Two features',
          explanation: 'x',
          anchor: split[0]![0],
          split: split.map((files, i) => ({ concern: `c${i}`, files })),
        },
      ],
    })
  const run = async (c: typeof sweep, agent: () => Promise<string>) =>
    mismatches(c, await runCase(c, { model: 'opencode/fake', apiKey: undefined, timeoutMinutes: 1, agent }))
  const nothing = async () => '{"previous":[],"findings":[]}'

  it('matches when the expected finding separates the parts', async () =>
    expect(await run(twoFeatures, answer(twoFeatures.parts!))).toEqual([]))
  it('reports a missing finding', async () =>
    expect(await run(twoFeatures, nothing)).toEqual(['missing blocking single-concern']))
  it('reports a split that mixes the parts', async () => {
    const [a, b] = twoFeatures.parts!
    expect((await run(twoFeatures, answer([[a![0]!, b![0]!], b!])))[0]).toMatch(/^split does not separate the parts/)
  })
  it('reports an unwanted finding', async () => {
    expect(await run(sweep, nothing)).toEqual([])
    expect((await run(sweep, answer(sweep.parts!)))[0]).toMatch(/^unexpected single-concern \(blocking\)/)
  })
  it('checks the status of previous findings', async () => {
    const splitDone = cases.find((c) => c.name === 'followup-split-done')!
    const verdictOn = (status: string) => async () =>
      JSON.stringify({ previous: [{ id: 'F1', status, note: 'n' }], findings: [] })
    expect(await run(splitDone, verdictOn('fixed'))).toEqual([])
    expect(await run(splitDone, verdictOn('open'))).toContain('F1 is open, expected fixed: no change')
  })
  it('reports an agent failure as such, not as a mismatch', async () =>
    await expect(run(sweep, async () => 'no json')).rejects.toThrow('No evaluation, the agent failed'))
})
