import { Connection, PublicKey, type GetProgramAccountsFilter } from "@solana/web3.js"
import { config } from "../config.js"
import { fetchJson, fetchText, ResponseTooLargeError, type FetchJsonOptions } from "../lib/http.js"
import { logger } from "../lib/logger.js"
import { RateLimiter } from "../lib/rate-limiter.js"
import { DEFAULT_MIN_HOLDING_USD, type HolderCounts, type HolderProvider } from "./provider.js"

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb")

// SPL token account layout: mint (0..32), owner (32..64), amount u64 LE (64..72).
// Token-2022 accounts share this base layout, followed by extensions.
// We request only owner + amount, so in the returned slice owner is bytes 0..32 and amount is 32..40.
const OWNER_OFFSET = 32
const SLICE_LENGTH = 40
const SLICE_AMOUNT_OFFSET = 32
const LEGACY_ACCOUNT_SIZE = 165

// SPL mint layout (same base for Token-2022): mint authority (0..36), supply (36..44), decimals u8 (44).
const MINT_DECIMALS_OFFSET = 44

// getProgramAccountsV2 (Helius) page size; Helius suggests 1,000-5,000 and allows up to 10,000.
const V2_PAGE_LIMIT = 5000
// Safety stop for the paginated path (5000 x 2000 = 10M token accounts); beyond this the count is null.
const V2_MAX_PAGES = 2000
const V2_PAGE_ATTEMPTS = 3
const JSON_RPC_METHOD_NOT_FOUND = -32601

/** A token account with base64 encoding: data is [base64, "base64"]. */
type RawKeyedAccount = { pubkey: string; account: { data: [string, string] } }

type ProgramAccountsV2Page = { accounts: RawKeyedAccount[]; paginationKey: string | null }

type JsonRpcResponse<T> = { result?: T; error?: { code: number; message: string } }

/** An error reported by the RPC server in a JSON-RPC response (the HTTP request itself succeeded). */
class RpcError extends Error {
    constructor(
        method: string,
        public readonly code: number,
        message: string,
    ) {
        super(`RPC ${method} error ${code}: ${message}`)
    }
}

/** Raw (smallest-unit) balance per owner, keyed by the owner's 32 bytes. */
type Balances = Map<string, bigint>

/** Adds one sliced token account (owner + amount) to the per-owner balances; empty accounts are skipped. */
const addAccount = (balances: Balances, base64Data: string): void => {
    const data = Buffer.from(base64Data, "base64")
    if (data.length < SLICE_LENGTH) return
    const amount = data.readBigUInt64LE(SLICE_AMOUNT_OFFSET)
    if (amount === 0n) return
    const owner = data.subarray(0, SLICE_AMOUNT_OFFSET).toString("base64")
    balances.set(owner, (balances.get(owner) ?? 0n) + amount)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * A fetch for web3.js's Connection that goes through our HTTP helper, so RPC calls get the
 * shared rate limiter, our timeout/retry policy and (optionally) the response size cap.
 */
const makeFetch =
    (opts: FetchJsonOptions): typeof globalThis.fetch =>
    async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        const body = await fetchText(url, { ...opts, init })
        return new Response(body, { headers: { "content-type": "application/json" } })
    }

/**
 * Counts holders with standard Solana JSON-RPC, so any RPC provider works:
 *   1. getAccountInfo(mint), via @solana/web3.js, to find the mint's token program (SPL Token or Token-2022) and decimals.
 *   2. getProgramAccounts on that program, filtered to the mint, sliced to just owner + amount.
 *      This one is sent directly, not through web3.js: see fetchAllAtOnce.
 * Holders = distinct owners with a non-zero balance. Balances are summed per owner (a wallet can hold
 * several token accounts for one mint), then valued at the given price to count holders above the USD threshold.
 *
 * getProgramAccounts can't be paginated, so very widely held tokens produce huge responses, and some RPCs
 * (Helius) refuse them outright. If the response exceeds HOLDER_MAX_RESPONSE_MB or the RPC refuses it, we
 * fall back to Helius's paginated getProgramAccountsV2. On RPCs without it, the count is null (unknown), not partial.
 */
