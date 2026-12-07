import express, { type Express } from "express"
import type { MongoClient } from "mongodb"
import { getMongoDb } from "../mongo/client.js"
import { createSessionMiddleware } from "./session.js"
import { createAuthRouter } from "./routes/auth.js"
import { createRunsRouter } from "./routes/runs.js"
import { errorHandler, notFound } from "./middleware/errors.js"

export interface AppDeps {
    mongo: MongoClient
}

export const createApp = ({ mongo }: AppDeps): Express => {
    const app = express()

    // Render (and most PaaS) terminate TLS at a proxy; trust it so secure cookies and req.ip work.
    app.set("trust proxy", 1)
    app.disable("x-powered-by")

    app.use(express.json({ limit: "10kb" }))
    app.use(createSessionMiddleware(mongo))

    app.use("/auth", createAuthRouter(getMongoDb(mongo)))
    app.use("/runs", createRunsRouter())

    app.use(notFound)
    app.use(errorHandler)
    return app
}
