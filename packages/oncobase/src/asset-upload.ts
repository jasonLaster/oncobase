import { createHash } from "node:crypto";

/**
 * Vercel Blob returns the stored object's ETag from `put`. For single-part
 * uploads it is the MD5 of the stored bytes, so matching it against the bytes
 * we sent proves the upload without downloading it again. Returns null when
 * the ETag is not a plain MD5 (multipart uploads), so callers fall back to a
 * full read-back.
 */
export function etagMatchesBody(etag: string | undefined, body: Uint8Array): boolean | null {
  const value = etag?.replace(/^W\//, "").replaceAll('"', "").toLowerCase();
  if (!value || !/^[0-9a-f]{32}$/.test(value)) return null;
  return createHash("md5").update(body).digest("hex") === value;
}

/**
 * Collects items and sends them in batches of `size` as they fill, so
 * registration requests overlap the uploads still running. `close` sends the
 * rest and rethrows the first failed batch.
 */
export class BatchSender<T> {
  private pending: T[] = [];
  private readonly inflight = new Set<Promise<void>>();
  private failure: { error: unknown } | undefined;

  constructor(private readonly size: number, private readonly send: (batch: T[]) => Promise<void>) {
    if (!Number.isInteger(size) || size < 1) throw new Error("Batch size must be a positive integer");
  }

  add(item: T) {
    if (this.failure) throw this.failure.error;
    this.pending.push(item);
    if (this.pending.length >= this.size) this.flush();
  }

  private flush() {
    const batch = this.pending.splice(0, this.size);
    if (batch.length === 0) return;
    const request: Promise<void> = this.send(batch)
      .catch(error => { this.failure ??= { error }; })
      .finally(() => { this.inflight.delete(request); });
    this.inflight.add(request);
  }

  async close() {
    while (this.pending.length > 0) this.flush();
    await Promise.all(this.inflight);
    if (this.failure) throw this.failure.error;
  }
}
