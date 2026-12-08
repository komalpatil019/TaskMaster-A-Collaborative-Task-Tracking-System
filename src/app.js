import path from "node:path";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import morgan from "morgan";
import { createAuthMiddleware } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { createAuthRouter } from "./routes/auth.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createTasksRouter } from "./routes/tasks.js";
import { createTeamsRouter } from "./routes/teams.js";
import { createUsersRouter } from "./routes/users.js";

export function createApp({ db, config }) {
  const app = express();
  const authenticate = createAuthMiddleware({ db, jwtSecret: config.jwtSecret });

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));
  if (config.nodeEnv !== "test") {
    app.use(morgan(config.nodeEnv === "production" ? "combined" : "dev"));
  }

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.nodeEnv === "test" ? 1000 : 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many authentication attempts" } }
  });

  app.use("/api/auth", authLimiter, createAuthRouter(configured(config, db)));
  app.use("/api/users", authenticate, createUsersRouter({ db }));
  app.use("/api/teams", authenticate, createTeamsRouter({ db }));
  app.use("/api/tasks", authenticate, createTasksRouter({
    db,
    uploadDir: path.resolve(config.uploadDir),
    maxFileSize: config.maxFileSize
  }));
  app.use("/api/notifications", authenticate, createNotificationsRouter({ db }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

function configured(config, db) {
  return {
    db,
    jwtSecret: config.jwtSecret,
    jwtExpiresIn: config.jwtExpiresIn
  };
}


