import { redis } from '../redis.js'

export async function runExclusive(job: string, run: () => Promise<void>): Promise<boolean> {
  const key = `lock:${job}`
  if ((await redis.set(key, '1', { NX: true })) === null) return false
  try {
    await run()
  } finally {
    await redis.del(key)
  }
  return true
}
