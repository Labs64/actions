import { createHmac } from 'node:crypto'

export interface Webhook {
  url: string
  secret: string
}

export interface WebhookEvent {
  type: 'order.created' | 'order.shipped'
  orderId: string
}

export function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

export async function deliver(webhook: Webhook, event: WebhookEvent): Promise<boolean> {
  const body = JSON.stringify(event)
  const res = await fetch(webhook.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': sign(body, webhook.secret) },
    body,
  })
  return res.ok
}
