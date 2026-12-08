import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { profileSchema } from "../schemas.js";
import { asyncHandler } from "../utils/async-handler.js";

export function createUsersRouter({ db }) {
  const router = Router();

  router.get("/me", (request, response) => {
    response.json({ user: serializeUser(request.user) });
  });

  router.patch("/me", validate(profileSchema), asyncHandler((request, response) => {
    const current = db.prepare("SELECT * FROM users WHERE id = ?").get(request.user.id);
    const updatedAt = new Date().toISOString();

    db.prepare(`
      UPDATE users
      SET name = @name, bio = @bio, avatar_url = @avatar_url, updated_at = @updated_at
      WHERE id = @id
    `).run({
      id: current.id,
      name: request.body.name ?? current.name,
      bio: request.body.bio === undefined ? current.bio : request.body.bio,
      avatar_url: request.body.avatarUrl === undefined ? current.avatar_url : request.body.avatarUrl,
      updated_at: updatedAt
    });

    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(current.id);
    response.json({ user: serializeUser(user) });
  }));

  router.post("/logout", (request, response) => {
    db.prepare(`
      INSERT OR IGNORE INTO revoked_tokens (jti, expires_at, revoked_at)
      VALUES (?, ?, ?)
    `).run(
      request.auth.payload.jti,
      new Date(request.auth.payload.exp * 1000).toISOString(),
      new Date().toISOString()
    );

    response.status(204).send();
  });

  return router;
}

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    bio: user.bio,
    avatarUrl: user.avatar_url,
    createdAt: user.created_at,
    updatedAt: user.updated_at
  };
}
