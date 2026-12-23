import type { Request, Response } from 'express'

export function search(req: Request, res: Response): void {
  res.json({ query: req.query.q, results: [] })
}
