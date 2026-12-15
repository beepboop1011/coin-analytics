/**
 * Schema: a small `tokens` dimension table + a `token_snapshots` time-series fact table,
 * plus `collection_runs`, and `passwords` / `sessions` for the API server's login.
 *
 * If the TimescaleDB extension is available, `token_snapshots` becomes a hypertable
 * (time-partitioned chunks, fast range queries) with native compression on older chunks
 * (typically 90%+ space savings). Without Timescale it's a plain Postgres table and still works.
 */
export const MIGRATIONS: string[] = [
    // Default the database's time zone to UTC, so other tools (psql, GUIs) also show timestamps in UTC.
    // Applies to new sessions. Hosted DBs may not allow it; the app sets UTC per connection anyway.
    `
        DO $$
        BEGIN
            EXECUTE format('ALTER DATABASE %I SET timezone TO ''UTC''', current_database());
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'Skipping database time zone default: %', SQLERRM;
        END
        $$
    `,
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
            true_holder_count    BIGINT,
            boost_amount         INTEGER NOT NULL DEFAULT 0,
            pair_created_at      TIMESTAMPTZ,
            PRIMARY KEY (token_address, captured_at)
        )
    `,
    `CREATE INDEX IF NOT EXISTS token_snapshots_captured_idx ON token_snapshots (captured_at DESC)`,
    // true_holder_count was added after the table was first created, and briefly named holder_count_above_usd.
    // Rename the old column if a database has it, then add the column to databases that have neither.
    `
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_name = 'token_snapshots' AND column_name = 'holder_count_above_usd')
               AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_name = 'token_snapshots' AND column_name = 'true_holder_count') THEN
                ALTER TABLE token_snapshots RENAME COLUMN holder_count_above_usd TO true_holder_count;
            END IF;
        END
        $$
    `,
    `ALTER TABLE token_snapshots ADD COLUMN IF NOT EXISTS true_holder_count BIGINT`,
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
    // Login passwords (bcrypt hashes only). Set active = false to revoke one.
    `
        CREATE TABLE IF NOT EXISTS passwords (
            id          BIGSERIAL PRIMARY KEY,
            hash        TEXT NOT NULL,
            label       TEXT,
            active      BOOLEAN NOT NULL DEFAULT true,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `,
    // express-session store (connect-pg-simple). Column names are fixed by that library.
    `
        CREATE TABLE IF NOT EXISTS sessions (
            sid     VARCHAR PRIMARY KEY,
            sess    JSON NOT NULL,
            expire  TIMESTAMPTZ NOT NULL
        )
    `,
    `CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions (expire)`,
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
