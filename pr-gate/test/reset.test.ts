import { expect, it } from 'vitest'
import { completeReset } from '../src/reset.js'
import { emptyState, type Finding, MAX_CLEARED } from '../src/state.js'

it('keeps the latest cleared findings and counts the rest', () => {
  const reset = { by: 'dev', at: 't' }
  const open = (n: number, from: number): Finding[] =>
    Array.from({ length: n }, (_, i) => ({ id: `F${from + i}`, rule: 'r', title: 't', explanation: 'e', status: 'open', history: [] }))
  const first = completeReset({ ...emptyState(), reset }, open(MAX_CLEARED - 1, 1), reset, 'sha').state
  expect(first.clearedOmitted).toBeUndefined()
  const second = completeReset(first, open(5, 100), reset, 'sha').state
  expect(second.cleared).toHaveLength(MAX_CLEARED)
  expect(second.cleared!.at(-1)!.id).toBe('F104')
  expect(second.clearedOmitted).toBe(4)
})
