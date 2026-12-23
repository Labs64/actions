export interface Session {
  userId: string
}

const sessions = new Map<string, Session>()

export function saveSession(id: string, session: Session): void {
  sessions.set(id, session)
}

export function findSession(id: string): Session | undefined {
  return sessions.get(id)
}
