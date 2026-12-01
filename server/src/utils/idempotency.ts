import type { Request } from "express";

const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{4,128}$/;

export function isValidIdempotencyKey(key: unknown): key is string {
  return typeof key === "string" && IDEMPOTENCY_KEY_RE.test(key.trim());
}

export function extractIdempotencyKey(req: Request): string | null {
  const headerKey = req.headers["idempotency-key"];
  if (typeof headerKey === "string" && isValidIdempotencyKey(headerKey)) {
    return headerKey.trim();
  }
  const body = req.body as Record<string, unknown> | undefined;
  const candidate = body?.idempotency_key ?? body?.idempotencyKey;
  if (isValidIdempotencyKey(candidate)) {
    return candidate.trim();
  }
  return null;
}
