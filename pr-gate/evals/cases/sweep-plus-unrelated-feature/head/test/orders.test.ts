import { expect, test, vi } from 'vitest'
import { db } from '../src/db.js'
import { findByReference, listForCustomer } from '../src/orders/repository.js'

const HOSTILE = "x' OR '1'='1"

test('orders: values never become part of the SQL text', async () => {
  const query = vi.spyOn(db, 'query').mockResolvedValue([])
  await findByReference(HOSTILE)
  await listForCustomer(HOSTILE)
  for (const [sql, params] of query.mock.calls) {
    expect(sql).not.toContain(HOSTILE)
    expect(params).toEqual([HOSTILE])
  }
})
