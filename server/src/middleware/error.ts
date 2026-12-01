import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { MulterError } from "multer";
import { AppError, ERROR_CODES, type ErrorCode } from "../utils/errors.js";
import { logger } from "../utils/logger.js";

export { AppError, ERROR_CODES, type ErrorCode };

function isV1Request(req: Request): boolean {
  return req.originalUrl.startsWith("/api/v1");
}

function sendErrorResponse(
  req: Request,
  res: Response,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: unknown
): void {
  if (isV1Request(req)) {
    res.status(statusCode).json({
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    });
    return;
  }

  res.status(statusCode).json({
    error: message,
    ...(details !== undefined ? { details } : {}),
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    sendErrorResponse(req, res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    sendErrorResponse(
      req,
      res,
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Validation failed",
      err.errors.map((e) => ({ path: e.path.join("."), message: e.message }))
    );
    return;
  }

  if (err instanceof MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message =
      err.code === "LIMIT_FILE_SIZE" ? "Uploaded file exceeds size limit" : "File upload error";
    const code =
      err.code === "LIMIT_FILE_SIZE" ? ERROR_CODES.PAYLOAD_TOO_LARGE : ERROR_CODES.BAD_REQUEST;
    sendErrorResponse(req, res, status, code, message);
    return;
  }

  if (typeof err === "object" && err !== null) {
    const e = err as { code?: string; type?: string; status?: number };
    if (e.type === "entity.too.large" || e.status === 413) {
      sendErrorResponse(req, res, 413, ERROR_CODES.PAYLOAD_TOO_LARGE, "Request payload too large");
      return;
    }
    if (e.type === "entity.parse.failed") {
      sendErrorResponse(req, res, 400, ERROR_CODES.INVALID_JSON, "Malformed JSON request body");
      return;
    }
    if (e.code === "23505") {
      sendErrorResponse(req, res, 409, ERROR_CODES.CONFLICT, "Duplicate resource conflict");
      return;
    }
    if (e.code === "22P02") {
      sendErrorResponse(req, res, 400, ERROR_CODES.INVALID_INPUT, "Invalid identifier or input format");
      return;
    }
    if (e.code === "23503") {
      sendErrorResponse(req, res, 400, ERROR_CODES.BAD_REQUEST, "Referenced resource does not exist");
      return;
    }
    if (e.code === "23514") {
      sendErrorResponse(req, res, 400, ERROR_CODES.VALIDATION_ERROR, "Input violates data constraints");
      return;
    }
  }

  logger.error("Unhandled server error", {
    requestId: (req as Request & { requestId?: string }).requestId,
    method: req.method,
    path: req.originalUrl,
    errorName: err instanceof Error ? err.name : typeof err,
    errorMessage: err instanceof Error ? err.message : "Unknown error",
  });
  sendErrorResponse(req, res, 500, ERROR_CODES.INTERNAL_ERROR, "Internal server error");
}
