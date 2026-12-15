import "dotenv/config"

export type RankMetric = "volume24h" | "marketCap" | "liquidity" | "txns24h"
export type HolderProviderName = "rpc" | "none"

const getStrEnv = (name: string, fallback: string): string => {
    const v = process.env[name]
    return v === undefined || v === "" ? fallback : v
}

const getIntEnv = (name: string, fallback: number): number => {
    const v = process.env[name]
    if (v === undefined || v === "") return fallback
    const n = Number.parseInt(v, 10)
    if (Number.isNaN(n)) throw new Error(`Env var ${name} must be an integer, got "${v}"`)
    return n
}

const getArrEnv = (name: string, fallback: string[]): string[] => {
    const v = process.env[name]
    if (v === undefined || v === "") return fallback
    return v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
}

const oneOf = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const v = getStrEnv(name, fallback)
    if (!(allowed as readonly string[]).includes(v)) {
        throw new Error(`Env var ${name} must be one of ${allowed.join(", ")}, got "${v}"`)
    }
    return v as T
}

export const WSOL_MINT = "So11111111111111111111111111111111111111112"
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"

export const SESSION_SECRET_PLACEHOLDER = "CHANGE_ME_SESSION_SECRET"
const isProduction = process.env.NODE_ENV === "production"

export const config = {
    db: {
        // TODO: fill in real connection string via .env
        connectionString: getStrEnv("DATABASE_URL", "postgres://USER:PASSWORD@HOST:5432/DBNAME"),
        poolMax: getIntEnv("DATABASE_POOL_MAX", 10),
        ssl: getStrEnv("DATABASE_SSL", "false") === "true",
    },
    dexscreener: {
        baseUrl: "https://api.dexscreener.com",
        chainId: "solana",
        searchQueries: getArrEnv("DEXSCREENER_SEARCH_QUERIES", [
            "SOL",
            "USDC",
            "pump",
            "raydium",
            "meteora",
            "bonk",
            "meme",
            "ai",
            "cat",
            "dog",
        ]),
        // Documented limits: 60 req/min for profile/boost endpoints, 300 req/min for pair/token/search.
        slowRatePerMinute: 55,
        fastRatePerMinute: 280,
    },
    collector: {
        topN: getIntEnv("TOP_N", 100),
        rankBy: oneOf<RankMetric>("RANK_BY", ["volume24h", "marketCap", "liquidity", "txns24h"], "volume24h"),
        minLiquidityUsd: getIntEnv("MIN_LIQUIDITY_USD", 10_000),
        excludedMints: new Set(getArrEnv("EXCLUDED_MINTS", [WSOL_MINT, USDC_MINT, USDT_MINT])),
        // Tokens tracked in the last N hours are re-checked each run so the universe grows over time.
        recentTokenLookbackHours: 24,
        recentTokenLimit: 500,
    },
    holders: {
        provider: oneOf<HolderProviderName>("HOLDER_PROVIDER", ["rpc", "none"], "rpc"),
        // getProgramAccounts is heavy; keep parallelism low.
        concurrency: getIntEnv("HOLDER_CONCURRENCY", 2),
        rpc: {
            // TODO: fill in a real Solana RPC URL via .env (must allow getProgramAccounts on the token programs)
            url: getStrEnv("SOLANA_RPC_URL", "https://YOUR_SOLANA_RPC_HOST/?api-key=YOUR_API_KEY"),
            ratePerMinute: getIntEnv("SOLANA_RPC_RATE_PER_MINUTE", 120),
            // Largest single getProgramAccounts response; bigger tokens are paged with Helius's getProgramAccountsV2
            // instead (null on RPCs without it). Keep under ~500: V8 can't hold a larger response string.
            maxResponseMb: getIntEnv("HOLDER_MAX_RESPONSE_MB", 64),
        },
    },
    server: {
        isProduction,
        port: getIntEnv("PORT", 3000),
        // TODO: set a long random value via .env (e.g. `openssl rand -hex 32`)
        sessionSecret: getStrEnv("SESSION_SECRET", SESSION_SECRET_PLACEHOLDER),
        sessionTtlHours: getIntEnv("SESSION_TTL_HOURS", 24),
        loginAttemptsPer15Min: getIntEnv("LOGIN_ATTEMPTS_PER_15_MIN", 10),
    },
} as const

export type Config = typeof config
