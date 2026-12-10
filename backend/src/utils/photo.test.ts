import { describe, expect, it } from "vitest";
import { serializePhotoUrls, summarizeBatchStatus, toPublicPhoto } from "./photo";

const baseUrl = "https://test-bucket.s3.us-east-1.amazonaws.com";

describe("serializePhotoUrls", () => {
  it("resolves S3 keys to public urls", () => {
    expect(
      serializePhotoUrls({
        image_key: "photos/1/a/original.jpg",
        thumbnail_key: "photos/1/a/thumbnail.webp",
      })
    ).toEqual({
      imageUrl: `${baseUrl}/photos/1/a/original.jpg`,
      thumbnailUrl: `${baseUrl}/photos/1/a/thumbnail.webp`,
    });
  });

  it("returns null when a key is missing", () => {
    expect(serializePhotoUrls({ image_key: "photos/1/a/original.jpg" })).toEqual({
      imageUrl: `${baseUrl}/photos/1/a/original.jpg`,
      thumbnailUrl: null,
    });
    expect(serializePhotoUrls({})).toEqual({ imageUrl: null, thumbnailUrl: null });
  });
});

describe("toPublicPhoto", () => {
  it("strips raw key columns and resolves urls", () => {
    expect(
      toPublicPhoto({ id: 5, title: "Mountains", image_key: "photos/1/a/original.jpg", thumbnail_key: "photos/1/a/thumbnail.webp" })
    ).toEqual({
      id: 5,
      title: "Mountains",
      imageUrl: `${baseUrl}/photos/1/a/original.jpg`,
      thumbnailUrl: `${baseUrl}/photos/1/a/thumbnail.webp`,
    });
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
