import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "",
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY ?? "",
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET ?? "",
  jwtSecret:
    process.env.JWT_SECRET ??
    (process.env.NODE_ENV === "production"
      ? (() => {
          throw new Error("JWT_SECRET must be set in production");
        })()
      : "dev-only-kaizen-secret-change-in-prod-32chars"),
  cookieName: process.env.COOKIE_NAME ?? "kaizen_session",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  cookieSameSite: (process.env.COOKIE_SAME_SITE as "lax" | "strict" | "none") ?? "lax",
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  githubToken: process.env.GITHUB_TOKEN ?? "",
  codeforcesApiBase: process.env.CODEFORCES_API_BASE ?? "https://codeforces.com/api",
  leetcodeGraphqlUrl: process.env.LEETCODE_GRAPHQL_URL ?? "https://leetcode.com/graphql",
  adminName: process.env.ADMIN_NAME ?? "Kaizen Admin",
  adminEmail: process.env.ADMIN_EMAIL ?? "admin@kaizen.local",
  adminPassword: process.env.ADMIN_PASSWORD ?? "ChangeMeAdmin123!",
  auctionDefaultDurationSeconds: Math.max(
    5,
    Number(process.env.AUCTION_DEFAULT_DURATION_SECONDS ?? 10) || 10
  ),
  auctionMinBidIncrementKp: Math.max(
    1,
    Number(process.env.AUCTION_MIN_BID_INCREMENT_KP ?? 100) || 100
  ),
};
