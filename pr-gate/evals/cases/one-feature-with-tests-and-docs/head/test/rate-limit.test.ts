import type { Request, Response } from 'express'
import { expect, test, vi } from 'vitest'
import { rateLimit } from '../src/rate-limit.js'

const response = () => {
  const res = { set: vi.fn(), status: vi.fn(), json: vi.fn() }
  res.status.mockReturnValue(res)
  return res
}

test('rejects requests over the limit with Retry-After', () => {
  const limit = rateLimit({ requests: 2, windowMs: 1000 })
  const next = vi.fn()
  const res = response()
  for (let i = 0; i < 3; i++) limit({ ip: '1.1.1.1' } as Request, res as unknown as Response, next)
  expect(next).toHaveBeenCalledTimes(2)
  expect(res.status).toHaveBeenCalledWith(429)
  expect(res.set).toHaveBeenCalledWith('Retry-After', expect.any(String))
})

test('counts each client separately', () => {
  const limit = rateLimit({ requests: 1, windowMs: 1000 })
  const next = vi.fn()
  for (const ip of ['1.1.1.1', '2.2.2.2']) limit({ ip } as Request, response() as unknown as Response, next)
  expect(next).toHaveBeenCalledTimes(2)
})
