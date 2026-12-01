export type PlatformName = "CODEFORCES" | "CODECHEF" | "HACKERRANK" | "LEETCODE" | "GITHUB";

export interface PlatformFetchResult {
  platform: PlatformName;
  handle: string;
  profileUrl: string;
  currentRating?: number | null;
  highestRating?: number | null;
  rank?: string;
  totalSolved?: number | null;
  contestCount?: number | null;
  ratingHistory?: unknown[];
  difficultyStats?: Record<string, unknown>;
  extraStats?: Record<string, unknown>;
  syncStatus: "SYNCED" | "UNAVAILABLE" | "ERROR" | "PENDING";
  errorMessage?: string;
  touchSyncedAt?: boolean;
}

export interface FetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface PlatformAdapter {
  readonly platform: PlatformName;
  validateProfileUrl(url: string): boolean;
  buildProfileUrl(handle: string): string;
  fetchProfile(handle: string, options?: FetchOptions): Promise<PlatformFetchResult>;
}
