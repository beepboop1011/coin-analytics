import { config } from "../config.js"
import { RpcHolderProvider } from "./rpc.js"
import { NoopHolderProvider, type HolderProvider } from "./provider.js"

export { DEFAULT_MIN_HOLDING_USD, type HolderCounts, type HolderProvider } from "./provider.js"

export const createHolderProvider = (): HolderProvider => {
    switch (config.holders.provider) {
        case "rpc":
            return new RpcHolderProvider()
        case "none":
            return new NoopHolderProvider()
    }
}
