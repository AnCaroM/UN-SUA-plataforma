import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env.UNSUA_LOW_MEMORY === "1" ? { experimental: { cpus: 1 } } : {}),
  turbopack: { root: process.cwd() },
};

export default nextConfig;
