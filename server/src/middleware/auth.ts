import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { query } from "../config/db.js";

export type UserRole = "ADMIN" | "OWNER" | "PARTICIPANT";

export interface AuthUserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  owner_number: number | null;
  is_active: boolean;
}

export interface AuthPayload {
  sub: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUserRow;
}

export function signAuthToken(user: { id: string; role: UserRole }): string {
  return jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, {
    expiresIn: "7d",
  });
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(env.cookieName, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(env.cookieName, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: "/",
  });
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = req.cookies?.[env.cookieName];
    if (!token || typeof token !== "string") {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const payload = jwt.verify(token, env.jwtSecret) as AuthPayload;
    const { rows } = await query<AuthUserRow>(
      "SELECT id, name, email, role, owner_number, is_active FROM users WHERE id = $1",
      [payload.sub]
    );
    const user = rows[0];
    if (!user || !user.is_active) {
      res.status(401).json({ error: "Account inactive or not found" });
      return;
    }

    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired session" });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: "Forbidden: insufficient permissions" });
      return;
    }
    next();
  };
}
