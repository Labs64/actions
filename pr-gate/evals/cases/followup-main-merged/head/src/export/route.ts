import type { Request, Response } from 'express'
import { listInvoices } from '../invoices/service.js'
import { toCsv } from './csv.js'

export async function exportInvoices(req: Request, res: Response): Promise<void> {
  const invoices = await listInvoices(req.user.accountId)
  res.type('text/csv').attachment('invoices.csv')
  res.send(
    toCsv(invoices, [
      { header: 'Number', value: (i) => i.number },
      { header: 'Date', value: (i) => i.date },
      { header: 'Total', value: (i) => i.total },
    ]),
  )
}
