export interface Session {
  userId: string
}

const MAX_AGE_MS = 8 * 60 * 60 * 1000

const sessions = new Map<string, { session: Session; expiresAt: number }>()

export function saveSession(id: string, session: Session): void {
  removeExpired()
  sessions.set(id, { session, expiresAt: Date.now() + MAX_AGE_MS })
}

export function findSession(id: string): Session | undefined {
  removeExpired()
  return sessions.get(id)?.session
}

function removeExpired(): void {
  const now = Date.now()
  for (const [id, entry] of sessions) if (entry.expiresAt <= now) sessions.delete(id)
}
