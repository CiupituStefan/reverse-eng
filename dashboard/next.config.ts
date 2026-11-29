import type { NextConfig } from "next";

const backend = (process.env.BACKEND_URL ?? "http://localhost:4000").replace(/\/+$/, "");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets the mock e2e run build into a separate folder without clobbering `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // socket.io polls "/api/socket.io/?EIO=4…" — the default trailing-slash
  // redirect would break it.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      // socket.io requires the trailing slash, which `:path*` would drop.
      { source: "/api/socket.io/", destination: `${backend}/api/socket.io/` },
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
    ];
  },
  async headers() {
    // The Content-Security-Policy (with a per-request nonce) is set in src/middleware.ts.
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
