"""Engine-free tests for services/classify.py.  Run: python -m unittest discover -s tests"""
import os
import sys
import unittest

import chess

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from services.classify import (  # noqa: E402
    book_length,
    classify,
    cp_loss,
    elo_from_acpl,
    game_accuracy,
    mate_threat,
    move_accuracy,
    sacrifice_value,
    sacrificed_material,
    score_rank,
)

# World Championship 2026, game 6 (Gukesh–Sindarov, 0-1)
WC6_NC5 = "r5k1/pp1qp1bp/1nn3p1/3b4/3pNB2/P4Q2/1PP2PPP/2KR1B1R w - - 1 18"
WC6_RXF3 = "r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13"


def sac_line(fen: str, san: str, reply: list[str]) -> int:
    board = chess.Board(fen)
    move = board.parse_san(san)
    line = board.copy()
    line.push(move)
    pv = []
    for r in reply:
        m = line.parse_san(r)
        pv.append(m)
        line.push(m)
    return sacrifice_value(board, move, pv)


def sac(fen: str, san: str) -> int:
    board = chess.Board(fen)
    return sacrificed_material(board, board.parse_san(san))


class SacrificeTests(unittest.TestCase):
    def test_retreat_onto_queen_defended_square_is_not_a_sacrifice(self):
        # mic7aelro–shubhenduprakash, 22.Nd2: d2 is attacked only by Black's queen and
        # defended by White's queen — Qxd2 Qxd2 loses the queen, so nothing is offered.
        fen = "4r3/p1p3kp/2pq2pr/8/4p3/5NP1/PPP1QP1P/R3R1K1 w - - 0 22"
        self.assertEqual(sac(fen, "Nd2"), 0)

    def test_queen_for_rook_is_a_sacrifice(self):
        # 24.Qxh5 gxh5: queen (900) for rook (500)
        fen = "8/p1p3kp/2pq2pr/7r/2N1p3/6P1/PPP1QP1P/R3R1K1 w - - 4 24"
        self.assertEqual(sac(fen, "Qxh5"), 400)

    def test_defended_trade_is_not_a_sacrifice(self):
        # 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6 dxc6 — bishop for knight
        fen = "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4"
        self.assertEqual(sac(fen, "Bxc6"), 0)

    def test_greek_gift_is_a_sacrifice(self):
        fen = "r1bq1rk1/pppnbppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 8"
        self.assertGreaterEqual(sac(fen, "Bxh7+"), 200)

    def test_mate_is_never_a_sacrifice(self):
        fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
        self.assertEqual(sac(fen, "Rd8#"), 0)


QH6 = "r1b2rk1/pp3p1p/3q1Pp1/3Np3/3n4/8/PP1QBPPP/R4RK1 w - - 1 17"


