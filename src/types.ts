// ---------- DexScreener API shapes ----------

export interface DexToken {
    address: string
    name: string
    symbol: string
}

export interface TxnCounts {
    buys: number
    sells: number
}

export type Window = "m5" | "h1" | "h6" | "h24"

export interface DexPair {
    chainId: string
    dexId: string
    url: string
    pairAddress: string
    labels?: string[]
    baseToken: DexToken
    quoteToken: DexToken
    priceNative?: string
    priceUsd?: string
    txns?: Partial<Record<Window, TxnCounts>>
    volume?: Partial<Record<Window, number>>
    priceChange?: Partial<Record<Window, number>>
    liquidity?: { usd?: number; base?: number; quote?: number }
    fdv?: number
    marketCap?: number
    pairCreatedAt?: number
    info?: {
        imageUrl?: string
        websites?: { url: string; label?: string }[]
        socials?: { url: string; type: string }[]
    }
    boosts?: { active?: number }
}

/** Shape shared by token-profiles, token-boosts and community-takeovers endpoints. */
export interface DexTokenListing {
    chainId: string
    tokenAddress: string
    url?: string
    icon?: string
    description?: string
    links?: { type?: string; label?: string; url: string }[]
    amount?: number
    totalAmount?: number
}

// ---------- Domain shapes ----------

export interface TokenInfo {
    address: string
    symbol: string
    name: string
    imageUrl: string | null
    websites: { url: string; label?: string }[]
    socials: { url: string; type: string }[]
}

/** Aggregated market view of a single token across all its pairs. */
export interface TokenMarketData {
    token: TokenInfo
    primaryPair: DexPair // highest-liquidity pair where the token is the base
    pairCount: number
    totalLiquidityUsd: number
    totalVolume24h: number
    totalTxns24h: number
    boostAmount: number
}

export interface TokenSnapshot {
    capturedAt: Date
    rank: number
    tokenAddress: string
    pairAddress: string
    dexId: string
    quoteSymbol: string
    pairCount: number
    priceUsd: number | null
    priceNative: number | null
    marketCap: number | null
    fdv: number | null
    liquidityUsd: number | null
    totalLiquidityUsd: number
    volumeM5: number | null
    volumeH1: number | null
    volumeH6: number | null
    volumeH24: number | null
    totalVolumeH24: number
    priceChangeM5: number | null
    priceChangeH1: number | null
    priceChangeH6: number | null
    priceChangeH24: number | null
    buysM5: number | null
    sellsM5: number | null
    buysH1: number | null
    sellsH1: number | null
    buysH6: number | null
    sellsH6: number | null
    buysH24: number | null
    sellsH24: number | null
    holderCount: number | null
    /** Holders whose balance is worth more than the USD threshold (default $5) at this snapshot's price. */
    trueHolderCount: number | null
    boostAmount: number
    pairCreatedAt: Date | null
}
