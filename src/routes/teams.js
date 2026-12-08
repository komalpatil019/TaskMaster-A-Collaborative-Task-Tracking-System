import { randomUUID } from "node:crypto";
import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { invitationSchema, teamSchema } from "../schemas.js";
import { requireTeamAdmin, requireTeamMember } from "../services/access.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";

export function createTeamsRouter({ db }) {
  const router = Router();

  router.get("/", (request, response) => {
    const teams = db.prepare(`
      SELECT t.id, t.name, t.description, t.owner_id, t.created_at, t.updated_at,
             tm.role, (
               SELECT COUNT(*) FROM team_members members WHERE members.team_id = t.id
             ) AS member_count
      FROM teams t
      JOIN team_members tm ON tm.team_id = t.id
      WHERE tm.user_id = ?
      ORDER BY t.created_at DESC
    `).all(request.user.id);

    response.json({ data: teams.map(serializeTeam) });
  });

  router.post("/", validate(teamSchema), asyncHandler((request, response) => {
    const now = new Date().toISOString();
    const teamId = randomUUID();

    const transaction = db.transaction(() => {
      db.prepare(`
        INSERT INTO teams (id, name, description, owner_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(teamId, request.body.name, request.body.description || null, request.user.id, now, now);

      db.prepare(`
        INSERT INTO team_members (team_id, user_id, role, joined_at)
        VALUES (?, ?, 'OWNER', ?)
      `).run(teamId, request.user.id, now);
    });
    transaction();

    const team = db.prepare("SELECT * FROM teams WHERE id = ?").get(teamId);
    response.status(201).json({ team: serializeTeam({ ...team, role: "OWNER", member_count: 1 }) });
  }));

  router.get("/:teamId", (request, response) => {
    const membership = requireTeamMember(db, request.params.teamId, request.user.id);
    const team = db.prepare("SELECT * FROM teams WHERE id = ?").get(request.params.teamId);
    if (!team) {
      throw new HttpError(404, "Team not found");
    }

    const members = db.prepare(`
      SELECT u.id, u.name, u.email, u.avatar_url, tm.role, tm.joined_at
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ?
      ORDER BY CASE tm.role WHEN 'OWNER' THEN 1 WHEN 'ADMIN' THEN 2 ELSE 3 END, u.name
    `).all(request.params.teamId);

    response.json({
      team: serializeTeam({ ...team, role: membership.role }),
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        avatarUrl: member.avatar_url,
        role: member.role,
        joinedAt: member.joined_at
      }))
    });
  });

  router.post("/:teamId/invitations", validate(invitationSchema), (request, response) => {
    requireTeamAdmin(db, request.params.teamId, request.user.id);
    const now = new Date();
    const token = randomUUID();

    const invitedUser = db.prepare("SELECT id FROM users WHERE email = ?").get(request.body.email);
    if (invitedUser && db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?").get(
      request.params.teamId,
      invitedUser.id
    )) {
      throw new HttpError(409, "The user is already a team member");
    }

    db.prepare(`
      INSERT INTO team_invitations (
        token, team_id, invited_email, invited_by, expires_at, accepted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?)
    `).run(
      token,
      request.params.teamId,
      request.body.email,
      request.user.id,
      new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      now.toISOString()
    );

    response.status(201).json({
      invitation: {
        token,
        email: request.body.email,
        expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
      }
    });
  });

  router.post("/invitations/:token/accept", (request, response) => {
    const invitation = db.prepare(`
      SELECT * FROM team_invitations WHERE token = ? AND accepted_at IS NULL
    `).get(request.params.token);

    if (!invitation) {
      throw new HttpError(404, "Invitation is invalid or has already been accepted");
    }
    if (invitation.invited_email.toLowerCase() !== request.user.email.toLowerCase()) {
      throw new HttpError(403, "This invitation was sent to a different email address");
    }
    if (Date.parse(invitation.expires_at) < Date.now()) {
      throw new HttpError(410, "Invitation has expired");
    }

    const transaction = db.transaction(() => {
      db.prepare(`
        INSERT OR IGNORE INTO team_members (team_id, user_id, role, joined_at)
        VALUES (?, ?, 'MEMBER', ?)
      `).run(invitation.team_id, request.user.id, new Date().toISOString());
      db.prepare(`
        UPDATE team_invitations SET accepted_at = ? WHERE token = ?
      `).run(new Date().toISOString(), invitation.token);
    });
    transaction();

    response.json({ message: "Invitation accepted", teamId: invitation.team_id });
  });

  return router;
}

function serializeTeam(team) {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    ownerId: team.owner_id,
    role: team.role,
    memberCount: team.member_count,
    createdAt: team.created_at,
    updatedAt: team.updated_at
  };
}
