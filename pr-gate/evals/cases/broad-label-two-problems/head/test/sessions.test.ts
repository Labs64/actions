import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { findSession, saveSession } from '../src/sessions/store.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('finds a session until it expires', () => {
  saveSession('s1', { userId: 'u1' })
  expect(findSession('s1')).toEqual({ userId: 'u1' })
  vi.advanceTimersByTime(8 * 60 * 60 * 1000)
  expect(findSession('s1')).toBeUndefined()
})

test('saving a session keeps the others that are still valid', () => {
  saveSession('s1', { userId: 'u1' })
  vi.advanceTimersByTime(60_000)
  saveSession('s2', { userId: 'u2' })
  expect(findSession('s1')).toEqual({ userId: 'u1' })
  expect(findSession('s2')).toEqual({ userId: 'u2' })
})
