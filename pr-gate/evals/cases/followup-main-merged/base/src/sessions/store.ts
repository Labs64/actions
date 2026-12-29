import { randomBytes } from 'node:crypto'

export interface Session {
  userId: string
  expiresAt: number
}

const sessions = new Map<string, Session>()

export function createSession(userId: string, ttlMs: number, now = Date.now()): string {
  const id = randomBytes(32).toString('hex')
  sessions.set(id, { userId, expiresAt: now + ttlMs })
  return id
}

export function findSession(id: string, now = Date.now()): Session | undefined {
  const session = sessions.get(id)
  if (session === undefined) return undefined
  if (session.expiresAt <= now) {
    sessions.delete(id)
    return undefined
  }
  return session
}
