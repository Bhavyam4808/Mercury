import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import {
  findUserByEmail,
  findUserById,
  getActiveTeamMembership,
  type AuthUserRow,
  type TeamMembership,
  type UserRole,
} from "../repositories/authRepository.js";

export type { AuthUserRow, TeamMembership, UserRole };

export interface AuthPayload {
  sub: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUserRow;
  teamMembership?: TeamMembership | null;
}

const JWT_ISSUER = "kaizen-server";
const uuidSchema = z.string().uuid();

let supabaseClient: SupabaseClient | null = null;
function getSupabaseAuthClient(): SupabaseClient | null {
  if (supabaseClient) return supabaseClient;
  const key = env.supabaseServiceRoleKey || env.supabaseAnonKey;
  if (env.supabaseUrl && key) {
    supabaseClient = createClient(env.supabaseUrl, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseClient;
}

export function signAuthToken(user: { id: string; role: UserRole }): string {
  return jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, {
    algorithm: "HS256",
    issuer: JWT_ISSUER,
    expiresIn: "7d",
  });
}

export function verifyAuthToken(token: string): AuthPayload {
  const payload = jwt.verify(token, env.jwtSecret, {
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
  }) as AuthPayload;

  if (!payload || typeof payload.sub !== "string" || !uuidSchema.safeParse(payload.sub).success) {
    throw new AppError("Invalid session token", 401, ERROR_CODES.UNAUTHORIZED);
  }
  return payload;
}

export function extractBearerOrCookieToken(
  cookieToken: unknown,
  authHeader: string | undefined
): { token: string; source: "cookie" | "bearer" } | null {
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return { token: bearer, source: "bearer" };
  }
  if (typeof cookieToken === "string" && cookieToken.trim().length > 0) {
    return { token: cookieToken.trim(), source: "cookie" };
  }
  return null;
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

async function resolveUserFromSupabaseToken(token: string): Promise<AuthUserRow | null> {
  if (env.supabaseJwtSecret) {
    try {
      const decoded = jwt.verify(token, env.supabaseJwtSecret, {
        algorithms: ["HS256"],
      }) as { sub?: string; email?: string };
      if (decoded.email) {
        const byEmail = await findUserByEmail(decoded.email);
        if (byEmail) return byEmail;
      }
      if (decoded.sub && uuidSchema.safeParse(decoded.sub).success) {
        const byId = await findUserById(decoded.sub);
        if (byId) return byId;
      }
    } catch {
      // Fall through to Supabase getUser if configured
    }
  }

  const sb = getSupabaseAuthClient();
  if (sb) {
    const { data, error } = await sb.auth.getUser(token);
    if (!error && data?.user?.email) {
      return findUserByEmail(data.user.email);
    }
  }

  return null;
}

export async function authenticateUserByToken(
  token: string,
  source: "cookie" | "bearer" = "cookie"
): Promise<{ user: AuthUserRow; teamMembership: TeamMembership | null }> {
  let user: AuthUserRow | null = null;

  try {
    const payload = verifyAuthToken(token);
    user = await findUserById(payload.sub);
  } catch {
    if (source === "bearer") {
      user = await resolveUserFromSupabaseToken(token);
    }
  }

  if (!user || !user.is_active) {
    throw new AppError("Account inactive or not found", 401, ERROR_CODES.UNAUTHORIZED);
  }

  const teamMembership = await getActiveTeamMembership(user);
  return { user, teamMembership };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const extracted = extractBearerOrCookieToken(
      req.cookies?.[env.cookieName],
      req.headers.authorization
    );
    if (!extracted) {
      next(new AppError("Authentication required", 401, ERROR_CODES.UNAUTHORIZED));
      return;
    }

    const { user, teamMembership } = await authenticateUserByToken(
      extracted.token,
      extracted.source
    );
    req.user = user;
    req.teamMembership = teamMembership;
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError("Invalid or expired session", 401, ERROR_CODES.UNAUTHORIZED));
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError("Authentication required", 401, ERROR_CODES.UNAUTHORIZED));
      return;
    }
    if (!req.user.is_active) {
      next(new AppError("Account is inactive", 401, ERROR_CODES.UNAUTHORIZED));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError("Forbidden: insufficient permissions", 403, ERROR_CODES.FORBIDDEN));
      return;
    }
    next();
  };
}

export const requireOwner = requireRole("OWNER");
export const requireAdmin = requireRole("ADMIN");
export const requireTeamManager = requireRole("TEAM_MANAGEMENT");
export const requireOwnerOrAdmin = requireRole("OWNER", "ADMIN");

export function requireTeamMembership(options?: {
  paramName?: string;
  allowPrivileged?: boolean;
}) {
  const paramName = options?.paramName ?? "teamId";
  const allowPrivileged = options?.allowPrivileged ?? false;

  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError("Authentication required", 401, ERROR_CODES.UNAUTHORIZED));
      return;
    }

    if (allowPrivileged && (req.user.role === "OWNER" || req.user.role === "ADMIN")) {
      next();
      return;
    }

    const membership = req.teamMembership;
    if (!membership) {
      next(
        new AppError(
          "User is not assigned to an active team",
          403,
          ERROR_CODES.TEAM_NOT_ASSIGNED
        )
      );
      return;
    }

    const paramTeamId = req.params[paramName];
    if (paramTeamId && paramTeamId !== membership.teamId) {
      next(
        new AppError(
          "Forbidden: cannot access another team's private resources",
          403,
          ERROR_CODES.FORBIDDEN
        )
      );
      return;
    }

    const bodyTeamId =
      (req.body as Record<string, unknown> | undefined)?.teamId ??
      (req.body as Record<string, unknown> | undefined)?.team_id;
    if (typeof bodyTeamId === "string" && bodyTeamId !== membership.teamId) {
      next(
        new AppError(
          "Forbidden: cannot act on behalf of another team",
          403,
          ERROR_CODES.FORBIDDEN
        )
      );
      return;
    }

    next();
  };
}

export function requireAuctionAccess(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user || !req.user.is_active) {
    next(new AppError("Authentication required", 401, ERROR_CODES.UNAUTHORIZED));
    return;
  }
  if (req.user.role === "TEAM_MANAGEMENT" && !req.teamMembership) {
    next(
      new AppError(
        "Team Management user must belong to an active team",
        403,
        ERROR_CODES.TEAM_NOT_ASSIGNED
      )
    );
    return;
  }
  next();
}

export function requireSelfOrAdmin(targetUserId: string, actor: AuthUserRow): void {
  if (actor.role !== "ADMIN" && actor.id !== targetUserId) {
    throw new AppError("Forbidden: resource belongs to another user", 403, ERROR_CODES.FORBIDDEN);
  }
}

export function resolveScopedOwnerId(
  actor: AuthUserRow,
  requestedOwnerId?: string
): string {
  if (!requestedOwnerId) {
    return actor.id;
  }
  if (!uuidSchema.safeParse(requestedOwnerId).success) {
    throw new AppError("Invalid ownerId parameter", 400, ERROR_CODES.INVALID_INPUT);
  }
  if (actor.role !== "ADMIN" && requestedOwnerId !== actor.id) {
    throw new AppError("Forbidden: cannot access another owner's wallet", 403, ERROR_CODES.FORBIDDEN);
  }
  return requestedOwnerId;
}
