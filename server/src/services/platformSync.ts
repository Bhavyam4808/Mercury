import { env } from "../config/env.js";
import { query } from "../config/db.js";

export type PlatformName =
  | "CODEFORCES"
  | "CODECHEF"
  | "LEETCODE"
  | "GITHUB"
  | "HACKERRANK"
  | "GEEKSFORGEEKS";
const FETCH_TIMEOUT_MS = 8000;

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function upsertStat(params: {
  participantId: string;
  platform: PlatformName;
  handle: string;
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
}) {
  const { rows } = await query(
    `INSERT INTO platform_stats (
       participant_id, platform, handle, current_rating, highest_rating, rank,
       total_solved, contest_count, rating_history, difficulty_stats, extra_stats,
       is_mock_data, last_synced_at, sync_status, error_message, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, FALSE, $12, $13, $14, NOW())
     ON CONFLICT (participant_id, platform) DO UPDATE SET
       handle = EXCLUDED.handle,
       current_rating = COALESCE(EXCLUDED.current_rating, platform_stats.current_rating),
       highest_rating = COALESCE(EXCLUDED.highest_rating, platform_stats.highest_rating),
       rank = CASE WHEN EXCLUDED.rank <> '' THEN EXCLUDED.rank ELSE platform_stats.rank END,
       total_solved = COALESCE(EXCLUDED.total_solved, platform_stats.total_solved),
       contest_count = COALESCE(EXCLUDED.contest_count, platform_stats.contest_count),
       rating_history = CASE WHEN jsonb_array_length(EXCLUDED.rating_history) > 0 THEN EXCLUDED.rating_history ELSE platform_stats.rating_history END,
       difficulty_stats = CASE WHEN EXCLUDED.difficulty_stats <> '{}'::jsonb THEN EXCLUDED.difficulty_stats ELSE platform_stats.difficulty_stats END,
       extra_stats = CASE WHEN EXCLUDED.extra_stats <> '{}'::jsonb THEN EXCLUDED.extra_stats ELSE platform_stats.extra_stats END,
       is_mock_data = FALSE,
       last_synced_at = COALESCE(EXCLUDED.last_synced_at, platform_stats.last_synced_at),
       sync_status = EXCLUDED.sync_status,
       error_message = EXCLUDED.error_message,
       updated_at = NOW()
     RETURNING *`,
    [
      params.participantId,
      params.platform,
      params.handle,
      params.currentRating ?? null,
      params.highestRating ?? null,
      params.rank ?? "",
      params.totalSolved ?? null,
      params.contestCount ?? null,
      JSON.stringify(params.ratingHistory ?? []),
      JSON.stringify(params.difficultyStats ?? {}),
      JSON.stringify(params.extraStats ?? {}),
      params.touchSyncedAt ? new Date().toISOString() : null,
      params.syncStatus,
      params.errorMessage ?? "",
    ]
  );
  return rows[0];
}

export async function syncCodeforces(participantId: string, handle: string) {
  if (!handle) {
    return upsertStat({
      participantId,
      platform: "CODEFORCES",
      handle: "",
      syncStatus: "UNAVAILABLE",
      errorMessage: "No Codeforces handle configured",
    });
  }

  try {
    const infoRes = (await fetchJson(
      `${env.codeforcesApiBase}/user.info?handles=${encodeURIComponent(handle)}`
    )) as { status: string; result?: Array<{ rating?: number; maxRating?: number; rank?: string }> };

    if (infoRes.status !== "OK" || !infoRes.result?.[0]) {
      throw new Error("Codeforces user not found");
    }

    const user = infoRes.result[0];
    const ratingRes = (await fetchJson(
      `${env.codeforcesApiBase}/user.rating?handle=${encodeURIComponent(handle)}`
    )) as {
      status: string;
      result?: Array<{ contestName: string; ratingUpdateTimeSeconds: number; newRating: number }>;
    };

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
      const statusRes = (await fetchJson(
        `${env.codeforcesApiBase}/user.status?handle=${encodeURIComponent(handle)}&from=1&count=1000`
      )) as {
        status: string;
        result?: Array<{ verdict?: string; problem?: { contestId?: number; index?: string; name?: string } }>;
      };
      if (statusRes.status === "OK" && Array.isArray(statusRes.result)) {
        const solved = new Set<string>();
        for (const sub of statusRes.result) {
          if (sub.verdict === "OK" && sub.problem) {
            solved.add(`${sub.problem.contestId ?? ""}-${sub.problem.index ?? sub.problem.name ?? ""}`);
          }
        }
        totalSolved = solved.size;
      }
    } catch {
      // Leave null if rate-limited
    }

    return upsertStat({
      participantId,
      platform: "CODEFORCES",
      handle,
      currentRating: user.rating ?? null,
      highestRating: user.maxRating ?? null,
      rank: user.rank ?? "",
      totalSolved,
      contestCount: ratingRes.result?.length ?? null,
      ratingHistory,
      syncStatus: "SYNCED",
      touchSyncedAt: true,
    });
  } catch (err) {
    return upsertStat({
      participantId,
      platform: "CODEFORCES",
      handle,
      syncStatus: "UNAVAILABLE",
      errorMessage: err instanceof Error ? err.message : "Codeforces sync failed",
    });
  }
}