export class RpcHolderProvider implements HolderProvider {
    readonly name = "rpc"
    private readonly limiter = new RateLimiter(config.holders.rpc.ratePerMinute)

    /** For light calls: default timeout and retries. */
    private readonly connection = this.createConnection({})

    getHolderCount = async (
        mint: string,
        priceUsd: number | null,
        minUsd: number = DEFAULT_MIN_HOLDING_USD,
    ): Promise<HolderCounts | null> => {
        const mintKey = new PublicKey(mint)
        const mintInfo = await this.getMintInfo(mintKey)
        if (!mintInfo) return null
        const { program, decimals } = mintInfo

        // Legacy token accounts are always 165 bytes. Token-2022 accounts can be larger (extensions), so no size filter there.
        const filters: GetProgramAccountsFilter[] = [{ memcmp: { offset: 0, bytes: mintKey.toBase58() } }]
        if (program.equals(TOKEN_PROGRAM)) filters.push({ dataSize: LEGACY_ACCOUNT_SIZE })

        const balances = await this.getBalances(mint, program, filters)
        if (!balances) return null

        let aboveUsd: number | null = null
        if (priceUsd !== null && Number.isFinite(priceUsd)) {
            const usdPerRawUnit = priceUsd / 10 ** decimals
            aboveUsd = 0
            for (const amount of balances.values()) if (Number(amount) * usdPerRawUnit > minUsd) aboveUsd++
        }

        return { total: balances.size, trueCount: aboveUsd }
    }

    /** The mint's token program and decimals, or null if it isn't an SPL mint. */
    private getMintInfo = async (mint: PublicKey): Promise<{ program: PublicKey; decimals: number } | null> => {
        const info = await this.connection.getAccountInfo(mint, {
            dataSlice: { offset: MINT_DECIMALS_OFFSET, length: 1 },
        })
        if (!info) return null
        const { owner, data } = info
        if (!owner.equals(TOKEN_PROGRAM) && !owner.equals(TOKEN_2022_PROGRAM)) return null
        const decimals = data[0]
        return decimals === undefined ? null : { program: owner, decimals }
    }

    /** Per-owner balances for the mint: one getProgramAccounts call, or paginated V2 if that's too big or refused. */
    private getBalances = async (
        mint: string,
        program: PublicKey,
        filters: GetProgramAccountsFilter[],
    ): Promise<Balances | null> => {
        try {
            return await this.fetchAllAtOnce(program, filters)
        } catch (err) {
            if (!(err instanceof ResponseTooLargeError) && !(err instanceof RpcError)) throw err
            logger.debug(
                `RPC: getProgramAccounts for ${mint} failed (${err.message}); paginating with getProgramAccountsV2`,
            )
        }

        try {
            return await this.fetchPaginated(mint, program, filters)
        } catch (err) {
            if (err instanceof RpcError && err.code === JSON_RPC_METHOD_NOT_FOUND) {
                logger.debug(`RPC: no getProgramAccountsV2 on this RPC; skipping holder count for ${mint}`)
                return null
            }
            throw err
        }
    }

    /**
     * getProgramAccounts sliced to owner + amount, sent through our HTTP helper and parsed with plain JSON.parse.
     * Not via web3.js: before parsing, it copies the response into an array with one entry per character,
     * so V8 aborts the whole process (not a catchable error) on responses over ~130M characters, which
     * widely held tokens exceed. Its big-integer handling isn't needed here: balances are inside the base64 data.
     * Slow and heavy, so a size cap and one retry at most, so a single huge token can't eat the cron job's time budget.
     */
    private fetchAllAtOnce = async (program: PublicKey, filters: GetProgramAccountsFilter[]): Promise<Balances> => {
        const accounts = await this.rpc<RawKeyedAccount[]>(
            "getProgramAccounts",
            [program.toBase58(), this.sliceConfig(filters)],
            { maxBytes: config.holders.rpc.maxResponseMb * 1024 * 1024, timeoutMs: 60_000, retries: 1 },
        )
        const balances: Balances = new Map()
        for (const { account } of accounts) addAccount(balances, account.data[0])
        return balances
    }

