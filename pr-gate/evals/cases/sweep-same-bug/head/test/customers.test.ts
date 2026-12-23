import { expect, test, vi } from 'vitest'
import { db } from '../src/db.js'
import { findByEmail, remove } from '../src/customers/repository.js'

const HOSTILE = "x' OR '1'='1"

test('customers: values never become part of the SQL text', async () => {
  const query = vi.spyOn(db, 'query').mockResolvedValue([])
  await findByEmail(HOSTILE)
  await remove(HOSTILE)
  for (const [sql, params] of query.mock.calls) {
    expect(sql).not.toContain(HOSTILE)
    expect(params).toEqual([HOSTILE])
  }
})
