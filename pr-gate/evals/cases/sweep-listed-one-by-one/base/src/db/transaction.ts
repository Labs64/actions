import { pool } from './pool.js'

export async function transaction<T>(work: (sql: (text: string) => Promise<unknown>) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  await client.query('BEGIN')
  const result = await work((text) => client.query(text))
  await client.query('COMMIT')
  client.release()
  return result
}
