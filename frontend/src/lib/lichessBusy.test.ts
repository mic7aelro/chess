import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('Lichess rate limit', () => {
  it('after a 429, waits at least a minute without asking again', async () => {
    const fetch = vi.fn(async () => new Response('{"error":"Too many requests"}', { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const { lichessGet, lichessBusyUntil, LichessBusy } = await import('./lichessPuzzles');
    const before = Date.now();
    await expect(lichessGet('/puzzle/batch/mix?nb=20')).rejects.toBeInstanceOf(LichessBusy);
    expect(lichessBusyUntil()).toBeGreaterThanOrEqual(before + 60_000);
    await expect(lichessGet('/puzzle/batch/mix?nb=20')).rejects.toBeInstanceOf(LichessBusy);
    expect(fetch).toHaveBeenCalledTimes(1);          // the second call never reached Lichess
    expect(lichessBusyUntil(before + 61_000)).toBe(0);
  });

  it('honours a longer Retry-After', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429, headers: { 'Retry-After': '300' } })));
    const { lichessGet, lichessBusyUntil } = await import('./lichessPuzzles');
    const before = Date.now();
    await lichessGet('/puzzle/next').catch(() => {});
    expect(lichessBusyUntil()).toBeGreaterThanOrEqual(before + 300_000);
  });
});
