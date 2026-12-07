import "dotenv/config"

export type RankMetric = "volume24h" | "marketCap" | "liquidity" | "txns24h"
export type HolderProviderName = "birdeye" | "helius" | "none"

const str = (name: string, fallback: string): string => {
    const v = process.env[name]
    return v === undefined || v === "" ? fallback : v
}

const int = (name: string, fallback: number): number => {
    const v = process.env[name]
    if (v === undefined || v === "") return fallback
    const n = Number.parseInt(v, 10)
    if (Number.isNaN(n)) throw new Error(`Env var ${name} must be an integer, got "${v}"`)
    return n
}

const list = (name: string, fallback: string[]): string[] => {
    const v = process.env[name]
    if (v === undefined || v === "") return fallback
    return v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
}

const oneOf = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const v = str(name, fallback)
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
        connectionString: str("DATABASE_URL", "postgres://USER:PASSWORD@HOST:5432/DBNAME"),
        poolMax: int("DATABASE_POOL_MAX", 10),
        ssl: str("DATABASE_SSL", "false") === "true",
    },
    dexscreener: {
        baseUrl: "https://api.dexscreener.com",
        chainId: "solana",
        searchQueries: list("DEXSCREENER_SEARCH_QUERIES", [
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
        topN: int("TOP_N", 100),
        rankBy: oneOf<RankMetric>("RANK_BY", ["volume24h", "marketCap", "liquidity", "txns24h"], "volume24h"),
        minLiquidityUsd: int("MIN_LIQUIDITY_USD", 10_000),
        excludedMints: new Set(list("EXCLUDED_MINTS", [WSOL_MINT, USDC_MINT, USDT_MINT])),
        // Tokens tracked in the last N hours are re-checked each run so the universe grows over time.
        recentTokenLookbackHours: 24,
        recentTokenLimit: 500,
    },
    holders: {
        provider: oneOf<HolderProviderName>("HOLDER_PROVIDER", ["birdeye", "helius", "none"], "birdeye"),
        concurrency: int("HOLDER_CONCURRENCY", 4),
        birdeye: {
            // TODO: fill in real API key via .env
            apiKey: str("BIRDEYE_API_KEY", "YOUR_BIRDEYE_API_KEY"),
            baseUrl: "https://public-api.birdeye.so",
            ratePerMinute: 50,
        },
        helius: {
            // TODO: fill in real RPC URL via .env
            rpcUrl: str("HELIUS_RPC_URL", "https://mainnet.helius-rpc.com/?api-key=YOUR_HELIUS_API_KEY"),
            maxPages: int("HELIUS_MAX_PAGES", 20),
            ratePerMinute: 300,
        },
    },
    mongo: {
        // TODO: fill in real connection string via .env
        uri: str("MONGODB_URI", "mongodb+srv://USER:PASSWORD@HOST/?retryWrites=true&w=majority"),
        dbName: str("MONGODB_DB", "shitcoin_analytics"),
        passwordsCollection: str("MONGODB_PASSWORDS_COLLECTION", "passwords"),
        sessionsCollection: str("MONGODB_SESSIONS_COLLECTION", "sessions"),
    },
    server: {
        isProduction,
        port: int("PORT", 3000),
        // TODO: set a long random value via .env (e.g. `openssl rand -hex 32`)
        sessionSecret: str("SESSION_SECRET", SESSION_SECRET_PLACEHOLDER),
        sessionTtlHours: int("SESSION_TTL_HOURS", 24),
        loginAttemptsPer15Min: int("LOGIN_ATTEMPTS_PER_15_MIN", 10),
    },
} as const

export type Config = typeof config
