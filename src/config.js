import "dotenv/config";
import path from "node:path";

const defaultJwtSecret = "development-only-change-this-before-deployment";

function requireProductionSecret(secret) {
  if (process.env.NODE_ENV === "production" && (secret === defaultJwtSecret || secret.length < 32)) {
    throw new Error("JWT_SECRET must be at least 32 characters in production");
  }
}

const jwtSecret = process.env.JWT_SECRET || defaultJwtSecret;
requireProductionSecret(jwtSecret);

export const config = Object.freeze({
  port: Number.parseInt(process.env.PORT || "3000", 10),
  nodeEnv: process.env.NODE_ENV || "development",
  databasePath: path.resolve(process.env.DATABASE_PATH || "./data/taskmaster.db"),
  uploadDir: path.resolve(process.env.UPLOAD_DIR || "./uploads"),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  maxFileSize: 10 * 1024 * 1024
});
