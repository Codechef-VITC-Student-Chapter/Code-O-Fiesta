import type { NextConfig } from "next";

// Sent on every response. There is no script-src policy on purpose: the
// editor loads Monaco from a CDN and Next.js inlines scripts, so a strict CSP
// needs testing against the whole event flow first. frame-ancestors alone
// stops other sites from framing the admin panel (clickjacking).
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // The verify-email page carries its token in the URL: never send the path
  // to another site.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Browsers ignore this over plain HTTP, so it is harmless in development.
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["prom-client"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
