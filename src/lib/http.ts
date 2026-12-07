import { logger } from "./logger.js"
import type { RateLimiter } from "./rate-limiter.js"

export class HttpError extends Error {
    constructor(
        public readonly status: number,
        public readonly url: string,
        body: string,
    ) {
        super(`HTTP ${status} for ${url}: ${body.slice(0, 200)}`)
    }
}

export interface FetchJsonOptions {
    limiter?: RateLimiter
    init?: RequestInit
    retries?: number
    timeoutMs?: number
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504])

export const fetchJson = async <T>(url: string, opts: FetchJsonOptions = {}): Promise<T> => {
    const { limiter, init, retries = 3, timeoutMs = 15_000 } = opts

    for (let attempt = 0; ; attempt++) {
        await limiter?.acquire()
        try {
            const res = await fetch(url, {
                ...init,
                headers: { accept: "application/json", ...(init?.headers ?? {}) },
                signal: AbortSignal.timeout(timeoutMs),
            })
            if (!res.ok) {
                const body = await res.text().catch(() => "")
                throw new HttpError(res.status, url, body)
            }
            return (await res.json()) as T
        } catch (err) {
            const retryable = !(err instanceof HttpError) || RETRYABLE.has(err.status) // network errors/timeouts are retryable
            if (!retryable || attempt >= retries) throw err
            const backoff = Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 250
            logger.warn(
                `Request failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${Math.round(backoff)}ms: ${(err as Error).message}`,
            )
            await new Promise((r) => setTimeout(r, backoff))
        }
    }
}
