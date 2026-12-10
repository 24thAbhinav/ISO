import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { createThumbnailBuffer, THUMBNAIL_WIDTH, generateThumbnail } from "./image";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("../lib/s3", () => ({
  s3: { send: sendMock },
  S3_BUCKET: "test-bucket",
}));

const createPng = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 220, g: 20, b: 20 } } })
    .png()
    .toBuffer();

describe("createThumbnailBuffer", () => {
  it("resizes to 400px width and converts to webp", async () => {
    const source = await createPng(1000, 500);

    const thumbnail = await createThumbnailBuffer(source);
    const meta = await sharp(thumbnail).metadata();

    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(THUMBNAIL_WIDTH);
    expect(meta.height).toBe(200); // aspect ratio preserved (1000x500)
  });

  it("does not enlarge small images", async () => {
    const source = await createPng(200, 100);

    const thumbnail = await createThumbnailBuffer(source);
    const meta = await sharp(thumbnail).metadata();

    expect(meta.width).toBe(200);
  });
});

describe("generateThumbnail", () => {
  beforeEach(() => sendMock.mockReset());

  it("downloads the original and uploads the webp thumbnail to its key", async () => {
    const source = await createPng(800, 600);
    sendMock
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => source } })
      .mockResolvedValueOnce({});

    await generateThumbnail("photos/7/u1/original.png", "photos/7/u1/thumbnail.webp");

    expect(sendMock).toHaveBeenCalledTimes(2);
    const putCommand = sendMock.mock.calls[1][0];
    expect(putCommand.input.Key).toBe("photos/7/u1/thumbnail.webp");
    expect(putCommand.input.ContentType).toBe("image/webp");

    const uploaded = await sharp(putCommand.input.Body).metadata();
    expect(uploaded.format).toBe("webp");
    expect(uploaded.width).toBe(THUMBNAIL_WIDTH);
  });

  it("throws when S3 returns an empty body", async () => {
    sendMock.mockResolvedValueOnce({ Body: undefined });

    await expect(generateThumbnail("photos/7/u1/original.png", "t.webp")).rejects.toThrow(
      "Empty S3 object body"
    );
  });

  it("rejects malformed image data", async () => {
    sendMock.mockResolvedValueOnce({ Body: { transformToByteArray: async () => Buffer.from("not an image") } });

    await expect(generateThumbnail("photos/7/u1/original.png", "t.webp")).rejects.toThrow();
  });
});
