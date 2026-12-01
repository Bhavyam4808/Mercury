import { env } from "../../config/env.js";
import { fetchJsonWithRetry } from "../http-client.js";
import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";

const LC_PROFILE_URL_RE = /^https:\/\/(www\.)?leetcode\.com\/(u\/)?[A-Za-z0-9_.-]+\/?$/;

/**
 * Uses LeetCode's public GraphQL endpoint (unofficial; failure-tolerant).
 */
export class LeetCodeAdapter implements PlatformAdapter {
  readonly platform = "LEETCODE" as const;

  validateProfileUrl(url: string): boolean {
    return LC_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://leetcode.com/u/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, options?: FetchOptions): Promise<PlatformFetchResult> {
    if (!handle.trim()) {
      return {
        platform: this.platform,
        handle: "",
        profileUrl: "",
        syncStatus: "UNAVAILABLE",
        errorMessage: "No LeetCode handle configured",
      };
    }

    const cleanHandle = handle.trim();
    const profileUrl = this.buildProfileUrl(cleanHandle);

    try {
      const queryGql = `
        query getUserProfile($username: String!) {
          matchedUser(username: $username) {
            profile { ranking }
            submitStatsGlobal {
              acSubmissionNum { difficulty count }
            }
          }
          userContestRanking(username: $username) {
            rating
            attendedContestsCount
          }
        }
      `;

      const data = await fetchJsonWithRetry<{
        data?: {
          matchedUser?: {
            profile?: { ranking?: number };
            submitStatsGlobal?: { acSubmissionNum?: Array<{ difficulty: string; count: number }> };
          };
          userContestRanking?: { rating?: number; attendedContestsCount?: number };
        };
      }>(env.leetcodeGraphqlUrl, {
        ...options,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: queryGql, variables: { username: cleanHandle } }),
        },
      });

      const user = data?.data?.matchedUser;
      if (!user) throw new Error("LeetCode user not found or endpoint unavailable");

      const counts = user.submitStatsGlobal?.acSubmissionNum ?? [];
      const byDiff = Object.fromEntries(counts.map((c) => [c.difficulty.toLowerCase(), c.count]));
      const rating = data?.data?.userContestRanking?.rating
        ? Math.round(data.data.userContestRanking.rating)
        : null;

      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        currentRating: rating,
        highestRating: rating,
        rank: user.profile?.ranking ? `#${user.profile.ranking}` : "",
        totalSolved: byDiff.all ?? null,
        contestCount: data?.data?.userContestRanking?.attendedContestsCount ?? null,
        difficultyStats: {
          easy: byDiff.easy ?? 0,
          medium: byDiff.medium ?? 0,
          hard: byDiff.hard ?? 0,
        },
        syncStatus: "SYNCED",
        errorMessage: "",
        touchSyncedAt: true,
      };
    } catch (err) {
      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        syncStatus: "UNAVAILABLE",
        errorMessage: err instanceof Error ? err.message : "LeetCode sync unavailable",
      };
    }
  }
}
