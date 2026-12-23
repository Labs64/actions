import pg from 'pg'

const pool = new pg.Pool()

export const db = {
  async query(sql: string, params: unknown[] = []): Promise<unknown[]> {
    return (await pool.query(sql, params)).rows
  },
}
