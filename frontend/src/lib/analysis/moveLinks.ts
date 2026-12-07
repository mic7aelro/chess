/**
 * Find the moves an explanation names ("26.Rb1", "26...Rxb3", "Nd2") and tie each one to a ply of a verified
 * engine line, so clicking it can show that line on the board. A move that isn't in the lines stays plain text:
 * the explanation can only point into what Stockfish already played out.
 */

export type LineName = 'played' | 'best';
export type Segment = string | { text: string; line: LineName; ply: number };

// An optional move number ("26." / "26..." / "..."), then a SAN move, not inside a word or a phrase like "a3-pawn".
const MOVE = /(?<![\w-])(?:(\d+)(\.\.\.|\.)\s?|\.\.\.)?(O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?(?![\w-])/g;

const plain = (san: string) => san.replace(/[+#!?]+$/, '');

export function linkMoves(text: string, fenBefore: string, lines: Partial<Record<LineName, string[]>>): Segment[] {
  const [, turn, , , , full] = fenBefore.split(' ');
  const startMove = Number(full) || 1;
  const startBlack = turn === 'b';
  const order: LineName[] = ['played', 'best'];
  let last: { line: LineName; ply: number } | null = null;

  const find = (san: string, number: number | null, black: boolean): { line: LineName; ply: number } | null => {
    if (number !== null) {
      const ply = (number - startMove) * 2 + (black ? 1 : 0) - (startBlack ? 1 : 0);
      const pick = [...(last ? [last.line] : []), ...order].find((l) => plain(lines[l]?.[ply] ?? '') === san);
      return pick ? { line: pick, ply } : null;
    }
    // No number: the next match in the line the text was just talking about, then anywhere in either line.
    if (last) {
      const ply = (lines[last.line] ?? []).findIndex((m, i) => i > last!.ply && plain(m) === san);
      if (ply >= 0) return { line: last.line, ply };
    }
    for (const l of order) {
      const ply = (lines[l] ?? []).findIndex((m) => plain(m) === san);
      if (ply >= 0) return { line: l, ply };
    }
    return null;
  };

  const out: Segment[] = [];
  let at = 0;
  for (const m of text.matchAll(MOVE)) {
    const [whole, num, dots, san] = m;
    const bare = /^[a-h][1-8]/.test(san) && !num && !whole.startsWith('...');   // "e5" alone is as likely a square as a move
    const hit = bare ? null : find(plain(san), num ? Number(num) : null, dots === '...' || (!num && whole.startsWith('...')));
    if (!hit) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ text: whole, ...hit });
    at = m.index + whole.length;
    last = hit;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
