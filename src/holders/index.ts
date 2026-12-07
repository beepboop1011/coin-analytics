import { config } from "../config.js"
import { BirdeyeHolderProvider } from "./birdeye.js"
import { HeliusHolderProvider } from "./helius.js"
import { NoopHolderProvider, type HolderProvider } from "./provider.js"

export type { HolderProvider } from "./provider.js"

export const createHolderProvider = (): HolderProvider => {
    switch (config.holders.provider) {
        case "birdeye":
            return new BirdeyeHolderProvider()
        case "helius":
            return new HeliusHolderProvider()
        case "none":
            return new NoopHolderProvider()
    }
}
