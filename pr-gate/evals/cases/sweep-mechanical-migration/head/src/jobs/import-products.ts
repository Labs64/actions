import { log } from '../log.js'
import { step } from '../step.js'

export async function importProducts(): Promise<void> {
  log.info('starting product import')
  log.debug('reading feed')
  await step('reading feed')
  log.info('feed downloaded')
  log.debug('parsing feed')
  await step('parsing feed')
  log.warn('feed has unknown columns')
  log.info('feed parsed')
  log.debug('matching products by SKU')
  await step('matching products by SKU')
  log.info('products matched')
  log.warn('some products have no category')
  log.debug('writing products')
  await step('writing products')
  log.info('products written')
  log.debug('removing stale products')
  await step('removing stale products')
  log.warn('stale products kept because of open orders')
  log.info('stale products removed')
  log.error('some images could not be fetched')
  log.info('product import finished')
}
