import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });

const booleanFlag = z
  .string()
  .optional()
  .transform((v) => v === "true");

const booleanTrueDefault = z
  .string()
  .optional()
  .transform((v) => (v === undefined ? true : v !== "false"));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // Database & Supabase
  DATABASE_URL: z.string().default(""),
  SUPABASE_DB_URL: z.string().default(""),
  SUPABASE_URL: z.string().default(""),
  SUPABASE_ANON_KEY: z.string().default(""),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(""),
  SUPABASE_JWT_SECRET: z.string().default(""),

  // Optional Redis
  REDIS_URL: z.string().default(""),

  // Cloudinary
  CLOUDINARY_CLOUD_NAME: z.string().default(""),
  CLOUDINARY_API_KEY: z.string().default(""),
  CLOUDINARY_API_SECRET: z.string().default(""),

  // Security & Auth
  JWT_SECRET: z.string().default(""),
  ENABLE_OPENAPI: booleanFlag,
  COOKIE_NAME: z.string().min(1).default("kaizen_session"),
  COOKIE_SECURE: booleanFlag,
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  FRONTEND_URL: z.string().default("http://localhost:5173"),
  BACKEND_URL: z.string().default("http://localhost:4000"),

  // Auction Defaults
  AUCTION_DEFAULT_DURATION_SECONDS: z.coerce.number().int().min(3).max(300).default(10),
  AUCTION_MIN_BID_INCREMENT_KP: z.coerce.number().int().min(1).default(1),

  // Admin Bootstrap
  ADMIN_NAME: z.string().default("Kaizen Admin"),
  ADMIN_EMAIL: z.string().email().default("admin@kaizen.local"),
  ADMIN_PASSWORD: z.string().default("ChangeMeAdmin123!"),

  // Competitive Programming Integrations
  PLATFORM_SYNC_ENABLED: booleanTrueDefault,
  GITHUB_TOKEN: z.string().default(""),
  CODEFORCES_API_BASE: z.string().url().optional(),
  CODEFORCES_API_BASE_URL: z.string().url().optional(),
  CODECHEF_API_BASE: z.string().url().default("https://www.codechef.com/api"),
  HACKERRANK_API_BASE: z.string().url().default("https://www.hackerrank.com/rest"),
  LEETCODE_GRAPHQL_URL: z.string().url().default("https://leetcode.com/graphql"),
});

export function parseEnv(source: Record<string, string | undefined> = process.env) {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const data = parsed.data;
  const databaseUrl = data.DATABASE_URL || data.SUPABASE_DB_URL;

  if (data.NODE_ENV === "production") {
    if (!data.JWT_SECRET || data.JWT_SECRET.length < 32) {
      throw new Error("JWT_SECRET must be set and at least 32 characters in production");
    }
    if (!databaseUrl) {
      throw new Error("DATABASE_URL or SUPABASE_DB_URL must be set in production");
    }
  }

  const jwtSecret = data.JWT_SECRET || "dev-only-kaizen-secret-change-in-prod-32chars";
  const codeforcesApiBase =
    data.CODEFORCES_API_BASE_URL ?? data.CODEFORCES_API_BASE ?? "https://codeforces.com/api";

  return {
    nodeEnv: data.NODE_ENV,
    port: data.PORT,
    logLevel: data.LOG_LEVEL,
    databaseUrl,
    supabaseDbUrl: data.SUPABASE_DB_URL,
    supabaseUrl: data.SUPABASE_URL,
    supabaseAnonKey: data.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: data.SUPABASE_SERVICE_ROLE_KEY,
    supabaseJwtSecret: data.SUPABASE_JWT_SECRET,
    redisUrl: data.REDIS_URL,
    cloudinaryCloudName: data.CLOUDINARY_CLOUD_NAME,
    cloudinaryApiKey: data.CLOUDINARY_API_KEY,
    cloudinaryApiSecret: data.CLOUDINARY_API_SECRET,
    jwtSecret,
    enableOpenApi: data.ENABLE_OPENAPI || data.NODE_ENV !== "production",
    cookieName: data.COOKIE_NAME,
    cookieSecure: data.COOKIE_SECURE,
    cookieSameSite: data.COOKIE_SAME_SITE,
    corsOrigin: data.CORS_ORIGIN,
    frontendUrl: data.FRONTEND_URL,
    backendUrl: data.BACKEND_URL,
    auctionDefaultDurationSeconds: data.AUCTION_DEFAULT_DURATION_SECONDS,
    auctionMinBidIncrementKp: data.AUCTION_MIN_BID_INCREMENT_KP,
    platformSyncEnabled: data.PLATFORM_SYNC_ENABLED,
    githubToken: data.GITHUB_TOKEN,
    codeforcesApiBase,
    codechefApiBase: data.CODECHEF_API_BASE,
    hackerrankApiBase: data.HACKERRANK_API_BASE,
    leetcodeGraphqlUrl: data.LEETCODE_GRAPHQL_URL,
    adminName: data.ADMIN_NAME,
    adminEmail: data.ADMIN_EMAIL,
    adminPassword: data.ADMIN_PASSWORD,
  } as const;
}

export const env = parseEnv();
export type AppEnv = typeof env;
