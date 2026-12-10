import { S3Client } from "@aws-sdk/client-s3";
import dotenv from "dotenv";

dotenv.config();

const region = process.env.AWS_REGION || "us-east-1";

export const s3 = new S3Client({ region });

export const S3_BUCKET = process.env.S3_BUCKET_NAME || "";

export const PRESIGNED_URL_EXPIRY_SECONDS = 15 * 60;

