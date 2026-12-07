import bcrypt from "bcryptjs"
import type { Db, ObjectId } from "mongodb"
import { config } from "../config.js"

/**
 * A valid login password. Only the bcrypt hash is stored — never the plaintext.
 * Set `active: false` to revoke a password without deleting it.
 */
export interface PasswordDoc {
    _id: ObjectId
    hash: string
    label: string | null
    active: boolean
    createdAt: Date
}

export interface PasswordMatch {
    id: string
    label: string | null
}

const BCRYPT_COST = 12

const collection = (db: Db) => db.collection<PasswordDoc>(config.mongo.passwordsCollection)

/** Checks a candidate against every active password hash; returns the matching entry, if any. */
export const findMatchingPassword = async (db: Db, candidate: string): Promise<PasswordMatch | null> => {
    const docs = await collection(db)
        .find({ active: { $ne: false } }, { projection: { hash: 1, label: 1 } })
        .toArray()

    for (const doc of docs) {
        if (typeof doc.hash === "string" && (await bcrypt.compare(candidate, doc.hash))) {
            return { id: doc._id.toHexString(), label: doc.label ?? null }
        }
    }
    return null
}

export const addPassword = async (db: Db, password: string, label: string | null): Promise<string> => {
    const hash = await bcrypt.hash(password, BCRYPT_COST)
    const res = await collection(db).insertOne({
        hash,
        label,
        active: true,
        createdAt: new Date(),
    } as PasswordDoc)
    return res.insertedId.toHexString()
}
