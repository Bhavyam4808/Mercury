const REDACT_KEYS = new Set([
  "password",
  "password_hash",
  "token",
  "secret",
  "jwtsecret",
  "authorization",
  "cookie",
  "service_role",
  "supabaseservicerolekey",
  "databaseurl",
  "supabasedburl",
  "redisurl",
  "cloudinaryapisecret",
]);

function redactValue(key: string, value: unknown): unknown {
  const normalized = key.toLowerCase().replace(/[_-]/g, "");
  if (REDACT_KEYS.has(normalized) || normalized.includes("secret") || normalized.includes("password")) {
    return "[REDACTED]";
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return redactObject(value as Record<string, unknown>);
  }
  return value;
}

export function redactObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = redactValue(k, v);
  }
  return out;
}

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function currentMinLevel(): number {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase() as LogLevel;
  return LEVEL_WEIGHT[raw] ?? LEVEL_WEIGHT.info;
}

function writeLog(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test" && level !== "error") return;
  if (LEVEL_WEIGHT[level] < currentMinLevel()) return;

  const entry = {
    level,
    timestamp: new Date().toISOString(),
    message,
    ...(meta ? redactObject(meta) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (message: string, meta?: Record<string, unknown>) => writeLog("debug", message, meta),
  info: (message: string, meta?: Record<string, unknown>) => writeLog("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => writeLog("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) => writeLog("error", message, meta),
};
