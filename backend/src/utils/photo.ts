import { resolveStoredImageUrl } from "../lib/s3";

type PhotoUrlRow = {
  image_key?: string | null;
  thumbnail_key?: string | null;
  image_url?: string | null;
  thumbnail_url?: string | null;
};

export const serializePhotoUrls = (row: PhotoUrlRow) => ({
  imageUrl: resolveStoredImageUrl(row.image_key || row.image_url),
  thumbnailUrl: resolveStoredImageUrl(row.thumbnail_key || row.thumbnail_url),
});

// Row meant for API responses: raw key/url columns are stripped and replaced by resolved URLs.
export const toPublicPhoto = <T extends PhotoUrlRow>(row: T) => {
  const { image_key, thumbnail_key, image_url, thumbnail_url, ...rest } = row;
  return { ...rest, ...serializePhotoUrls({ image_key, thumbnail_key, image_url, thumbnail_url }) };
};

export const summarizeBatchStatus = (photos: { id: number; status: string }[]) => {
  const total = photos.length;
  const completed = photos.filter((p) => p.status === "completed").length;
  const failed = photos.filter((p) => p.status === "failed").length;

  return {
    total,
    completed,
    failed,
    allSettled: total > 0 && completed + failed === total,
  };
};
