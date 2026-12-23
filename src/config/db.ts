import { MongoClient } from 'mongodb';
import dotenv from 'dotenv/config';

const client = new MongoClient(`mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.vwk5wcf.mongodb.net/`);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

export const db = client.db('CareSyncDB');

// Call this only when your application terminates
export async function disconnectFromMongoDB() {
  await client.close();
}