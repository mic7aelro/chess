export type Classification =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface TopLine {
  san: string;       // first move
  uci?: string;      // first move, UCI (live analysis)
  moves: string[];   // SAN moves of the principal variation
  eval: number;      // centipawns, White's perspective (±10000+n = mate in n)
}

export interface MoveEval {
  ply: number;
  san: string;
  uci?: string;
  from_sq: string;
  to_sq: string;
  eval: number;             // centipawns after the move, White's perspective
  eval_before?: number;     // centipawns before the move (newer analyses)
  cp_loss: number;
  /** null for quick-loaded (unanalysed) games */
  classification: Classification | null;
  best_san?: string | null; // engine's choice in the position before (newer analyses)
  best_uci?: string | null;
  is_book: boolean;
  opening_name?: string | null;
  opening_eco?: string | null;
  fen: string;              // position after the move
  /** Engine's best lines in the position before the move (best first; in-browser reviews). */
  top_lines: TopLine[];
  alt_lines: TopLine[];
  /** The move played, then the opponent's best reply line; eval is after the move (in-browser reviews). */
  played_line?: TopLine | null;
}

export interface PlayerStats {
  accuracy: number;  // 0–100
  elo: number;
}

export interface RepertoireMove {
  id: string;
  fen: string;
  move: string;   // UCI
  san: string;
  color: 'white' | 'black';
  isPlayerMove: boolean;
  notes: string;
  addedAt: number;
}

export interface AnalysisResult {
  headers: Record<string, string>;
  starting_fen: string;
  initial_lines: TopLine[];
  moves: MoveEval[];
  opening?: { name: string; eco: string } | null;
  white: PlayerStats;
  black: PlayerStats;
  depth?: number;
  duration_ms?: number;
  /** Which engine produced the review, e.g. "Stockfish 19 Lite" (in-browser reviews). */
  engine?: string;
}

/** Where a game opened from outside the library came from. `own`: one of the remembered chess.com player's games. */
export interface GameSource {
  kind: 'chesscom';
  url: string;
  own: boolean;
}
