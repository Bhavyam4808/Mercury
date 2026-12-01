export type CodingPlatformKey =
  | "codeforces"
  | "codechef"
  | "leetcode"
  | "hackerrank"
  | "geeksforgeeks"
  | "github";

const PLATFORM_URL_BUILDERS: Record<CodingPlatformKey, (handle: string) => string> = {
  codeforces: (h) => `https://codeforces.com/profile/${encodeURIComponent(h)}`,
  codechef: (h) => `https://www.codechef.com/users/${encodeURIComponent(h)}`,
  leetcode: (h) => `https://leetcode.com/u/${encodeURIComponent(h)}/`,
  hackerrank: (h) => `https://www.hackerrank.com/profile/${encodeURIComponent(h)}`,
  geeksforgeeks: (h) => `https://www.geeksforgeeks.org/user/${encodeURIComponent(h)}/`,
  github: (h) => `https://github.com/${encodeURIComponent(h)}`,
};

/**
 * Accepts either a raw handle (e.g. "tourist", "@tourist") or a full profile URL
 * (e.g. "https://codeforces.com/profile/tourist") and extracts the clean handle.
 */
export function normalizePlatformHandle(
  input: string | undefined | null,
  platform: CodingPlatformKey
): string {
  const raw = (input ?? "").trim();
  if (!raw) return "";

  if (!raw.includes("/") && !raw.includes(".")) {
    return raw.replace(/^@+/, "");
  }

  try {
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const url = new URL(withProto);
    const segments = url.pathname
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 0) return "";

    switch (platform) {
      case "codeforces": {
        const idx = segments.findIndex((s) => s.toLowerCase() === "profile");
        return (idx >= 0 && segments[idx + 1] ? segments[idx + 1] : segments[segments.length - 1]).replace(/^@+/, "");
      }
      case "codechef": {
        const idx = segments.findIndex((s) => s.toLowerCase() === "users");
        return (idx >= 0 && segments[idx + 1] ? segments[idx + 1] : segments[segments.length - 1]).replace(/^@+/, "");
      }
      case "leetcode": {
        const idx = segments.findIndex((s) => s.toLowerCase() === "u" || s.toLowerCase() === "profile");
        return (idx >= 0 && segments[idx + 1] ? segments[idx + 1] : segments[0]).replace(/^@+/, "");
      }
      case "hackerrank": {
        const idx = segments.findIndex((s) => s.toLowerCase() === "profile");
        return (idx >= 0 && segments[idx + 1] ? segments[idx + 1] : segments[0]).replace(/^@+/, "");
      }
      case "geeksforgeeks": {
        const idx = segments.findIndex((s) => s.toLowerCase() === "user" || s.toLowerCase() === "profile");
        return (idx >= 0 && segments[idx + 1] ? segments[idx + 1] : segments[0]).replace(/^@+/, "");
      }
      case "github":
        return segments[0].replace(/^@+/, "");
    }
  } catch {
    return raw.replace(/^@+/, "");
  }
}

export function getPlatformProfileUrl(
  handle: string | undefined | null,
  platform: CodingPlatformKey
): string | null {
  const clean = normalizePlatformHandle(handle, platform);
  if (!clean) return null;
  return PLATFORM_URL_BUILDERS[platform](clean);
}

export function buildPlatformLinks(handles: {
  codeforcesHandle?: string | null;
  codechefHandle?: string | null;
  leetcodeHandle?: string | null;
  hackerrankHandle?: string | null;
  gfgHandle?: string | null;
  githubUsername?: string | null;
}) {
  return {
    codeforces: getPlatformProfileUrl(handles.codeforcesHandle, "codeforces"),
    codechef: getPlatformProfileUrl(handles.codechefHandle, "codechef"),
    leetcode: getPlatformProfileUrl(handles.leetcodeHandle, "leetcode"),
    hackerrank: getPlatformProfileUrl(handles.hackerrankHandle, "hackerrank"),
    geeksforgeeks: getPlatformProfileUrl(handles.gfgHandle, "geeksforgeeks"),
    github: getPlatformProfileUrl(handles.githubUsername, "github"),
  };
}
