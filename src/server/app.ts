import express, { type Express } from "express"
import { createSessionMiddleware } from "./session.js"
import { createAuthRouter } from "./routes/auth.js"
import { createRunsRouter } from "./routes/runs.js"
import { errorHandler, notFound } from "./middleware/errors.js"

export const createApp = (): Express => {
    const app = express()

    // Render (and most PaaS) terminate TLS at a proxy; trust it so secure cookies and req.ip work.
    app.set("trust proxy", 1)
    app.disable("x-powered-by")

    app.use(express.json({ limit: "10kb" }))
    app.use(createSessionMiddleware())

    app.use("/auth", createAuthRouter())
    app.use("/runs", createRunsRouter())

    app.use(notFound)
    app.use(errorHandler)
    return app
}
