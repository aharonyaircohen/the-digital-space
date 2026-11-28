import type { Payload } from 'payload'

export type Pool = Payload['db']['pool']
export type Connection = import('pg').PoolClient

export async function inTransaction<T>(pool: Pool, work: (connection: Connection) => Promise<T>) {
  const connection = await pool.connect()
  try {
    await connection.query('BEGIN')
    const result = await work(connection)
    await connection.query('COMMIT')
    return result
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    connection.release()
  }
}
