import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, sendMock, addMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  sendMock: vi.fn(),
  addMock: vi.fn(),
}));

vi.mock("../lib/db", () => ({ default: { query: queryMock } }));
vi.mock("../lib/s3", () => ({
  s3: { send: sendMock },
  S3_BUCKET: "test-bucket",
  MAX_UPLOAD_BYTES: 10 * 1024 * 1024,
}));
vi.mock("../queue/uploadQueue", () => ({ uploadQueue: { add: addMock } }));

import { completePhotoUpload } from "./photoUpload";

const photoRow = (overrides: Record<string, unknown> = {}) => ({
  rows: [{ id: 1, user_id: 7, image_key: "photos/7/u1/original.jpg", status: "uploading", ...overrides }],
});

describe("completePhotoUpload", () => {
  beforeEach(() => {
    queryMock.mockReset();
    sendMock.mockReset();
    addMock.mockReset();
  });

  it("returns 404 for unknown photos", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await completePhotoUpload(1, 7)).toEqual({ status: 404, body: { error: "Photo not found" } });
  });

  it("rejects photos owned by another user", async () => {
    queryMock.mockResolvedValueOnce(photoRow({ user_id: 8 }));
    expect((await completePhotoUpload(1, 7)).status).toBe(403);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("is idempotent: already queued photos do not enqueue again", async () => {
    queryMock.mockResolvedValueOnce(photoRow({ status: "queued" }));
    const result = await completePhotoUpload(1, 7);
    expect(result.status).toBe(200);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("verifies the object and enqueues a processing job", async () => {
    queryMock.mockResolvedValueOnce(photoRow()).mockResolvedValueOnce({ rowCount: 1 });
    sendMock.mockResolvedValueOnce({ ContentLength: 2048, ContentType: "image/jpeg" });

    const result = await completePhotoUpload(1, 7);

    expect(result).toEqual({ status: 200, body: { success: true, status: "queued" } });
    expect(addMock).toHaveBeenCalledWith(
      "processPhoto",
      { photoId: 1 },
      expect.objectContaining({
        jobId: "photo-1",
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      })
    );
  });

  it("rejects when the object is missing from S3", async () => {
    queryMock.mockResolvedValueOnce(photoRow());
    sendMock.mockRejectedValueOnce(Object.assign(new Error("NotFound"), { name: "NotFound" }));

    const result = await completePhotoUpload(1, 7);

    expect(result.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("rejects oversized uploads based on the real object size", async () => {
    queryMock.mockResolvedValueOnce(photoRow());
    sendMock.mockResolvedValueOnce({ ContentLength: 11 * 1024 * 1024, ContentType: "image/jpeg" });

    expect((await completePhotoUpload(1, 7)).status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("rejects non-image content types", async () => {
    queryMock.mockResolvedValueOnce(photoRow());
    sendMock.mockResolvedValueOnce({ ContentLength: 1024, ContentType: "application/pdf" });

    expect((await completePhotoUpload(1, 7)).status).toBe(400);
  });

  it("refuses photos that are not awaiting an upload", async () => {
    queryMock.mockResolvedValueOnce(photoRow({ status: "failed" }));
    expect((await completePhotoUpload(1, 7)).status).toBe(409);
  });
});
