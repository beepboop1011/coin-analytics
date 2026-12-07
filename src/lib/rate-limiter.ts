/**
 * Simple spacing rate limiter: guarantees at least `60_000 / perMinute` ms between
 * call starts. Callers queue up in FIFO order.
 */
export class RateLimiter {
    private readonly intervalMs: number
    private next = 0

    constructor(perMinute: number) {
        this.intervalMs = Math.ceil(60_000 / perMinute)
    }

    acquire = async (): Promise<void> => {
        const now = Date.now()
        const slot = Math.max(now, this.next)
        this.next = slot + this.intervalMs
        const wait = slot - now
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    }
}
