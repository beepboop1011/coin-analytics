import pg from "pg"
import { config } from "../config.js"
import { logger } from "../lib/logger.js"

// pg returns BIGINT (int8) as a string by default; our values (ids, holder counts) fit safely in a JS number.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number.parseInt(v, 10))

let pool: pg.Pool | null = null

export const getPool = (): pg.Pool => {
    if (!pool) {
        pool = new pg.Pool({
            connectionString: config.db.connectionString,
            max: config.db.poolMax,
            ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
        })
        pool.on("error", (err) => logger.error("Idle Postgres client error", err))
    }
    return pool
}

export const withTransaction = async <T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> => {
    const client = await getPool().connect()
    try {
        await client.query("BEGIN")
        const result = await fn(client)
        await client.query("COMMIT")
        return result
    } catch (err) {
        await client.query("ROLLBACK").catch(() => {})
        throw err
    } finally {
        client.release()
    }
}

export const closePool = async (): Promise<void> => {
    if (pool) {
        await pool.end()
        pool = null
    }
}