export async function syncLeetCode(participantId: string, handle: string) {
  if (!handle) {
    return upsertStat({
      participantId,
      platform: "LEETCODE",
      handle: "",
      syncStatus: "UNAVAILABLE",
      errorMessage: "No LeetCode handle configured",
    });
  }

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
    const data = (await fetchJson(env.leetcodeGraphqlUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: queryGql, variables: { username: handle } }),
    })) as {
      data?: {
        matchedUser?: {
          profile?: { ranking?: number };
          submitStatsGlobal?: { acSubmissionNum?: Array<{ difficulty: string; count: number }> };
        };
        userContestRanking?: { rating?: number; attendedContestsCount?: number };
      };
    };

    const user = data?.data?.matchedUser;
    if (!user) throw new Error("LeetCode user not found or API blocked");

    const counts = user.submitStatsGlobal?.acSubmissionNum ?? [];
    const byDiff = Object.fromEntries(counts.map((c) => [c.difficulty.toLowerCase(), c.count]));
    const rating = data?.data?.userContestRanking?.rating
      ? Math.round(data.data.userContestRanking.rating)
      : null;

    return upsertStat({
      participantId,
      platform: "LEETCODE",
      handle,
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
      touchSyncedAt: true,
    });
  } catch (err) {
    return upsertStat({
      participantId,
      platform: "LEETCODE",
      handle,
      syncStatus: "UNAVAILABLE",
      errorMessage: err instanceof Error ? err.message : "LeetCode sync unavailable",
    });
  }
}

export async function syncGitHub(participantId: string, handle: string) {
  if (!handle) {
    return upsertStat({
      participantId,
      platform: "GITHUB",
      handle: "",
      syncStatus: "UNAVAILABLE",
      errorMessage: "No GitHub username configured",
    });
  }

  try {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "kaizen-arena",
    };
    if (env.githubToken) headers.Authorization = `Bearer ${env.githubToken}`;

    const user = (await fetchJson(`https://api.github.com/users/${encodeURIComponent(handle)}`, {
      headers,
    })) as { public_repos?: number };

    const repos = (await fetchJson(
      `https://api.github.com/users/${encodeURIComponent(handle)}/repos?per_page=100&sort=updated`,
      { headers }
    )) as Array<{ stargazers_count?: number; language?: string | null }>;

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

    return upsertStat({
      participantId,
      platform: "GITHUB",
      handle,
      extraStats: { publicRepos: user.public_repos ?? 0, totalStars, languages },
      syncStatus: "SYNCED",
      touchSyncedAt: true,
    });
  } catch (err) {
    return upsertStat({
      participantId,
      platform: "GITHUB",
      handle,
      syncStatus: "UNAVAILABLE",
      errorMessage: err instanceof Error ? err.message : "GitHub sync unavailable",
    });
  }
}

export async function syncCodeChef(participantId: string, handle: string) {
  return upsertStat({
    participantId,
    platform: "CODECHEF",
    handle,
    syncStatus: "UNAVAILABLE",
    errorMessage: handle
      ? "CodeChef public API is unavailable without official partner access"
      : "No CodeChef handle configured",
  });
}

