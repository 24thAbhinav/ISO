import type { NextConfig } from "next";

const backendUrl =
  process.env.NODE_ENV === "production"
    ? "https://shuttrspace-backend.onrender.com"
    : "http://localhost:8000"; // your local backend port

const s3Hostname = process.env.NEXT_PUBLIC_S3_HOSTNAME;

const nextConfig: NextConfig = {
  reactStrictMode: false,
  images: {
    remotePatterns: s3Hostname ? [{ protocol: "https", hostname: s3Hostname }] : [],
  },
};

export default nextConfig;
