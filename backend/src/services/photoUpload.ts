import { HeadObjectCommand } from "@aws-sdk/client-s3";
import pool from "../lib/db";
import { MAX_UPLOAD_BYTES, s3, S3_BUCKET } from "../lib/s3";
import { uploadQueue } from "../queue/uploadQueue";

export type CompletionResult = { status: number; body: Record<string, unknown> };

export const completePhotoUpload = async (photoId: number, userId: number): Promise<CompletionResult> => {
  const result = await pool.query(
    "SELECT id, user_id, image_key, status FROM photos WHERE id = $1",
    [photoId]
  );
  const photo = result.rows[0];

  if (!photo) return { status: 404, body: { error: "Photo not found" } };
  if (photo.user_id !== userId) return { status: 403, body: { error: "Not your photo" } };

  // Idempotent: a repeated completion must not enqueue a duplicate job.
  if (["queued", "processing", "completed"].includes(photo.status)) {
    return { status: 200, body: { success: true, status: photo.status } };
  }
  if (photo.status !== "uploading" || !photo.image_key) {
    return { status: 409, body: { error: "Photo is not awaiting an upload" } };
  }

  let head;
  try {
    head = await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: photo.image_key }));
  } catch (error: any) {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") {
      return { status: 400, body: { error: "Uploaded file not found in S3" } };
    }
    throw error;
  }

  const contentLength = head.ContentLength ?? 0;
  if (contentLength <= 0 || contentLength > MAX_UPLOAD_BYTES) {
    return { status: 400, body: { error: "Uploaded file has an invalid size" } };
  }
  if (!head.ContentType?.startsWith("image/")) {
    return { status: 400, body: { error: "Uploaded file is not an image" } };
  }

  const updated = await pool.query(
    "UPDATE photos SET status = 'queued' WHERE id = $1 AND user_id = $2 AND status = 'uploading' RETURNING id",
    [photoId, userId]
  );

  if (updated.rowCount === 1) {
    await uploadQueue.add(
      "processPhoto",
      { photoId },
      {
        jobId: `photo-${photoId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
        removeOnFail: false,
      }
    );
  }

  return { status: 200, body: { success: true, status: "queued" } };
};