class ConfirmedSacrificeTests(unittest.TestCase):
    def test_counter_attack_that_uncovers_own_queen_is_not_a_sacrifice(self):
        # 18.Nc5 lets ...Bxf3 but hits the queen on d7: an exchange offer, not a sacrifice.
        self.assertGreaterEqual(sac(WC6_NC5, "Nc5"), 200)   # SEE alone is fooled
        self.assertEqual(sac_line(WC6_NC5, "Nc5", ["Qc8"]), 0)

    def test_exchange_sacrifice_that_stays_down_is_a_sacrifice(self):
        # 13...Rxf3 gives the rook for a knight and Black stays an exchange down.
        self.assertEqual(sac_line(WC6_RXF3, "Rxf3", ["gxf3", "d4"]), 200)
        self.assertEqual(sac_line(WC6_RXF3, "Rxf3", ["Qxf3", "d4"]), 200)

    def test_declined_offer_without_counter_threat_is_a_sacrifice(self):
        fen = "r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB4/PPP2PPP/R1BQK1NR w KQ - 0 7"
        self.assertEqual(sac_line(fen, "Bxh7+", ["Kh8"]), sac(fen, "Bxh7+"))

    def test_piece_won_back_in_the_line_is_not_a_sacrifice(self):
        # WC 2026 game 1, 27.Nxf5+: ...Bxf5 Rxf5+ regains the piece — a tactic, not a sac.
        fen = "r5r1/1pp1kp2/2n1b2p/2p2p2/1bP3P1/1P2B1NP/4R3/3RN1K1 w - - 0 27"
        self.assertEqual(sac_line(fen, "Nxf5+", ["Kf6", "Rf2", "Rgd8", "Nd3", "Bxf5", "Rxf5+", "Kg7", "Rh5"]), 0)

    def test_piece_already_hanging_is_not_offered(self):
        # WC 2026 game 3, 48...Kxf5: the rook on e1 was lost before the move.
        self.assertEqual(sac("8/8/2b1kP2/2p2P1p/8/P1Bp2KP/8/4r3 b - - 0 48", "Kxf5"), 0)

    def test_piece_left_hanging_behind_a_mate_threat_is_a_sacrifice(self):
        # 17.Qh6 threatens Qg7# and lets ...Nxe2+; Black can't afford it, and other pieces come off.
        line = ["Nf5", "Ne7+", "Qxe7", "fxe7", "Nxh6", "exf8=B", "Kxf8", "Rfe1"]
        self.assertEqual(sac_line(QH6, "Qh6", line), 300)
        board = chess.Board(QH6)
        self.assertEqual(mate_threat(board, board.parse_san("Qh6")), "Qg7#")
        self.assertIsNone(mate_threat(board, board.parse_san("Ne7+")))

    def test_no_reply_line_falls_back_to_see(self):
        self.assertEqual(sac_line(WC6_RXF3, "Rxf3", []), sac(WC6_RXF3, "Rxf3"))


class ScoreTests(unittest.TestCase):
    def test_shorter_mate_ranks_higher(self):
        self.assertGreater(score_rank(10001), score_rank(10005))
        self.assertGreater(score_rank(10005), score_rank(900))
        self.assertLess(score_rank(-10001), score_rank(-10005))

    def test_longer_mate_costs_something(self):
        self.assertGreater(cp_loss(10001, 10005), 0)
        self.assertEqual(cp_loss(10005, 10001), 0)


class BookTests(unittest.TestCase):
    # scores[i]: eval of position i for the side to move.
    def test_small_swings_stay_book(self):
        self.assertEqual(book_length(3, [30, -25, 35, -40]), 3)

    def test_theory_ends_at_the_move_that_throws_the_eval(self):
        # 7...Qb6 in the Old Sicilian: Black goes from -0.82 to -2.22 (about 17% win probability).
        self.assertEqual(book_length(3, [82, -82, 222, -230]), 1)

    def test_never_longer_than_the_theory_or_the_game(self):
        self.assertEqual(book_length(0, [30, -30]), 0)
        self.assertEqual(book_length(5, [30, -30]), 1)


