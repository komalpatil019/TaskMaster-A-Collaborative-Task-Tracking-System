import { z } from "zod";

const name = z.string().trim().min(2).max(100);
const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8).max(128);
const uuid = z.uuid();
const isoDate = z.string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date")
  .transform((value) => new Date(value).toISOString());

export const registerSchema = z.object({
  name,
  email,
  password
}).strict();

export const loginSchema = z.object({
  email,
  password
}).strict();

export const profileSchema = z.object({
  name: name.optional(),
  bio: z.string().trim().max(500).nullable().optional(),
  avatarUrl: z.url().nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const teamSchema = z.object({
  name,
  description: z.string().trim().max(2000).optional()
}).strict();

export const invitationSchema = z.object({
  email
}).strict();

export const taskCreateSchema = z.object({
  teamId: uuid,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10000).optional().default(""),
  status: z.enum(["OPEN", "IN_PROGRESS", "COMPLETED"]).optional().default("OPEN"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional().default("MEDIUM"),
  dueDate: isoDate.nullable().optional(),
  assigneeId: uuid.nullable().optional()
}).strict();

export const taskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(10000).optional(),
  status: z.enum(["OPEN", "IN_PROGRESS", "COMPLETED"]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  dueDate: isoDate.nullable().optional(),
  assigneeId: uuid.nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const taskQuerySchema = z.object({
  teamId: uuid.optional(),
  assigneeId: uuid.optional(),
  assignedToMe: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  status: z.enum(["OPEN", "IN_PROGRESS", "COMPLETED"]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  search: z.string().trim().max(200).optional(),
  dueBefore: isoDate.optional(),
  dueAfter: isoDate.optional(),
  sort: z.enum(["createdAt", "updatedAt", "dueDate", "priority", "title"]).optional().default("createdAt"),
  order: z.enum(["asc", "desc"]).optional().default("desc"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20)
}).strict();

export const commentSchema = z.object({
  body: z.string().trim().min(1).max(5000)
}).strict();

export const notificationQuerySchema = z.object({
  unreadOnly: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20)
}).strict();
