import { describe, expect, it } from "vitest";
import { serializePhotoUrls, summarizeBatchStatus } from "./photo";

describe("serializePhotoUrls", () => {
  it("prefers S3 keys over legacy url columns", () => {
    expect(
      serializePhotoUrls({
        image_key: "photos/1/a/original.jpg",
        thumbnail_key: "photos/1/a/thumbnail.webp",
        image_url: "https://ik.imagekit.io/old.jpg",
        thumbnail_url: "https://ik.imagekit.io/old-thumb.jpg",
      })
    ).toEqual({
      imageUrl: "https://test-bucket.s3.us-east-1.amazonaws.com/photos/1/a/original.jpg",
      thumbnailUrl: "https://test-bucket.s3.us-east-1.amazonaws.com/photos/1/a/thumbnail.webp",
    });
  });

  it("falls back to legacy urls when no key exists", () => {
    expect(
      serializePhotoUrls({
        image_url: "https://picsum.photos/seed/1/800/600",
        thumbnail_url: "https://picsum.photos/seed/1/400/300",
      })
    ).toEqual({
      imageUrl: "https://picsum.photos/seed/1/800/600",
      thumbnailUrl: "https://picsum.photos/seed/1/400/300",
    });
  });

  it("returns null when nothing is stored", () => {
    expect(serializePhotoUrls({})).toEqual({ imageUrl: null, thumbnailUrl: null });
  });
});

describe("summarizeBatchStatus", () => {
  it("counts statuses and settles when everything is completed or failed", () => {
    expect(
      summarizeBatchStatus([
        { id: 1, status: "completed" },
        { id: 2, status: "failed" },
        { id: 3, status: "processing" },
      ])
    ).toEqual({ total: 3, completed: 1, failed: 1, allSettled: false });

    expect(
      summarizeBatchStatus([
        { id: 1, status: "completed" },
        { id: 2, status: "failed" },
      ])
    ).toEqual({ total: 2, completed: 1, failed: 1, allSettled: true });
  });

  it("does not settle an empty batch", () => {
    expect(summarizeBatchStatus([])).toEqual({ total: 0, completed: 0, failed: 0, allSettled: false });
  });
});
