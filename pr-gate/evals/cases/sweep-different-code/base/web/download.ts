import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const ROOT = '/srv/storage/documents'

export async function download(name: string): Promise<Buffer> {
  return readFile(join(ROOT, name))
}
