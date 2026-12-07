export interface HolderProvider {
    readonly name: string
    /** Returns the number of wallets holding a non-zero balance, or null if unknown. */
    getHolderCount: (mint: string) => Promise<number | null>
}

export class NoopHolderProvider implements HolderProvider {
    readonly name = "none"
    getHolderCount = async (): Promise<number | null> => null
}
