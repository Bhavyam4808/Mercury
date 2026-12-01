import { query } from "../config/db.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { writeAuditLog } from "../repositories/auditRepository.js";
import { CodeforcesAdapter } from "../integrations/codeforces/codeforces.adapter.js";
import { CodeChefAdapter } from "../integrations/codechef/codechef.adapter.js";
import { HackerRankAdapter } from "../integrations/hackerrank/hackerrank.adapter.js";
import { LeetCodeAdapter } from "../integrations/leetcode/leetcode.adapter.js";
import { GitHubAdapter } from "../integrations/github/github.adapter.js";
import type {
  FetchOptions,
  PlatformAdapter,
  PlatformFetchResult,
  PlatformName,
} from "../integrations/types.js";

export type { PlatformName, PlatformFetchResult, FetchOptions };

const ADAPTERS: Record<PlatformName, PlatformAdapter> = {
  CODEFORCES: new CodeforcesAdapter(),
  CODECHEF: new CodeChefAdapter(),
  HACKERRANK: new HackerRankAdapter(),
  LEETCODE: new LeetCodeAdapter(),
  GITHUB: new GitHubAdapter(),
};

const MIN_INTERVAL_MS: Record<PlatformName, number> = {
  CODEFORCES: 500,
  LEETCODE: 500,
  GITHUB: 300,
  CODECHEF: 200,
  HACKERRANK: 200,
};

const CACHE_TTL_MS = 5 * 60 * 1000;

export class PlatformService {
  private lastCallAt = new Map<PlatformName, number>();
  private cache = new Map<string, { expiresAt: number; result: PlatformFetchResult }>();

  getAdapter(platform: PlatformName): PlatformAdapter {
    return ADAPTERS[platform];
  }

  validateProfileUrl(platform: PlatformName, url: string): boolean {
    return this.getAdapter(platform).validateProfileUrl(url);
  }

  private async enforceRateLimit(platform: PlatformName): Promise<void> {
    const minInterval = MIN_INTERVAL_MS[platform] ?? 300;
    const prev = this.lastCallAt.get(platform) ?? 0;
    const waitMs = minInterval - (Date.now() - prev);
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    this.lastCallAt.set(platform, Date.now());
  }

