import { config } from "../config.js"
import { fetchJson } from "../lib/http.js"
import { RateLimiter } from "../lib/rate-limiter.js"
import type { HolderProvider } from "./provider.js"

interface TokenOverviewResponse {
    success: boolean
    data?: { holder?: number }
}

/** Birdeye returns holder count in a single call per token — cheapest option. */
export class BirdeyeHolderProvider implements HolderProvider {
    readonly name = "birdeye"
    private readonly limiter = new RateLimiter(config.holders.birdeye.ratePerMinute)

    getHolderCount = async (mint: string): Promise<number | null> => {
        const { baseUrl, apiKey } = config.holders.birdeye
        const res = await fetchJson<TokenOverviewResponse>(
            `${baseUrl}/defi/token_overview?address=${encodeURIComponent(mint)}`,
            {
                limiter: this.limiter,
                init: { headers: { "X-API-KEY": apiKey, "x-chain": "solana" } },
            },
        )
        const holders = res.data?.holder
        return res.success && typeof holders === "number" ? holders : null
    }
}
