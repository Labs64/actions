export interface Sale {
  at: string
  amount: number
}

/** Sales per calendar day. */
export function salesPerDay(sales: Sale[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const sale of sales) {
    const day = sale.at.slice(0, 10)
    totals.set(day, (totals.get(day) ?? 0) + sale.amount)
  }
  return totals
}
