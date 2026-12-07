/**
 * The attacking trainer's Black repertoire: the Sicilian Dragon against 1.e4 and the King's Indian
 * against 1.d4, plus what to do when White avoids them. Every move was checked against the Lichess
 * masters database (2026-12-06): each one is a main or well-trodden choice there. Plans are short
 * guides to what Black is playing for, not analysis.
 */
export type LineGroup = 'dragon' | 'anti-sicilian' | 'kid' | 'd4-systems';

export interface TrainerLine {
  id: string;
  group: LineGroup;
  name: string;
  /** SAN from the initial position. */
  moves: string[];
  plan: string;
  /** The attacking ideas to look for once the line ends (shown as chips). */
  ideas: string[];
}

export const GROUPS: { id: LineGroup; name: string; blurb: string }[] = [
  { id: 'dragon', name: 'Sicilian Dragon', blurb: 'Against 1.e4: the fianchettoed bishop on g7 and the half-open c-file aim straight at White’s king.' },
  { id: 'anti-sicilian', name: 'When White avoids the Open Sicilian', blurb: 'Most club opponents never play 3.d4. Have an active answer ready.' },
  { id: 'kid', name: 'King’s Indian Defence', blurb: 'Against 1.d4: let White build a centre, then storm the king with …f5–f4 and …g5–g4.' },
  { id: 'd4-systems', name: '1.d4 without c4', blurb: 'London and Trompowsky players dodge the King’s Indian race. Make them pay for it.' },
];

const split = (s: string) => s.split(' ');

