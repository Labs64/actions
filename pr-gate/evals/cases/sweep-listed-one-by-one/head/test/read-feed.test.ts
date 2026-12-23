import * as fs from 'node:fs/promises'
import { expect, test, vi } from 'vitest'
import { readFeed } from '../src/import/read-feed.js'

vi.mock('node:fs/promises')

test('closes the feed when a line is not valid JSON', async () => {
  const close = vi.fn()
  async function* readLines() {
    yield '{"sku":"a"}'
    yield 'broken'
  }
  vi.mocked(fs.open).mockResolvedValue({ readLines, close } as never)
  await expect(readFeed('feed.ndjson')).rejects.toThrow(SyntaxError)
  expect(close).toHaveBeenCalledOnce()
})

test('returns every row and closes the feed', async () => {
  const close = vi.fn()
  async function* readLines() {
    yield '{"sku":"a"}'
    yield '{"sku":"b"}'
  }
  vi.mocked(fs.open).mockResolvedValue({ readLines, close } as never)
  await expect(readFeed('feed.ndjson')).resolves.toEqual([{ sku: 'a' }, { sku: 'b' }])
  expect(close).toHaveBeenCalledOnce()
})
