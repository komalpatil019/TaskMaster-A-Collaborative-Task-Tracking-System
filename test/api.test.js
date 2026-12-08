import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { afterEach, beforeEach } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/database.js";

let app;
let db;
let uploadDir;

beforeEach(() => {
  db = createDatabase(":memory:");
  uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "taskmaster-test-"));
  app = createApp({
    db,
    config: {
      nodeEnv: "test",
      corsOrigin: "http://localhost",
      jwtSecret: "test-secret-with-more-than-thirty-two-characters",
      jwtExpiresIn: "1h",
      uploadDir,
      maxFileSize: 1024 * 1024
    }
  });
});

afterEach(() => {
  db.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

test("supports registration, team collaboration, task tracking, and logout", async () => {
  const owner = await register("Alex Owner", "alex@example.com");
  const member = await register("Sam Member", "sam@example.com");

  const teamResponse = await request(app)
    .post("/api/teams")
    .set("Authorization", `Bearer ${owner.token}`)
    .send({ name: "Platform Team", description: "Product delivery team" })
    .expect(201);
  const teamId = teamResponse.body.team.id;

  const invitationResponse = await request(app)
    .post(`/api/teams/${teamId}/invitations`)
    .set("Authorization", `Bearer ${owner.token}`)
    .send({ email: "sam@example.com" })
    .expect(201);

  await request(app)
    .post(`/api/teams/invitations/${invitationResponse.body.invitation.token}/accept`)
    .set("Authorization", `Bearer ${member.token}`)
    .expect(200);

  const dueDate = "2027-01-15T12:00:00.000Z";
  const taskResponse = await request(app)
    .post("/api/tasks")
    .set("Authorization", `Bearer ${owner.token}`)
    .send({
      teamId,
      title: "Build task board",
      description: "Implement a searchable kanban board",
      priority: "HIGH",
      dueDate,
      assigneeId: member.user.id
    })
    .expect(201);
  const taskId = taskResponse.body.task.id;

  assert.equal(taskResponse.body.task.assignee.id, member.user.id);

  const assignedTasks = await request(app)
    .get("/api/tasks?assignedToMe=true&search=kanban")
    .set("Authorization", `Bearer ${member.token}`)
    .expect(200);
  assert.equal(assignedTasks.body.data.length, 1);
  assert.equal(assignedTasks.body.data[0].id, taskId);

  await request(app)
    .post(`/api/tasks/${taskId}/comments`)
    .set("Authorization", `Bearer ${member.token}`)
    .send({ body: "I started working on this." })
    .expect(201);

  const attachment = await request(app)
    .post(`/api/tasks/${taskId}/attachments`)
    .set("Authorization", `Bearer ${member.token}`)
    .attach("file", Buffer.from("task notes"), {
      filename: "notes.txt",
      contentType: "text/plain"
    })
    .expect(201);
  assert.equal(attachment.body.attachment.originalName, "notes.txt");

  const details = await request(app)
    .get(`/api/tasks/${taskId}`)
    .set("Authorization", `Bearer ${member.token}`)
    .expect(200);
  assert.equal(details.body.comments.length, 1);
  assert.equal(details.body.attachments.length, 1);

  await request(app)
    .post(`/api/tasks/${taskId}/complete`)
    .set("Authorization", `Bearer ${member.token}`)
    .expect(200);

  const completed = await request(app)
    .get("/api/tasks?status=COMPLETED")
    .set("Authorization", `Bearer ${owner.token}`)
    .expect(200);
  assert.equal(completed.body.data[0].id, taskId);

  const notifications = await request(app)
    .get("/api/notifications?unreadOnly=true")
    .set("Authorization", `Bearer ${member.token}`)
    .expect(200);
  assert.ok(notifications.body.data.some((item) => item.type === "TASK_ASSIGNED"));

  await request(app)
    .post("/api/users/logout")
    .set("Authorization", `Bearer ${member.token}`)
    .expect(204);

  await request(app)
    .get("/api/users/me")
    .set("Authorization", `Bearer ${member.token}`)
    .expect(401);
});

test("rejects invalid credentials, duplicate accounts, and unauthorized team access", async () => {
  const owner = await register("Alex Owner", "alex@example.com");
  const outsider = await register("Olivia Outsider", "olivia@example.com");

  await request(app)
    .post("/api/auth/register")
    .send({ name: "Another Alex", email: "alex@example.com", password: "password123" })
    .expect(409);

  await request(app)
    .post("/api/auth/login")
    .send({ email: "alex@example.com", password: "incorrect" })
    .expect(401);

  const team = await request(app)
    .post("/api/teams")
    .set("Authorization", `Bearer ${owner.token}`)
    .send({ name: "Private Team" })
    .expect(201);

  await request(app)
    .get(`/api/teams/${team.body.team.id}`)
    .set("Authorization", `Bearer ${outsider.token}`)
    .expect(403);

  await request(app)
    .get("/api/users/me")
    .expect(401);
});

async function register(name, email) {
  const response = await request(app)
    .post("/api/auth/register")
    .send({ name, email, password: "password123" })
    .expect(201);
  return response.body;
}
