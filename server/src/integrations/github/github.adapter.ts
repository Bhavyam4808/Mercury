import { env } from "../../config/env.js";
import { fetchJsonWithRetry } from "../http-client.js";
import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";

const GH_PROFILE_URL_RE = /^https:\/\/(www\.)?github\.com\/[A-Za-z0-9-]+\/?$/;

export class GitHubAdapter implements PlatformAdapter {
  readonly platform = "GITHUB" as const;

  validateProfileUrl(url: string): boolean {
    return GH_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://github.com/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, options?: FetchOptions): Promise<PlatformFetchResult> {
    if (!handle.trim()) {
      return {
        platform: this.platform,
        handle: "",
        profileUrl: "",
        syncStatus: "UNAVAILABLE",
        errorMessage: "No GitHub username configured",
      };
    }

    const cleanHandle = handle.trim();
    const profileUrl = this.buildProfileUrl(cleanHandle);

    try {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": "kaizen-arena",
      };
      if (env.githubToken) headers.Authorization = `Bearer ${env.githubToken}`;

      const user = await fetchJsonWithRetry<{ public_repos?: number }>(
        `https://api.github.com/users/${encodeURIComponent(cleanHandle)}`,
        { ...options, init: { headers } }
      );
      const repos = await fetchJsonWithRetry<
        Array<{ stargazers_count?: number; language?: string | null }>
      >(
        `https://api.github.com/users/${encodeURIComponent(cleanHandle)}/repos?per_page=100&sort=updated`,
        { ...options, init: { headers } }
      );

      const totalStars = Array.isArray(repos)
        ? repos.reduce((sum, r) => sum + (r.stargazers_count ?? 0), 0)
        : 0;
      const langCounts = new Map<string, number>();
      if (Array.isArray(repos)) {
        for (const r of repos) {
          if (r.language) langCounts.set(r.language, (langCounts.get(r.language) ?? 0) + 1);
        }
      }
      const languages = [...langCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([lang]) => lang);

      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        extraStats: { publicRepos: user.public_repos ?? 0, totalStars, languages },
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
        errorMessage: err instanceof Error ? err.message : "GitHub sync unavailable",
      };
    }
  }
}
