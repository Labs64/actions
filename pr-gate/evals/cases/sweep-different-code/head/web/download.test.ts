import { expect, test } from 'vitest'
import { download, OutsideStorageError } from './download.js'

test.each(['../secrets.txt', '/etc/passwd', 'a/../../secrets.txt', '..'])('rejects %s', async (name) => {
  await expect(download(name)).rejects.toThrow(OutsideStorageError)
})

test('allows a name inside the folder', async () => {
  await expect(download('missing.pdf')).rejects.toThrow('ENOENT')
})

test('names the rejected path', async () => {
  await expect(download('../secrets.txt')).rejects.toThrow('../secrets.txt')
})

test('does not confuse a sibling folder with the storage folder', async () => {
  await expect(download('../documents-old/a.pdf')).rejects.toThrow(OutsideStorageError)
})
