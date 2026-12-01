import { Router } from "express";
import { env } from "../../config/env.js";
import { query } from "../../config/db.js";
import { sendSuccess } from "../../utils/response.js";
import { AppError, ERROR_CODES } from "../../utils/errors.js";
import { isShuttingDown } from "../../utils/lifecycle.js";
import { buildOpenApiSpec } from "../../docs/openapi.js";
import v1AuthRoutes from "./auth.js";
import v1UserRoutes from "./users.js";
import v1TeamsRoutes from "./teams.js";
import v1AdminRoutes from "./admin.js";
import v1AuctionRoutes from "./auctions.js";
import v1OwnerRoutes from "./owner.js";
import v1TeamWorkspaceRoutes from "./team.js";
import v1PlayerRoutes from "./players.js";

const router = Router();

router.use("/auth", v1AuthRoutes);
router.use("/users", v1UserRoutes);
router.use("/teams", v1TeamsRoutes);
router.use("/players", v1PlayerRoutes);
router.use("/admin", v1AdminRoutes);
router.use("/auctions", v1AuctionRoutes);
router.use("/owner", v1OwnerRoutes);
router.use("/team", v1TeamWorkspaceRoutes);

router.get("/health", (_req, res) => {
  sendSuccess(res, {
    status: "ok",
    service: "kaizen-server",
    timestamp: new Date().toISOString(),
  });
});

router.get("/ready", async (_req, res, next) => {
  if (isShuttingDown()) {
    next(new AppError("Service is shutting down", 503, ERROR_CODES.NOT_READY));
    return;
  }
  try {
    await query("SELECT 1");
    sendSuccess(res, {
      status: "ready",
      timestamp: new Date().toISOString(),
    });
  } catch {
    next(new AppError("Service is not ready", 503, ERROR_CODES.NOT_READY));
  }
});

router.get("/docs/openapi.json", (_req, res, next) => {
  if (!env.enableOpenApi) {
    next(new AppError("Route not found", 404, ERROR_CODES.NOT_FOUND));
    return;
  }
  res.json(buildOpenApiSpec());
});

router.get("/docs", (_req, res, next) => {
  if (!env.enableOpenApi) {
    next(new AppError("Route not found", 404, ERROR_CODES.NOT_FOUND));
    return;
  }
  res.type("html").send(`<!DOCTYPE html>
<html>
  <head>
    <title>KAIZEN API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: "/api/v1/docs/openapi.json", dom_id: "#swagger-ui" });
    </script>
  </body>
</html>`);
});

router.use((_req, _res, next) => {
  next(new AppError("Route not found", 404, ERROR_CODES.NOT_FOUND));
});

export default router;
