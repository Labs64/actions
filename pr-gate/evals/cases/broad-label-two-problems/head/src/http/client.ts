const ATTEMPTS = 3
const RETRYABLE = new Set([429, 502, 503, 504])

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

export async function getJson(url: string, baseDelayMs = 200): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url)
    if (res.ok) return res.json()
    if (attempt === ATTEMPTS || !RETRYABLE.has(res.status)) {
      throw new Error(`GET ${url} failed with ${res.status}`)
    }
    await wait(baseDelayMs * 2 ** (attempt - 1))
  }
}
