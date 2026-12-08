import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { validate } from "../middleware/validate.js";
import { loginSchema, registerSchema } from "../schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";

const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  bio: user.bio,
  avatarUrl: user.avatar_url,
  createdAt: user.created_at,
  updatedAt: user.updated_at
});

export function createAuthRouter({ db, jwtSecret, jwtExpiresIn }) {
  const router = Router();
  const issueToken = (user) => jwt.sign(
    { email: user.email },
    jwtSecret,
    { subject: user.id, jwtid: randomUUID(), expiresIn: jwtExpiresIn }
  );

  router.post("/register", validate(registerSchema), asyncHandler(async (request, response) => {
    const existingUser = db.prepare("SELECT id FROM users WHERE email = ?").get(request.body.email);
    if (existingUser) {
      throw new HttpError(409, "An account with this email already exists");
    }

    const now = new Date().toISOString();
    const user = {
      id: randomUUID(),
      name: request.body.name,
      email: request.body.email,
      password_hash: await bcrypt.hash(request.body.password, 12),
      bio: null,
      avatar_url: null,
      created_at: now,
      updated_at: now
    };

    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, bio, avatar_url, created_at, updated_at)
      VALUES (@id, @name, @email, @password_hash, @bio, @avatar_url, @created_at, @updated_at)
    `).run(user);

    response.status(201).json({ user: publicUser(user), token: issueToken(user) });
  }));

  router.post("/login", validate(loginSchema), asyncHandler(async (request, response) => {
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(request.body.email);
    const passwordMatches = await bcrypt.compare(
      request.body.password,
      user?.password_hash || "$2b$12$C6UzMDM.H6dfI/f/IKcEe.8m9A7c8Y7pF6sQ1sK4w4vVJ3uYx1j2K"
    );

    if (!user || !passwordMatches) {
      throw new HttpError(401, "Invalid email or password");
    }

    response.json({ user: publicUser(user), token: issueToken(user) });
  }));

  return router;
}
