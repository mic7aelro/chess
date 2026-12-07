'use client';

import { useEffect } from 'react';
import { isDesktop } from '@/lib/desktop';

/** Registers public/sw.js in production (not in the desktop app); in dev it unregisters it (it would cache hot-reload chunks). */
export function ServiceWorker() {
  useEffect(() => {
    // The desktop app's files are already on disk: no worker there.
    if (!('serviceWorker' in navigator) || isDesktop()) return;
    if (process.env.NODE_ENV !== 'production') {
      // A worker left over from a local production run would serve stale dev chunks: remove it.
      navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
      return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    // Hand the worker everything this page already loaded (chunks fetched before it took control).
    navigator.serviceWorker.ready.then((reg) => {
      const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.includes('/_next/static/'));
      reg.active?.postMessage({ type: 'cache-assets', urls });
    }).catch(() => {});
  }, []);
  return null;
}
