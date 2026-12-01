import { env } from "../../config/env.js";
import { fetchJsonWithRetry } from "../http-client.js";
import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";

const CF_PROFILE_URL_RE = /^https:\/\/(www\.)?codeforces\.com\/profile\/[A-Za-z0-9_.-]+\/?$/;

export class CodeforcesAdapter implements PlatformAdapter {
  readonly platform = "CODEFORCES" as const;

  validateProfileUrl(url: string): boolean {
    return CF_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://codeforces.com/profile/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, options?: FetchOptions): Promise<PlatformFetchResult> {
    if (!handle.trim()) {
      return {
        platform: this.platform,
        handle: "",
        profileUrl: "",
        syncStatus: "UNAVAILABLE",
        errorMessage: "No Codeforces handle configured",
      };
    }

    const cleanHandle = handle.trim();
    const profileUrl = this.buildProfileUrl(cleanHandle);

    try {
      const infoRes = await fetchJsonWithRetry<{
        status: string;
        result?: Array<{ rating?: number; maxRating?: number; rank?: string }>;
      }>(`${env.codeforcesApiBase}/user.info?handles=${encodeURIComponent(cleanHandle)}`, options);

      if (infoRes.status !== "OK" || !infoRes.result?.[0]) {
        throw new Error("Codeforces user not found");
      }

      const user = infoRes.result[0];
      const ratingRes = await fetchJsonWithRetry<{
        status: string;
        result?: Array<{ contestName: string; ratingUpdateTimeSeconds: number; newRating: number }>;
      }>(`${env.codeforcesApiBase}/user.rating?handle=${encodeURIComponent(cleanHandle)}`, options);

      const ratingHistory =
        ratingRes.status === "OK" && Array.isArray(ratingRes.result)
          ? ratingRes.result.slice(-30).map((r) => ({
              date: new Date(r.ratingUpdateTimeSeconds * 1000).toISOString().slice(0, 10),
              rating: r.newRating,
              contestName: r.contestName,
            }))
          : [];

      let totalSolved: number | null = null;
      try {
        const statusRes = await fetchJsonWithRetry<{
          status: string;
          result?: Array<{
            verdict?: string;
            problem?: { contestId?: number; index?: string; name?: string };
          }>;
        }>(
          `${env.codeforcesApiBase}/user.status?handle=${encodeURIComponent(cleanHandle)}&from=1&count=1000`,
          options
        );
        if (statusRes.status === "OK" && Array.isArray(statusRes.result)) {
          const solved = new Set<string>();
          for (const sub of statusRes.result) {
            if (sub.verdict === "OK" && sub.problem) {
              solved.add(
                `${sub.problem.contestId ?? ""}-${sub.problem.index ?? sub.problem.name ?? ""}`
              );
            }
          }
          totalSolved = solved.size;
        }
      } catch {
        // Leave totalSolved null if submission history call is rate-limited
      }

      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        currentRating: user.rating ?? null,
        highestRating: user.maxRating ?? null,
        rank: user.rank ?? "",
        totalSolved,
        contestCount: ratingRes.result?.length ?? null,
        ratingHistory,
        syncStatus: "SYNCED",
        errorMessage: "",
        touchSyncedAt: true,
      };
    } catch (err) {
      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        syncStatus: "ERROR",
        errorMessage: err instanceof Error ? err.message : "Codeforces sync failed",
      };
    }
  }
}
