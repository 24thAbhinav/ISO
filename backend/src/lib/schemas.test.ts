import { describe, expect, it } from "vitest";
import { profileUploadAuthSchema, uploadAuthSchema, uploadCompleteSchema } from "./schemas";

const validFile = {
  fileName: "photo.jpg",
  contentType: "image/jpeg",
  fileSize: 1024,
  metadata: { title: "Sunset" },
};

describe("uploadAuthSchema", () => {
  it("accepts a valid payload and applies metadata defaults", () => {
    const parsed = uploadAuthSchema.safeParse({ files: [validFile] });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.files[0].metadata.title).toBe("Sunset");
      expect(parsed.data.files[0].metadata.tags).toEqual([]);
    }
  });

  it("rejects files larger than 10MB", () => {
    const parsed = uploadAuthSchema.safeParse({
      files: [{ ...validFile, fileSize: 10 * 1024 * 1024 + 1 }],
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts exactly 10MB", () => {
    const parsed = uploadAuthSchema.safeParse({
      files: [{ ...validFile, fileSize: 10 * 1024 * 1024 }],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unsupported mime types", () => {
    for (const contentType of ["image/gif", "application/pdf", "text/plain", ""]) {
      const parsed = uploadAuthSchema.safeParse({ files: [{ ...validFile, contentType }] });
      expect(parsed.success).toBe(false);
    }
  });

  it("rejects empty and oversized batches", () => {
    expect(uploadAuthSchema.safeParse({ files: [] }).success).toBe(false);
    expect(
      uploadAuthSchema.safeParse({ files: Array.from({ length: 11 }, () => validFile) }).success
    ).toBe(false);
  });
});

describe("profileUploadAuthSchema", () => {
  it("enforces the same mime and size limits", () => {
    expect(
      profileUploadAuthSchema.safeParse({ fileName: "a.png", contentType: "image/png", fileSize: 10 }).success
    ).toBe(true);
    expect(
      profileUploadAuthSchema.safeParse({ fileName: "a.png", contentType: "image/png", fileSize: 10 * 1024 * 1024 + 1 }).success
    ).toBe(false);
    expect(
      profileUploadAuthSchema.safeParse({ fileName: "a.gif", contentType: "image/gif", fileSize: 10 }).success
    ).toBe(false);
  });
});

describe("uploadCompleteSchema", () => {
  it("requires a positive photo id", () => {
    expect(uploadCompleteSchema.safeParse({ photoId: 5 }).success).toBe(true);
    expect(uploadCompleteSchema.safeParse({ photoId: 0 }).success).toBe(false);
    expect(uploadCompleteSchema.safeParse({}).success).toBe(false);
  });
});
