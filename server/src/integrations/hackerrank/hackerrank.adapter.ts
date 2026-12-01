import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";

const HR_PROFILE_URL_RE = /^https:\/\/(www\.)?hackerrank\.com\/(profile\/)?[A-Za-z0-9_.-]+\/?$/;

/**
 * HackerRank does not provide an open unauthenticated public profile API.
 * Never claims unauthorized API access or fabricates stats; supports manual Admin entry.
 */
export class HackerRankAdapter implements PlatformAdapter {
  readonly platform = "HACKERRANK" as const;

  validateProfileUrl(url: string): boolean {
    return HR_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://www.hackerrank.com/profile/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, _options?: FetchOptions): Promise<PlatformFetchResult> {
    const cleanHandle = handle.trim();
    return {
      platform: this.platform,
      handle: cleanHandle,
      profileUrl: cleanHandle ? this.buildProfileUrl(cleanHandle) : "",
      syncStatus: "UNAVAILABLE",
      errorMessage: cleanHandle
        ? "HackerRank public API is unavailable without authorized access; use manual Admin verification"
        : "No HackerRank handle configured",
    };
  }
}
