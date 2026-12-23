import { log } from '../log.js'
import { step } from '../step.js'

export async function sendReminders(): Promise<void> {
  log.write('info', 'starting reminders')
  log.write('debug', 'loading unpaid invoices')
  await step('loading unpaid invoices')
  log.write('info', 'unpaid invoices loaded')
  log.write('debug', 'grouping by customer')
  await step('grouping by customer')
  log.write('info', 'customers grouped')
  log.write('warn', 'customers without an address skipped')
  log.write('debug', 'rendering templates')
  await step('rendering templates')
  log.write('info', 'templates rendered')
  log.write('debug', 'connecting to mail server')
  await step('connecting to mail server')
  log.write('info', 'mail server connected')
  log.write('warn', 'mail server asked to slow down')
  log.write('info', 'reminders sent')
  log.write('error', 'some reminders bounced')
  log.write('debug', 'recording send dates')
  await step('recording send dates')
  log.write('info', 'send dates recorded')
  log.write('info', 'reminders finished')
}
