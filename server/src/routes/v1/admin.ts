import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { validateBody, validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import { extractRequestAuditMeta } from "../../repositories/auditRepository.js";
import {
  adjustWalletBalance,
  allocateInitialKp,
  reconcileWallets,
} from "../../services/wallet.service.js";
import { getEventSettings, updateV1AuctionSettings } from "../../services/settingsService.js";
import { listAuditLogsPaginated } from "../../services/admin-data.service.js";

const router = Router();
router.use(requireAuth, requireAdmin);

const allocateKpSchema = z.object({
  amountKp: z.number().int().min(0),
});

const adjustKpSchema = z.object({
  amountKp: z.number().int().refine((v) => v !== 0, { message: "amountKp must be non-zero" }),
  reason: z.string().trim().min(2).max(200),
  idempotencyKey: z.string().trim().min(4).max(128),
});

router.post(
  "/teams/:teamId/allocate-kp",
  validateUuidParam("teamId"),
  validateBody(allocateKpSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { amountKp } = req.body as z.infer<typeof allocateKpSchema>;
      const meta = extractRequestAuditMeta(req);
      const { wallet } = await allocateInitialKp({
        teamId: String(req.params.teamId),
        amountKp,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { wallet }, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/teams/:teamId/adjust-kp",
  validateUuidParam("teamId"),
  validateBody(adjustKpSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { amountKp, reason, idempotencyKey } = req.body as z.infer<typeof adjustKpSchema>;
      const meta = extractRequestAuditMeta(req);
      const wallet = await adjustWalletBalance(
        String(req.params.teamId),
        amountKp,
        reason,
        req.user!.id,
        "ADMIN_ADJUSTMENT",
        {
          idempotencyKey,
          actorRole: req.user!.role,
          ...meta,
        }
      );
      sendSuccess(res, { wallet, deduplicated: Boolean(wallet.deduplicated) });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/kp/reconciliation", async (_req, res, next) => {
  try {
    const report = await reconcileWallets();
    sendSuccess(res, report);
  } catch (err) {
    next(err);
  }
});

const auctionSettingsSchema = z.object({
  minimumIncrement: z.number().int().min(1).optional(),
  auctionDurationSeconds: z.number().int().min(5).max(300).optional(),
  allowCustomBidAmounts: z.boolean().optional(),
  maxBidKp: z.number().int().min(1).nullable().optional(),
  endAuctionPolicy: z.enum(["SETTLE_ACTIVE_BID", "REFUND_AND_CANCEL"]).optional(),
});

router.get("/auction-settings", async (_req, res, next) => {
  try {
    const settings = await getEventSettings();
    sendSuccess(res, { settings });
  } catch (err) {
    next(err);
  }
});

router.patch("/auction-settings", validateBody(auctionSettingsSchema), async (req, res, next) => {
  try {
    const settings = await updateV1AuctionSettings(
      req.body as z.infer<typeof auctionSettingsSchema>
    );
    sendSuccess(res, { settings });
  } catch (err) {
    next(err);
  }
});

router.get("/audit-logs", validateQuery(paginationQuerySchema), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const result = await listAuditLogsPaginated(limit, offset);
    sendSuccess(res, { items: result.items, total: result.total, page, limit });
  } catch (err) {
    next(err);
  }
});

export default router;
