/**
 * The desktop app (Tauri, see desktop/). The same page runs there; this tells the two apart and
 * calls the Rust side. `@tauri-apps/api` is loaded only inside the app, so the website doesn't ship it.
 */

/** True inside the desktop app. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Calls a command of the desktop app's Rust side (desktop/src/lib.rs). Its errors arrive as Error. */
export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  try {
    return await call<T>(cmd, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}
