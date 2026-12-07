import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiServers, LOCAL_API } from './aiServer';
import { findCoachServer } from './coach';

const RAILWAY = 'https://chess-production-5b01.up.railway.app';

describe('where the AI tools are asked', () => {
  it('the website asks only its own backend, never localhost', () => {
    expect(aiServers(false, RAILWAY)).toEqual([RAILWAY]);
  });

  it('the desktop app asks the local server first, then the deployed one', () => {
    expect(aiServers(true, RAILWAY)).toEqual([LOCAL_API, RAILWAY]);
  });

  it('a build already pointed at localhost asks it once', () => {
    expect(aiServers(true, 'http://localhost:8000')).toEqual(['http://localhost:8000']);
    expect(aiServers(true, 'http://127.0.0.1:8000')).toEqual(['http://127.0.0.1:8000']);
  });
});

describe('finding the coach', () => {
  afterEach(() => vi.unstubAllGlobals());

  const serve = (answers: Record<string, boolean | 'down'>) => {
    const fetch = vi.fn(async (url: string) => {
      const base = Object.keys(answers).find((b) => url.startsWith(b))!;
      if (answers[base] === 'down') throw new TypeError('Load failed');
      return new Response(JSON.stringify({ available: answers[base], model: 'gpt-6-luna' }));
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('uses the local server when it has a coach', async () => {
    const fetch = serve({ [LOCAL_API]: true, [RAILWAY]: false });
    expect(await findCoachServer([LOCAL_API, RAILWAY])).toBe(LOCAL_API);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe(`${LOCAL_API}/api/coach/status`);
  });

  it('falls back to the deployed server when the local one is not running', async () => {
    serve({ [LOCAL_API]: 'down', [RAILWAY]: true });
    expect(await findCoachServer([LOCAL_API, RAILWAY])).toBe(RAILWAY);
  });

  it('finds none when no server has a key (the deployed backend today)', async () => {
    serve({ [LOCAL_API]: 'down', [RAILWAY]: false });
    expect(await findCoachServer([LOCAL_API, RAILWAY])).toBeNull();
  });
});
