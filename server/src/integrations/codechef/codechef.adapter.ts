import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";

const CC_PROFILE_URL_RE = /^https:\/\/(www\.)?codechef\.com\/users\/[A-Za-z0-9_.-]+\/?$/;

/**
 * CodeChef does not provide an open unauthenticated public API.
 * Never scrapes or fabricates stats; supports profile URL validation and manual Admin entry.
 */
export class CodeChefAdapter implements PlatformAdapter {
  readonly platform = "CODECHEF" as const;

  validateProfileUrl(url: string): boolean {
    return CC_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://www.codechef.com/users/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, _options?: FetchOptions): Promise<PlatformFetchResult> {
    const cleanHandle = handle.trim();
    return {
      platform: this.platform,
      handle: cleanHandle,
      profileUrl: cleanHandle ? this.buildProfileUrl(cleanHandle) : "",
      syncStatus: "UNAVAILABLE",
      errorMessage: cleanHandle
        ? "CodeChef public API is unavailable without official partner access; use manual Admin verification"
        : "No CodeChef handle configured",
    };
  }
}
