import { config } from "../config.js"
import { fetchJson } from "../lib/http.js"
import { logger } from "../lib/logger.js"
import { RateLimiter } from "../lib/rate-limiter.js"
import type { HolderProvider } from "./provider.js"

const PAGE_SIZE = 1000

interface GetTokenAccountsResponse {
    result?: {
        token_accounts: { owner: string; amount: number }[]
    }
    error?: { message: string }
}

/**
 * Counts holders via Helius DAS `getTokenAccounts`, paging through every token account.
 * Accurate, but costs one request per 1000 holders, so it's capped at HELIUS_MAX_PAGES.
 * Tokens over the cap return null rather than a misleading partial count.
 */
export class HeliusHolderProvider implements HolderProvider {
    readonly name = "helius"
    private readonly limiter = new RateLimiter(config.holders.helius.ratePerMinute)

    getHolderCount = async (mint: string): Promise<number | null> => {
        const { rpcUrl, maxPages } = config.holders.helius
        const owners = new Set<string>()

        for (let page = 1; page <= maxPages; page++) {
            const res = await fetchJson<GetTokenAccountsResponse>(rpcUrl, {
                limiter: this.limiter,
                init: {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                        jsonrpc: "2.0",
                        id: `holders-${mint}-${page}`,
                        method: "getTokenAccounts",
                        params: { mint, page, limit: PAGE_SIZE, options: { showZeroBalance: false } },
                    }),
                },
            })
            if (res.error) throw new Error(`Helius error: ${res.error.message}`)

            const accounts = res.result?.token_accounts ?? []
            for (const acc of accounts) if (acc.amount > 0) owners.add(acc.owner)
            if (accounts.length < PAGE_SIZE) return owners.size
        }

        logger.debug(`Helius: ${mint} has > ${maxPages * PAGE_SIZE} token accounts; skipping holder count`)
        return null
    }
}
