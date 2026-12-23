import { beforeEach, expect, test, vi } from 'vitest'
import { runExclusive } from '../src/jobs/run-exclusive.js'
import { redis } from '../src/redis.js'

const held = new Set<string>()

beforeEach(() => {
  held.clear()
  vi.spyOn(redis, 'set').mockImplementation(async (key) => {
    if (held.has(String(key))) return null
    held.add(String(key))
    return 'OK'
  })
  vi.spyOn(redis, 'del').mockImplementation(async (key) => Number(held.delete(String(key))))
})

test('frees the lock when the job fails', async () => {
  await expect(runExclusive('import', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  await expect(runExclusive('import', async () => {})).resolves.toBe(true)
})

test('does not start a job that is already running', async () => {
  await runExclusive('import', async () => {
    await expect(runExclusive('import', async () => {})).resolves.toBe(false)
  })
})
