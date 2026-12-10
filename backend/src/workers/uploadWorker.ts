import { Worker } from "bullmq";
import { redis } from "../lib/redis";
import { failPhoto, processPhoto } from "../services/photoProcessing";

const worker = new Worker("uploadQueue", async (job) => {
    const { photoId } = job.data;
    console.log(`[Worker] Processing photo ${photoId} (job ${job.id}, attempt ${job.attemptsMade + 1})...`);

    await processPhoto(photoId);

    return { success: true };
}, {
    connection: redis,
    concurrency: 2,
});

worker.on("completed", (job) => {
    console.log(`[Worker] Job ${job.id} (photo ${job.data.photoId}) completed successfully.`);
});

worker.on("failed", async (job, err) => {
    console.error(`[Worker] Job ${job?.id} (photo ${job?.data?.photoId}) failed:`, err.message);

    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        await failPhoto(job.data.photoId);
        console.error(`[Worker] Photo ${job.data.photoId} marked as failed after all attempts.`);
    }
});
