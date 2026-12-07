import { config } from "../config.js"
import { fetchJson } from "../lib/http.js"
import { RateLimiter } from "../lib/rate-limiter.js"
import { chunk } from "../lib/concurrency.js"
import type { DexPair, DexTokenListing } from "../types.js"

const MAX_TOKENS_PER_REQUEST = 30

/** Thin typed wrapper over the public DexScreener API (https://docs.dexscreener.com/api/reference). */
export class DexScreenerClient {
    private readonly base = config.dexscreener.baseUrl
    private readonly chain = config.dexscreener.chainId
    // Two limiters to match DexScreener's two rate-limit tiers.
    private readonly slow = new RateLimiter(config.dexscreener.slowRatePerMinute)
    private readonly fast = new RateLimiter(config.dexscreener.fastRatePerMinute)

    getTopBoosts = async (): Promise<DexTokenListing[]> => {
        return this.listing("/token-boosts/top/v1")
    }

    getLatestBoosts = async (): Promise<DexTokenListing[]> => {
        return this.listing("/token-boosts/latest/v1")
    }

    getLatestProfiles = async (): Promise<DexTokenListing[]> => {
        return this.listing("/token-profiles/latest/v1")
    }

    getCommunityTakeovers = async (): Promise<DexTokenListing[]> => {
        return this.listing("/community-takeovers/latest/v1")
    }

    search = async (query: string): Promise<DexPair[]> => {
        const url = `${this.base}/latest/dex/search?q=${encodeURIComponent(query)}`
        const res = await fetchJson<{ pairs: DexPair[] | null }>(url, { limiter: this.fast })
        return (res.pairs ?? []).filter((p) => p.chainId === this.chain)
    }

    /** Fetches every pair for the given token mints (batched 30 per request). */
    getPairsForTokens = async (addresses: string[]): Promise<DexPair[]> => {
        const batches = chunk(addresses, MAX_TOKENS_PER_REQUEST)
        const results = await Promise.all(
            batches.map((batch) =>
                fetchJson<DexPair[] | null>(`${this.base}/tokens/v1/${this.chain}/${batch.join(",")}`, {
                    limiter: this.fast,
                }),
            ),
        )
        return results.flatMap((r) => r ?? [])
    }

    private listing = async (path: string): Promise<DexTokenListing[]> => {
        const res = await fetchJson<DexTokenListing[] | DexTokenListing | null>(`${this.base}${path}`, {
            limiter: this.slow,
        })
        const arr = Array.isArray(res) ? res : res ? [res] : []
        return arr.filter((t) => t.chainId === this.chain)
    }
}
