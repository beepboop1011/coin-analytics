import { fileURLToPath } from "node:url"
import { getPool, closePool } from "./client.js"
import { MIGRATIONS } from "./schema.js"
import { logger } from "../lib/logger.js"

/** Idempotent — every statement uses IF NOT EXISTS, so it's safe to run on each start. */
export const migrate = async (): Promise<void> => {
    const pool = getPool()
    for (const sql of MIGRATIONS) await pool.query(sql)
    logger.info("Database schema is up to date")
}

// Allow `npm run migrate` to run this file directly.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    migrate()
        .catch((err) => {
            logger.error("Migration failed", err)
            process.exitCode = 1
        })
        .finally(closePool)
}
