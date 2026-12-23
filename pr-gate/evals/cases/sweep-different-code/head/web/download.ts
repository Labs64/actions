import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const ROOT = '/srv/storage/documents'

export class OutsideStorageError extends Error {
  constructor(name: string) {
    super(`Path is outside the storage folder: ${name}`)
    this.name = 'OutsideStorageError'
  }
}

export async function download(name: string): Promise<Buffer> {
  const path = resolve(ROOT, name)
  if (!path.startsWith(ROOT + sep)) throw new OutsideStorageError(name)
  return readFile(path)
}
