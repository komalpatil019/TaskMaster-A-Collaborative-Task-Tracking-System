import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { validate } from "../middleware/validate.js";
import {
  commentSchema,
  taskCreateSchema,
  taskQuerySchema,
  taskUpdateSchema
} from "../schemas.js";
import { requireTaskAccess, requireTeamMember } from "../services/access.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";

const allowedMimeTypes = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/csv",
  "text/plain"
]);

export function createTasksRouter({ db, uploadDir, maxFileSize }) {
  const router = Router();
  fs.mkdirSync(uploadDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadDir,
      filename: (_request, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
        callback(null, `${randomUUID()}${extension}`);
      }
    }),
    limits: { fileSize: maxFileSize, files: 1 },
    fileFilter: (_request, file, callback) => {
      if (!allowedMimeTypes.has(file.mimetype)) {
        return callback(new HttpError(400, "Unsupported attachment type"));
      }
      return callback(null, true);
    }
  });

  router.get("/", validate(taskQuerySchema, "query"), (request, response) => {
    const query = request.validated.query;
    const values = [request.user.id];
    const conditions = ["EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.team_id AND tm.user_id = ?)"];

    if (query.teamId) {
      conditions.push("t.team_id = ?");
      values.push(query.teamId);
    }
    if (query.status) {
      conditions.push("t.status = ?");
      values.push(query.status);
    }
    if (query.priority) {
      conditions.push("t.priority = ?");
      values.push(query.priority);
    }
    if (query.assigneeId) {
      conditions.push("t.assignee_id = ?");
      values.push(query.assigneeId);
    } else if (query.assignedToMe) {
      conditions.push("t.assignee_id = ?");
      values.push(request.user.id);
    }
    if (query.search) {
      conditions.push("(t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')");
      const search = `%${escapeLike(query.search)}%`;
      values.push(search, search);
    }
    if (query.dueBefore) {
      conditions.push("t.due_date <= ?");
      values.push(query.dueBefore);
    }
    if (query.dueAfter) {
      conditions.push("t.due_date >= ?");
      values.push(query.dueAfter);
    }

    const sortColumns = {
      createdAt: "t.created_at",
      updatedAt: "t.updated_at",
      dueDate: "t.due_date",
      priority: "CASE t.priority WHEN 'URGENT' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END",
      title: "t.title"
    };
    const order = query.order.toUpperCase();
    const offset = (query.page - 1) * query.limit;
    const where = conditions.join(" AND ");
    const baseJoin = `
      FROM tasks t
      LEFT JOIN users assignee ON assignee.id = t.assignee_id
      JOIN users creator ON creator.id = t.created_by
      WHERE ${where}
    `;

    const total = db.prepare(`SELECT COUNT(*) AS count ${baseJoin}`).get(...values).count;
    const tasks = db.prepare(`
      SELECT t.*, assignee.name AS assignee_name, creator.name AS creator_name
      ${baseJoin}
      ORDER BY ${sortColumns[query.sort]} ${order}
      LIMIT ? OFFSET ?
    `).all(...values, query.limit, offset);

    response.json({
      data: tasks.map(serializeTask),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        pages: Math.ceil(total / query.limit)
      }
    });
  });

  router.post("/", validate(taskCreateSchema), (request, response) => {
    requireTeamMember(db, request.body.teamId, request.user.id);
    validateAssignee(db, request.body.teamId, request.body.assigneeId);
    const now = new Date().toISOString();
    const taskId = randomUUID();

    const transaction = db.transaction(() => {
      db.prepare(`
        INSERT INTO tasks (
          id, team_id, title, description, status, priority, due_date,
          assignee_id, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        taskId,
        request.body.teamId,
        request.body.title,
        request.body.description,
        request.body.status,
        request.body.priority,
        request.body.dueDate || null,
        request.body.assigneeId || null,
        request.user.id,
        now,
        now
      );
      if (request.body.assigneeId && request.body.assigneeId !== request.user.id) {
        createNotification(
          db,
          request.body.assigneeId,
          "TASK_ASSIGNED",
          `You were assigned the task "${request.body.title}"`,
          taskId
        );
      }
    });
    transaction();

    const task = getTask(db, taskId);
    response.status(201).json({ task: serializeTask(task) });
  });

  router.get("/:taskId", (request, response) => {
    requireTaskAccess(db, request.params.taskId, request.user.id);
    const task = getTask(db, request.params.taskId);
    const comments = db.prepare(`
      SELECT c.id, c.body, c.author_id, c.created_at, c.updated_at, u.name AS author_name
      FROM task_comments c
      JOIN users u ON u.id = c.author_id
      WHERE c.task_id = ?
      ORDER BY c.created_at
    `).all(task.id);
    const attachments = db.prepare(`
      SELECT a.id, a.original_name, a.mime_type, a.size, a.uploaded_by, a.created_at,
             u.name AS uploaded_by_name
      FROM task_attachments a
      JOIN users u ON u.id = a.uploaded_by
      WHERE a.task_id = ?
      ORDER BY a.created_at DESC
    `).all(task.id);

    response.json({
      task: serializeTask(task),
      comments: comments.map(serializeComment),
      attachments: attachments.map(serializeAttachment)
    });
  });

  router.patch("/:taskId", validate(taskUpdateSchema), (request, response) => {
    const current = requireTaskAccess(db, request.params.taskId, request.user.id);
    const next = { ...current, ...databaseUpdates(request.body) };
    if (request.body.assigneeId !== undefined) {
      validateAssignee(db, current.team_id, request.body.assigneeId);
    }

    const updatedAt = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        UPDATE tasks
        SET title = ?, description = ?, status = ?, priority = ?, due_date = ?,
            assignee_id = ?, updated_at = ?
        WHERE id = ?
      `).run(
        next.title,
        next.description,
        next.status,
        next.priority,
        next.due_date || null,
        next.assignee_id || null,
        updatedAt,
        current.id
      );

      if (next.assignee_id && next.assignee_id !== current.assignee_id && next.assignee_id !== request.user.id) {
        createNotification(
          db,
          next.assignee_id,
          "TASK_ASSIGNED",
          `You were assigned the task "${next.title}"`,
          current.id
        );
      } else if (current.assignee_id && current.assignee_id !== request.user.id) {
        createNotification(
          db,
          current.assignee_id,
          "TASK_UPDATED",
          `The task "${next.title}" was updated`,
          current.id
        );
      }
    })();

    response.json({ task: serializeTask(getTask(db, current.id)) });
  });

  router.delete("/:taskId", (request, response) => {
    const task = requireTaskAccess(db, request.params.taskId, request.user.id);
    const membership = requireTeamMember(db, task.team_id, request.user.id);
    if (task.created_by !== request.user.id && !["OWNER", "ADMIN"].includes(membership.role)) {
      throw new HttpError(403, "Only the creator or a team administrator can delete this task");
    }
    const attachments = db.prepare("SELECT stored_name FROM task_attachments WHERE task_id = ?").all(task.id);
    for (const attachment of attachments) {
      fs.unlinkSync(path.join(uploadDir, attachment.stored_name));
    }
    db.prepare("DELETE FROM tasks WHERE id = ?").run(task.id);
    response.status(204).send();
  });

  router.post("/:taskId/comments", validate(commentSchema), (request, response) => {
    const task = requireTaskAccess(db, request.params.taskId, request.user.id);
    const now = new Date().toISOString();
    const commentId = randomUUID();
    db.prepare(`
      INSERT INTO task_comments (id, task_id, author_id, body, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(commentId, task.id, request.user.id, request.body.body, now, now);

    const comment = db.prepare(`
      SELECT c.*, u.name AS author_name
      FROM task_comments c
      JOIN users u ON u.id = c.author_id
      WHERE c.id = ?
    `).get(commentId);
    response.status(201).json({ comment: serializeComment(comment) });
  });

  router.delete("/:taskId/comments/:commentId", (request, response) => {
    const task = requireTaskAccess(db, request.params.taskId, request.user.id);
    const comment = db.prepare(
      "SELECT * FROM task_comments WHERE id = ? AND task_id = ?"
    ).get(request.params.commentId, task.id);
    if (!comment) {
      throw new HttpError(404, "Comment not found");
    }

    const membership = requireTeamMember(db, task.team_id, request.user.id);
    if (comment.author_id !== request.user.id && !["OWNER", "ADMIN"].includes(membership.role)) {
      throw new HttpError(403, "You cannot delete another member's comment");
    }
    db.prepare("DELETE FROM task_comments WHERE id = ?").run(comment.id);
    response.status(204).send();
  });

  router.post(
    "/:taskId/attachments",
    (request, _response, next) => {
      request.task = requireTaskAccess(db, request.params.taskId, request.user.id);
      next();
    },
    upload.single("file"),
    asyncHandler((request, response) => {
      if (!request.file) {
        throw new HttpError(400, "A file is required");
      }

      const attachmentId = randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO task_attachments (
          id, task_id, uploaded_by, original_name, stored_name, mime_type, size, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        attachmentId,
        request.task.id,
        request.user.id,
        request.file.originalname,
        request.file.filename,
        request.file.mimetype,
        request.file.size,
        createdAt
      );

      response.status(201).json({
        attachment: {
          id: attachmentId,
          originalName: request.file.originalname,
          mimeType: request.file.mimetype,
          size: request.file.size,
          uploadedBy: request.user.id,
          createdAt
        }
      });
    })
  );

  router.get("/:taskId/attachments/:attachmentId", (request, response) => {
    requireTaskAccess(db, request.params.taskId, request.user.id);
    const attachment = db.prepare(`
      SELECT * FROM task_attachments WHERE id = ? AND task_id = ?
    `).get(request.params.attachmentId, request.params.taskId);
    if (!attachment) {
      throw new HttpError(404, "Attachment not found");
    }
    response.download(path.join(uploadDir, attachment.stored_name), attachment.original_name);
  });

  router.delete("/:taskId/attachments/:attachmentId", (request, response) => {
    const task = requireTaskAccess(db, request.params.taskId, request.user.id);
    const attachment = db.prepare(`
      SELECT * FROM task_attachments WHERE id = ? AND task_id = ?
    `).get(request.params.attachmentId, task.id);
    if (!attachment) {
      throw new HttpError(404, "Attachment not found");
    }
    const membership = requireTeamMember(db, task.team_id, request.user.id);
    if (attachment.uploaded_by !== request.user.id && !["OWNER", "ADMIN"].includes(membership.role)) {
      throw new HttpError(403, "You cannot delete another member's attachment");
    }

    fs.unlinkSync(path.join(uploadDir, attachment.stored_name));
    db.prepare("DELETE FROM task_attachments WHERE id = ?").run(attachment.id);
    response.status(204).send();
  });

  router.post("/:taskId/complete", (request, response) => {
    const task = requireTaskAccess(db, request.params.taskId, request.user.id);
    db.transaction(() => {
      db.prepare("UPDATE tasks SET status = 'COMPLETED', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), task.id);
      if (task.assignee_id && task.assignee_id !== request.user.id) {
        createNotification(
          db,
          task.assignee_id,
          "TASK_COMPLETED",
          `The task "${task.title}" was marked as completed`,
          task.id
        );
      }
    })();
    response.json({ task: serializeTask(getTask(db, task.id)) });
  });

  return router;
}

function getTask(db, taskId) {
  return db.prepare(`
    SELECT t.*, assignee.name AS assignee_name, creator.name AS creator_name
    FROM tasks t
    LEFT JOIN users assignee ON assignee.id = t.assignee_id
    JOIN users creator ON creator.id = t.created_by
    WHERE t.id = ?
  `).get(taskId);
}

function serializeTask(task) {
  return {
    id: task.id,
    teamId: task.team_id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    dueDate: task.due_date,
    assignee: task.assignee_id ? { id: task.assignee_id, name: task.assignee_name } : null,
    createdBy: { id: task.created_by, name: task.creator_name },
    createdAt: task.created_at,
    updatedAt: task.updated_at
  };
}

function serializeComment(comment) {
  return {
    id: comment.id,
    body: comment.body,
    author: { id: comment.author_id, name: comment.author_name },
    createdAt: comment.created_at,
    updatedAt: comment.updated_at
  };
}

function serializeAttachment(attachment) {
  return {
    id: attachment.id,
    originalName: attachment.original_name,
    mimeType: attachment.mime_type,
    size: attachment.size,
    uploadedBy: { id: attachment.uploaded_by, name: attachment.uploaded_by_name },
    createdAt: attachment.created_at
  };
}

function databaseUpdates(body) {
  return {
    ...(body.title !== undefined ? { title: body.title } : {}),
    ...(body.description !== undefined ? { description: body.description } : {}),
    ...(body.status !== undefined ? { status: body.status } : {}),
    ...(body.priority !== undefined ? { priority: body.priority } : {}),
    ...(body.dueDate !== undefined ? { due_date: body.dueDate } : {}),
    ...(body.assigneeId !== undefined ? { assignee_id: body.assigneeId } : {})
  };
}

function validateAssignee(db, teamId, assigneeId) {
  if (!assigneeId) {
    return;
  }
  if (!db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?").get(teamId, assigneeId)) {
    throw new HttpError(400, "Assignee must be a member of the task's team");
  }
}

function createNotification(db, userId, type, message, taskId) {
  db.prepare(`
    INSERT INTO notifications (id, user_id, type, message, task_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(randomUUID(), userId, type, message, taskId, new Date().toISOString());
}

function escapeLike(value) {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}
