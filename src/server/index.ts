import { config, SESSION_SECRET_PLACEHOLDER } from "../config.js"
import { migrate } from "../db/migrate.js"
import { closePool } from "../db/client.js"
import { connectMongo, closeMongo } from "../mongo/client.js"
import { logger } from "../lib/logger.js"
import { createApp } from "./app.js"

const main = async (): Promise<void> => {
    if (config.server.isProduction && config.server.sessionSecret === SESSION_SECRET_PLACEHOLDER) {
        throw new Error("SESSION_SECRET must be set in production")
    }

    await migrate() // idempotent; ensures tables exist even before the first cron run
    const mongo = await connectMongo()
    const app = createApp({ mongo })

    const server = app.listen(config.server.port, () => {
        logger.info(`Server listening on port ${config.server.port}`)
    })

    const shutdown = (signal: string): void => {
        logger.info(`Received ${signal}, shutting down`)
        server.close(async () => {
            await Promise.allSettled([closeMongo(), closePool()])
            process.exit(0)
        })
        // Don't hang forever on lingering keep-alive connections.
        setTimeout(() => process.exit(1), 10_000).unref()
    }
    process.on("SIGTERM", () => shutdown("SIGTERM"))
    process.on("SIGINT", () => shutdown("SIGINT"))
}

main().catch(async (err) => {
    logger.error("Server failed to start", err)
    await Promise.allSettled([closeMongo(), closePool()])
    process.exit(1)
})
