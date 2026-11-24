import type { Request } from 'express';
import type { z } from 'zod';

/**
 * Parses request input with a Zod schema; a ZodError becomes a 400 in errorHandler.
 * (Express 5 makes req.query read-only, so we return parsed values instead of mutating req.)
 */
export function parseBody<S extends z.ZodTypeAny>(schema: S, req: Request): z.infer<S> {
  return schema.parse(req.body);
}

export function parseQuery<S extends z.ZodTypeAny>(schema: S, req: Request): z.infer<S> {
  return schema.parse(req.query);
}

export function parseParams<S extends z.ZodTypeAny>(schema: S, req: Request): z.infer<S> {
  return schema.parse(req.params);
}
