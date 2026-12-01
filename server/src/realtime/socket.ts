import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import { z } from "zod";
import { env } from "../config/env.js";
import { query } from "../config/db.js";
import { attachRedisAdapterIfConfigured } from "../config/redis.js";
import {
  authenticateUserByToken,
  extractBearerOrCookieToken,
  type AuthUserRow,
  type TeamMembership,
} from "../middleware/auth.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { placeBid } from "../services/bidding.service.js";
import { getCurrentAuctionStateV1 } from "../services/auction-engine.service.js";

let ioInstance: SocketIOServer | null = null;
const uuidSchema = z.string().uuid();

interface SocketAuthData {
  user: AuthUserRow;
  teamMembership: TeamMembership | null;
}

type AckCallback = (res: Record<string, unknown>) => void;

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      result[k] = v;
    }
  }
  return result;
}

function extractIdArg(arg: unknown, key: string): string | null {
  if (typeof arg === "string") return arg;
  if (arg && typeof arg === "object" && key in arg) {
    const val = (arg as Record<string, unknown>)[key];
    return typeof val === "string" ? val : null;
  }
  return null;
}

export function initSocket(httpServer: HttpServer): SocketIOServer {
  const allowedOrigins = Array.from(
    new Set(
      [...env.corsOrigin.split(","), env.frontendUrl]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    pingTimeout: 20_000,
    pingInterval: 25_000,
    connectTimeout: 10_000,
  });

  void attachRedisAdapterIfConfigured(io);

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const authToken =
        typeof socket.handshake.auth?.token === "string"
          ? `Bearer ${socket.handshake.auth.token}`
          : undefined;
      const headerAuth =
        typeof socket.handshake.headers.authorization === "string"
          ? socket.handshake.headers.authorization
          : authToken;

      const extracted = extractBearerOrCookieToken(cookies[env.cookieName], headerAuth);
      if (!extracted) return next(new Error("Authentication required"));

      const { user, teamMembership } = await authenticateUserByToken(
        extracted.token,
        extracted.source
      );
      (socket.data as SocketAuthData).user = user;
      (socket.data as SocketAuthData).teamMembership = teamMembership;
      next();
    } catch {
      next(new Error("Unauthorized socket connection"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const { user, teamMembership } = socket.data as SocketAuthData;

    // Auto-join user's own authorized private room only (no global auction:live auto-join)
    if (teamMembership) {
      void socket.join(`team:${teamMembership.teamId}`);
    }
    if (user.role === "OWNER" || user.role === "ADMIN") {
      void socket.join(`privileged:${user.role.toLowerCase()}`);
    }

    socket.on("auction:join", async (payload: unknown, ack?: AckCallback) => {
      try {
        const auctionId = extractIdArg(payload, "auctionId") ?? extractIdArg(payload, "auction_id");
        if (!auctionId || !uuidSchema.safeParse(auctionId).success) {
          ack?.({ ok: false, error: { code: ERROR_CODES.INVALID_INPUT, message: "Invalid auctionId" } });
          return;
        }
        if (user.role === "TEAM_MANAGEMENT" && !teamMembership) {
          ack?.({ ok: false, error: { code: ERROR_CODES.TEAM_NOT_ASSIGNED, message: "No active team assigned" } });
          return;
        }
        const { rows } = await query<{ id: string }>("SELECT id FROM auctions WHERE id = $1", [auctionId]);
        if (!rows[0]) {
          ack?.({ ok: false, error: { code: ERROR_CODES.NOT_FOUND, message: "Auction not found" } });
          return;
        }
        const room = `auction:${auctionId}`;
        await socket.join(room);
        ack?.({ ok: true, room });
      } catch (err) {
        logger.error("Socket auction:join error", { message: err instanceof Error ? err.message : String(err) });
        ack?.({ ok: false, error: { code: ERROR_CODES.INTERNAL_ERROR, message: "Failed to join auction room" } });
      }
    });

    socket.on("auction:leave", async (payload: unknown, ack?: AckCallback) => {
      const auctionId = extractIdArg(payload, "auctionId") ?? extractIdArg(payload, "auction_id");
      if (auctionId && uuidSchema.safeParse(auctionId).success) {
        await socket.leave(`auction:${auctionId}`);
        ack?.({ ok: true });
        return;
      }
      ack?.({ ok: false, error: { code: ERROR_CODES.INVALID_INPUT, message: "Invalid auctionId" } });
    });

    socket.on("team:join", async (payload: unknown, ack?: AckCallback) => {
      const teamId = extractIdArg(payload, "teamId") ?? extractIdArg(payload, "team_id");
      if (!teamId || !uuidSchema.safeParse(teamId).success) {
        ack?.({ ok: false, error: { code: ERROR_CODES.INVALID_INPUT, message: "Invalid teamId" } });
        return;
      }
      const isAllowed =
        user.role === "OWNER" ||
        user.role === "ADMIN" ||
        (teamMembership !== null && teamMembership.teamId === teamId);
      if (!isAllowed) {
        ack?.({
          ok: false,
          error: { code: ERROR_CODES.FORBIDDEN, message: "Cannot join another team's private room" },
        });
        return;
      }
      const room = `team:${teamId}`;
      await socket.join(room);
      ack?.({ ok: true, room });
    });

    socket.on("owner:join", async (payload: unknown, ack?: AckCallback) => {
      const auctionId = extractIdArg(payload, "auctionId") ?? extractIdArg(payload, "auction_id");
      if (!auctionId || !uuidSchema.safeParse(auctionId).success) {
        ack?.({ ok: false, error: { code: ERROR_CODES.INVALID_INPUT, message: "Invalid auctionId" } });
        return;
      }
      if (user.role !== "OWNER") {
        ack?.({
          ok: false,
          error: { code: ERROR_CODES.FORBIDDEN, message: "Only Owner may join the owner room" },
        });
        return;
      }
      const room = `owner:${auctionId}`;
      await socket.join(room);
      ack?.({ ok: true, room });
    });

    socket.on("auction:request_state", async (payload: unknown, ack?: AckCallback) => {
      try {
        const auctionId = extractIdArg(payload, "auctionId") ?? extractIdArg(payload, "auction_id");
        if (!auctionId || !uuidSchema.safeParse(auctionId).success) {
          ack?.({ ok: false, error: { code: ERROR_CODES.INVALID_INPUT, message: "Invalid auctionId" } });
          return;
        }
        const state = await getCurrentAuctionStateV1(auctionId);
        ack?.({ ok: true, data: state });
      } catch (err) {
        if (err instanceof AppError) {
          ack?.({ ok: false, error: { code: err.code, message: err.message } });
          return;
        }
        ack?.({ ok: false, error: { code: ERROR_CODES.INTERNAL_ERROR, message: "Failed to load state" } });
      }
    });

    socket.on("auction:place_bid", async (payload: unknown, ack?: AckCallback) => {
      try {
        const p = (payload ?? {}) as Record<string, unknown>;
        const auctionId =
          typeof p.auction_id === "string"
            ? p.auction_id
            : typeof p.auctionId === "string"
              ? p.auctionId
              : "";
        const amountKp = Number(p.amount_kp ?? p.amount);
        const idempotencyKey =
          typeof p.idempotency_key === "string"
            ? p.idempotency_key
            : typeof p.idempotencyKey === "string"
              ? p.idempotencyKey
              : "";

        if (!uuidSchema.safeParse(auctionId).success) {
          throw new AppError("Invalid auctionId", 400, ERROR_CODES.INVALID_INPUT);
        }

        const result = await placeBid({
          auctionId,
          actor: user,
          teamMembership,
          amountKp,
          idempotencyKey,
        });

        ack?.({
          ok: true,
          data: {
            bid_id: result.bid.id,
            bid_sequence: result.bidSequence,
            team_id: result.teamId,
            team_name: result.teamName,
            amount_kp: result.bid.amount,
            current_bid_kp: result.auction.current_bid,
            bidding_deadline_at: result.auction.ends_at,
            server_time: result.serverTime,
            deduplicated: result.deduplicated,
          },
        });
      } catch (err) {
        const errorCode = err instanceof AppError ? err.code : ERROR_CODES.INTERNAL_ERROR;
        const message = err instanceof AppError ? err.message : "Bid rejected";
        // Rejected bid is emitted ONLY to the requesting socket, never broadcast
        socket.emit("auction:bid_rejected", { error_code: errorCode, message });
        ack?.({ ok: false, error: { code: errorCode, message } });
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

/**
 * Emits master-spec events to authorized rooms (`auction:{auctionId}`, `owner:{auctionId}`).
 */
export function emitToAuctionRoom(
  auctionId: string,
  event: string,
  payload: Record<string, unknown>
): void {
  if (!ioInstance) return;
  ioInstance.to(`auction:${auctionId}`).to(`owner:${auctionId}`).emit(event, payload);
}

/**
 * Emits private wallet updates ONLY to the target team's room and privileged Owner/Admin rooms.
 */
export function emitToTeamAndPrivileged(
  teamId: string,
  event: string,
  payload: Record<string, unknown>
): void {
  if (!ioInstance) return;
  ioInstance
    .to(`team:${teamId}`)
    .to("privileged:owner")
    .to("privileged:admin")
    .emit(event, payload);
}

/**
 * @deprecated Legacy broadcast helper preserved for existing client compatibility (`auction:bid`, `auction:closed`, `auction:state`, `activity:event`, `leaderboard:update`).
 * Private `wallet:update` events are routed exclusively to `team:{teamId}` and privileged rooms.
 */
export function emitAuctionEvent(event: string, payload: Record<string, unknown>): void {
  if (!ioInstance) return;
  if (event === "wallet:update" && typeof payload.ownerId === "string") {
    emitToTeamAndPrivileged(payload.ownerId, event, payload);
    return;
  }
  ioInstance.emit(event, payload);
}
