# Search service

`GET /search?q=<text>` returns matching products.

## Rate limit

Each client address may send a limited number of requests per minute. Further requests get
`429 Too Many Requests` until the minute is over.

| Variable | Default | Meaning |
|----------|---------|---------|
| `RATE_LIMIT` | `60` | Requests per client and minute. |

The `Retry-After` header of a rejected request says how many seconds to wait.
