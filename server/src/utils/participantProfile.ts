import { buildPlatformLinks } from "./platforms.js";

export interface ParticipantProfileRow {
  id: string;
  user_id: string;
  participant_id: string;
  display_name: string;
  avatar: string | null;
  bio: string | null;
  codeforces_handle: string | null;
  codechef_handle: string | null;
  leetcode_handle: string | null;
  hackerrank_handle: string | null;
  gfg_handle: string | null;
  github_username: string | null;
  profile_verified: boolean;
  auction_status: string;
  owner_id: string | null;
  owner_name?: string | null;
  owner_number?: number | null;
  acquired_price: number;
  updated_at: string;
}

export function mapParticipantProfile(profile: ParticipantProfileRow) {
  return {
    id: profile.id,
    userId: profile.user_id,
    participantId: profile.participant_id,
    displayName: profile.display_name,
    avatar: profile.avatar ?? "",
    bio: profile.bio ?? "",
    codeforcesHandle: profile.codeforces_handle ?? "",
    codechefHandle: profile.codechef_handle ?? "",
    leetcodeHandle: profile.leetcode_handle ?? "",
    hackerrankHandle: profile.hackerrank_handle ?? "",
    gfgHandle: profile.gfg_handle ?? "",
    githubUsername: profile.github_username ?? "",
    platformLinks: buildPlatformLinks({
      codeforcesHandle: profile.codeforces_handle,
      codechefHandle: profile.codechef_handle,
      leetcodeHandle: profile.leetcode_handle,
      hackerrankHandle: profile.hackerrank_handle,
      gfgHandle: profile.gfg_handle,
      githubUsername: profile.github_username,
    }),
    profileVerified: profile.profile_verified,
    auctionStatus: profile.auction_status,
    ownerId: profile.owner_id
      ? {
          id: profile.owner_id,
          name: profile.owner_name ?? "",
          ownerNumber: profile.owner_number ?? null,
        }
      : null,
    acquiredPrice: profile.acquired_price,
    updatedAt: profile.updated_at,
  };
}
