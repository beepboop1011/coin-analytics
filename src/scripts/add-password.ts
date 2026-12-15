/**
 * Adds a login password to the Postgres `passwords` table (stored as a bcrypt hash).
 *   npm run add-password -- --label "my laptop"
 * You'll be prompted for the password so it doesn't end up in shell history.
 */
import { createInterface } from "node:readline/promises"
import { closePool } from "../db/client.js"
import { migrate } from "../db/migrate.js"
import { addPassword } from "../db/passwords.js"

const MIN_LENGTH = 12

const readLabel = (): string | null => {
    const i = process.argv.indexOf("--label")
    return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

const main = async (): Promise<void> => {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const password = (await rl.question("New password: ")).trim()
    rl.close()

    if (password.length < MIN_LENGTH) throw new Error(`Password must be at least ${MIN_LENGTH} characters`)

    await migrate() // idempotent; makes sure the passwords table exists
    const id = await addPassword(password, readLabel())
    console.log(`Added password ${id}`)
}

main()
    .catch((err) => {
        console.error((err as Error).message)
        process.exitCode = 1
    })
    .finally(closePool)
