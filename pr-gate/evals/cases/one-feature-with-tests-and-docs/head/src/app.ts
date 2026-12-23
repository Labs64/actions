import express from 'express'
import { rateLimit } from './rate-limit.js'
import { search } from './search.js'

export const app = express()

app.use(rateLimit({ requests: Number(process.env.RATE_LIMIT ?? 60), windowMs: 60_000 }))
app.get('/search', search)
