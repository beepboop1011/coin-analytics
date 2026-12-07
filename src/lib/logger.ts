type Level = "debug" | "info" | "warn" | "error"
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const threshold = order[(process.env.LOG_LEVEL as Level) ?? "info"] ?? order.info

const log = (level: Level, msg: string, meta?: unknown): void => {
    if (order[level] < threshold) return
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`
    const out = level === "error" || level === "warn" ? console.error : console.log
    meta === undefined ? out(line) : out(line, meta)
}

export const logger = {
    debug: (m: string, meta?: unknown) => log("debug", m, meta),
    info: (m: string, meta?: unknown) => log("info", m, meta),
    warn: (m: string, meta?: unknown) => log("warn", m, meta),
    error: (m: string, meta?: unknown) => log("error", m, meta),
}
