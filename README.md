# shitcoin-analytics

Two processes sharing one codebase:

1. **Collection job** (`src/jobs/collect.ts`) — one-shot script, run on a schedule (Render Cron Job).
   Snapshots the top ~100 Solana tokens from DexScreener (price, market cap, FDV, liquidity, volume,
   txns, price change, holder count, boosts) into PostgreSQL + TimescaleDB, records the run in
   `collection_runs`, then exits (code 0 on success, 1 on failure).
2. **API server** (`src/server/`) — Express app with password login (passwords in MongoDB) and an
   endpoint showing the latest collection run.

## Setup

```bash
npm install
cp .env.example .env              # fill in DATABASE_URL, MONGODB_URI, SESSION_SECRET, holder API key
npm run add-password -- --label "my laptop"   # prompts for a password, stores a bcrypt hash in Mongo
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

Passwords live in the `passwords` collection as `{ hash, label, active, createdAt }` — `hash` is bcrypt,
never plaintext. Set `active: false` to revoke one. Sessions are stored in Mongo (`sessions`) and expire
after `SESSION_TTL_HOURS`.

## Deploying on Render

`render.yaml` is a Blueprint defining both services: a cron job (`*/15 * * * *`) and a web service.
Render prompts for the secrets (`DATABASE_URL`, `MONGODB_URI`, API keys) on first sync and generates
`SESSION_SECRET` automatically. Both run migrations on start, so there's no separate migrate step.

## Layout

```
src/
  jobs/collect.ts          cron entry point: one run, recorded in collection_runs, then exit
  collector.ts             one cycle: discover -> fetch pairs -> rank -> holders -> save
  server/                  Express app: index (entry), app, session, routes/, middleware/
  mongo/                   Mongo client + password store (bcrypt)
  scripts/add-password.ts   CLI to add a login password
  config.ts                all env/config (connection strings stubbed here and in .env)
  types.ts                 API + domain types
  dexscreener/             API client, candidate discovery, aggregation + ranking
  holders/                 holder-count providers (birdeye | helius | none)
  db/                      pg pool, schema/migrations, repository
  lib/                     http w/ retry, rate limiter, concurrency, logger
```

## Notes

- DexScreener has no "top N" endpoint. Candidates come from boosts, profiles, community
  takeovers, several search queries, and every token tracked in the last 24h, then they are
  ranked locally by `RANK_BY`.
- DexScreener doesn't expose holder counts, so these come from Birdeye (1 call/token) or
  Helius (pages through token accounts, capped by `HELIUS_MAX_PAGES`).

## Example queries

```sql
-- Recent runs
SELECT id, status, started_at, saved, duration_ms, error FROM collection_runs ORDER BY started_at DESC LIMIT 20;

-- Hourly holder growth for one token (TimescaleDB)
SELECT time_bucket('1 hour', captured_at) AS hour, last(holder_count, captured_at)
FROM token_snapshots WHERE token_address = '<mint>' GROUP BY hour ORDER BY hour;
```
