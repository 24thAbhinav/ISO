import { HeadObjectCommand } from "@aws-sdk/client-s3";
import pool from "../lib/db";
import { s3, S3_BUCKET } from "../lib/s3";
import { generateThumbnail } from "../utils/image";

export const thumbnailKeyFor = (imageKey: string): string =>
  imageKey.replace(/\/original\.[^/]+$/, "/thumbnail.webp");

export const processPhoto = async (photoId: number): Promise<void> => {
  const result = await pool.query(
    "SELECT id, user_id, image_key, thumbnail_key, status FROM photos WHERE id = $1",
    [photoId]
  );
  const photo = result.rows[0];
  if (!photo) throw new Error(`Photo ${photoId} not found`);

  if (photo.status === "completed" && photo.thumbnail_key) return;

  if (!photo.image_key) throw new Error(`Photo ${photoId} has no S3 object key`);

  await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: photo.image_key }));

  await pool.query(
    "UPDATE photos SET status = 'processing' WHERE id = $1 AND status IN ('queued', 'processing')",
    [photoId]
  );

  const thumbnailKey = photo.thumbnail_key || thumbnailKeyFor(photo.image_key);

  await generateThumbnail(photo.image_key, thumbnailKey);

  await pool.query(
    "UPDATE photos SET thumbnail_key = $1, status = 'completed' WHERE id = $2",
    [thumbnailKey, photoId]
  );
};

export const failPhoto = async (photoId: number): Promise<void> => {
  await pool.query("UPDATE photos SET status = 'failed' WHERE id = $1 AND status <> 'completed'", [photoId]);
};
