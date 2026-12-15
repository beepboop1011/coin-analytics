import { config } from "./config.js"
import { DexScreenerClient } from "./dexscreener/client.js"
import { discoverCandidates } from "./dexscreener/discovery.js"
import { aggregateByToken, rankTokens } from "./dexscreener/aggregate.js"
import type { HolderCounts, HolderProvider } from "./holders/index.js"
import { repository, type RunStats } from "./db/repository.js"
import { mapWithConcurrency } from "./lib/concurrency.js"
import { logger } from "./lib/logger.js"
import type { TokenMarketData, TokenSnapshot } from "./types.js"

export interface CollectorDeps {
    dex: DexScreenerClient
    holders: HolderProvider
}

/** One full collection cycle: discover → fetch pairs → rank → enrich with holders → persist. */
export const runCollection = async ({ dex, holders }: CollectorDeps): Promise<RunStats> => {
    const started = Date.now()
    const capturedAt = new Date()
    const { topN, rankBy, minLiquidityUsd, excludedMints } = config.collector

    const previouslyTracked = await repository.getRecentlyTrackedAddresses()
    const candidates = await discoverCandidates(dex, previouslyTracked)

    const pairs = await dex.getPairsForTokens(candidates.addresses)
    const aggregated = aggregateByToken(pairs, candidates.boosts, excludedMints)
    const top = rankTokens(aggregated, rankBy, minLiquidityUsd, topN)
    logger.info(`Fetched ${pairs.length} pairs for ${aggregated.length} tokens; keeping top ${top.length} by ${rankBy}`)

    const holderCounts = await mapWithConcurrency(top, config.holders.concurrency, async (t) => {
        try {
            return await holders.getHolderCount(t.token.address, num(t.primaryPair.priceUsd))
        } catch (err) {
            logger.warn(`Holder count failed for ${t.token.symbol} (${t.token.address}): ${(err as Error).message}`)
            return null
        }
    })

    const snapshots = top.map((t, i) => toSnapshot(t, i + 1, holderCounts[i] ?? null, capturedAt))
    await repository.saveSnapshots(
        top.map((t) => t.token),
        snapshots,
        capturedAt,
    )

    return {
        capturedAt,
        candidates: candidates.addresses.length,
        tokensWithPairs: aggregated.length,
        saved: snapshots.length,
        holderCountsFetched: holderCounts.filter((h) => h !== null).length,
        durationMs: Date.now() - started,
    }
}

const toSnapshot = (
    t: TokenMarketData,
    rank: number,
    holders: HolderCounts | null,
    capturedAt: Date,
): TokenSnapshot => {
    const p = t.primaryPair
    return {
        capturedAt,
        rank,
        tokenAddress: t.token.address,
        pairAddress: p.pairAddress,
        dexId: p.dexId,
        quoteSymbol: p.quoteToken.symbol,
        pairCount: t.pairCount,
        priceUsd: num(p.priceUsd),
        priceNative: num(p.priceNative),
        marketCap: p.marketCap ?? null,
        fdv: p.fdv ?? null,
        liquidityUsd: p.liquidity?.usd ?? null,
        totalLiquidityUsd: t.totalLiquidityUsd,
        volumeM5: p.volume?.m5 ?? null,
        volumeH1: p.volume?.h1 ?? null,
        volumeH6: p.volume?.h6 ?? null,
        volumeH24: p.volume?.h24 ?? null,
        totalVolumeH24: t.totalVolume24h,
        priceChangeM5: p.priceChange?.m5 ?? null,
        priceChangeH1: p.priceChange?.h1 ?? null,
        priceChangeH6: p.priceChange?.h6 ?? null,
        priceChangeH24: p.priceChange?.h24 ?? null,
        buysM5: p.txns?.m5?.buys ?? null,
        sellsM5: p.txns?.m5?.sells ?? null,
        buysH1: p.txns?.h1?.buys ?? null,
        sellsH1: p.txns?.h1?.sells ?? null,
        buysH6: p.txns?.h6?.buys ?? null,
        sellsH6: p.txns?.h6?.sells ?? null,
        buysH24: p.txns?.h24?.buys ?? null,
        sellsH24: p.txns?.h24?.sells ?? null,
        holderCount: holders?.total ?? null,
        trueHolderCount: holders?.trueCount ?? null,
        boostAmount: t.boostAmount,
        pairCreatedAt: p.pairCreatedAt ? new Date(p.pairCreatedAt) : null,
    }
}

const num = (v: string | undefined): number | null => {
    if (v === undefined) return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
}
