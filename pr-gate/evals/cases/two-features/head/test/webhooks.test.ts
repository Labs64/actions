import { expect, test, vi } from 'vitest'
import { deliver, sign } from '../src/webhooks/deliver.js'

test('sends the signed event', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
  const event = { type: 'order.created', orderId: 'o1' } as const
  await expect(deliver({ url: 'https://shop.test/hook', secret: 's' }, event)).resolves.toBe(true)
  const headers = fetch.mock.calls[0]![1]!.headers as Record<string, string>
  expect(headers['x-signature']).toBe(sign(JSON.stringify(event), 's'))
})
