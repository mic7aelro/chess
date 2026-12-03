'use client';

import { useSyncExternalStore } from 'react';

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
};

/** Whether the browser thinks it has a connection (true during server render). */
export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/** A readable error for something that needs the network: says so plainly when offline. */
export function networkError(e: unknown, needs: string, fallback: string) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return `You’re offline. ${needs} needs a connection.`;
  if (e instanceof TypeError) return fallback; // fetch's "Failed to fetch"
  return e instanceof Error ? e.message : fallback;
}
