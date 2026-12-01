import type { Request } from "express";
import { query } from "../config/db.js";

export interface AuditEntryInput {
  action: string;
  actorId: string | null;
  actorRole?: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown>;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
  userAgent?: string;
}

export function extractRequestAuditMeta(req: Request): { ipAddress: string; userAgent: string } {
  const ip = req.ip ?? req.socket?.remoteAddress ?? "";
  const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "";
  return { ipAddress: ip, userAgent: ua };
}

/**
 * Append-only audit log writer.
 * Stores master-spec metadata (actorRole, previousValue, newValue, ipAddress, userAgent)
 * inside `details` JSONB until dedicated columns are added (see docs/server/DB_HANDOFF.md).
 */
export async function writeAuditLog(entry: AuditEntryInput): Promise<void> {
  const enrichedDetails: Record<string, unknown> = {
    ...(entry.details ?? {}),
    ...(entry.actorRole ? { actorRole: entry.actorRole } : {}),
    ...(entry.previousValue !== undefined ? { previousValue: entry.previousValue } : {}),
    ...(entry.newValue !== undefined ? { newValue: entry.newValue } : {}),
    ...(entry.ipAddress ? { ipAddress: entry.ipAddress } : {}),
    ...(entry.userAgent ? { userAgent: entry.userAgent } : {}),
  };

  await query(
    `INSERT INTO audit_logs (action, actor_id, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      entry.action,
      entry.actorId,
      entry.entityType,
      entry.entityId,
      JSON.stringify(enrichedDetails),
    ]
  );
}
