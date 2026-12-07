import type { NextConfig } from "next";

/**
 * DESKTOP=1 builds the desktop app's copy (desktop/): plain files in `out/` that Tauri loads, so no
 * server features. The website build keeps the service worker header.
 */
const desktop = process.env.DESKTOP === "1";

const nextConfig: NextConfig = desktop
  ? { output: "export" }
  : {
      async headers() {
        return [
          {
            // The service worker must never be cached, or users keep an old one (Next.js PWA guide).
            source: "/sw.js",
            headers: [
              { key: "Content-Type", value: "application/javascript; charset=utf-8" },
              { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
              { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
            ],
          },
        ];
      },
    };

export default nextConfig;
