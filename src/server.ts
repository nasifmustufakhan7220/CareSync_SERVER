import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";

// Connect to the database first; only then accept traffic.
async function start() {
  try {
    await connectToMongoDB();
    app.listen(5000, () => {
      console.log("Server listening on port 5000");
    });
  } catch {
    console.error("Server failed to start");
    process.exit(1);
  }
}

start();
