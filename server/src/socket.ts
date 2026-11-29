import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import jwt from "jsonwebtoken";
import { env } from "./config/env.js";
import { query } from "./config/db.js";
import type { AuthPayload, AuthUserRow } from "./middleware/auth.js";

let ioInstance: SocketIOServer | null = null;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export function initSocket(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.corsOrigin.split(",").map((s) => s.trim()),
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = cookies[env.cookieName];
      if (!token) return next(new Error("Authentication required"));

      const payload = jwt.verify(token, env.jwtSecret) as AuthPayload;
      const { rows } = await query<AuthUserRow>(
        "SELECT id, name, email, role, owner_number, is_active FROM users WHERE id = $1",
        [payload.sub]
      );
      const user = rows[0];
      if (!user || !user.is_active) return next(new Error("Invalid session"));

      socket.data.user = {
        id: user.id,
        role: user.role,
        name: user.name,
      };
      next();
    } catch {
      next(new Error("Unauthorized socket connection"));
    }
  });

  io.on("connection", (socket) => {
    socket.join("auction:live");
    if (socket.data.user?.role === "OWNER") {
      socket.join(`owner:${socket.data.user.id}`);
    }

    socket.on("auction:join", (auctionId: unknown) => {
      if (typeof auctionId === "string" && UUID_RE.test(auctionId)) {
        socket.join(`auction:${auctionId}`);
      }
    });

    socket.on("auction:leave", (auctionId: unknown) => {
      if (typeof auctionId === "string" && UUID_RE.test(auctionId)) {
        socket.leave(`auction:${auctionId}`);
      }
    });
  });

  ioInstance = io;
  return io;
}

export function emitAuctionEvent(event: string, payload: Record<string, unknown>): void {
  if (!ioInstance) return;
  ioInstance.to("auction:live").emit(event, payload);
}
