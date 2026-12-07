import { MongoClient, type Db } from "mongodb"
import { config } from "../config.js"

let client: MongoClient | null = null

export const connectMongo = async (): Promise<MongoClient> => {
    if (!client) {
        const c = new MongoClient(config.mongo.uri)
        await c.connect()
        client = c
    }
    return client
}

export const getMongoDb = (c: MongoClient): Db => c.db(config.mongo.dbName)

export const closeMongo = async (): Promise<void> => {
    if (client) {
        await client.close()
        client = null
    }
}
