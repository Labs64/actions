import { db } from '../db.js'

export interface Invoice {
  number: string
  date: string
  total: number
}

export async function listInvoices(accountId: string): Promise<Invoice[]> {
  return (await db.query('SELECT number, date, total FROM invoices WHERE account_id = $1', [accountId])) as Invoice[]
}
