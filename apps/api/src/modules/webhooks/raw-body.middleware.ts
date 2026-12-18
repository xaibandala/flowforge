import type { NextFunction, Request, Response } from 'express';

/** Webhook bodies are capped at 1 MB (api spec T3). */
export const WEBHOOK_MAX_BODY_BYTES = 1024 * 1024;

export type RequestWithRawBody = Request & { rawBody?: Buffer };

/**
 * Reads webhook request bodies as raw bytes, which signature checks need. It runs before
 * Nest's JSON parser; that parser skips a request whose body has already been read.
 * Oversized bodies get the standard 413 error without being buffered.
 */
export function webhookRawBody(limit = WEBHOOK_MAX_BODY_BYTES) {
  const tooLarge = (res: Response) =>
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: `The body is larger than ${limit} bytes.` },
    });
  return (req: RequestWithRawBody, res: Response, next: NextFunction) => {
    if (Number(req.headers['content-length']) > limit) {
      tooLarge(res);
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > limit) {
        rejected = true;
        tooLarge(res);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      req.rawBody = Buffer.concat(chunks);
      next();
    });
    req.on('error', (error) => {
      if (!rejected) next(error);
    });
  };
}
