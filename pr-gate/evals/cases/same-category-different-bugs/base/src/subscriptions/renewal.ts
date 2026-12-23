/** The renewal date, a number of months after the start. */
export function renewalDate(start: Date, months: number): Date {
  const date = new Date(start)
  date.setUTCMonth(date.getUTCMonth() + months)
  return date
}