    /**
     * Helius's getProgramAccountsV2, one page at a time, summing balances as pages arrive so memory stays flat.
     * Pages aren't one consistent snapshot and nothing promises they don't overlap, so accounts already
     * seen are skipped. A short page doesn't mean the end: only a null paginationKey does.
     */
    private fetchPaginated = async (
        mint: string,
        program: PublicKey,
        filters: GetProgramAccountsFilter[],
    ): Promise<Balances | null> => {
        const balances: Balances = new Map()
        const seen = new Set<string>()
        let paginationKey: string | null = null

        for (let page = 0; page < V2_MAX_PAGES; page++) {
            const pageConfig = {
                ...this.sliceConfig(filters),
                limit: V2_PAGE_LIMIT,
                ...(paginationKey ? { paginationKey } : {}),
            }
            const res: ProgramAccountsV2Page = await this.rpcWithRetry<ProgramAccountsV2Page>("getProgramAccountsV2", [
                program.toBase58(),
                pageConfig,
            ])
            for (const { pubkey, account } of res.accounts) {
                if (seen.has(pubkey)) continue
                seen.add(pubkey)
                addAccount(balances, account.data[0])
            }
            paginationKey = res.paginationKey
            if (!paginationKey) {
                logger.debug(`RPC: paginated ${mint} in ${page + 1} pages (${seen.size} token accounts)`)
                return balances
            }
        }

        logger.warn(`RPC: ${mint} has over ${V2_MAX_PAGES * V2_PAGE_LIMIT} token accounts; skipping holder count`)
        return null
    }

    /** Request config shared by both methods: base64, only owner + amount, filtered to the mint. */
    private sliceConfig = (filters: GetProgramAccountsFilter[]) => ({
        encoding: "base64",
        commitment: "confirmed",
        dataSlice: { offset: OWNER_OFFSET, length: SLICE_LENGTH },
        filters,
    })

    /**
     * A page call that also retries JSON-RPC errors such as "overloaded, please try again", which arrive
     * in an HTTP 200 response and so aren't retried by the HTTP helper. One bad page would lose the whole count.
     */
    private rpcWithRetry = async <T>(method: string, params: unknown[]): Promise<T> => {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.rpc<T>(method, params, { timeoutMs: 30_000 })
            } catch (err) {
                const fatal = !(err instanceof RpcError) || err.code === JSON_RPC_METHOD_NOT_FOUND
                if (fatal || attempt >= V2_PAGE_ATTEMPTS) throw err
                const backoff = 1000 * 2 ** attempt
                logger.warn(`${err.message}; retrying page in ${backoff}ms (attempt ${attempt}/${V2_PAGE_ATTEMPTS})`)
                await sleep(backoff)
            }
        }
    }

    /** One JSON-RPC call through the HTTP helper, with the shared rate limiter. */
    private rpc = async <T>(method: string, params: unknown[], opts: FetchJsonOptions): Promise<T> => {
        const res = await fetchJson<JsonRpcResponse<T>>(config.holders.rpc.url, {
            ...opts,
            limiter: this.limiter,
            init: {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            },
        })
        if (res.error) throw new RpcError(method, res.error.code, res.error.message)
        if (res.result === undefined) throw new Error(`RPC ${method} returned no result`)
        return res.result
    }

    private createConnection(opts: FetchJsonOptions): Connection {
        return new Connection(config.holders.rpc.url, {
            commitment: "confirmed",
            fetch: makeFetch({ ...opts, limiter: this.limiter }),
            // Our fetch already retries 429s with backoff; don't stack web3.js's own retries on top.
            disableRetryOnRateLimit: true,
        })
    }
}
