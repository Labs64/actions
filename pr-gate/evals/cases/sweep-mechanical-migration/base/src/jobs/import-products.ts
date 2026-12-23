import { log } from '../log.js'
import { step } from '../step.js'

export async function importProducts(): Promise<void> {
  log.write('info', 'starting product import')
  log.write('debug', 'reading feed')
  await step('reading feed')
  log.write('info', 'feed downloaded')
  log.write('debug', 'parsing feed')
  await step('parsing feed')
  log.write('warn', 'feed has unknown columns')
  log.write('info', 'feed parsed')
  log.write('debug', 'matching products by SKU')
  await step('matching products by SKU')
  log.write('info', 'products matched')
  log.write('warn', 'some products have no category')
  log.write('debug', 'writing products')
  await step('writing products')
  log.write('info', 'products written')
  log.write('debug', 'removing stale products')
  await step('removing stale products')
  log.write('warn', 'stale products kept because of open orders')
  log.write('info', 'stale products removed')
  log.write('error', 'some images could not be fetched')
  log.write('info', 'product import finished')
}