export const LINES: TrainerLine[] = [
  {
    id: 'dragon-yugoslav-bc4',
    group: 'dragon',
    name: 'Yugoslav Attack, 9.Bc4',
    moves: split('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8 Bb3 Ne5 Kb1 Nc4 Bxc4 Rxc4'),
    plan: 'Opposite-side castling: a pure race. White wants h4–h5 and Bh6 to trade off your dragon bishop. You attack down the c-file: …Rc8 and …Ne5–c4 remove White’s best bishop, then …Qa5, …b5–b4 and the famous exchange sacrifice …Rxc3 tear open the white king. Every tempo spent defending is a tempo lost.',
    ideas: ['…Rxc3 exchange sacrifice', '…Qa5 and …b5–b4', 'keep the g7 bishop'],
  },
  {
    id: 'dragon-yugoslav-ooo',
    group: 'dragon',
    name: 'Yugoslav Attack, 9.O-O-O d5',
    moves: split('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 O-O-O d5 exd5 Nxd5 Nxc6 bxc6 Bd4 e5'),
    plan: 'White castles before Bc4, so you strike in the centre at once with …d5. The b-file opens after …bxc6 and the g7 bishop and rooks aim at b2. After 12.Bd4 e5 you gain the centre with tempo; follow up with …Be6 and …Rb8, and push the queenside pawns at the king.',
    ideas: ['…d5 central break', 'rooks to the b-file', '…Be6, …Qc7'],
  },
  {
    id: 'dragon-classical',
    group: 'dragon',
    name: 'Classical, 6.Be2',
    moves: split('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be2 Bg7 O-O O-O Be3 Nc6 Nb3 Be6 f4 Qc8'),
    plan: 'White castles short, so there is no pawn race. …Be6 and …Qc8 line up on the c8–h3 diagonal and prepare …Bc4 to trade White’s good bishop; …Rd8 or …Na5–c4 add pressure, and …d5 is the freeing break when it works. Play for piece activity and the long diagonal.',
    ideas: ['…Qc8, …Rd8', '…Na5–c4', '…d5 break'],
  },
  {
    id: 'anti-moscow',
    group: 'anti-sicilian',
    name: 'Moscow, 3.Bb5+',
    moves: split('e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 O-O Nc6 c3 Nf6 Re1 e6 d4 cxd4 cxd4 d5 e5 Ne4'),
    plan: 'White trades the light bishops to keep it quiet. You get easy development: …Nc6, …Nf6, then …d5 and …Ne4 plant a knight in the centre. Pressure d4 with …Qb6 / …Nc6 and prepare …f6 to open lines for your rooks.',
    ideas: ['knight on e4', 'pressure on d4', '…f6 break'],
  },
  {
    id: 'anti-alapin',
    group: 'anti-sicilian',
    name: 'Alapin, 2.c3',
    moves: split('e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6'),
    plan: '2…Nf6 hits e4 at once and drags White’s pawn to e5, where …d6 and …Nc6 attack it. Trade on e5 and your pieces get the open d-file and quick play against d4.',
    ideas: ['…d6 hits e5', '…Nc6 hits d4', 'open d-file'],
  },
  {
    id: 'anti-grand-prix',
    group: 'anti-sicilian',
    name: 'Grand Prix, 2.Nc3 and f4',
    moves: split('e4 c5 Nc3 d6 f4 Nc6 Nf3 g6 Bb5 Bd7'),
    plan: 'White wants f4–f5 and a direct kingside attack. Your dragon setup (…g6, …Bg7) blunts it. …Bd7 means Bxc6 doesn’t ruin your pawns; then castle and counter with …a6 and …b5 on the queenside, or …e6 to keep f5 under control.',
    ideas: ['dragon bishop on g7', '…a6, …b5 counter', '…e6 stops f5'],
  },
  {
    id: 'anti-smith-morra',
    group: 'anti-sicilian',
    name: 'Smith-Morra gambit, declined',
    moves: split('e4 c5 d4 cxd4 c3 Nf6 e5 Nd5 cxd4 d6'),
    plan: 'Don’t take the gambit pawn: 3…Nf6 4.e5 Nd5 reaches an Alapin where White has nothing extra to show for c3. Hit the e5 pawn with …d6 and …Nc6 right away.',
    ideas: ['decline with …Nf6', '…d6 hits e5', '…Nc6, …Bg4'],
  },
  {
    id: 'anti-closed',
    group: 'anti-sicilian',
    name: 'Closed Sicilian, 2.Nc3 and g3',
    moves: split('e4 c5 Nc3 d6 g3 Nc6 Bg2 g6 d3 Bg7 f4 e6 Nf3 Nge7'),
    plan: 'White builds slowly for f4–f5. …e6 and …Nge7 keep f5 covered and your f-pawn free. Castle, then go for the queenside with …Rb8, …b5–b4; meet f4–f5 with …f5 of your own or …exf5.',
    ideas: ['…Rb8, …b5–b4', 'knight on e7 covers f5', '…f5 counter'],
  },
  {
    id: 'kid-mar-del-plata',
    group: 'kid',
    name: 'Classical, Mar del Plata (9.Ne1)',
    moves: split('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3 f5 Bd2 Nf6 f3 f4'),
    plan: 'The most famous race in chess. White breaks through on the queenside with c4–c5. You ignore it and storm the king: …f4, …g5, …h5, …g4, with …Ng6, …Rf7 and …Bf8 to defend your queenside second rank. Sacrifice on g4 or h3 when the lines open. Don’t defend the queenside: be faster.',
    ideas: ['…g5–g4 storm', '…Ng6, …Rf7', 'sacrifice on h3 or g4'],
  },
  {
    id: 'kid-bayonet',
    group: 'kid',
    name: 'Classical, Bayonet (9.b4)',
    moves: split('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 b4 Nh5 Re1 f5'),
    plan: 'b4 speeds up White’s c5 break, so you speed up too: 9…Nh5 heads for f4 and frees the f-pawn at once. …f5, …Nf4 and …Kh8 / …Ng6 build the same kingside attack with faster pieces.',
    ideas: ['…Nh5–f4', '…f5 at once', '…Kh8, …Ng6'],
  },
  {
    id: 'kid-samisch',
    group: 'kid',
    name: 'Sämisch, 5.f3',
    moves: split('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5 Nh5 Qd2 f5'),
    plan: 'White plans to castle long and push g4–h4 at your king. Hit first: …Nh5 prepares …f5, which opens the f-file, and …Qh4+ ideas punish the weakened dark squares. Keep the centre closed and the f-file open.',
    ideas: ['…Nh5 prepares …f5', '…Qh4+ ideas', 'open the f-file'],
  },
  {
    id: 'kid-four-pawns',
    group: 'kid',
    name: 'Four Pawns Attack',
    moves: split('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f4 O-O Nf3 c5 d5 e6 Be2 exd5 cxd5 Bg4'),
    plan: 'White’s huge centre is a target. …c5 and …e6 crack it open into a Benoni structure. …Bg4 takes on f3, removing the knight that supports White’s e4–e5 push; then …Re8, …Nbd7 and …b5 put the e4 pawn and White’s uncastled king under fire.',
    ideas: ['…Bg4xf3', '…Re8 hits e4', '…b5 lever'],
  },
  {
    id: 'kid-averbakh',
    group: 'kid',
    name: 'Averbakh, 6.Bg5',
    moves: split('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Be2 O-O Bg5 c5 d5 h6 Be3 e6'),
    plan: 'Bg5 stops …e5 for a moment. …c5 and …h6 gain time against the bishop, then …e6 opens the centre for your g7 bishop and rooks. Play …exd5, …Re8 and …b5.',
    ideas: ['…h6 gains a tempo', '…e6 and …exd5', '…b5'],
  },
  {
    id: 'kid-fianchetto',
    group: 'kid',
    name: 'Fianchetto, 3.Nf3 and g3',
    moves: split('d4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7 Nc3 e5 e4 c6'),
    plan: 'White’s king is safe behind g3, so there is no pawn race here. Fight for the centre: …e5, …c6, …Qb6 or …Re8, and …exd4 to open the e-file against e4 when White waits.',
    ideas: ['…exd4 and …Re8', '…Qb6 hits b2/d4', '…a5, …Nc5'],
  },
  {
    id: 'd4-london',
    group: 'd4-systems',
    name: 'London System',
    moves: split('d4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O h3 d6 Be2 Nbd7 O-O Qe8'),
    plan: 'The London sidesteps the classic race. Set up …d6, …Nbd7, …Qe8 and break with …e5. Once e5 is in, …e4 gains space and …Nh5 / …f5 starts a kingside attack. The queen on e8 also eyes h5.',
    ideas: ['…Qe8 and …e5', '…e4 gains space', '…Nh5, …f5'],
  },
  {
    id: 'd4-trompowsky',
    group: 'd4-systems',
    name: 'Trompowsky, 2.Bg5',
    moves: split('d4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6'),
    plan: '2…Ne4 chases the bishop at once; …c5 and …Qa5+ hit b2 and d4 and force f3 and c3, which take the best squares from White’s own pieces. You get quick piece play and White’s king has no good home.',
    ideas: ['…Ne4 chases', '…Qa5+ and …Qb6', 'hit d4 and b2'],
  },
];

export interface LineStep { fen: string; san: string; from: string; to: string; uci: string; black: boolean }
