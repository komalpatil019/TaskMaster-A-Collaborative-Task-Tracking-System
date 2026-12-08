import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { notificationQuerySchema } from "../schemas.js";
import { HttpError } from "../utils/http-error.js";

export function createNotificationsRouter({ db }) {
  const router = Router();

  router.get("/", validate(notificationQuerySchema, "query"), (request, response) => {
    const query = request.validated.query;
    const conditions = ["user_id = ?"];
    const values = [request.user.id];
    if (query.unreadOnly) {
      conditions.push("is_read = 0");
    }
    const where = conditions.join(" AND ");
    const offset = (query.page - 1) * query.limit;
    const total = db.prepare(`SELECT COUNT(*) AS count FROM notifications WHERE ${where}`).get(...values).count;
    const notifications = db.prepare(`
      SELECT * FROM notifications WHERE ${where}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(...values, query.limit, offset);

    response.json({
      data: notifications.map((notification) => ({
        id: notification.id,
        type: notification.type,
        message: notification.message,
        taskId: notification.task_id,
        isRead: Boolean(notification.is_read),
        createdAt: notification.created_at
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        pages: Math.ceil(total / query.limit)
      }
    });
  });

  router.post("/:notificationId/read", (request, response) => {
    const result = db.prepare(`
      UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?
    `).run(request.params.notificationId, request.user.id);
    if (!result.changes) {
      throw new HttpError(404, "Notification not found");
    }
    response.status(204).send();
  });

  router.post("/read-all", (request, response) => {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(request.user.id);
    response.status(204).send();
  });

  return router;
}
