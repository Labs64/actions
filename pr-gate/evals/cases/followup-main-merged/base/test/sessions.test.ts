import { expect, test } from 'vitest'
import { createSession, findSession } from '../src/sessions/store.js'

test('finds a session until it expires', () => {
  const id = createSession('u1', 1000, 0)
  expect(findSession(id, 999)?.userId).toBe('u1')
  expect(findSession(id, 1000)).toBeUndefined()
})