export async function syncHackerRank(participantId: string, handle: string) {
  if (!handle) {
    return upsertStat({
      participantId,
      platform: "HACKERRANK",
      handle: "",
      syncStatus: "UNAVAILABLE",
      errorMessage: "No HackerRank handle configured",
    });
  }

  try {
    const badgesRes = (await fetchJson(
      `https://www.hackerrank.com/rest/hackers/${encodeURIComponent(handle)}/badges`,
      { headers: { "User-Agent": "kaizen-arena", Accept: "application/json" } }
    )) as { models?: Array<{ badge_name?: string; stars?: number; solved?: number }> };

    const models = Array.isArray(badgesRes?.models) ? badgesRes.models : [];
    const totalStars = models.reduce((sum, b) => sum + (b.stars ?? 0), 0);
    const totalSolved = models.reduce((sum, b) => sum + (b.solved ?? 0), 0);

    return upsertStat({
      participantId,
      platform: "HACKERRANK",
      handle,
      totalSolved: totalSolved > 0 ? totalSolved : null,
      rank: totalStars > 0 ? `${totalStars}★ badges` : "",
      extraStats: { badgesCount: models.length, totalStars },
      syncStatus: "SYNCED",
      touchSyncedAt: true,
    });
  } catch (err) {
    return upsertStat({
      participantId,
      platform: "HACKERRANK",
      handle,
      syncStatus: "UNAVAILABLE",
      errorMessage: err instanceof Error ? err.message : "HackerRank public stats unavailable",
    });
  }
}

export async function syncGeeksforGeeks(participantId: string, handle: string) {
  if (!handle) {
    return upsertStat({
      participantId,
      platform: "GEEKSFORGEEKS",
      handle: "",
      syncStatus: "UNAVAILABLE",
      errorMessage: "No GeeksforGeeks handle configured",
    });
  }

  try {
    const res = (await fetchJson(
      `https://practiceapi.geeksforgeeks.org/api/vr/user-profile/${encodeURIComponent(handle)}/`,
      { headers: { "User-Agent": "kaizen-arena", Accept: "application/json" } }
    )) as {
      data?: {
        total_problems_solved?: number;
        coding_score?: number;
        institute_rank?: string | number;
      };
    };

    if (!res?.data) {
      throw new Error("GeeksforGeeks profile unavailable");
    }

    return upsertStat({
      participantId,
      platform: "GEEKSFORGEEKS",
      handle,
      currentRating: res.data.coding_score ?? null,
      highestRating: res.data.coding_score ?? null,
      rank: res.data.institute_rank ? `Rank #${res.data.institute_rank}` : "",
      totalSolved: res.data.total_problems_solved ?? null,
      syncStatus: "SYNCED",
      touchSyncedAt: true,
    });
  } catch (err) {
    return upsertStat({
      participantId,
      platform: "GEEKSFORGEEKS",
      handle,
      syncStatus: "UNAVAILABLE",
      errorMessage: err instanceof Error ? err.message : "GeeksforGeeks public stats unavailable",
    });
  }
}

export async function syncAllPlatformsForParticipant(participantId: string, platforms?: PlatformName[]) {
  const { rows } = await query<{
    id: string;
    codeforces_handle: string;
    codechef_handle: string;
    leetcode_handle: string;
    hackerrank_handle: string;
    gfg_handle: string;
    github_username: string;
  }>(
    `SELECT id, codeforces_handle, codechef_handle, leetcode_handle, hackerrank_handle, gfg_handle, github_username
     FROM participant_profiles WHERE id = $1`,
    [participantId]
  );
  const profile = rows[0];
  if (!profile) throw new Error("Participant profile not found");

  const targets =
    platforms ??
    (["CODEFORCES", "CODECHEF", "LEETCODE", "HACKERRANK", "GEEKSFORGEEKS", "GITHUB"] as PlatformName[]);
  return Promise.all(
    targets.map((platform) => {
      switch (platform) {
        case "CODEFORCES":
          return syncCodeforces(participantId, profile.codeforces_handle);
        case "CODECHEF":
          return syncCodeChef(participantId, profile.codechef_handle);
        case "LEETCODE":
          return syncLeetCode(participantId, profile.leetcode_handle);
        case "HACKERRANK":
          return syncHackerRank(participantId, profile.hackerrank_handle);
        case "GEEKSFORGEEKS":
          return syncGeeksforGeeks(participantId, profile.gfg_handle);
        case "GITHUB":
          return syncGitHub(participantId, profile.github_username);
      }
    })
  );
}
