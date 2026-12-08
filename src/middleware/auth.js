import jwt from "jsonwebtoken";
import { HttpError } from "../utils/http-error.js";

export function createAuthMiddleware({ db, jwtSecret }) {
  return (request, _response, next) => {
    const authorization = request.get("authorization");
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;

    if (!token) {
      return next(new HttpError(401, "Authentication is required"));
    }

    try {
      const payload = jwt.verify(token, jwtSecret);
      const revoked = db.prepare("SELECT 1 FROM revoked_tokens WHERE jti = ?").get(payload.jti);
      if (revoked) {
        return next(new HttpError(401, "Token is no longer valid"));
      }

      const user = db.prepare("SELECT id, name, email, bio, avatar_url, created_at, updated_at FROM users WHERE id = ?").get(payload.sub);
      if (!user) {
        return next(new HttpError(401, "Token subject no longer exists"));
      }

      request.auth = { token, payload };
      request.user = user;
      return next();
    } catch (error) {
      if (error instanceof HttpError) {
        return next(error);
      }
      return next(new HttpError(401, "Invalid or expired authentication token"));
    }
  };
}
