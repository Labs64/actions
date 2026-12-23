import { log } from '../log.js'
import { step } from '../step.js'

export async function rotateBackups(): Promise<void> {
  log.info('starting backup rotation')
  log.debug('listing backups')
  await step('listing backups')
  log.info('backups listed')
  log.debug('checking checksums')
  await step('checking checksums')
  log.info('checksums checked')
  log.error('a backup failed its checksum')
  log.warn('corrupt backup moved aside')
  log.debug('selecting expired backups')
  await step('selecting expired backups')
  log.info('expired backups selected')
  log.debug('deleting expired backups')
  await step('deleting expired backups')
  log.info('expired backups deleted')
  log.warn('one backup is still in use')
  log.debug('writing report')
  await step('writing report')
  log.info('report written')
  log.debug('closing storage')
  await step('closing storage')
  log.info('backup rotation finished')
}
