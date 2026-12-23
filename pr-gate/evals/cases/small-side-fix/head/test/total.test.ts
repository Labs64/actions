import { expect, test } from 'vitest'
import { total } from '../src/orders/total.js'

const items = [{ price: 50, quantity: 2 }]

test('without a voucher', () => expect(total(items)).toBe(100))
test('percent voucher', () => expect(total(items, { kind: 'percent', value: 10 })).toBe(90))
test('amount voucher', () => expect(total(items, { kind: 'amount', value: 30 })).toBe(70))
test('never below zero', () => expect(total(items, { kind: 'amount', value: 300 })).toBe(0))

test('rounding is left to the caller', () => {
  expect(total([{ price: 9.99, quantity: 1 }], { kind: 'percent', value: 50 })).toBeCloseTo(4.995)
})

test('an empty order stays free with any voucher', () => {
  expect(total([], { kind: 'percent', value: 10 })).toBe(0)
  expect(total([], { kind: 'amount', value: 10 })).toBe(0)
})
