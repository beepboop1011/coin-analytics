export const DEFAULT_MIN_HOLDING_USD = 5

export interface HolderCounts {
    /** Wallets holding a non-zero balance. */
    total: number
    /** Wallets whose whole balance is worth more than the USD threshold; null when the price is unknown. */
    trueCount: number | null
}

export interface HolderProvider {
    readonly name: string
    /**
     * Counts the token's holders, and how many hold more than `minUsd` worth at `priceUsd`.
     * Returns null if the count is unknown.
     */
    getHolderCount: (mint: string, priceUsd: number | null, minUsd?: number) => Promise<HolderCounts | null>
}

export class NoopHolderProvider implements HolderProvider {
    readonly name = "none"
    getHolderCount = async (): Promise<HolderCounts | null> => null
}
