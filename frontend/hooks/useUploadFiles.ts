import { useEffect, useRef } from "react";
import axios from "axios";
import toast from "react-hot-toast";
import { useProfileStore } from "@/store/useProfileStore";
import api from "@/lib/api";
import { MAX_UPLOAD_FILE_SIZE } from "@/constants/upload";

const POLL_INTERVAL_MS = 2500;
const MAX_CONSECUTIVE_POLL_ERRORS = 3;

type UploadAuthorization = {
  batchId: string;
  uploads: { photoId: number; key: string; uploadUrl: string }[];
};

type BatchPhoto = {
  id: number;
  status: string;
  thumbnailUrl: string | null;
  imageUrl: string | null;
};

export const useUploadFiles = () => {
  const store = useProfileStore();
  const intervalsRef = useRef<Set<ReturnType<typeof setInterval>>>(new Set());
  const previewUrlsRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    const intervals = intervalsRef.current;
    const previews = previewUrlsRef.current;

    return () => {
      intervals.forEach(clearInterval);
      intervals.clear();
      previews.forEach((url) => URL.revokeObjectURL(url));
      previews.clear();
    };
  }, []);

  const stopPolling = (interval: ReturnType<typeof setInterval>) => {
    clearInterval(interval);
    intervalsRef.current.delete(interval);
  };

  const pollBatch = (batchId: string, uploadToast: string, failedPhotoIds: Set<number>) => {
    let consecutiveErrors = 0;

    const interval = setInterval(async () => {
      try {
        const { data } = await api.get(`/api/photo/status/${batchId}`);
        consecutiveErrors = 0;

        const photos: BatchPhoto[] = data.photos || [];

        photos.forEach((photo) => {
          if (photo.status === "completed") {
            const preview = previewUrlsRef.current.get(photo.id);
            if (preview) {
              URL.revokeObjectURL(preview);
              previewUrlsRef.current.delete(photo.id);
            }
            store.patchGalleryPhoto(photo.id, {
              status: "completed",
              thumbnailUrl: photo.thumbnailUrl || photo.imageUrl || "",
              imageUrl: photo.imageUrl || "",
            });
          } else if (photo.status === "failed") {
            store.patchGalleryPhoto(photo.id, { status: "failed" });
          }
        });

        const allSettled =
          photos.length > 0 &&
          photos.every(
            (photo) =>
              photo.status === "completed" || photo.status === "failed" || failedPhotoIds.has(photo.id)
          );

        if (allSettled) {
          stopPolling(interval);
          const anyFailed = photos.some((photo) => photo.status === "failed") || failedPhotoIds.size > 0;
          if (anyFailed) toast.error("Some photos failed to process.", { id: uploadToast });
          else toast.success("All photos uploaded and processed!", { id: uploadToast });
        }
      } catch {
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
          stopPolling(interval);
          toast.error("Lost connection while checking upload status.", { id: uploadToast });
        }
      }
    }, POLL_INTERVAL_MS);

    intervalsRef.current.add(interval);
  };

  const uploadFiles = async (slug: string) => {
    if (store.uploading) return;

    const queueToUpload = [...store.uploadQueue];
    if (queueToUpload.length === 0) return;

    const oversized = queueToUpload.find((photo) => photo.file.size > MAX_UPLOAD_FILE_SIZE);
    if (oversized) {
      toast.error(`"${oversized.file.name}" is larger than 10MB`);
      return;
    }

    store.setUploading(true);
    const uploadToast = toast.loading(
      `Uploading ${queueToUpload.length} photo${queueToUpload.length > 1 ? "s" : ""}…`
    );

    try {
      const authRes = await api.post("/api/photo/uploadAuth", {
        files: queueToUpload.map((photo) => ({
          fileName: photo.file.name,
          contentType: photo.file.type,
          fileSize: photo.file.size,
          metadata: {
            title: photo.title,
            tags: photo.tags,
            location: photo.location,
            cameraDetails: photo.cameraDetails,
          },
        })),
      });
      const { batchId, uploads }: UploadAuthorization = authRes.data;

      const optimisticPreviews = queueToUpload.map((photo, index) => {
        const previewUrl = URL.createObjectURL(photo.file);
        previewUrlsRef.current.set(uploads[index].photoId, previewUrl);

        return {
          id: uploads[index].photoId,
          title: photo.title || "Untitled",
          tags: photo.tags,
          location: photo.location,
          thumbnailUrl: previewUrl,
          imageUrl: "",
          status: "pending" as const,
          createdAt: new Date().toISOString(),
        };
      });

      store.setGallery([...optimisticPreviews.reverse(), ...store.gallery]);
      store.setuploadImageModalStatus(false);
      store.setUploadQueue([]);
      store.setCurrentIndex(0);

      const failedPhotoIds = new Set<number>();

      await Promise.all(
        queueToUpload.map(async (photo, index) => {
          const { uploadUrl, photoId } = uploads[index];
          try {
            // Raw axios on purpose: the presigned S3 URL must not receive the app's JWT header.
            await axios.put(uploadUrl, photo.file, {
              headers: { "Content-Type": photo.file.type },
            });
            await api.post("/api/photo/uploadComplete", { photoId });
          } catch {
            failedPhotoIds.add(photoId);
            store.patchGalleryPhoto(photoId, { status: "failed" });
          }
        })
      );

      if (failedPhotoIds.size > 0) {
        toast.error(
          `${failedPhotoIds.size} photo${failedPhotoIds.size > 1 ? "s" : ""} failed to upload`,
          { id: uploadToast }
        );
      }

      pollBatch(batchId, uploadToast, failedPhotoIds);
    } catch (error) {
      toast.error("Failed to upload photos", { id: uploadToast });
    } finally {
      store.setUploading(false);
    }
  };

  return { uploadFiles };
};
