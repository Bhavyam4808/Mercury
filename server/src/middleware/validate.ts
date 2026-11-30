import type { Request, Response, NextFunction } from "express";
import { z, type ZodSchema } from "zod";
import { AppError, ERROR_CODES } from "../utils/errors.js";

const uuidSchema = z.string().uuid();

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    req.body = schema.parse(req.body);
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    req.query = schema.parse(req.query) as typeof req.query;
    next();
  };
}

export function validateParams<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    req.params = schema.parse(req.params) as typeof req.params;
    next();
  };
}

export function validateUuidParam(paramName = "id") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const value = req.params[paramName];
    if (!uuidSchema.safeParse(value).success) {
      next(new AppError(`Invalid ${paramName} parameter`, 400, ERROR_CODES.INVALID_INPUT));
      return;
    }
    next();
  };
}
