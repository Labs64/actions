import { open } from 'node:fs/promises'

export async function readFeed(path: string): Promise<object[]> {
  const file = await open(path)
  const rows: object[] = []
  for await (const line of file.readLines({ autoClose: false })) {
    rows.push(JSON.parse(line) as object)
  }
  await file.close()
  return rows
}
