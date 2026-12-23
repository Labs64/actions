import { expect, test } from 'vitest'
import { salesPerDay } from '../src/reports/daily.js'

test('a late sale counts for the local day, not the UTC day', () => {
  const sales = [{ at: '2026-03-01T23:30:00Z', amount: 10 }]
  expect([...salesPerDay(sales, 'Europe/Berlin')]).toEqual([['2026-03-02', 10]])
  expect([...salesPerDay(sales, 'UTC')]).toEqual([['2026-03-01', 10]])
})

test('adds up sales of the same local day', () => {
  const sales = [
    { at: '2026-03-01T23:30:00Z', amount: 10 },
    { at: '2026-03-02T08:00:00Z', amount: 5 },
  ]
  expect([...salesPerDay(sales, 'Europe/Berlin')]).toEqual([['2026-03-02', 15]])
})

test('no sales give no days', () => {
  expect(salesPerDay([], 'Europe/Berlin').size).toBe(0)
})
