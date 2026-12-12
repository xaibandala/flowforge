import { z } from 'zod';

/** Offset pagination query (docs/api/api-specification.md §1.3). */
export const offsetPaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type OffsetPaginationQuery = z.infer<typeof offsetPaginationQuerySchema>;

export const offsetPageMetaSchema = z.object({
  page: z.number(),
  pageSize: z.number(),
  total: z.number(),
});
export type OffsetPageMeta = z.infer<typeof offsetPageMetaSchema>;

export function offsetPageSchema<T extends z.ZodType>(item: T) {
  return z.object({ data: z.array(item), meta: offsetPageMetaSchema });
}

export interface OffsetPage<T> {
  data: T[];
  meta: OffsetPageMeta;
}

/** Wraps a single resource: `{ data: ... }`. */
export function dataSchema<T extends z.ZodType>(item: T) {
  return z.object({ data: item });
}
