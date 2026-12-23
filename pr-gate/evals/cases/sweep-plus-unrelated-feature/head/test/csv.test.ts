import { expect, test } from 'vitest'
import { toCsv } from '../src/export/csv.js'

test('writes a header and one line per row', () => {
  const csv = toCsv([{ a: 1 }], [{ header: 'A', value: (r) => r.a }])
  expect(csv).toBe('A\n1\n')
})

test('quotes cells with separators', () => {
  const csv = toCsv([{ a: 'x,"y"' }], [{ header: 'A', value: (r) => r.a }])
  expect(csv).toBe('A\n"x,""y"""\n')
})
