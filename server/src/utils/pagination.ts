import { z } from "zod";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export interface PaginationParams {
  page: number;
  limit: number;
  offset: number;
}

export function parsePagination(input: { page?: unknown; limit?: unknown }): PaginationParams {
  const parsed = paginationQuerySchema.parse(input);
  return {
    page: parsed.page,
    limit: parsed.limit,
    offset: (parsed.page - 1) * parsed.limit,
  };
}
