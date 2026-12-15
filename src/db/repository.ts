import type pg from "pg"
import { config } from "../config.js"
import { getPool, withTransaction } from "./client.js"
import type { TokenInfo, TokenSnapshot } from "../types.js"

// Postgres caps bind parameters at 65535 per statement.
const MAX_PARAMS = 65_000

/** Builds a single multi-row INSERT — far faster than one round trip per row. */
const bulkInsert = async (
    client: pg.PoolClient,
    table: string,
    columns: string[],
    rows: unknown[][],
    suffix = "",
): Promise<void> => {
    if (rows.length === 0) return
    const rowsPerStatement = Math.max(1, Math.floor(MAX_PARAMS / columns.length))

    for (let start = 0; start < rows.length; start += rowsPerStatement) {
        const slice = rows.slice(start, start + rowsPerStatement)
        const values: unknown[] = []
        const tuples = slice.map((row) => {
            const placeholders = row.map((v) => {
                values.push(v)
                return `$${values.length}`
            })
            return `(${placeholders.join(",")})`
        })
        await client.query(`INSERT INTO ${table} (${columns.join(",")}) VALUES ${tuples.join(",")} ${suffix}`, values)
    }
}

const SNAPSHOT_COLUMNS: [column: string, pick: (s: TokenSnapshot) => unknown][] = [
    ["captured_at", (s) => s.capturedAt],
    ["token_address", (s) => s.tokenAddress],
    ["rank", (s) => s.rank],
    ["pair_address", (s) => s.pairAddress],
    ["dex_id", (s) => s.dexId],
    ["quote_symbol", (s) => s.quoteSymbol],
    ["pair_count", (s) => s.pairCount],
    ["price_usd", (s) => s.priceUsd],
    ["price_native", (s) => s.priceNative],
    ["market_cap", (s) => s.marketCap],
    ["fdv", (s) => s.fdv],
    ["liquidity_usd", (s) => s.liquidityUsd],
    ["total_liquidity_usd", (s) => s.totalLiquidityUsd],
    ["volume_m5", (s) => s.volumeM5],
    ["volume_h1", (s) => s.volumeH1],
    ["volume_h6", (s) => s.volumeH6],
    ["volume_h24", (s) => s.volumeH24],
    ["total_volume_h24", (s) => s.totalVolumeH24],
    ["price_change_m5", (s) => s.priceChangeM5],
    ["price_change_h1", (s) => s.priceChangeH1],
    ["price_change_h6", (s) => s.priceChangeH6],
    ["price_change_h24", (s) => s.priceChangeH24],
    ["buys_m5", (s) => s.buysM5],
    ["sells_m5", (s) => s.sellsM5],
    ["buys_h1", (s) => s.buysH1],
    ["sells_h1", (s) => s.sellsH1],
    ["buys_h6", (s) => s.buysH6],
    ["sells_h6", (s) => s.sellsH6],
    ["buys_h24", (s) => s.buysH24],
    ["sells_h24", (s) => s.sellsH24],
    ["holder_count", (s) => s.holderCount],
    ["true_holder_count", (s) => s.trueHolderCount],
    ["boost_amount", (s) => s.boostAmount],
    ["pair_created_at", (s) => s.pairCreatedAt],
]

export type RunStatus = "running" | "succeeded" | "failed"

export interface CollectionRun {
    id: number
    status: RunStatus
    started_at: Date
    finished_at: Date | null
    captured_at: Date | null
    candidates: number | null
    tokens_with_pairs: number | null
    saved: number | null
    holder_counts_fetched: number | null
    duration_ms: number | null
    error: string | null
}

export interface RunStats {
    capturedAt: Date
    candidates: number
    tokensWithPairs: number
    saved: number
    holderCountsFetched: number
    durationMs: number
}

