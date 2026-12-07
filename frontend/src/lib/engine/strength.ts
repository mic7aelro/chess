/**
 * Play's Stockfish strength levels, keyed by the level's `skill` in store/play.ts LEVELS (the same
 * keys the server's /api/analysis/best-move takes; backend/services/engine.py _SKILL_CONFIG mirrors this).
 *
 * Skill Level and a think time only: Stockfish's UCI_LimitStrength / UCI_Elo mode played far below
 * its label here (UCI_Elo 1500 lost to Skill 3 at 150 ms, UCI_Elo 2000 to Skill 5 at 500 ms).
 * Each step was measured with native Stockfish on the in-browser engine's node budget, 40 games a
 * pair (python-chess; see scripts/calibrateBots.calib.ts for the style bots' version):
 * Medium beat Easy 92%, Hard beat Medium 89%, Expert beat Hard 90%.
 */
export interface PlayStrength { skill: number; ms: number }

export const PLAY_STRENGTH: Record<number, PlayStrength> = {
  0: { skill: 0, ms: 50 },
  5: { skill: 3, ms: 150 },
  11: { skill: 5, ms: 500 },
  16: { skill: 8, ms: 1000 },
  20: { skill: 20, ms: 1000 },
};
