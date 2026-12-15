# shitcoin-analytics

Two processes sharing one codebase:

1. **Collection job** (`src/jobs/collect.ts`) — one-shot script, run on a schedule (Render Cron Job).
   Snapshots the top ~100 Solana tokens from DexScreener (price, market cap, FDV, liquidity, volume,
   txns, price change, holder count, boosts) into PostgreSQL + TimescaleDB, records the run in
   `collection_runs`, then exits (code 0 on success, 1 on failure).
2. **API server** (`src/server/`) — Express app with password login (passwords and sessions in Postgres) and an
   endpoint showing the latest collection run.

## Setup

```bash
npm install
cp .env.example .env              # fill in DATABASE_URL, SESSION_SECRET, SOLANA_RPC_URL
npm run add-password -- --label "my laptop"   # prompts for a password, stores a bcrypt hash in Postgres
npm run collect:dev               # run one collection
npm run dev                       # start the API server (watch mode)
```

Production: `npm run build`, then `npm run collect` (job) / `npm start` (server).

## API

| Method | Path           | Auth    | Description                                                                                                  |
| ------ | -------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| POST   | `/auth/login`  | —       | Body `{"password": "..."}`. Sets an HttpOnly `sid` session cookie. Rate limited on failures.                 |
| GET    | `/runs/latest` | session | `{ latestRun, lastSuccessfulRun, tokens }` — `tokens` are the ranked snapshots from the last successful run. |

```bash
curl -c jar -H 'content-type: application/json' -d '{"password":"..."}' localhost:3000/auth/login
curl -b jar localhost:3000/runs/latest
```

Passwords live in the `passwords` table (`id, hash, label, active, created_at`) — `hash` is bcrypt,
never plaintext. Revoke one with `UPDATE passwords SET active = false WHERE id = ...`. Sessions are stored
in the `sessions` table and expire after `SESSION_TTL_HOURS` (expired rows are pruned every 15 minutes).

## Deploying on Render

`render.yaml` is a Blueprint defining both services: a cron job (`*/15 * * * *`) and a web service.
Render prompts for the secrets (`DATABASE_URL`, `SOLANA_RPC_URL`) on first sync and generates
`SESSION_SECRET` automatically. Both run migrations on start, so there's no separate migrate step.

## Layout

```
src/
  jobs/collect.ts          cron entry point: one run, recorded in collection_runs, then exit
  collector.ts             one cycle: discover -> fetch pairs -> rank -> holders -> save
  server/                  Express app: index (entry), app, session, routes/, middleware/
  scripts/add-password.ts   CLI to add a login password
  config.ts                all env/config (connection strings stubbed here and in .env)
  types.ts                 API + domain types
  dexscreener/             API client, candidate discovery, aggregation + ranking
  holders/                 holder-count providers (rpc | none)
  db/                      pg pool, schema/migrations, repository, password store (bcrypt)
  lib/                     http w/ retry, rate limiter, concurrency, logger
```

## Notes

- DexScreener has no "top N" endpoint. Candidates come from boosts, profiles, community
  takeovers, several search queries, and every token tracked in the last 24h, then they are
  ranked locally by `RANK_BY`.
- DexScreener doesn't expose holder counts, so they're counted with standard Solana RPC
  (`SOLANA_RPC_URL`): `getAccountInfo` on the mint to find its token program (SPL Token or
  Token-2022), then `getProgramAccounts` filtered to the mint, keeping only owner + amount.
  Holders = distinct owners with a non-zero balance (`holder_count`); `true_holder_count` counts
  owners whose total balance is worth more than $5 at the snapshot's price (null if the price is unknown). The RPC must allow `getProgramAccounts` on the
  token programs (the public mainnet-beta endpoint doesn't). `getProgramAccounts` can't paginate, so
  if a token's response exceeds `HOLDER_MAX_RESPONSE_MB` or the RPC refuses it, the count is paged with
  Helius's `getProgramAccountsV2` (5,000 accounts per page). On RPCs without it, those tokens get a null
  holder count instead of a partial one. Paging is bound by `SOLANA_RPC_RATE_PER_MINUTE`: a token with
  ~2M token accounts takes about 400 calls.

## Example queries

```sql
-- Recent runs
SELECT id, status, started_at, saved, duration_ms, error FROM collection_runs ORDER BY started_at DESC LIMIT 20;

-- Hourly holder growth for one token (TimescaleDB)
SELECT time_bucket('1 hour', captured_at) AS hour, last(holder_count, captured_at)
FROM token_snapshots WHERE token_address = '<mint>' GROUP BY hour ORDER BY hour;
```
