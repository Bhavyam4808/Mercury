import { Router } from "express";
import { z } from "zod";
import {
  requireAdmin,
  requireAuctionAccess,
  requireAuth,
  requireOwner,
  requireTeamManager,
  requireTeamMembership,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { bidRateLimiter } from "../../middleware/rate-limit.js";
import { validateBody, validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import { extractRequestAuditMeta } from "../../repositories/auditRepository.js";
import { listAuctionBidsPaginated, placeBid } from "../../services/bidding.service.js";
import {
  assignPlayerToAuctionV1,
  createAuctionSession,
  endAuctionWithPolicy,
  getAuctionByIdV1,
  getAuctionPlayersV1,
  getAuctionResultsV1,
  getCurrentAuctionStateV1,
  listAuctionsV1,
  mapAuctionToV1,
  nextPlayerLifecycle,
  pauseAuction,
  prepareAuctionV1,
  reorderAuctionQueueV1,
  resumeAuction,
  startAuction,
  updateAuctionConfigV1,
} from "../../services/auction-engine.service.js";

const router = Router();
router.use(requireAuth, requireAuctionAccess);

const createAuctionSchema = z.object({
  participantId: z.string().uuid(),
  startingBidKp: z.number().int().min(0).optional(),
  minimumIncrementKp: z.number().int().min(1).optional(),
  durationSeconds: z.number().int().min(5).max(300).optional(),
  queueOrder: z.number().int().min(0).optional(),
});

const patchAuctionSchema = z.object({
  startingBidKp: z.number().int().min(0).optional(),
  minimumIncrementKp: z.number().int().min(1).optional(),
  durationSeconds: z.number().int().min(5).max(300).optional(),
  queueOrder: z.number().int().min(0).optional(),
});

const addPlayerSchema = z.object({
  playerId: z.string().uuid(),
});

const reorderQueueSchema = z.object({
  items: z
    .array(
      z.object({
        auctionId: z.string().uuid(),
        queueOrder: z.number().int().min(0),
      })
    )
    .min(1),
});

const placeBidV1Schema = z.object({
  amount_kp: z.number().int().positive(),
  idempotency_key: z.string().trim().min(4).max(128),
});

// Admin routes
router.post(
  "/",
  requireAdmin,
  validateBody(createAuctionSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof createAuctionSchema>;
      const meta = extractRequestAuditMeta(req);
      const auction = await createAuctionSession({
        ...body,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction }, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.get("/", validateQuery(paginationQuerySchema), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const result = await listAuctionsV1(limit, offset);
    sendSuccess(res, { items: result.items, total: result.total, page, limit });
  } catch (err) {
    next(err);
  }
});

router.get("/:auctionId", validateUuidParam("auctionId"), async (req, res, next) => {
  try {
    const auction = await getAuctionByIdV1(String(req.params.auctionId));
    sendSuccess(res, { auction });
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/:auctionId",
  requireAdmin,
  validateUuidParam("auctionId"),
  validateBody(patchAuctionSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof patchAuctionSchema>;
      const meta = extractRequestAuditMeta(req);
      const auction = await updateAuctionConfigV1(
        String(req.params.auctionId),
        body,
        req.user!.id,
        { actorRole: req.user!.role, ...meta }
      );
      sendSuccess(res, { auction });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/players",
  requireAdmin,
  validateUuidParam("auctionId"),
  validateBody(addPlayerSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { playerId } = req.body as z.infer<typeof addPlayerSchema>;
      const meta = extractRequestAuditMeta(req);
      const auction = await assignPlayerToAuctionV1(
        String(req.params.auctionId),
        playerId,
        req.user!.id,
        { actorRole: req.user!.role, ...meta }
      );
      sendSuccess(res, { auction });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:auctionId/queue",
  requireAdmin,
  validateUuidParam("auctionId"),
  validateBody(reorderQueueSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { items } = req.body as z.infer<typeof reorderQueueSchema>;
      const meta = extractRequestAuditMeta(req);
      const auctions = await reorderAuctionQueueV1(items, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auctions });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/prepare",
  requireAdmin,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const auction = await prepareAuctionV1(String(req.params.auctionId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/:auctionId/players", validateUuidParam("auctionId"), async (req, res, next) => {
  try {
    const data = await getAuctionPlayersV1(String(req.params.auctionId));
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

router.get("/:auctionId/results", validateUuidParam("auctionId"), async (req, res, next) => {
  try {
    const data = await getAuctionResultsV1(String(req.params.auctionId));
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

router.get("/:auctionId/current", validateUuidParam("auctionId"), async (req, res, next) => {
  try {
    const data = await getCurrentAuctionStateV1(String(req.params.auctionId));
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

// Owner lifecycle routes
router.post(
  "/:auctionId/start",
  requireOwner,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const started = await startAuction(String(req.params.auctionId), req.user!.id, {
        requireReadyOnly: true,
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction: mapAuctionToV1(started) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/pause",
  requireOwner,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const paused = await pauseAuction(String(req.params.auctionId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction: mapAuctionToV1(paused) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/resume",
  requireOwner,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const resumed = await resumeAuction(String(req.params.auctionId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction: mapAuctionToV1(resumed) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/next-player",
  requireOwner,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const result = await nextPlayerLifecycle(String(req.params.auctionId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:auctionId/end",
  requireOwner,
  validateUuidParam("auctionId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const ended = await endAuctionWithPolicy(String(req.params.auctionId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { auction: mapAuctionToV1(ended) });
    } catch (err) {
      next(err);
    }
  }
);

// Bidding routes (Team Management only)
router.post(
  "/:auctionId/bids",
  requireTeamManager,
  requireTeamMembership(),
  bidRateLimiter,
  validateUuidParam("auctionId"),
  validateBody(placeBidV1Schema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { amount_kp, idempotency_key } = req.body as z.infer<typeof placeBidV1Schema>;
      const result = await placeBid({
        auctionId: String(req.params.auctionId),
        actor: req.user!,
        teamMembership: req.teamMembership ?? null,
        amountKp: amount_kp,
        idempotencyKey: idempotency_key,
      });
      sendSuccess(
        res,
        {
          bid: {
            id: result.bid.id,
            auctionId: result.bid.auction_id,
            playerId: result.bid.participant_id,
            teamId: result.teamId,
            teamName: result.teamName,
            amountKp: result.bid.amount,
            bidSequence: result.bidSequence,
            bidTimestamp: result.bid.timestamp,
          },
          auction: mapAuctionToV1(result.auction),
          serverTime: result.serverTime,
          deduplicated: result.deduplicated,
        },
        result.deduplicated ? 200 : 201
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:auctionId/bids",
  validateUuidParam("auctionId"),
  validateQuery(paginationQuerySchema),
  async (req, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await listAuctionBidsPaginated(String(req.params.auctionId), limit, offset);
      sendSuccess(res, {
        items: result.items,
        total: result.total,
        page,
        limit,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
