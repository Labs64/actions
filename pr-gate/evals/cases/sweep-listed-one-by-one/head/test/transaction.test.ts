import { expect, test, vi } from 'vitest'
import { pool } from '../src/db/pool.js'
import { transaction } from '../src/db/transaction.js'

test('releases the connection when the work fails', async () => {
  const client = { query: vi.fn(), release: vi.fn() }
  vi.spyOn(pool, 'connect').mockResolvedValue(client as never)
  await expect(transaction(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK')
  expect(client.release).toHaveBeenCalledOnce()
})

test('commits and releases the connection when the work succeeds', async () => {
  const client = { query: vi.fn(), release: vi.fn() }
  vi.spyOn(pool, 'connect').mockResolvedValue(client as never)
  await expect(transaction(async () => 'done')).resolves.toBe('done')
  expect(client.query).toHaveBeenLastCalledWith('COMMIT')
  expect(client.release).toHaveBeenCalledOnce()
})
