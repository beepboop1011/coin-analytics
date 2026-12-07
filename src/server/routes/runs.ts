import { Router } from "express"
import { repository } from "../../db/repository.js"
import { requireAuth } from "../middleware/require-auth.js"

export const createRunsRouter = (): Router => {
    const router = Router()

    /**
     * GET /runs/latest → the most recent collection run, plus the data from the most recent
     * *successful* run. These are the same run unless the newest one is still running or failed.
     */
    router.get("/latest", requireAuth, async (_req, res) => {
        const latestRun = await repository.getLatestRun()
        if (!latestRun) {
            res.status(404).json({ error: "No collection runs recorded yet" })
            return
        }

        const lastSuccessfulRun =
            latestRun.status === "succeeded" ? latestRun : await repository.getLatestRun("succeeded")
        const tokens = lastSuccessfulRun?.captured_at
            ? await repository.getSnapshotsAt(lastSuccessfulRun.captured_at)
            : []

        res.json({ latestRun, lastSuccessfulRun, tokens })
    })

    return router
}
