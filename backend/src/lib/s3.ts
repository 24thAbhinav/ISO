import { S3Client } from "@aws-sdk/client-s3";
import dotenv from "dotenv";

dotenv.config();

const region = process.env.AWS_REGION || "us-east-1";

export const s3 = new S3Client({
  region,
  // Presigned PUT URLs must not carry a checksum computed from an empty body,
  // otherwise S3 rejects the real upload with a checksum mismatch.
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

export const S3_BUCKET = process.env.S3_BUCKET_NAME || process.env.AWS_BUCKET_NAME || "";

export const PRESIGNED_URL_EXPIRY_SECONDS = Number(process.env.PRESIGNED_URL_EXPIRY_SECONDS) || 15 * 60;

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export const extensionForContentType = (contentType: string): string => {
  switch (contentType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
};

const isHttpUrl = (value: string): boolean => /^https?:\/\//i.test(value);

export const s3PublicUrl = (key: string): string => {
  const base = process.env.S3_PUBLIC_BASE_URL?.replace(/\/+$/, "");
  if (base) return `${base}/${key}`;
  return `https://${S3_BUCKET}.s3.${region}.amazonaws.com/${key}`;
};

// Resolves a value that may be an S3 key (new rows) or a legacy full URL (ImageKit/seed rows).
export const resolveStoredImageUrl = (value?: string | null): string | null => {
  if (!value) return null;
  return isHttpUrl(value) ? value : s3PublicUrl(value);
};

export const buildPhotoKeyPrefix = (userId: number, uploadId: string): string =>
  `photos/${userId}/${uploadId}`;

export const buildOriginalKey = (userId: number, uploadId: string, contentType: string): string =>
  `${buildPhotoKeyPrefix(userId, uploadId)}/original.${extensionForContentType(contentType)}`;

export const buildThumbnailKey = (userId: number, uploadId: string): string =>
  `${buildPhotoKeyPrefix(userId, uploadId)}/thumbnail.webp`;

export const buildProfileKey = (userId: number, uploadId: string, contentType: string): string =>
  `profiles/${userId}/${uploadId}.${extensionForContentType(contentType)}`;

export const isOwnedUploadKey = (
  key: string,
  userId: number,
  folder: "photos" | "profiles"
): boolean => key.startsWith(`${folder}/${userId}/`);
