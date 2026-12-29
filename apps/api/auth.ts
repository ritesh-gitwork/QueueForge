import { randomBytes, createHash } from "node:crypto";
import type { Request, Response } from "express";
import { compare, hash } from "bcryptjs";
import { z } from "zod";
import { db } from "../../packages/database/index.js";
import { env } from "../../packages/config/index.js";
import { ensure } from "../../packages/shared/index.js";
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export const keySelect = {
  id: true,
  name: true,
  scopes: true,
  expires: true,
  createdAt: true,
};
export const scopes = ["read", "jobs", "queues", "schedules"] as const;
export type Scope = (typeof scopes)[number] | "admin" | "owner" | "developer";
export async function authenticate(
  session?: string,
  apiKey?: string,
  project?: string,
  scope: Scope = "read",
) {
  if (apiKey) {
    const key = await db.apiKey.findUnique({
      where: { digest: digest(apiKey) },
    });
    ensure(key && key.expires > new Date(), "Invalid or expired API key", 401);
    ensure(
      (!project || key.projectId === project) &&
        key.scopes.includes(scope) &&
        scopes.some((s) => s === scope),
      "Insufficient scope",
      403,
    );
    return { projectId: key.projectId, actor: "key:" + key.id, role: "KEY" };
  }
  const account = await userSession(session);
  ensure(project, "X-Project-Id required", 400);
  const member = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId: project, userId: account.userId } },
  });
  ensure(member, "Access denied", 403);
  const allowed = {
    OWNER: true,
    ADMIN: scope !== "owner",
    DEVELOPER: !["admin", "owner"].includes(scope),
    VIEWER: scope === "read",
  };
  ensure(allowed[member.role], "Insufficient role", 403);
  return { projectId: project, actor: account.userId, role: member.role };
}
export async function userSession(token?: string) {
  ensure(token, "Login required", 401);
  const s = await db.session.findUnique({
    where: { digest: digest(token) },
    include: { user: { select: { id: true, email: true } } },
  });
  ensure(s && s.expires > new Date(), "Session expired", 401);
  return s;
}
const cookie = {
  httpOnly: true,
  secure: env.SECURE_COOKIES,
  sameSite: "lax" as const,
  path: "/",
};
const accessMs = 900000,
  refreshMs = 7 * 86400000;
export async function issue(
  req: Request,
  res: Response,
  mode: "login" | "register" | "refresh",
) {
  const session = secret(),
    refresh = secret();
  const data = {
    digest: digest(session),
    refresh: digest(refresh),
    expires: new Date(Date.now() + accessMs),
    refreshExpires: new Date(Date.now() + refreshMs),
  };
  if (mode === "refresh") {
    const updated = await db.session.updateMany({
      where: {
        refresh: digest(req.cookies.refresh || ""),
        refreshExpires: { gt: new Date() },
      },
      data,
    });
    ensure(updated.count, "Refresh expired", 401);
  } else {
    const { email, password } = z
      .object({
        email: z.email().max(254).toLowerCase(),
        password: z
          .string()
          .min(8)
          .max(72)
          .refine((s) => Buffer.byteLength(s) <= 72),
      })
      .parse(req.body);
    let user = await db.user.findUnique({ where: { email } });
    if (mode === "register") {
      ensure(!user, "Account already registered", 409);
      user = await db.user.create({
        data: { email, password: await hash(password, 12) },
      });
    } else
      ensure(
        user && (await compare(password, user.password)),
        "Invalid credentials",
        401,
      );
    await db.session.create({ data: { ...data, userId: user.id } });
  }
  res
    .cookie("session", session, { ...cookie, maxAge: accessMs })
    .cookie("refresh", refresh, { ...cookie, maxAge: refreshMs });
  return { authenticated: true };
}
export async function logout(req: Request, res: Response) {
  await db.session.deleteMany({
    where: {
      OR: [
        { digest: digest(req.cookies.session || "") },
        { refresh: digest(req.cookies.refresh || "") },
      ],
    },
  });
  res.clearCookie("session", cookie).clearCookie("refresh", cookie);
  return { authenticated: false };
}
