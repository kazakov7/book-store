import dotenv from "dotenv";
dotenv.config({ path: process.env.NODE_ENV === "production" ? ".env.production" : ".env" });
import mongoose from "mongoose";
import MongoStore from "connect-mongo";
import { createApp } from "./app";
import orderModel from "./schema/order.model";
import ratingModel from "./schema/rating.model";

async function start() {
  for (const key of ["MONGO_URL", "SECRET", "JWT_SECRET"]) {
    if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
  }
  await mongoose.connect(process.env.MONGO_URL as string);
  await Promise.all([orderModel.init(), ratingModel.init()]);
  const store = MongoStore.create({ mongoUrl: process.env.MONGO_URL as string, collectionName: "sessions" });
  store.on("error", () => console.error("Session store connection failed"));
  const port = Number(process.env.PORT || 3077);
  const server = createApp(store).listen(port, () => console.info(`Book store listening on port ${port}`));
  const close = () => { server.close(() => { void Promise.all([store.close(), mongoose.disconnect()]).then(() => process.exit(0)); }); };
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
}
start().catch(error => { console.error(error.message); process.exitCode = 1; void mongoose.disconnect(); });
