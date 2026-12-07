import { config } from "../config.js"
import { logger } from "../lib/logger.js"
import type { DexScreenerClient } from "./client.js"

export interface Candidates {
    addresses: string[]
    /** Total active boost amount per token, from the boosts endpoints. */
    boosts: Map<string, number>
}

/**
 * DexScreener has no public "top N tokens by X" endpoint, so we build a candidate
 * universe from every discovery feed it exposes (boosts, profiles, takeovers, search)
 * plus tokens we've tracked recently, then rank them ourselves after fetching pair data.
 */
export const discoverCandidates = async (
    client: DexScreenerClient,
    previouslyTracked: string[],
): Promise<Candidates> => {
    const addresses = new Set<string>(previouslyTracked)
    const boosts = new Map<string, number>()

    const settle = async <T>(label: string, p: Promise<T[]>): Promise<T[]> => {
        try {
            return await p
        } catch (err) {
            logger.warn(`Discovery source "${label}" failed: ${(err as Error).message}`)
            return []
        }
    }

    const [topBoosts, latestBoosts, profiles, takeovers, ...searches] = await Promise.all([
        settle("top boosts", client.getTopBoosts()),
        settle("latest boosts", client.getLatestBoosts()),
        settle("latest profiles", client.getLatestProfiles()),
        settle("community takeovers", client.getCommunityTakeovers()),
        ...config.dexscreener.searchQueries.map((q) => settle(`search "${q}"`, client.search(q))),
    ])

    for (const b of [...topBoosts, ...latestBoosts]) {
        addresses.add(b.tokenAddress)
        const amount = b.totalAmount ?? b.amount ?? 0
        boosts.set(b.tokenAddress, Math.max(boosts.get(b.tokenAddress) ?? 0, amount))
    }
    for (const p of [...profiles, ...takeovers]) addresses.add(p.tokenAddress)
    for (const pairs of searches) {
        for (const pair of pairs) addresses.add(pair.baseToken.address)
    }

    for (const mint of config.collector.excludedMints) addresses.delete(mint)

    logger.info(
        `Discovered ${addresses.size} candidate tokens ` +
            `(boosts=${topBoosts.length + latestBoosts.length}, profiles=${profiles.length}, ` +
            `takeovers=${takeovers.length}, searchPairs=${searches.reduce((n, s) => n + s.length, 0)}, ` +
            `previouslyTracked=${previouslyTracked.length})`,
    )

    return { addresses: [...addresses], boosts }
}
