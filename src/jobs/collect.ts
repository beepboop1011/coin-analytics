/**
 * One-shot collection job, meant to be invoked by a scheduler (Render Cron Job, crontab, etc).
 * Runs a single collection cycle, records it in `collection_runs`, and exits:
 * exit code 0 on success, 1 on failure (so the scheduler marks the run as failed).
 */
import { config } from "../config.js"
import { runCollection } from "../collector.js"
import { DexScreenerClient } from "../dexscreener/client.js"
import { createHolderProvider } from "../holders/index.js"
import { migrate } from "../db/migrate.js"
import { closePool } from "../db/client.js"
import { repository } from "../db/repository.js"
import { logger } from "../lib/logger.js"

// Render cron jobs have a max run time; fail loudly well before a run could hang forever.
const MAX_RUNTIME_MS = 15 * 60 * 1000

const collect = async (): Promise<void> => {
    await migrate()

    const holders = createHolderProvider()
    logger.info(
        `Collection job starting: top ${config.collector.topN} by ${config.collector.rankBy}, holders via ${holders.name}`,
    )

    const runId = await repository.startRun()
    try {
        const stats = await runCollection({ dex: new DexScreenerClient(), holders })
        await repository.completeRun(runId, stats)
        logger.info(
            `Run ${runId} complete: saved ${stats.saved} snapshots (${stats.holderCountsFetched} with holders) ` +
                `from ${stats.candidates} candidates in ${(stats.durationMs / 1000).toFixed(1)}s`,
        )
    } catch (err) {
        await repository
            .failRun(runId, err instanceof Error ? (err.stack ?? err.message) : String(err))
            .catch((e) => logger.error("Could not mark run as failed", e))
        throw err
    }
}

const watchdog = setTimeout(() => {
    logger.error(`Collection job exceeded ${MAX_RUNTIME_MS / 1000}s, aborting`)
    process.exit(1)
}, MAX_RUNTIME_MS)
watchdog.unref()

collect()
    .then(() => {
        process.exitCode = 0
    })
    .catch((err) => {
        logger.error("Collection job failed", err)
        process.exitCode = 1
    })
    .finally(async () => {
        await closePool().catch(() => {})
        // Exit explicitly so a stray handle (keep-alive socket, timer) can't keep the cron job alive.
        process.exit()
    })