  async fetchWithRateLimitAndCache(
    platform: PlatformName,
    handle: string,
    options?: FetchOptions & { bypassCache?: boolean }
  ): Promise<PlatformFetchResult> {
    const cacheKey = `${platform}:${handle.trim().toLowerCase()}`;
    if (!options?.bypassCache && handle.trim()) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.result;
      }
    }

    await this.enforceRateLimit(platform);
    const result = await this.getAdapter(platform).fetchProfile(handle, options);
    if (result.syncStatus === "SYNCED" && handle.trim()) {
      this.cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result });
    }
    return result;
  }

  async upsertStat(participantId: string, params: PlatformFetchResult) {
    // HACKERRANK is documented in DB_HANDOFF.md until platform_stats CHECK constraint is updated
    try {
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
          participantId,
          params.platform,
          params.handle,
          params.currentRating ?? null,
          params.highestRating ?? null,
          params.rank ?? "",
          params.totalSolved ?? null,
          params.contestCount ?? null,
          JSON.stringify(params.ratingHistory ?? []),
          JSON.stringify(params.difficultyStats ?? {}),
          JSON.stringify({
            ...(params.extraStats ?? {}),
            ...(params.profileUrl ? { profileUrl: params.profileUrl } : {}),
          }),
          params.touchSyncedAt ? new Date().toISOString() : null,
          params.syncStatus,
          params.errorMessage ?? "",
        ]
      );
      return rows[0];
    } catch (err) {
      if (
        params.platform === "HACKERRANK" &&
        typeof err === "object" &&
        err !== null &&
        (err as { code?: string }).code === "23514"
      ) {
        await writeAuditLog({
          action: "PLATFORM_PROFILE_FALLBACK",
          actorId: null,
          entityType: "PlatformProfile",
          entityId: participantId,
          details: params as unknown as Record<string, unknown>,
        });
        return {
          participant_id: participantId,
          platform: params.platform,
          handle: params.handle,
          profile_url: params.profileUrl,
          sync_status: params.syncStatus,
          error_message: params.errorMessage ?? "",
          last_synced_at: params.touchSyncedAt ? new Date().toISOString() : null,
        };
      }
      throw err;
    }
  }

  async addOrUpdatePlatformProfile(params: {
    playerId: string;
    platform: PlatformName;
    handle: string;
    profileUrl?: string;
    actorId: string;
  }) {
    const url = params.profileUrl ?? this.getAdapter(params.platform).buildProfileUrl(params.handle);
    if (!this.validateProfileUrl(params.platform, url)) {
      throw new AppError(
        `Invalid ${params.platform} profile URL`,
        400,
        ERROR_CODES.VALIDATION_ERROR
      );
    }

    const colMap: Partial<Record<PlatformName, string>> = {
      CODEFORCES: "codeforces_handle",
      CODECHEF: "codechef_handle",
      LEETCODE: "leetcode_handle",
      GITHUB: "github_username",
    };
    const col = colMap[params.platform];
    if (col) {
      await query(`UPDATE participant_profiles SET ${col} = $1, updated_at = NOW() WHERE id = $2`, [
        params.handle,
        params.playerId,
      ]);
    }

    const row = await this.upsertStat(params.playerId, {
      platform: params.platform,
      handle: params.handle,
      profileUrl: url,
      syncStatus: "PENDING",
      errorMessage: "",
    });

    await writeAuditLog({
      action: "PLATFORM_PROFILE_UPSERTED",
      actorId: params.actorId,
      entityType: "ParticipantProfile",
      entityId: params.playerId,
      newValue: { platform: params.platform, handle: params.handle, profileUrl: url },
    });

    return row;
  }

  async manualUpdatePlatformStats(params: {
    playerId: string;
    platform: PlatformName;
    currentRating?: number | null;
    highestRating?: number | null;
    rank?: string;
    totalSolved?: number | null;
    contestCount?: number | null;
    verified?: boolean;
    actorId: string;
  }) {
    const pRes = await query<{ id: string }>(
      "SELECT id FROM participant_profiles WHERE id = $1",
      [params.playerId]
    );
    if (!pRes.rows[0]) {
      throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
    }

    const existing = await query<{ handle: string }>(
      "SELECT handle FROM platform_stats WHERE participant_id = $1 AND platform = $2",
      [params.playerId, params.platform]
    );
    const handle = existing.rows[0]?.handle ?? "";

    const stat = await this.upsertStat(params.playerId, {
      platform: params.platform,
      handle,
      profileUrl: handle ? this.getAdapter(params.platform).buildProfileUrl(handle) : "",
      currentRating: params.currentRating,
      highestRating: params.highestRating,
      rank: params.rank,
      totalSolved: params.totalSolved,
      contestCount: params.contestCount,
      syncStatus: "SYNCED",
      errorMessage: "",
      touchSyncedAt: true,
    });

    if (typeof params.verified === "boolean") {
      await query(
        "UPDATE participant_profiles SET profile_verified = $1, updated_at = NOW() WHERE id = $2",
        [params.verified, params.playerId]
      );
    }

    await writeAuditLog({
      action: "PLATFORM_STATS_MANUAL_UPDATE",
      actorId: params.actorId,
      entityType: "ParticipantProfile",
      entityId: params.playerId,
      newValue: {
        platform: params.platform,
        currentRating: params.currentRating,
        highestRating: params.highestRating,
        verified: params.verified,
      },
    });

    return stat;
  }

  async getPlayerPlatformProfiles(playerId: string) {
    const { rows } = await query(
      "SELECT * FROM platform_stats WHERE participant_id = $1 ORDER BY platform ASC",
      [playerId]
    );
    return rows;
  }

  async getPlayerSyncStatus(playerId: string) {
    const { rows } = await query<{
      platform: string;
      handle: string;
      sync_status: string;
      last_synced_at: string | null;
      error_message: string;
    }>(
      "SELECT platform, handle, sync_status, last_synced_at, error_message FROM platform_stats WHERE participant_id = $1 ORDER BY platform ASC",
      [playerId]
    );
    return rows.map((r) => ({
      platform: r.platform,
      handle: r.handle,
      syncStatus: r.sync_status,
      lastSyncedAt: r.last_synced_at,
      syncError: r.error_message,
    }));
  }

  async syncAllPlatformsForParticipant(
    participantId: string,
    platforms?: PlatformName[],
    options?: FetchOptions & { bypassCache?: boolean }
  ) {
    const { rows } = await query<{
      id: string;
      codeforces_handle: string;
      codechef_handle: string;
      leetcode_handle: string;
      github_username: string;
    }>(
      "SELECT id, codeforces_handle, codechef_handle, leetcode_handle, github_username FROM participant_profiles WHERE id = $1",
      [participantId]
    );
    const profile = rows[0];
    if (!profile) throw new AppError("Participant profile not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);

    const handleMap: Record<PlatformName, string> = {
      CODEFORCES: profile.codeforces_handle,
      CODECHEF: profile.codechef_handle,
      LEETCODE: profile.leetcode_handle,
      GITHUB: profile.github_username,
      HACKERRANK: "",
    };

    const targets =
      platforms ?? (["CODEFORCES", "CODECHEF", "LEETCODE", "GITHUB"] as PlatformName[]);

    const settled = await Promise.allSettled(
      targets.map(async (platform) => {
        const fetched = await this.fetchWithRateLimitAndCache(
          platform,
          handleMap[platform] ?? "",
          options
        );
        if (fetched.syncStatus === "ERROR") {
          logger.warn("Platform sync failed for participant", {
            participantId,
            platform,
            error: fetched.errorMessage,
          });
        }
        return this.upsertStat(participantId, fetched);
      })
    );

    return settled.map((s, idx) => {
      if (s.status === "fulfilled") return s.value;
      logger.error("Unexpected platform sync rejection", {
        participantId,
        platform: targets[idx],
        message: s.reason instanceof Error ? s.reason.message : String(s.reason),
      });
      return {
        platform: targets[idx],
        sync_status: "ERROR",
        error_message: s.reason instanceof Error ? s.reason.message : "Sync failed",
      };
    });
  }

  clearCache(): void {
    this.cache.clear();
  }
}

export const platformService = new PlatformService();

export async function syncCodeforces(participantId: string, handle: string, options?: FetchOptions) {
  const res = await platformService.fetchWithRateLimitAndCache("CODEFORCES", handle, options);
  return platformService.upsertStat(participantId, res);
}

export async function syncLeetCode(participantId: string, handle: string, options?: FetchOptions) {
  const res = await platformService.fetchWithRateLimitAndCache("LEETCODE", handle, options);
  return platformService.upsertStat(participantId, res);
}

export async function syncCodeChef(participantId: string, handle: string) {
  const res = await platformService.fetchWithRateLimitAndCache("CODECHEF", handle);
  return platformService.upsertStat(participantId, res);
}

export async function syncGitHub(participantId: string, handle: string, options?: FetchOptions) {
  const res = await platformService.fetchWithRateLimitAndCache("GITHUB", handle, options);
  return platformService.upsertStat(participantId, res);
}

export async function syncAllPlatformsForParticipant(
  participantId: string,
  platforms?: PlatformName[],
  options?: FetchOptions
) {
  return platformService.syncAllPlatformsForParticipant(participantId, platforms, options);
}
