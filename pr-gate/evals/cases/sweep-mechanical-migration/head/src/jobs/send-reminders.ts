import { log } from '../log.js'
import { step } from '../step.js'

export async function sendReminders(): Promise<void> {
  log.info('starting reminders')
  log.debug('loading unpaid invoices')
  await step('loading unpaid invoices')
  log.info('unpaid invoices loaded')
  log.debug('grouping by customer')
  await step('grouping by customer')
  log.info('customers grouped')
  log.warn('customers without an address skipped')
  log.debug('rendering templates')
  await step('rendering templates')
  log.info('templates rendered')
  log.debug('connecting to mail server')
  await step('connecting to mail server')
  log.info('mail server connected')
  log.warn('mail server asked to slow down')
  log.info('reminders sent')
  log.error('some reminders bounced')
  log.debug('recording send dates')
  await step('recording send dates')
  log.info('send dates recorded')
  log.info('reminders finished')
}
