export type CodingPlatformKey =
  | "codeforces"
  | "codechef"
  | "leetcode"
  | "hackerrank"
  | "geeksforgeeks"
  | "github";

export interface PlatformFieldMeta {
  key:
    | "codeforcesHandle"
    | "leetcodeHandle"
    | "codechefHandle"
    | "hackerrankHandle"
    | "gfgHandle"
    | "githubUsername";
  platform: CodingPlatformKey;
  statPlatform: "CODEFORCES" | "LEETCODE" | "CODECHEF" | "HACKERRANK" | "GEEKSFORGEEKS" | "GITHUB";
  label: string;
  shortLabel: string;
  placeholder: string;
  urlBuilder: (handle: string) => string;
}

export const CODING_PLATFORMS: PlatformFieldMeta[] = [
  {
    key: "codeforcesHandle",
    platform: "codeforces",
    statPlatform: "CODEFORCES",
    label: "Codeforces handle or profile URL",
    shortLabel: "Codeforces",
    placeholder: "tourist or https://codeforces.com/profile/tourist",
    urlBuilder: (h) => `https://codeforces.com/profile/${encodeURIComponent(h)}`,
  },
  {
    key: "leetcodeHandle",
    platform: "leetcode",
    statPlatform: "LEETCODE",
    label: "LeetCode username or profile URL",
    shortLabel: "LeetCode",
    placeholder: "username or https://leetcode.com/u/username/",
    urlBuilder: (h) => `https://leetcode.com/u/${encodeURIComponent(h)}/`,
  },
  {
    key: "codechefHandle",
    platform: "codechef",
    statPlatform: "CODECHEF",
    label: "CodeChef handle or profile URL",
    shortLabel: "CodeChef",
    placeholder: "username or https://www.codechef.com/users/username",
    urlBuilder: (h) => `https://www.codechef.com/users/${encodeURIComponent(h)}`,
  },
  {
    key: "hackerrankHandle",
    platform: "hackerrank",
    statPlatform: "HACKERRANK",
    label: "HackerRank handle or profile URL",
    shortLabel: "HackerRank",
    placeholder: "username or https://www.hackerrank.com/profile/username",
    urlBuilder: (h) => `https://www.hackerrank.com/profile/${encodeURIComponent(h)}`,
  },
  {
    key: "gfgHandle",
    platform: "geeksforgeeks",
    statPlatform: "GEEKSFORGEEKS",
    label: "GeeksforGeeks handle or profile URL",
    shortLabel: "GeeksforGeeks",
    placeholder: "username or https://www.geeksforgeeks.org/user/username/",
    urlBuilder: (h) => `https://www.geeksforgeeks.org/user/${encodeURIComponent(h)}/`,
  },
  {
    key: "githubUsername",
    platform: "github",
    statPlatform: "GITHUB",
    label: "GitHub username or profile URL",
    shortLabel: "GitHub",
    placeholder: "username or https://github.com/username",
    urlBuilder: (h) => `https://github.com/${encodeURIComponent(h)}`,
  },
];

export function getPlatformProfileUrl(
  handleOrUrl: string | undefined | null,
  platform: CodingPlatformKey | string
): string | null {
  const raw = (handleOrUrl ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;

  const normalizedKey = platform.toLowerCase();
  const meta = CODING_PLATFORMS.find(
    (p) => p.platform === normalizedKey || p.statPlatform.toLowerCase() === normalizedKey
  );
  if (!meta) return null;
  return meta.urlBuilder(raw.replace(/^@+/, ""));
}
