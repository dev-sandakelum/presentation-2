import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* Azure SWA hybrid: ship only traced server deps (250 MB function limit) */
  output: process.env.CI || process.env.STANDALONE ? "standalone" : undefined,
  outputFileTracingIncludes: {
    "/api/stage-font/*": ["./node_modules/@fontsource-variable/*/files/*-latin-wght-*.woff2"],
  },

  devIndicators: false,
  reactStrictMode: false,
  serverExternalPackages: ["esbuild", "playwright-core"],
  allowedDevOrigins: ["10.161.79.82"],
  /* BrandLogo (headers, present chrome) renders /logo.png at quality 95 */
  images: {
    qualities: [75, 95],
  },
};

export default nextConfig;
