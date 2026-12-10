import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const { queryMock, sendMock } = vi.hoisted(() => ({ queryMock: vi.fn(), sendMock: vi.fn() }));

vi.mock("../lib/db", () => ({ default: { query: queryMock } }));
vi.mock("../lib/s3", () => ({
  s3: { send: sendMock },
  S3_BUCKET: "test-bucket",
}));

import { failPhoto, processPhoto, thumbnailKeyFor } from "./photoProcessing";

const createPng = () =>
  sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .png()
    .toBuffer();

describe("thumbnailKeyFor", () => {
  it("derives the thumbnail key from the original key", () => {
    expect(thumbnailKeyFor("photos/1/abc/original.jpg")).toBe("photos/1/abc/thumbnail.webp");
    expect(thumbnailKeyFor("photos/1/abc/original.png")).toBe("photos/1/abc/thumbnail.webp");
  });
});

describe("processPhoto", () => {
  beforeEach(() => {
    queryMock.mockReset();
    sendMock.mockReset();
  });

  it("marks processing, generates the thumbnail and completes the row", async () => {
    const source = await createPng();
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 1, user_id: 7, image_key: "photos/7/u1/original.png", thumbnail_key: null, status: "queued" }],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 });

    sendMock
      .mockResolvedValueOnce({}) // HeadObject
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => source } }) // GetObject
      .mockResolvedValueOnce({}); // PutObject

    await processPhoto(1);

    expect(sendMock).toHaveBeenCalledTimes(3);
    expect(queryMock).toHaveBeenNthCalledWith(2, expect.stringContaining("status = 'processing'"), [1]);
    expect(queryMock).toHaveBeenLastCalledWith(expect.stringContaining("status = 'completed'"), [
      "photos/7/u1/thumbnail.webp",
      1,
    ]);
  });

  it("is idempotent for already completed photos", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, user_id: 7, image_key: "photos/7/u1/original.png", thumbnail_key: "photos/7/u1/thumbnail.webp", status: "completed" }],
    });

    await processPhoto(1);

    expect(sendMock).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it("throws when the photo has no S3 key", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, user_id: 7, image_key: null, thumbnail_key: null, status: "queued" }],
    });

    await expect(processPhoto(1)).rejects.toThrow("has no S3 object key");
  });

  it("throws when the original is missing from S3 (so BullMQ can retry)", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, user_id: 7, image_key: "photos/7/u1/original.png", thumbnail_key: null, status: "queued" }],
    });
    sendMock.mockRejectedValueOnce(Object.assign(new Error("NotFound"), { name: "NotFound" }));

    await expect(processPhoto(1)).rejects.toThrow("NotFound");
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});

describe("failPhoto", () => {
  beforeEach(() => queryMock.mockReset());

  it("marks the photo failed without clobbering completed rows", async () => {
    queryMock.mockResolvedValueOnce({ rowCount: 1 });

    await failPhoto(1);

    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("status = 'failed'"),
      [1]
    );
    expect(queryMock.mock.calls[0][0]).toContain("<> 'completed'");
  });
});
