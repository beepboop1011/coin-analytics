import type { ErrorRequestHandler, RequestHandler } from "express"
import { logger } from "../../lib/logger.js"

export const notFound: RequestHandler = (_req, res) => {
    res.status(404).json({ error: "Not found" })
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
    // Body-parser errors (malformed JSON, payload too large) carry a 4xx status.
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500
    if (status === 500) logger.error(`Unhandled error on ${req.method} ${req.path}`, err)
    res.status(status).json({ error: status === 500 ? "Internal server error" : err.message })
}
