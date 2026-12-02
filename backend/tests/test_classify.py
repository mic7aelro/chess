"""Engine-free tests for services/classify.py.  Run: python -m unittest discover -s tests"""
import os
import sys
import unittest

import chess

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from services.classify import (  # noqa: E402
    classify,
    cp_loss,
    game_accuracy,
    move_accuracy,
    sacrificed_material,
    score_rank,
)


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


class ScoreTests(unittest.TestCase):
    def test_shorter_mate_ranks_higher(self):
        self.assertGreater(score_rank(10001), score_rank(10005))
        self.assertGreater(score_rank(10005), score_rank(900))
        self.assertLess(score_rank(-10001), score_rank(-10005))

    def test_longer_mate_costs_something(self):
        self.assertGreater(cp_loss(10001, 10005), 0)
        self.assertEqual(cp_loss(10005, 10001), 0)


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

    def test_sacrifice_that_is_not_the_engine_move_is_not_brilliant(self):
        self.assertNotEqual(
            classify(100, 40, is_top_move=False, sacrifice_cp=300, second_best=60), "brilliant")

    def test_only_move_in_contested_position_is_great(self):
        self.assertEqual(
            classify(30, 28, is_top_move=True, sacrifice_cp=0, second_best=-400), "great")

    def test_only_move_in_won_position_is_not_great(self):
        self.assertEqual(
            classify(900, 890, is_top_move=True, sacrifice_cp=0, second_best=200), "best")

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


if __name__ == "__main__":
    unittest.main()
