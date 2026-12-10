import { s3PublicUrl } from "../lib/s3";

type PhotoKeyRow = {
  image_key?: string | null;
  thumbnail_key?: string | null;
};

export const serializePhotoUrls = (row: PhotoKeyRow) => ({
  imageUrl: row.image_key ? s3PublicUrl(row.image_key) : null,
  thumbnailUrl: row.thumbnail_key ? s3PublicUrl(row.thumbnail_key) : null,
});

// Row meant for API responses: raw key columns are stripped and replaced by resolved URLs.
export const toPublicPhoto = <T extends PhotoKeyRow>(row: T) => {
  const { image_key, thumbnail_key, ...rest } = row;
  return { ...rest, ...serializePhotoUrls({ image_key, thumbnail_key }) };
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
