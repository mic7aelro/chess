/**
 * Where the AI tools live: Explain (lib/coach.ts) and the model of you (lib/personal.ts).
 *
 * Both are local tools: they need OPENAI_API_KEY, torch and the Maia-2 weights, which only the backend
 * that scripts/local.sh starts on this computer has; the deployed backend (Railway) reports them
 * unavailable. The website uses its own backend (API) and nothing else. The desktop app is built
 * against the deployed backend, so it asks the local one first and falls back to the deployed one.
 * The website never asks localhost: an https page is blocked from reaching it.
 */
import { API } from './api';
import { isDesktop } from './desktop';

/** The backend scripts/local.sh runs. */
export const LOCAL_API = 'http://localhost:8000';

const isLocal = (base: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(base);

/** The servers to ask, in order. */
export function aiServers(desktop = isDesktop(), api = API): string[] {
  return desktop && !isLocal(api) ? [LOCAL_API, api] : [api];
}
