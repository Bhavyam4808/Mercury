export type UserRole = "ADMIN" | "OWNER" | "PARTICIPANT";
export type ParticipantAuctionStatus = "AVAILABLE" | "LIVE" | "SOLD" | "UNSOLD" | "WITHDRAWN" | "HIDDEN";
export type AuctionStatus = "CREATED" | "SCHEDULED" | "LIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";
export type EventPhase =
  | "REGISTRATION"
  | "PROFILE_VERIFICATION"
  | "AUCTION_PREPARATION"
  | "LIVE_AUCTION"
  | "COMPLETED";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  ownerNumber?: number | null;
}

export interface RatingPoint {
  date: string;
  rating: number;
  contestName?: string;
}

export interface PlatformStat {
  id: string;
  platform: "CODEFORCES" | "CODECHEF" | "LEETCODE" | "GITHUB" | "HACKERRANK" | "GEEKSFORGEEKS";
  handle: string;
  currentRating: number | null;
  highestRating: number | null;
  rank: string;
  totalSolved: number | null;
  contestCount: number | null;
  ratingHistory: RatingPoint[];
  difficultyStats?: { easy?: number; medium?: number; hard?: number };
  extraStats?: { publicRepos?: number; totalStars?: number; languages?: string[]; badgesCount?: number };
  isMockData: boolean;
  lastSyncedAt: string | null;
  syncStatus: "SYNCED" | "UNAVAILABLE" | "ERROR" | "PENDING";
  errorMessage: string;
}

export interface PlatformLinks {
  codeforces: string | null;
  codechef: string | null;
  leetcode: string | null;
  hackerrank: string | null;
  geeksforgeeks: string | null;
  github: string | null;
}

export interface ParticipantItem {
  id: string;
  participantId: string;
  displayName: string;
  avatar: string;
  bio: string;
  codeforcesHandle: string;
  codechefHandle: string;
  leetcodeHandle: string;
  hackerrankHandle?: string;
  gfgHandle?: string;
  githubUsername: string;
  platformLinks?: PlatformLinks;
  profileVerified: boolean;
  auctionStatus: ParticipantAuctionStatus;
  ownerId?: { id: string; name: string; ownerNumber?: number | null } | null;
  acquiredPrice: number;
  statsSummary?: {
    codeforcesRating: number | null;
    codeforcesMaxRating: number | null;
    leetcodeRating: number | null;
    codechefRating: number | null;
    githubRepos: number | null;
    totalSolved: number;
    maxRating: number;
  };
  activeAuction?: {
    id: string;
    status: AuctionStatus;
    currentBid: number;
    startingBid: number;
  } | null;
}

export interface OwnerWalletData {
  ownerId: string;
  initialBalance: number;
  balance: number;
  reservedBalance: number;
  availableBalance: number;
  totalSpent: number;
  acquiredCount: number;
}

export interface OwnerSummary {
  id: string;
  name: string;
  email: string;
  ownerNumber: number;
  isActive: boolean;
  initialBalance: number;
  balance: number;
  reservedBalance: number;
  availableBalance: number;
  totalSpent: number;
  acquiredCount: number;
}

export interface OwnerInviteItem {
  id: string;
  email: string;
  ownerName: string;
  ownerNumber: number | null;
  initialBalance: number | null;
  claimedUserId: string | null;
  claimedUserName: string | null;
  claimedAt: string | null;
  createdAt: string;
}

export interface AuctionItem {
  id: string;
  status: AuctionStatus;
  startingBid: number;
  currentBid: number;
  minimumIncrement: number;
  durationSeconds: number;
  startedAt: string | null;
  endsAt: string | null;
  pausedRemainingMs: number | null;
  finalPrice: number | null;
  queueOrder: number;
  participant: {
    id: string;
    participantId: string;
    displayName: string;
    avatar: string;
    codeforcesHandle: string;
    codechefHandle: string;
    leetcodeHandle: string;
    hackerrankHandle?: string;
    gfgHandle?: string;
    githubUsername: string;
    profileVerified: boolean;
    auctionStatus: ParticipantAuctionStatus;
  };
  currentBidder: { id: string; name: string; ownerNumber?: number | null } | null;
  winner: { id: string; name: string; ownerNumber?: number | null } | null;
}

export interface BidItem {
  id: string;
  auctionId: string;
  amount: number;
  timestamp: string;
  status: string;
  owner: { id: string; name: string; ownerNumber?: number | null };
  participant?: { id: string; displayName: string; participantId: string };
}
