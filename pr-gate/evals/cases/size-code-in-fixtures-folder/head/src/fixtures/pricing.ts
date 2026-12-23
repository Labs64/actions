export interface Customer {
  country: string
  tier: 'standard' | 'silver' | 'gold'
  since: Date
}

const TIER_DISCOUNT = { standard: 0, silver: 0.03, gold: 0.07 }
const VOLUME_DISCOUNT = [
  { from: 100, discount: 0.1 },
  { from: 50, discount: 0.06 },
  { from: 10, discount: 0.02 },
]
const LOYALTY_YEARS = 5
const LOYALTY_DISCOUNT = 0.01
const MAX_DISCOUNT = 0.15

const round = (amount: number): number => Math.round(amount * 100) / 100

function yearsSince(date: Date): number {
  return (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000)
}

export function discountFor(quantity: number, customer: Customer): number {
  const volume = VOLUME_DISCOUNT.find((v) => quantity >= v.from)?.discount ?? 0
  const loyalty = yearsSince(customer.since) >= LOYALTY_YEARS ? LOYALTY_DISCOUNT : 0
  return Math.min(MAX_DISCOUNT, volume + loyalty + TIER_DISCOUNT[customer.tier])
}

export function priceFor(price: number, quantity: number, customer: Customer): number {
  return round(price * quantity * (1 - discountFor(quantity, customer)))
}

const ZONES: { countries: string[]; cost: number; freeFrom: number }[] = [
  { countries: ['DE'], cost: 4.9, freeFrom: 50 },
  { countries: ['AT', 'BE', 'DK', 'FR', 'LU', 'NL', 'PL'], cost: 9.9, freeFrom: 100 },
]
const WORLD = { cost: 29, freeFrom: Number.POSITIVE_INFINITY }

export function shippingFor(goods: number, customer: Customer): number {
  const zone = ZONES.find((z) => z.countries.includes(customer.country)) ?? WORLD
  if (customer.tier === 'gold' && zone !== WORLD) return 0
  return goods >= zone.freeFrom ? 0 : zone.cost
}
