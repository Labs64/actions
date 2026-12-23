import { expect, test, vi } from 'vitest'
import { db } from '../src/db.js'
import { findByVatId, listByCountry } from '../src/suppliers/repository.js'

const HOSTILE = "x' OR '1'='1"

test('suppliers: values never become part of the SQL text', async () => {
  const query = vi.spyOn(db, 'query').mockResolvedValue([])
  await findByVatId(HOSTILE)
  await listByCountry(HOSTILE)
  for (const [sql, params] of query.mock.calls) {
    expect(sql).not.toContain(HOSTILE)
    expect(params).toEqual([HOSTILE])
  }
})
