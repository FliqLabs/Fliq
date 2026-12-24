import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  // One host: passkeys are checked against the page's origin, and the API accepts https://fliq.cash. Vercel sent
  // www here on its own; Railway serves both, so a sign-in on www failed with "Passkey could not be verified".
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.fliq.cash" }],
        destination: "https://fliq.cash/:path*",
        permanent: true,
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // The repo root, so the docs can read spec/fixtures above apps/web on any host.
    root: path.join(import.meta.dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
