import express from 'express'
import { search } from './search.js'

export const app = express()

app.get('/search', search)