export const repository = {
    /** Upserts token metadata and snapshots atomically. */
    saveSnapshots: async (tokens: TokenInfo[], snapshots: TokenSnapshot[], capturedAt: Date): Promise<void> => {
        await withTransaction(async (client) => {
            await bulkInsert(
                client,
                "tokens",
                ["address", "symbol", "name", "image_url", "websites", "socials", "first_seen_at", "last_seen_at"],
                tokens.map((t) => [
                    t.address,
                    t.symbol,
                    t.name,
                    t.imageUrl,
                    JSON.stringify(t.websites),
                    JSON.stringify(t.socials),
                    capturedAt,
                    capturedAt,
                ]),
                `ON CONFLICT (address) DO UPDATE SET
                    symbol = EXCLUDED.symbol,
                    name = EXCLUDED.name,
                    image_url = COALESCE(EXCLUDED.image_url, tokens.image_url),
                    websites = EXCLUDED.websites,
                    socials = EXCLUDED.socials,
                    last_seen_at = EXCLUDED.last_seen_at`,
            )

            await bulkInsert(
                client,
                "token_snapshots",
                SNAPSHOT_COLUMNS.map(([c]) => c),
                snapshots.map((s) => SNAPSHOT_COLUMNS.map(([, pick]) => pick(s))),
                "ON CONFLICT (token_address, captured_at) DO NOTHING",
            )
        })
    },

    /** Tokens that made the top list recently — re-checked each run so they don't drop out of discovery. */
    getRecentlyTrackedAddresses: async (): Promise<string[]> => {
        const { recentTokenLookbackHours, recentTokenLimit } = config.collector
        const res = await getPool().query<{ address: string }>(
            `SELECT address FROM tokens
                WHERE last_seen_at > now() - make_interval(hours => $1)
                ORDER BY last_seen_at DESC
                LIMIT $2`,
            [recentTokenLookbackHours, recentTokenLimit],
        )
        return res.rows.map((r) => r.address)
    },

    startRun: async (): Promise<number> => {
        const res = await getPool().query<{ id: number }>(
            `INSERT INTO collection_runs (status) VALUES ('running') RETURNING id`,
        )
        return res.rows[0]!.id
    },

    completeRun: async (id: number, stats: RunStats): Promise<void> => {
        await getPool().query(
            `UPDATE collection_runs SET
                status = 'succeeded',
                finished_at = now(),
                captured_at = $2,
                candidates = $3,
                tokens_with_pairs = $4,
                saved = $5,
                holder_counts_fetched = $6,
                duration_ms = $7
            WHERE id = $1`,
            [
                id,
                stats.capturedAt,
                stats.candidates,
                stats.tokensWithPairs,
                stats.saved,
                stats.holderCountsFetched,
                stats.durationMs,
            ],
        )
    },

    failRun: async (id: number, error: string): Promise<void> => {
        await getPool().query(
            `UPDATE collection_runs SET
                status = 'failed',
                finished_at = now(),
                duration_ms = (EXTRACT(EPOCH FROM now() - started_at) * 1000)::int,
                error = $2
            WHERE id = $1`,
            [id, error],
        )
    },

    /** Most recent run, optionally restricted to a given status. */
    getLatestRun: async (status?: RunStatus): Promise<CollectionRun | null> => {
        const res = await getPool().query<CollectionRun>(
            `SELECT * FROM collection_runs
                WHERE $1::text IS NULL OR status = $1
                ORDER BY started_at DESC, id DESC
                LIMIT 1`,
            [status ?? null],
        )
        return res.rows[0] ?? null
    },

    /** Snapshot rows (with token metadata) captured by a run, in rank order. */
    getSnapshotsAt: async (capturedAt: Date): Promise<Record<string, unknown>[]> => {
        const res = await getPool().query(
            `SELECT t.symbol, t.name, t.image_url, s.*
                FROM token_snapshots s
                JOIN tokens t ON t.address = s.token_address
                WHERE s.captured_at = $1
                ORDER BY s.rank`,
            [capturedAt],
        )
        return res.rows
    },
}
