import { ERROR_CODES } from "../utils/errors.js";

const paginationParams = [
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
];

const standardErrors = {
  "400": { $ref: "#/components/responses/ErrorResponse" },
  "401": { $ref: "#/components/responses/ErrorResponse" },
  "403": { $ref: "#/components/responses/ErrorResponse" },
  "404": { $ref: "#/components/responses/ErrorResponse" },
};

export function buildOpenApiSpec() {
  return {
    openapi: "3.0.3",
    info: {
      title: "KAIZEN Real-Time Player Auction API",
      version: "1.0.0",
      description:
        "Server-authoritative REST API for Kaizen Tech Society real-time competitive programming player auctions. KP values are integers.",
    },
    servers: [{ url: "/api/v1", description: "Versioned v1 API" }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        cookieAuth: { type: "apiKey", in: "cookie", name: "kaizen_session" },
      },
      schemas: {
        ErrorEnvelope: {
          type: "object",
          required: ["success", "error"],
          properties: {
            success: { type: "boolean", enum: [false] },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", enum: Object.values(ERROR_CODES) },
                message: { type: "string" },
                details: {},
              },
            },
          },
        },
        PlaceBidRequest: {
          type: "object",
          required: ["amount_kp", "idempotency_key"],
          properties: {
            amount_kp: { type: "integer", minimum: 1 },
            idempotency_key: { type: "string", minLength: 4, maxLength: 128 },
          },
        },
      },
      responses: {
        ErrorResponse: {
          description: "Standard error envelope",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
            },
          },
        },
      },
    },
    security: [{ cookieAuth: [] }, { bearerAuth: [] }],
    paths: {
      "/health": {
        get: {
          tags: ["System"],
          summary: "Liveness check",
          security: [],
          responses: { "200": { description: "Service is healthy" } },
        },
      },
      "/ready": {
        get: {
          tags: ["System"],
          summary: "Readiness check (verifies PostgreSQL connectivity)",
          security: [],
          responses: {
            "200": { description: "Database connected" },
            "503": { description: "Database unavailable" },
          },
        },
      },
      "/auth/session": {
        post: {
          tags: ["Auth"],
          summary: "Create authenticated session via email/password or Supabase Bearer/access_token",
          security: [],
          responses: { "200": { description: "Session created" }, ...standardErrors },
        },
      },
      "/auth/me": {
        get: {
          tags: ["Auth"],
          summary: "Get current authenticated user and active team membership",
          responses: { "200": { description: "Current user" }, ...standardErrors },
        },
      },
      "/auth/logout": {
        post: {
          tags: ["Auth"],
          summary: "Clear session cookie",
          responses: { "200": { description: "Logged out" } },
        },
      },
      "/users": {
        get: {
          tags: ["Users"],
          summary: "List users (ADMIN only)",
          parameters: [
            ...paginationParams,
            { name: "role", in: "query", schema: { type: "string" } },
            { name: "isActive", in: "query", schema: { type: "boolean" } },
            { name: "search", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Paginated users" }, ...standardErrors },
        },
      },
      "/users/{userId}": {
        get: {
          tags: ["Users"],
          summary: "Get user details (self, ADMIN, or OWNER)",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "User details" }, ...standardErrors },
        },
        patch: {
          tags: ["Users"],
          summary: "Update user name/active flag (ADMIN only, audited)",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Updated user" }, ...standardErrors },
        },
      },
      "/users/{userId}/role": {
        patch: {
          tags: ["Users"],
          summary: "Update user role (OWNER only, audited)",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Role updated" }, ...standardErrors },
        },
      },
      "/teams": {
        post: {
          tags: ["Teams"],
          summary: "Create team account and initial wallet (ADMIN only)",
          responses: { "201": { description: "Team created" }, ...standardErrors },
        },
        get: {
          tags: ["Teams"],
          summary: "List teams visible to caller",
          parameters: paginationParams,
          responses: { "200": { description: "Paginated teams" }, ...standardErrors },
        },
      },
      "/teams/{teamId}": {
        get: {
          tags: ["Teams"],
          summary: "Get team details (own team or OWNER/ADMIN)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Team details" }, ...standardErrors },
        },
        patch: {
          tags: ["Teams"],
          summary: "Update team details (ADMIN only)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Team updated" }, ...standardErrors },
        },
      },
      "/teams/{teamId}/members": {
        get: {
          tags: ["Teams"],
          summary: "List team members",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Team members" }, ...standardErrors },
        },
        post: {
          tags: ["Teams"],
          summary: "Assign member to team (ADMIN only, 1 active team per user)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "201": { description: "Member added" }, ...standardErrors },
        },
      },
      "/teams/{teamId}/members/{userId}": {
        delete: {
          tags: ["Teams"],
          summary: "Remove team member (ADMIN only)",
          parameters: [
            { name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
            { name: "userId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          ],
          responses: { "200": { description: "Member removed" }, ...standardErrors },
        },
      },
      "/teams/{teamId}/wallet": {
        get: {
          tags: ["Teams", "KP Wallet"],
          summary: "Get team KP wallet (own team or OWNER/ADMIN)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Wallet summary" }, ...standardErrors },
        },
      },
      "/teams/{teamId}/transactions": {
        get: {
          tags: ["Teams", "KP Wallet"],
          summary: "Get paginated team KP transactions",
          parameters: [
            { name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
            ...paginationParams,
          ],
          responses: { "200": { description: "Paginated transactions" }, ...standardErrors },
        },
      },
      "/players": {
        post: {
          tags: ["Players"],
          summary: "Create player profile (ADMIN only)",
          responses: { "201": { description: "Player created" }, ...standardErrors },
        },
        get: {
          tags: ["Players"],
          summary: "List players with search, platform, rating, eligibility, and status filters",
          parameters: [
            ...paginationParams,
            { name: "search", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string" } },
            { name: "eligible", in: "query", schema: { type: "boolean" } },
            { name: "platform", in: "query", schema: { type: "string" } },
            { name: "minRating", in: "query", schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Paginated players" }, ...standardErrors },
        },
      },
      "/players/{playerId}": {
        get: {
          tags: ["Players"],
          summary: "Get full stored player profile & stats",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Player details" }, ...standardErrors },
        },
        patch: {
          tags: ["Players"],
          summary: "Update player profile/eligibility (ADMIN only)",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Player updated" }, ...standardErrors },
        },
        delete: {
          tags: ["Players"],
          summary: "Hard delete if no auction history, else soft-delete (ADMIN only)",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Deleted or soft-deleted" }, ...standardErrors },
        },
      },
      "/players/{playerId}/avatar": {
        post: {
          tags: ["Players"],
          summary: "Upload player avatar to Cloudinary (ADMIN only, image <= 2MB)",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Avatar updated" }, ...standardErrors },
        },
      },
      "/players/{playerId}/platform-profiles": {
        post: {
          tags: ["Players", "Integrations"],
          summary: "Add/update competitive programming profile URL (ADMIN only)",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "201": { description: "Profile saved" }, ...standardErrors },
        },
        get: {
          tags: ["Players", "Integrations"],
          summary: "List stored competitive programming profiles",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Platform profiles" }, ...standardErrors },
        },
      },
      "/players/{playerId}/platform-profiles/{platform}": {
        patch: {
          tags: ["Players", "Integrations"],
          summary: "Manual Admin stats update & verification",
          parameters: [
            { name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
            { name: "platform", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "Stats updated" }, ...standardErrors },
        },
      },
      "/players/{playerId}/sync": {
        post: {
          tags: ["Players", "Integrations"],
          summary: "Trigger platform profile sync (ADMIN only)",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Sync results" }, ...standardErrors },
        },
      },
      "/players/{playerId}/sync-status": {
        get: {
          tags: ["Players", "Integrations"],
          summary: "Get per-platform sync status and lastSyncedAt",
          parameters: [{ name: "playerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Sync status list" }, ...standardErrors },
        },
      },
      "/auctions": {
        post: {
          tags: ["Auctions"],
          summary: "Create auction in DRAFT state (ADMIN only)",
          responses: { "201": { description: "Auction created" }, ...standardErrors },
        },
        get: {
          tags: ["Auctions"],
          summary: "List auctions (paginated)",
          parameters: paginationParams,
          responses: { "200": { description: "Paginated auctions" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}": {
        get: {
          tags: ["Auctions"],
          summary: "Get auction details",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction details" }, ...standardErrors },
        },
        patch: {
          tags: ["Auctions"],
          summary: "Update auction config before start (ADMIN only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction updated" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/players": {
        post: {
          tags: ["Auctions"],
          summary: "Assign eligible player to auction (ADMIN only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Player assigned" }, ...standardErrors },
        },
        get: {
          tags: ["Auctions"],
          summary: "Get queued/active players for auction",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction players" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/queue": {
        patch: {
          tags: ["Auctions"],
          summary: "Reorder auction queue before start (ADMIN only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Queue reordered" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/prepare": {
        post: {
          tags: ["Auctions"],
          summary: "Validate preconditions and transition DRAFT -> READY (ADMIN only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction READY" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/results": {
        get: {
          tags: ["Auctions"],
          summary: "Get auction results (SOLD/UNSOLD, winner, finalPriceKp)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction results" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/current": {
        get: {
          tags: ["Auctions"],
          summary: "Get current player, highest bid, deadline, and authoritative serverTime",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Current state" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/start": {
        post: {
          tags: ["Auctions (Owner)"],
          summary: "Start READY auction (OWNER only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction LIVE" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/pause": {
        post: {
          tags: ["Auctions (Owner)"],
          summary: "Pause LIVE auction (OWNER only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction PAUSED" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/resume": {
        post: {
          tags: ["Auctions (Owner)"],
          summary: "Resume PAUSED auction (OWNER only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction LIVE" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/next-player": {
        post: {
          tags: ["Auctions (Owner)"],
          summary: "Finalize current and start next READY player (OWNER only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Next player started" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/end": {
        post: {
          tags: ["Auctions (Owner)"],
          summary: "End auction applying configured endAuctionPolicy (OWNER only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Auction COMPLETED" }, ...standardErrors },
        },
      },
      "/auctions/{auctionId}/bids": {
        post: {
          tags: ["Bidding"],
          summary: "Place atomic bid (TEAM_MANAGEMENT only)",
          parameters: [{ name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/PlaceBidRequest" } } },
          },
          responses: {
            "201": { description: "Bid accepted" },
            "200": { description: "Deduplicated idempotent replay" },
            ...standardErrors,
          },
        },
        get: {
          tags: ["Bidding"],
          summary: "List auction bids (paginated, gap-free bidSequence)",
          parameters: [
            { name: "auctionId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
            ...paginationParams,
          ],
          responses: { "200": { description: "Paginated bids" }, ...standardErrors },
        },
      },
      "/owner/dashboard": {
        get: {
          tags: ["Owner Workspace"],
          summary: "Owner dashboard overview, live auction, team balances, assignments (OWNER only)",
          responses: { "200": { description: "Dashboard data" }, ...standardErrors },
        },
      },
      "/owner/auction-activity": {
        get: {
          tags: ["Owner Workspace"],
          summary: "Paginated live & historical auction activity (OWNER only)",
          parameters: paginationParams,
          responses: { "200": { description: "Paginated activity" }, ...standardErrors },
        },
      },
      "/owner/transactions": {
        get: {
          tags: ["Owner Workspace"],
          summary: "Paginated KP transactions across teams (OWNER only)",
          parameters: [
            ...paginationParams,
            { name: "teamId", in: "query", schema: { type: "string", format: "uuid" } },
            { name: "type", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Paginated transactions" }, ...standardErrors },
        },
      },
      "/team/workspace": {
        get: {
          tags: ["Team Workspace"],
          summary: "Authenticated team workspace (TEAM_MANAGEMENT only, derived from membership)",
          responses: { "200": { description: "Team workspace" }, ...standardErrors },
        },
      },
      "/team/players": {
        get: {
          tags: ["Team Workspace"],
          summary: "Team purchased players (paginated, TEAM_MANAGEMENT only)",
          parameters: paginationParams,
          responses: { "200": { description: "Purchased players" }, ...standardErrors },
        },
      },
      "/team/transactions": {
        get: {
          tags: ["Team Workspace"],
          summary: "Team KP transactions (paginated, TEAM_MANAGEMENT only)",
          parameters: paginationParams,
          responses: { "200": { description: "Team transactions" }, ...standardErrors },
        },
      },
      "/team/statistics": {
        get: {
          tags: ["Team Workspace"],
          summary: "Team auction & CP statistics (TEAM_MANAGEMENT only)",
          responses: { "200": { description: "Team statistics" }, ...standardErrors },
        },
      },
      "/admin/teams/{teamId}/allocate-kp": {
        post: {
          tags: ["KP Admin"],
          summary: "Allocate initial KP before auction starts (ADMIN only)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "201": { description: "KP allocated" }, ...standardErrors },
        },
      },
      "/admin/teams/{teamId}/adjust-kp": {
        post: {
          tags: ["KP Admin"],
          summary: "Idempotent manual KP adjustment (ADMIN only)",
          parameters: [{ name: "teamId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "KP adjusted" }, ...standardErrors },
        },
      },
      "/admin/kp/reconciliation": {
        get: {
          tags: ["KP Admin"],
          summary: "Read-only wallet reconciliation report (ADMIN only)",
          responses: { "200": { description: "Reconciliation report" }, ...standardErrors },
        },
      },
      "/admin/auction-settings": {
        get: {
          tags: ["Admin"],
          summary: "Get auction settings (ADMIN only)",
          responses: { "200": { description: "Settings" }, ...standardErrors },
        },
        patch: {
          tags: ["Admin"],
          summary: "Update auction settings (ADMIN only)",
          responses: { "200": { description: "Settings updated" }, ...standardErrors },
        },
      },
      "/admin/audit-logs": {
        get: {
          tags: ["Admin"],
          summary: "Paginated append-only audit logs (ADMIN only)",
          parameters: paginationParams,
          responses: { "200": { description: "Audit logs" }, ...standardErrors },
        },
      },
    },
  };
}