class ClassifyTests(unittest.TestCase):
    def test_nd2_style_quiet_best_move_is_best_not_brilliant(self):
        self.assertEqual(
            classify(589, 560, is_top_move=True, sacrifice_cp=0, second_best=540), "best")

    def test_sacrifice_in_decided_position_is_not_brilliant(self):
        # 24.Qxh5 at +10 that also costs 3 pawns vs the best move
        self.assertNotEqual(
            classify(1001, 697, is_top_move=False, sacrifice_cp=400, second_best=900), "brilliant")

    def test_sound_sacrifice_in_balanced_position_is_brilliant(self):
        self.assertEqual(
            classify(80, 75, is_top_move=True, sacrifice_cp=300, second_best=20), "brilliant")

    def test_sacrifice_leading_to_forced_mate_is_brilliant(self):
        self.assertEqual(
            classify(700, 10003, is_top_move=True, sacrifice_cp=500, second_best=650), "brilliant")

    def test_mating_sacrifice_in_won_position_is_brilliant(self):
        # Morphy, Opera Game, 16.Qb8+!! Nxb8 17.Rd8# — already mate in 2 before the move.
        fen = "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16"
        self.assertEqual(sac_line(fen, "Qb8+", ["Nxb8", "Rd8#"]), 900)
        self.assertEqual(classify(10002, 10001, is_top_move=True, sacrifice_cp=900, second_best=900), "brilliant")

    def test_long_mate_that_was_already_there_is_not_brilliant(self):
        # 43...fxg6 lets a bishop go with mate in 9 on the board; mate in 5 is the limit.
        kw = dict(is_top_move=True, sacrifice_cp=300, second_best=900)
        self.assertEqual(classify(10009, 10008, **kw), "best")
        self.assertEqual(classify(10007, 10006, **kw), "best")
        self.assertEqual(classify(10006, 10005, **kw), "brilliant")
        # Finding a long mate that wasn't there before still counts.
        self.assertEqual(classify(700, 10008, **kw), "brilliant")

    def test_non_mating_sacrifice_in_won_position_is_not_brilliant(self):
        self.assertNotEqual(classify(900, 880, is_top_move=True, sacrifice_cp=300, second_best=850), "brilliant")

    def test_sacrifice_that_is_not_the_engine_move_is_not_brilliant(self):
        self.assertNotEqual(
            classify(100, 40, is_top_move=False, sacrifice_cp=300, second_best=60), "brilliant")

    def test_mate_threat_sacrifice_need_not_be_the_engine_move(self):
        # 17.Qh6 (chess.com: brilliant): +7.8 -> +5.0, the engine preferred Ne7+.
        kw = dict(is_top_move=False, sacrifice_cp=300, second_best=499)
        self.assertEqual(classify(778, 499, **kw, threatens_mate=True), "brilliant")
        self.assertEqual(classify(778, 499, **kw), "good")
        # It has to keep a clear win, in a game that wasn't completely won.
        self.assertNotEqual(classify(300, 100, **kw, threatens_mate=True), "brilliant")
        self.assertNotEqual(classify(1200, 900, **kw, threatens_mate=True), "brilliant")

    def test_only_move_in_contested_position_is_great(self):
        self.assertEqual(
            classify(30, 28, is_top_move=True, sacrifice_cp=0, second_best=-400), "great")

    def test_only_move_in_won_position_is_not_great(self):
        self.assertEqual(
            classify(900, 890, is_top_move=True, sacrifice_cp=0, second_best=200), "best")

    def test_top_move_sacrifice_survives_search_noise(self):
        # Rxf3 was the engine's move; the separate after-search scored it 26 cp lower.
        self.assertEqual(classify(26, 0, is_top_move=True, sacrifice_cp=200, second_best=-40), "brilliant")

    def test_blunder(self):
        self.assertEqual(
            classify(50, -400, is_top_move=False, sacrifice_cp=0, second_best=30), "blunder")

    def test_miss(self):
        self.assertEqual(
            classify(800, 150, is_top_move=False, sacrifice_cp=0, second_best=700), "miss")


class AccuracyTests(unittest.TestCase):
    def test_no_loss_is_100(self):
        self.assertEqual(move_accuracy(50, 50), 100.0)
        self.assertEqual(move_accuracy(50, 120), 100.0)

    def test_big_loss_is_low(self):
        self.assertLess(move_accuracy(100, -500), 20)

    def test_game_accuracy_skips_book_moves(self):
        evals = [20, 30, 25, -300, -290]   # White blunders on ply 3
        plies = [(1, False), (2, True), (3, True), (4, True)]
        acc = game_accuracy(evals, plies)
        self.assertIsNotNone(acc["white"])
        self.assertLess(acc["white"], acc["black"])


class EloTests(unittest.TestCase):
    def test_world_championship_level(self):
        self.assertGreaterEqual(elo_from_acpl(15), 2600)

    def test_bad_game_by_a_strong_player_is_not_beginner_level(self):
        self.assertGreater(elo_from_acpl(55), 1700)

    def test_monotonic_and_bounded(self):
        self.assertGreater(elo_from_acpl(20), elo_from_acpl(60))
        self.assertEqual(elo_from_acpl(10_000), 100)
        self.assertLessEqual(elo_from_acpl(0), 3100)


if __name__ == "__main__":
    unittest.main()
