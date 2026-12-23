import { log } from '../log.js'
import { step } from '../step.js'

export async function rotateBackups(): Promise<void> {
  log.write('info', 'starting backup rotation')
  log.write('debug', 'listing backups')
  await step('listing backups')
  log.write('info', 'backups listed')
  log.write('debug', 'checking checksums')
  await step('checking checksums')
  log.write('info', 'checksums checked')
  log.write('error', 'a backup failed its checksum')
  log.write('warn', 'corrupt backup moved aside')
  log.write('debug', 'selecting expired backups')
  await step('selecting expired backups')
  log.write('info', 'expired backups selected')
  log.write('debug', 'deleting expired backups')
  await step('deleting expired backups')
  log.write('info', 'expired backups deleted')
  log.write('warn', 'one backup is still in use')
  log.write('debug', 'writing report')
  await step('writing report')
  log.write('info', 'report written')
  log.write('debug', 'closing storage')
  await step('closing storage')
  log.write('info', 'backup rotation finished')
}
