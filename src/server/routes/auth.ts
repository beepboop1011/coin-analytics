import { Router } from "express"
import { rateLimit } from "express-rate-limit"
import type { Db } from "mongodb"
import { config } from "../../config.js"
import { logger } from "../../lib/logger.js"
import { findMatchingPassword } from "../../mongo/passwords.js"
import { regenerateSession, saveSession } from "../session.js"

const MAX_PASSWORD_LENGTH = 256 // bcrypt only uses 72 bytes anyway; reject absurd inputs early

export const createAuthRouter = (db: Db): Router => {
    const router = Router()

    // Brute-force protection: only failed attempts count toward the limit.
    const loginLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: config.server.loginAttemptsPer15Min,
        skipSuccessfulRequests: true,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: "Too many login attempts, try again later" },
    })

    /** POST /auth/login  { "password": "..." } → sets an authenticated session cookie. */
    router.post("/login", loginLimiter, async (req, res) => {
        const password: unknown = req.body?.password
        if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
            res.status(400).json({ error: "Body must be JSON with a non-empty string `password`" })
            return
        }

        const match = await findMatchingPassword(db, password)
        if (!match) {
            logger.warn(`Failed login attempt from ${req.ip}`)
            res.status(401).json({ error: "Invalid password" })
            return
        }

        await regenerateSession(req)
        req.session.authenticated = true
        req.session.passwordId = match.id
        req.session.passwordLabel = match.label
        req.session.authenticatedAt = new Date().toISOString()
        await saveSession(req)

        logger.info(`Login succeeded (password ${match.label ?? match.id}) from ${req.ip}`)
        res.json({ authenticated: true, expiresAt: req.session.cookie.expires })
    })

    return router
}
