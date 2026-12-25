import { MongoClient } from 'mongodb';
import { env } from './env.ts';

// Credentials are URL-encoded so special characters in the password
// cannot break or manipulate the connection string.
const dbUser = encodeURIComponent(env.DB_USER);
const dbPassword = encodeURIComponent(env.DB_PASSWORD);

export const client = new MongoClient(
  `mongodb+srv://${dbUser}:${dbPassword}@cluster0.vwk5wcf.mongodb.net/`,
);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    // Log a generic message only — never connection details or secrets.
    console.error(
      "Failed to connect to MongoDB:",
      err instanceof Error ? err.message : "unknown error",
    );
    throw err;
  }
}

export const db = client.db('CareSyncDB');

// Call this only when your application terminates
export async function disconnectFromMongoDB() {
  await client.close();
}
