export interface Sale {
  at: string
  amount: number
}

/** Sales per calendar day in the time zone of the shop. */
export function salesPerDay(sales: Sale[], timeZone: string): Map<string, number> {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const totals = new Map<string, number>()
  for (const sale of sales) {
    const day = format.format(new Date(sale.at))
    totals.set(day, (totals.get(day) ?? 0) + sale.amount)
  }
  return totals
}
