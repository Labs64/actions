import { expect, test } from 'vitest'
import { renewalDate } from '../src/subscriptions/renewal.js'

const day = (d: Date) => d.toISOString().slice(0, 10)

test.each([
  ['2026-01-31', 1, '2026-02-28'],
  ['2028-01-31', 1, '2028-02-29'],
  ['2026-03-31', 1, '2026-04-30'],
  ['2026-01-15', 1, '2026-02-15'],
  ['2026-12-31', 2, '2027-02-28'],
])('%s plus %i months is %s', (start, months, expected) => {
  expect(day(renewalDate(new Date(start), months))).toBe(expected)
})

test('does not change the start date', () => {
  const start = new Date('2026-01-31')
  renewalDate(start, 1)
  expect(day(start)).toBe('2026-01-31')
})

test('keeps the time of day', () => {
  const renewed = renewalDate(new Date('2026-01-31T10:30:00Z'), 1)
  expect(renewed.toISOString()).toBe('2026-02-28T10:30:00.000Z')
})
