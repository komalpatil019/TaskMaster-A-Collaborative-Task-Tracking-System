import { HttpError } from "../utils/http-error.js";

export function requireTeamMember(db, teamId, userId) {
  const membership = db.prepare(
    "SELECT role FROM team_members WHERE team_id = ? AND user_id = ?"
  ).get(teamId, userId);

  if (!membership) {
    throw new HttpError(403, "You are not a member of this team");
  }
  return membership;
}

export function requireTeamAdmin(db, teamId, userId) {
  const membership = requireTeamMember(db, teamId, userId);
  if (!["OWNER", "ADMIN"].includes(membership.role)) {
    throw new HttpError(403, "Only team administrators can perform this action");
  }
}

export function requireTaskAccess(db, taskId, userId) {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  if (!task) {
    throw new HttpError(404, "Task not found");
  }
  requireTeamMember(db, task.team_id, userId);
  return task;
}
