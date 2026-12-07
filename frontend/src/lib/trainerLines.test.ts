import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { GROUPS, LINES } from './trainerLines';

describe('trainer lines', () => {
  it.each(LINES.map((l) => [l.id, l] as const))('%s is legal and ends on Black’s move', (_, line) => {
    const board = new Chess();
    for (const san of line.moves) board.move(san);
    expect(board.turn()).toBe('w');
    expect(GROUPS.some((g) => g.id === line.group)).toBe(true);
  });

  it('has unique ids', () => {
    expect(new Set(LINES.map((l) => l.id)).size).toBe(LINES.length);
  });
});
