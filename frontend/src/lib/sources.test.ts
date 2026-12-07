import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMonth, fetchRecentGames, monthFetchUrl, type ArchiveMonth } from './sources';

const BASE = 'https://api.chess.com/pub/player/someone/games';
const month = (year: number, m: number): ArchiveMonth => ({ url: `${BASE}/${year}/${String(m).padStart(2, '0')}`, year, month: m });

describe('chess.com archive addresses', () => {
  it('a month that can still change gets a new address every 15 s, past the CDN copy', () => {
    const m = month(2026, 12);
    const t = Date.UTC(2026, 11, 7, 20, 0, 0);
    expect(monthFetchUrl(m, true, t)).toBe(`${m.url}?t=${t / 15_000}`);
    expect(monthFetchUrl(m, true, t + 14_000)).toBe(monthFetchUrl(m, true, t));
    expect(monthFetchUrl(m, true, t + 15_000)).not.toBe(monthFetchUrl(m, true, t));
  });

  it('a finished month keeps its plain address (cacheable)', () => {
    expect(monthFetchUrl(month(2026, 11), false)).toBe(`${BASE}/2026/11`);
  });
});

describe('fetching a month', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  const game = (end: number) => ({
    url: `https://www.chess.com/game/live/${end}`, pgn: '1. e4 e5', end_time: end, time_class: 'blitz', time_control: '180+2',
    rated: true, rules: 'chess',
    white: { username: 'someone', rating: 1300, result: 'win' }, black: { username: 'other', rating: 1290, result: 'resigned' },
  });

  function stub() {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ games: [game(1), game(2)] })));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('the current month (auto-open, Games view) goes past the CDN', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 7, 20, 0, 0) });
    const fetch = stub();
    const games = await fetchRecentGames('Someone');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toMatch(/\/games\/2026\/12\?t=\d+$/);
    expect(fetch.mock.calls[0][1]?.cache).toBe('no-cache');
    expect(games.map((g) => g.endTime)).toEqual([2, 1]);
  });

  it('a past month is fetched plainly, and Refresh still goes past the CDN', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 7, 20, 0, 0) });
    const fetch = stub();
    await fetchMonth(month(2026, 10));
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/2026/10`);
    await fetchMonth(month(2026, 9), undefined, { fresh: true });
    expect(fetch.mock.calls[1][0]).toMatch(/\/2026\/09\?t=\d+$/);
  });
});
