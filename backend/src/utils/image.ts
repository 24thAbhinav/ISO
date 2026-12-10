import sharp from "sharp";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { s3, S3_BUCKET } from "../lib/s3";

export const THUMBNAIL_WIDTH = 400;
export const THUMBNAIL_WEBP_QUALITY = 70;

// Uploads are capped at 10MB, so buffering the original is safe and keeps sharp's input simple.
export const createThumbnailBuffer = async (source: Buffer): Promise<Buffer> =>
  sharp(source)
    .rotate()
    .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
    .webp({ quality: THUMBNAIL_WEBP_QUALITY })
    .toBuffer();

export const generateThumbnail = async (imageKey: string, thumbnailKey: string): Promise<void> => {
  const original = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: imageKey }));
  if (!original.Body) throw new Error("Empty S3 object body");

  const originalBuffer = Buffer.from(await original.Body.transformToByteArray());
  const thumbnailBuffer = await createThumbnailBuffer(originalBuffer);

  await s3.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: thumbnailKey,
      Body: thumbnailBuffer,
      ContentType: "image/webp",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
};
