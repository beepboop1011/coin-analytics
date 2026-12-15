import { logger } from "./logger.js"
import type { RateLimiter } from "./rate-limiter.js"

/** Hides API keys in query strings (e.g. RPC URLs) so they don't end up in logs. */
const redactUrl = (url: string): string => url.replace(/([?&](?:api[-_]?key|token|key)=)[^&]*/gi, "$1***")

export class HttpError extends Error {
    constructor(
        public readonly status: number,
        public readonly url: string,
        body: string,
    ) {
        super(`HTTP ${status} for ${redactUrl(url)}: ${body.slice(0, 200)}`)
    }
}

/** Thrown (and never retried) when a response body exceeds `maxBytes`. */
export class ResponseTooLargeError extends Error {
    constructor(
        public readonly url: string,
        public readonly maxBytes: number,
    ) {
        super(`Response from ${redactUrl(url)} exceeded ${maxBytes} bytes`)
    }
}

export interface FetchJsonOptions {
    limiter?: RateLimiter
    init?: RequestInit
    retries?: number
    timeoutMs?: number
    /** Abort and throw ResponseTooLargeError once the body exceeds this many bytes. */
    maxBytes?: number
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504])

export const fetchJson = async <T>(url: string, opts: FetchJsonOptions = {}): Promise<T> =>
    JSON.parse(await fetchText(url, opts)) as T

/**
 * Fetches a response body as text with rate limiting, a timeout, retries with backoff and an optional size cap.
 * A signal in `init` (the caller's own abort) is honoured alongside the timeout and is never retried.
 */
export const fetchText = async (url: string, opts: FetchJsonOptions = {}): Promise<string> => {
    const { limiter, init, retries = 3, timeoutMs = 15_000, maxBytes } = opts
    const callerSignal = init?.signal ?? undefined

    for (let attempt = 0; ; attempt++) {
        await limiter?.acquire()
        try {
            const timeout = AbortSignal.timeout(timeoutMs)
            const res = await fetch(url, {
                ...init,
                headers: { accept: "application/json", ...(init?.headers ?? {}) },
                signal: callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout,
            })
            if (!res.ok) {
                const body = await res.text().catch(() => "")
                throw new HttpError(res.status, url, body)
            }
            if (maxBytes === undefined) return await res.text()
            return await readBodyCapped(res, url, maxBytes)
        } catch (err) {
            if (err instanceof ResponseTooLargeError || callerSignal?.aborted) throw err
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

/** Reads a response body as text, cancelling the stream as soon as it grows past `maxBytes`. */
const readBodyCapped = async (res: Response, url: string, maxBytes: number): Promise<string> => {
    if (!res.body) return ""
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let size = 0
    let text = ""
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBytes) {
            await reader.cancel().catch(() => {})
            throw new ResponseTooLargeError(url, maxBytes)
        }
        text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
}
