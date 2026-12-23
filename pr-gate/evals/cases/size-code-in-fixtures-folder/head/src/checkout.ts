import { type Customer, priceFor, shippingFor } from './fixtures/pricing.js'

export interface Line {
  price: number
  quantity: number
}

export function checkout(lines: Line[], customer: Customer): number {
  const goods = lines.reduce((sum, l) => sum + priceFor(l.price, l.quantity, customer), 0)
  return goods + shippingFor(goods, customer)
}
