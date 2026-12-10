import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: {
      AWS_REGION: "us-east-1",
      S3_BUCKET_NAME: "test-bucket",
    },
  },
});
