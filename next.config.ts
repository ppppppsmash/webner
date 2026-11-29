import type { NextConfig } from "next";

/** Files on S3-compatible storage are read from S3_PUBLIC_URL (or `<endpoint>/<bucket>`). Empty when no storage is configured. */
function storagePublicBase() {
  const endpoint = process.env.S3_ENDPOINT || process.env.AWS_ENDPOINT_URL_S3;
  const base = process.env.S3_PUBLIC_URL || (endpoint && process.env.S3_BUCKET ? `${endpoint}/${process.env.S3_BUCKET}` : "");
  return base.replace(/\/+$/, "");
}

/** next/image must allow the storage host (images outside `/media`, e.g. settings pointing at older URLs). */
function storageImagePattern() {
  const base = storagePublicBase();
  if (!base) return [];
  const url = new URL(base);
  return [
    {
      protocol: url.protocol.replace(":", "") as "http" | "https",
      hostname: url.hostname,
      port: url.port,
      pathname: `${url.pathname.replace(/\/+$/, "")}/**`,
    },
  ];
}

const nextConfig: NextConfig = {
  images: { remotePatterns: storageImagePattern() },
  // Read by lib/media-src.ts (server and client) to address storage images through /media.
  env: { NEXT_PUBLIC_STORAGE_BASE: storagePublicBase() },
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
