import type { NextFunction, Request, Response } from 'express'

export interface RateLimitOptions {
  requests: number
  windowMs: number
}

export function rateLimit({ requests, windowMs }: RateLimitOptions) {
  const windows = new Map<string, { startedAt: number; count: number }>()

  return (req: Request, res: Response, next: NextFunction): void => {
    const client = req.ip ?? 'unknown'
    const now = Date.now()
    const current = windows.get(client)
    if (current === undefined || now - current.startedAt >= windowMs) {
      windows.set(client, { startedAt: now, count: 1 })
      next()
      return
    }
    current.count++
    if (current.count <= requests) {
      next()
      return
    }
    res.set('Retry-After', String(Math.ceil((current.startedAt + windowMs - now) / 1000)))
    res.status(429).json({ error: 'Too many requests' })
  }
}
