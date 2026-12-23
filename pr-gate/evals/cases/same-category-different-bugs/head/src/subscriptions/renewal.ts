function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
}

/** The renewal date, a number of months after the start; the last day of a shorter month. */
export function renewalDate(start: Date, months: number): Date {
  const date = new Date(start)
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const last = daysInMonth(date.getUTCFullYear(), date.getUTCMonth())
  date.setUTCDate(Math.min(start.getUTCDate(), last))
  return date
}
