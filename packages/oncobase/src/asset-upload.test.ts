import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { BatchSender, etagMatchesBody } from "./asset-upload";

test("a put ETag verifies the stored bytes when it is their MD5", () => {
  const body = Buffer.from("asset bytes");
  const md5 = createHash("md5").update(body).digest("hex");
  expect(etagMatchesBody(`"${md5}"`, body)).toBe(true);
  expect(etagMatchesBody(`W/"${md5.toUpperCase()}"`, body)).toBe(true);
  expect(etagMatchesBody(`"${md5}"`, Buffer.from("other bytes"))).toBe(false);
  // Multipart ETags and missing ones can't be checked locally.
  expect(etagMatchesBody(`"${md5}-3"`, body)).toBeNull();
  expect(etagMatchesBody(undefined, body)).toBeNull();
});

test("batches send as they fill, overlap the producer, and flush the rest on close", async () => {
  const sent: number[][] = [];
  const release: Array<() => void> = [];
  const sender = new BatchSender<number>(3, batch => new Promise(resolve => { sent.push(batch); release.push(resolve); }));
  for (let i = 0; i < 7; i++) sender.add(i);
  // Two full batches are already in flight before close.
  expect(sent).toEqual([[0, 1, 2], [3, 4, 5]]);
  const closed = sender.close();
  expect(sent).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  release.forEach(resolve => resolve());
  await closed;
});

test("a failed batch fails close and later adds", async () => {
  const sender = new BatchSender<number>(2, async batch => { if (batch[0] === 0) throw new Error("registration failed"); });
  sender.add(0);
  sender.add(1);
  await Promise.resolve();
  await Promise.resolve();
  expect(() => sender.add(2)).toThrow("registration failed");
  await expect(sender.close()).rejects.toThrow("registration failed");
});
