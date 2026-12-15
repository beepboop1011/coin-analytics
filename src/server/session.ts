import type { Request, RequestHandler } from "express"
import session from "express-session"
import connectPgSimple from "connect-pg-simple"
import { config } from "../config.js"
import { getPool } from "../db/client.js"

declare module "express-session" {
    interface SessionData {
        authenticated: boolean
        passwordId: string
        passwordLabel: string | null
        authenticatedAt: string
    }
}

const PgStore = connectPgSimple(session)

/**
 * Sessions are stored in Postgres (`sessions` table, created by migrate) so they survive
 * restarts/deploys and work across multiple instances. Expired rows are pruned periodically.
 */
export const createSessionMiddleware = (): RequestHandler => {
    const ttlSeconds = config.server.sessionTtlHours * 60 * 60
    return session({
        name: "sid",
        secret: config.server.sessionSecret,
        resave: false,
        saveUninitialized: false, // no cookie/DB row until someone actually logs in
        store: new PgStore({
            pool: getPool(),
            tableName: "sessions",
            createTableIfMissing: false,
            ttl: ttlSeconds,
        }),
        cookie: {
            httpOnly: true,
            secure: config.server.isProduction, // HTTPS-only in production
            sameSite: "lax",
            maxAge: ttlSeconds * 1000,
        },
    })
}

/** New session ID on login, to prevent session fixation. */
export const regenerateSession = (req: Request): Promise<void> =>
    new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())))

export const saveSession = (req: Request): Promise<void> =>
    new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())))
