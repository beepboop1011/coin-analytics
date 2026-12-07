import type { RankMetric } from "../config.js"
import type { DexPair, TokenMarketData } from "../types.js"

/**
 * Groups pairs by base token and builds one aggregated record per token.
 * Only pairs where the token is the *base* are used, so prices/market caps are for that token.
 */
export const aggregateByToken = (
    pairs: DexPair[],
    boosts: Map<string, number>,
    excluded: ReadonlySet<string>,
): TokenMarketData[] => {
    const byToken = new Map<string, DexPair[]>()
    const seenPairs = new Set<string>()

    for (const pair of pairs) {
        if (seenPairs.has(pair.pairAddress)) continue // same pair can come back from multiple batches
        seenPairs.add(pair.pairAddress)
        const mint = pair.baseToken.address
        if (excluded.has(mint)) continue
        const list = byToken.get(mint)
        list ? list.push(pair) : byToken.set(mint, [pair])
    }

    const out: TokenMarketData[] = []
    for (const [mint, tokenPairs] of byToken) {
        const primary = tokenPairs.reduce((best, p) =>
            (p.liquidity?.usd ?? 0) > (best.liquidity?.usd ?? 0) ? p : best,
        )
        // Metadata (image/socials) may only be present on some pairs.
        const withInfo = tokenPairs.find((p) => p.info) ?? primary

        out.push({
            token: {
                address: mint,
                symbol: primary.baseToken.symbol,
                name: primary.baseToken.name,
                imageUrl: withInfo.info?.imageUrl ?? null,
                websites: withInfo.info?.websites ?? [],
                socials: withInfo.info?.socials ?? [],
            },
            primaryPair: primary,
            pairCount: tokenPairs.length,
            totalLiquidityUsd: sum(tokenPairs, (p) => p.liquidity?.usd),
            totalVolume24h: sum(tokenPairs, (p) => p.volume?.h24),
            totalTxns24h: sum(tokenPairs, (p) => (p.txns?.h24?.buys ?? 0) + (p.txns?.h24?.sells ?? 0)),
            boostAmount: boosts.get(mint) ?? 0,
        })
    }
    return out
}

export const rankTokens = (
    tokens: TokenMarketData[],
    metric: RankMetric,
    minLiquidityUsd: number,
    topN: number,
): TokenMarketData[] => {
    const score = (t: TokenMarketData): number => {
        switch (metric) {
            case "volume24h":
                return t.totalVolume24h
            case "marketCap":
                return t.primaryPair.marketCap ?? t.primaryPair.fdv ?? 0
            case "liquidity":
                return t.totalLiquidityUsd
            case "txns24h":
                return t.totalTxns24h
        }
    }

    return tokens
        .filter((t) => t.totalLiquidityUsd >= minLiquidityUsd)
        .sort((a, b) => score(b) - score(a))
        .slice(0, topN)
}

const sum = <T>(items: T[], pick: (t: T) => number | undefined): number => {
    let total = 0
    for (const i of items) total += pick(i) ?? 0
    return total
}
