import { expect, test, vi } from 'vitest'
import { getJson } from '../src/http/client.js'

const reply = (status: number) => new Response('{"ok":true}', { status })

test('retries when the server is overloaded', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200))
  await expect(getJson('https://api.test/x', 1)).resolves.toEqual({ ok: true })
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('does not retry a missing resource', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply(404))
  await expect(getJson('https://api.test/x', 1)).rejects.toThrow('404')
})
