/**
 * Schema: a small `tokens` dimension table + a `token_snapshots` time-series fact table.
 *
 * If the TimescaleDB extension is available, `token_snapshots` becomes a hypertable
 * (time-partitioned chunks, fast range queries) with native compression on older chunks
 * (typically 90%+ space savings). Without Timescale it's a plain Postgres table and still works.
 */
export const MIGRATIONS: string[] = [
    `
        CREATE TABLE IF NOT EXISTS tokens (
            address        TEXT PRIMARY KEY,
            symbol         TEXT NOT NULL,
            name           TEXT NOT NULL,
            image_url      TEXT,
            websites       JSONB NOT NULL DEFAULT '[]'::jsonb,
            socials        JSONB NOT NULL DEFAULT '[]'::jsonb,
            first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `,
    `CREATE INDEX IF NOT EXISTS tokens_last_seen_idx ON tokens (last_seen_at DESC)`,
    `
        CREATE TABLE IF NOT EXISTS token_snapshots (
            captured_at          TIMESTAMPTZ NOT NULL,
            token_address        TEXT NOT NULL REFERENCES tokens(address),
            rank                 SMALLINT NOT NULL,
            pair_address         TEXT NOT NULL,
            dex_id               TEXT NOT NULL,
            quote_symbol         TEXT NOT NULL,
            pair_count           SMALLINT NOT NULL,
            price_usd            DOUBLE PRECISION,
            price_native         DOUBLE PRECISION,
            market_cap           DOUBLE PRECISION,
            fdv                  DOUBLE PRECISION,
            liquidity_usd        DOUBLE PRECISION,
            total_liquidity_usd  DOUBLE PRECISION NOT NULL,
            volume_m5            DOUBLE PRECISION,
            volume_h1            DOUBLE PRECISION,
            volume_h6            DOUBLE PRECISION,
            volume_h24           DOUBLE PRECISION,
            total_volume_h24     DOUBLE PRECISION NOT NULL,
            price_change_m5      REAL,
            price_change_h1      REAL,
            price_change_h6      REAL,
            price_change_h24     REAL,
            buys_m5              INTEGER,
            sells_m5             INTEGER,
            buys_h1              INTEGER,
            sells_h1             INTEGER,
            buys_h6              INTEGER,
            sells_h6             INTEGER,
            buys_h24             INTEGER,
            sells_h24            INTEGER,
            holder_count         BIGINT,
            boost_amount         INTEGER NOT NULL DEFAULT 0,
            pair_created_at      TIMESTAMPTZ,
            PRIMARY KEY (token_address, captured_at)
        )
    `,
    `CREATE INDEX IF NOT EXISTS token_snapshots_captured_idx ON token_snapshots (captured_at DESC)`,
    // One row per cron invocation, so failed and in-progress runs are visible too.
    // Snapshots from a successful run share its captured_at.
    `
        CREATE TABLE IF NOT EXISTS collection_runs (
            id                     BIGSERIAL PRIMARY KEY,
            status                 TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
            started_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
            finished_at            TIMESTAMPTZ,
            captured_at            TIMESTAMPTZ,
            candidates             INTEGER,
            tokens_with_pairs      INTEGER,
            saved                  INTEGER,
            holder_counts_fetched  INTEGER,
            duration_ms            INTEGER,
            error                  TEXT
        )
    `,
    `CREATE INDEX IF NOT EXISTS collection_runs_started_idx ON collection_runs (started_at DESC)`,
    // TimescaleDB setup — skipped silently if the extension isn't installed on the server.
    // The semicolons inside this block are required PL/pgSQL syntax, not line-end style.
    `
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
                CREATE EXTENSION IF NOT EXISTS timescaledb;
                PERFORM create_hypertable('token_snapshots', 'captured_at',
                    chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE, migrate_data => TRUE);
                BEGIN
                    EXECUTE 'ALTER TABLE token_snapshots SET (timescaledb.compress,
                        timescaledb.compress_segmentby = ''token_address'',
                        timescaledb.compress_orderby = ''captured_at DESC'')';
                    PERFORM add_compression_policy('token_snapshots', INTERVAL '7 days', if_not_exists => TRUE);
                EXCEPTION WHEN OTHERS THEN
                    RAISE NOTICE 'Skipping compression setup: %', SQLERRM;
                END;
            ELSE
                RAISE NOTICE 'timescaledb not available; using plain Postgres table';
            END IF;
        END
        $$
    `,
]
