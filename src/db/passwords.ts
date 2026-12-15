import bcrypt from "bcryptjs"
import { getPool } from "./client.js"

/**
 * Login passwords live in the `passwords` table. Only the bcrypt hash is stored — never the plaintext.
 * Set `active = false` to revoke a password without deleting it.
 */
export interface PasswordMatch {
    id: string
    label: string | null
}

const BCRYPT_COST = 12

/** Checks a candidate against every active password hash; returns the matching entry, if any. */
export const findMatchingPassword = async (candidate: string): Promise<PasswordMatch | null> => {
    const { rows } = await getPool().query<{ id: number; hash: string; label: string | null }>(
        `SELECT id, hash, label FROM passwords WHERE active`,
    )

    for (const row of rows) {
        if (await bcrypt.compare(candidate, row.hash)) {
            return { id: String(row.id), label: row.label }
        }
    }
    return null
}

export const addPassword = async (password: string, label: string | null): Promise<string> => {
    const hash = await bcrypt.hash(password, BCRYPT_COST)
    const { rows } = await getPool().query<{ id: number }>(
        `INSERT INTO passwords (hash, label) VALUES ($1, $2) RETURNING id`,
        [hash, label],
    )
    return String(rows[0]!.id)
}
