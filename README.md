# TaskMaster Collaborative Task Tracking API

A RESTful Node.js backend for secure, team-based task management. It supports user accounts, JWT sessions, teams and invitations, task assignment and filtering, comments, file attachments, and assignment notifications.

## Tech stack

- Node.js 20+ and Express.js
- SQLite through `better-sqlite3` (no external database server required)
- `bcryptjs` password hashing and signed JWT authentication
- Zod request validation
- Helmet, CORS, rate limiting, upload size/type limits
- Node's built-in test runner and Supertest

## Quick start

```bash
npm install
copy .env.example .env
npm run dev
```

On macOS/Linux, use `cp .env.example .env` instead. Replace `JWT_SECRET` before running the API in production.

The server starts at `http://localhost:3000` by default. SQLite creates the database and upload directory automatically.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `JWT_SECRET` | development-only value | JWT signing secret; 32+ characters required in production |
| `JWT_EXPIRES_IN` | `7d` | JWT lifetime |
| `DATABASE_PATH` | `./data/taskmaster.db` | SQLite database path |
| `UPLOAD_DIR` | `./uploads` | Private attachment storage directory |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origin |

## Authentication

Registration and login return a bearer token. Send it on protected requests:

```http
Authorization: Bearer <token>
```

Logout revokes the token's unique identifier in the database. Revoked tokens cannot be reused.

## API overview

All application routes are under `/api`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Service health check |
| `POST` | `/api/auth/register` | Create an account |
| `POST` | `/api/auth/login` | Authenticate |
| `GET` | `/api/users/me` | Get current profile |
| `PATCH` | `/api/users/me` | Update profile |
| `POST` | `/api/users/logout` | Revoke the current token |
| `GET` | `/api/teams` | List joined teams |
| `POST` | `/api/teams` | Create a team |
| `GET` | `/api/teams/:teamId` | View a team and members |
| `POST` | `/api/teams/:teamId/invitations` | Invite an email (owner/admin) |
| `POST` | `/api/teams/invitations/:token/accept` | Join a team |
| `GET` | `/api/tasks` | List, filter, sort, search, and paginate tasks |
| `POST` | `/api/tasks` | Create and optionally assign a task |
| `GET` | `/api/tasks/:taskId` | Get a task, comments, and attachments |
| `PATCH` | `/api/tasks/:taskId` | Update task fields or assignee |
| `DELETE` | `/api/tasks/:taskId` | Delete a task |
| `POST` | `/api/tasks/:taskId/complete` | Mark a task completed |
| `POST` | `/api/tasks/:taskId/comments` | Add a comment |
| `DELETE` | `/api/tasks/:taskId/comments/:commentId` | Delete a comment |
| `POST` | `/api/tasks/:taskId/attachments` | Upload a file as multipart field `file` |
| `GET` | `/api/tasks/:taskId/attachments/:attachmentId` | Download an attachment |
| `DELETE` | `/api/tasks/:taskId/attachments/:attachmentId` | Delete an attachment |
| `GET` | `/api/notifications` | List assignment/update notifications |
| `POST` | `/api/notifications/:notificationId/read` | Mark a notification read |
| `POST` | `/api/notifications/read-all` | Mark all notifications read |

### Task list filters

`GET /api/tasks` accepts:

- `teamId`
- `assignedToMe=true`
- `assigneeId`
- `status=OPEN|IN_PROGRESS|COMPLETED`
- `priority=LOW|MEDIUM|HIGH|URGENT`
- `search=<title or description text>`
- `dueBefore=<ISO date>` and `dueAfter=<ISO date>`
- `sort=createdAt|updatedAt|dueDate|priority|title`
- `order=asc|desc`
- `page` and `limit` (maximum 100)

Users can only list or access tasks in teams where they are members.

### Attachment policy

The API accepts PDF, DOCX, XLSX, JPEG, PNG, WebP, CSV, and plain-text files up to 10 MB. Uploaded files are stored outside the public web route and require task membership to download.

## Example workflow

```bash
# Register
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Alex","email":"alex@example.com","password":"password123"}'

# Create a team
curl -X POST http://localhost:3000/api/teams \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Platform Team","description":"Application delivery"}'

# Create a task
curl -X POST http://localhost:3000/api/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"teamId":"TEAM_UUID","title":"Prepare API","description":"Document endpoints","dueDate":"2027-01-15T12:00:00.000Z"}'
```

## Validation and errors

Errors use this shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {}
  }
}
```

Common responses are `400` for invalid input, `401` for authentication failures, `403` for denied team access, `404` for missing resources, and `409` for conflicts.

## Tests and lint

```bash
npm test
npm run lint
```

The integration tests cover registration, invitations, task assignment/search, completion, comments, attachments, notifications, logout revocation, and authorization boundaries.

## Project structure

```text
src/
  db/          SQLite setup and schema
  middleware/  JWT authentication, validation, and errors
  routes/      REST endpoint modules
  services/    Shared access-control helpers
  app.js       Express application wiring
  server.js    Process startup and shutdown
test/
  api.test.js  End-to-end API tests
```

## Production notes

Use a long random `JWT_SECRET`, terminate HTTPS at a trusted reverse proxy, configure a specific `CORS_ORIGIN`, back up the SQLite file and upload directory together, and place the service behind a production process manager. For horizontal scaling, migrate the database, upload storage, and token revocation to shared infrastructure.
