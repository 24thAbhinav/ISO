export type UiPhotoStatus = "pending" | "completed" | "failed";

// Backend statuses: uploading | queued | processing | completed | failed
// The gallery only has two normal states: uploading (pending) and completed.
export const toUiPhotoStatus = (status?: string | null): UiPhotoStatus => {
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  if (!status) return "completed"; // legacy rows default to completed in the DB
  return "pending";
};
