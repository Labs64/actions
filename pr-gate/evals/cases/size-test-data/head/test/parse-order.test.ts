import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseOrder } from '../src/parse-order.js'

const read = (name: string) => readFileSync(new URL(`./orders/${name}`, import.meta.url), 'utf8')

test.each(['garden', 'kitchen', 'office'])('parses the %s order', (name) => {
  expect(parseOrder(read(`${name}.txt`))).toEqual(JSON.parse(read(`${name}.json`)))
})

test('rejects a line without a quantity', () => {
  expect(() => parseOrder('ORDER 1\nspade;;3')).toThrow('Invalid line')
})
