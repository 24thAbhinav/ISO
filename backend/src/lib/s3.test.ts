import { describe, expect, it } from "vitest";
import {
  buildOriginalKey,
  buildPhotoKeyPrefix,
  buildProfileKey,
  buildThumbnailKey,
  extensionForContentType,
  isOwnedUploadKey,
  resolveStoredImageUrl,
  s3PublicUrl,
} from "./s3";

describe("s3 key helpers", () => {
  it("builds user-scoped photo keys", () => {
    expect(buildPhotoKeyPrefix(12, "abc")).toBe("photos/12/abc");
    expect(buildOriginalKey(12, "abc", "image/jpeg")).toBe("photos/12/abc/original.jpg");
    expect(buildOriginalKey(12, "abc", "image/png")).toBe("photos/12/abc/original.png");
    expect(buildThumbnailKey(12, "abc")).toBe("photos/12/abc/thumbnail.webp");
  });

  it("builds user-scoped profile keys", () => {
    expect(buildProfileKey(7, "xyz", "image/webp")).toBe("profiles/7/xyz.webp");
  });

  it("maps content types to extensions", () => {
    expect(extensionForContentType("image/jpeg")).toBe("jpg");
    expect(extensionForContentType("image/png")).toBe("png");
    expect(extensionForContentType("image/webp")).toBe("webp");
    expect(extensionForContentType("application/pdf")).toBe("bin");
  });

  it("only accepts keys under the user's own prefix", () => {
    expect(isOwnedUploadKey("photos/12/a/original.jpg", 12, "photos")).toBe(true);
    expect(isOwnedUploadKey("photos/13/a/original.jpg", 12, "photos")).toBe(false);
    expect(isOwnedUploadKey("profiles/12/a.jpg", 12, "profiles")).toBe(true);
    expect(isOwnedUploadKey("profiles/12/a.jpg", 12, "photos")).toBe(false);
  });
});

describe("s3 url resolution", () => {
  it("builds the default bucket url", () => {
    expect(s3PublicUrl("photos/1/a/original.jpg")).toBe(
      "https://test-bucket.s3.us-east-1.amazonaws.com/photos/1/a/original.jpg"
    );
  });

  it("keeps legacy full urls and resolves keys", () => {
    expect(resolveStoredImageUrl("https://ik.imagekit.io/old/photo.jpg")).toBe(
      "https://ik.imagekit.io/old/photo.jpg"
    );
    expect(resolveStoredImageUrl("photos/1/a/original.jpg")).toBe(
      "https://test-bucket.s3.us-east-1.amazonaws.com/photos/1/a/original.jpg"
    );
    expect(resolveStoredImageUrl(null)).toBeNull();
    expect(resolveStoredImageUrl("")).toBeNull();
  });
});
