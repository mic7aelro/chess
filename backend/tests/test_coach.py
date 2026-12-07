"""/api/coach: grounded move explanations. The OpenAI call is faked.  Run: python -m unittest discover -s tests"""
import asyncio
import os
import shutil
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
except (ImportError, RuntimeError):   # starlette raises RuntimeError when httpx is missing
    TestClient = None

TRAP = "r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"   # after 3...Nd4
REQ = {
    "fen_before": TRAP, "played_san": "Nxe5", "classification": "mistake", "eval_before": 80, "eval_after": -150,
    "best_line": {"moves": ["Nxd4", "exd4", "O-O"], "eval": 80},
    "played_line": {"moves": ["Nxe5", "Qg5", "Nxf7", "Qxg2", "Rf1"], "eval": -150},
    "is_player": True, "habit": {"p": 0.372, "rank": 1, "top": [{"san": "Nxe5", "p": 0.372}, {"san": "Nxd4", "p": 0.25}]},
}


class FactsTests(unittest.TestCase):
    def test_lines_are_replayed_with_captures_and_material(self):
        from services.coach import facts
        f = facts(REQ)
        self.assertIn("4.Nxe5 (takes the pawn on e5) Qg5 (attacks the undefended pawn on g2) "
                      "5.Nxf7 (takes the pawn on f7, attacks the undefended rook on h8) "
                      "Qxg2 (takes the pawn on g2, attacks the undefended pawn on e4) 6.Rf1.", f)
        self.assertIn("Pieces taken: White loses the pawn on g2; Black loses the pawn on e5, the pawn on f7.", f)
        self.assertIn("4.Nxd4 (takes the knight on d4) exd4 (takes the knight on d4) 5.O-O.", f)
        self.assertIn("eval White is clearly worse (-1.5 for White)", f)
        self.assertIn("the player you are coaching", f)
        self.assertNotIn("Personal model", f)          # the Habit/Slip tag sits beside the explanation already

    def test_trades_and_quiet_lines_add_no_material_filler(self):
        from services.coach import facts
        f = facts({**REQ, "played_line": {"moves": ["Nxe5", "Qg5", "d4"], "eval": -150}})
        self.assertIn("Pieces taken: White loses the knight on d4; Black loses the knight on d4; material stays even (an exchange).", f)
        quiet = facts({**REQ, "best_line": {"moves": ["d3", "Nf6", "c3"], "eval": 60}, "played_line": None})
        self.assertNotIn("Pieces taken", quiet)
        self.assertNotIn("material at the end", quiet)

    def test_attacks_the_next_move_answers_are_left_out(self):
        from services.coach import _replay
        import chess
        # 12.b3? axb3 hits the bishop on a2 (taken back at once), Rxa3 hits the queen (it moves): neither matters.
        fen = "r1b2rk1/2ppnpp1/2nb1q1p/1p2p3/p3P3/P1PPBN2/BP1N1PPP/R2Q1RK1 w - - 0 12"
        text, end, lost, _ = _replay(fen, ["b3", "axb3", "Qxb3", "Rxa3", "Qb2"], chess.WHITE)
        self.assertEqual(text, "12.b3 axb3 (takes the pawn on b3, Black now has a passed pawn on b3, 2 squares from promoting) 13.Qxb3 (takes the pawn on b3, attacks the undefended pawn on b5) "
                               "Rxa3 (takes the pawn on a3) 14.Qb2")
        self.assertEqual(lost, {chess.WHITE: ["pawn on b3", "pawn on a3"], chess.BLACK: ["pawn on b3"]})
        self.assertEqual(end, -1)
        # On a line's last move nothing answers yet, so the threat stays.
        self.assertIn("attacks the queen on b3", _replay(fen, ["b3", "axb3", "Qxb3", "Rxa3"], chess.WHITE)[0])

    def test_only_winnable_new_targets_are_listed(self):
        from services.coach import _replay
        import chess
        text = _replay(TRAP, ["Nxe5", "Qg5"], chess.WHITE)[0]
        self.assertNotIn("pawn on d2", text)          # the queen sees d2, but it is defended four times
        self.assertNotIn("pawn on f7", text)          # 4.Nxe5 hits f7, which the bishop on c4 already attacked
        self.assertNotIn("king", text)

    def test_discovered_attacks_are_listed(self):
        from services.coach import _replay
        import chess
        # 4...Nf6 uncovers the bishop on b7 against the undefended rook on h1 (the g2 pawn is gone).
        fen = "rn1qkb1r/pbpppppp/1p6/3n4/8/8/PPPPPP1P/RNBQKBNR b KQkq - 0 4"
        text = _replay(fen, ["Nf6"], chess.BLACK)[0]
        self.assertIn("attacks the undefended rook on h1", text)

    def test_passed_pawns_are_named_with_their_owner(self):
        from services.coach import _replay
        import chess
        text = _replay("1r5k/3p1Bp1/7p/4p3/p3P3/1nPP4/6PP/R5K1 b - - 0 26", ["a3"], chess.BLACK)[0]
        self.assertIn("Black now has a passed pawn on a3, 2 squares from promoting", text)
        self.assertNotIn("passed", _replay(TRAP, ["Nxe5", "d6"], chess.WHITE)[0])   # d6 is blocked by White's d-pawn

    def test_the_reader_is_named_even_on_the_opponents_move(self):
        from services.coach import facts
        fen = "8/p3kp1p/3p2p1/2pP1P2/4K1P1/8/PP5P/8 b - - 0 28"    # Black's 28...gxf5+, read by White
        f = facts({"fen_before": fen, "played_san": "gxf5+", "classification": "blunder", "eval_before": 0, "eval_after": 438,
                   "played_line": {"moves": ["gxf5+", "Kxf5"], "eval": 438}, "player_side": "w"})
        self.assertTrue(f.startswith('Reader: you are writing to the White player.'))
        self.assertIn("This move was played by Black, their opponent: never call it theirs.", f)
        self.assertIn("Black is losing (-4.4 for Black)", f)
        self.assertIn("At the end: White's king on f5, passed pawns: none; Black's king on e7, passed pawns: none.", f)

    def test_a_line_that_only_shuffles_is_called_locked(self):
        from services.coach import facts
        fen = "8/4k3/3p4/2pPp3/2P1P3/3K4/8/8 w - - 0 40"            # blocked pawns: only the kings can move
        shuffle = ["Ke2", "Kf6", "Kf2", "Ke7", "Ke2", "Kf6", "Kf2", "Ke7", "Ke2", "Kf6", "Kf2", "Ke7"]
        f = facts({"fen_before": fen, "played_san": "Ke2", "classification": "best", "eval_before": 0, "eval_after": 0,
                   "played_line": {"moves": shuffle, "eval": 0}})
        self.assertIn("Its last 12 moves are only the kings moving back and forth, with no captures or pawn moves:"
                      " nothing changes, the position is locked.", f)
        self.assertNotIn("locked", facts({"fen_before": fen, "played_san": "Ke2", "classification": "best", "eval_before": 0,
                                          "eval_after": 0, "played_line": {"moves": shuffle[:11], "eval": 0}}))

    def test_black_evals_are_from_black_side(self):
        from services.coach import _cp
        import chess
        self.assertEqual(_cp(-150, chess.BLACK), "Black is clearly better (+1.5 for Black)")
        self.assertEqual(_cp(-2, chess.WHITE), "level (0.0)")
        self.assertEqual(_cp(10003, chess.BLACK), "a forced mate against Black")

    def test_illegal_line_moves_are_dropped(self):
        from services.coach import _replay
        import chess
        text = _replay(TRAP, ["Nxe5", "Kxe2"], chess.WHITE)[0]
        self.assertEqual(text, "4.Nxe5 (takes the pawn on e5)")


@unittest.skipIf(TestClient is None, "fastapi[testclient] not installed")
class EndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from routers import coach as router
        from services import coach
        cls.coach = coach
        app = FastAPI()
        app.include_router(router.router)
        cls.client = TestClient(app)

    def setUp(self):
        self.coach._cache.clear()
        # Lines come back as sent: these tests are about the endpoint, not the engine.
        patcher = mock.patch.object(self.coach, "_extend", mock.AsyncMock(side_effect=lambda fen, moves: list(moves)))
        patcher.start()
        self.addCleanup(patcher.stop)

    def fake(self, response):
        create = mock.AsyncMock(return_value=response)
        return mock.patch.object(self.coach, "_client", SimpleNamespace(responses=SimpleNamespace(create=create))), create

    def test_illegal_move_is_400(self):
        r = self.client.post("/api/coach/explain", json={**REQ, "played_san": "Qh5"})
        self.assertEqual(r.status_code, 400)

    def test_no_key_is_503(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(self.client.post("/api/coach/explain", json=REQ).status_code, 503)
            self.assertFalse(self.client.get("/api/coach/status").json()["available"])

    def test_explains_and_caches(self):
        patch, create = self.fake(SimpleNamespace(status="completed", output_text=" You grabbed a pawn. ", incomplete_details=None))
        with patch, mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test"}):
            a = self.client.post("/api/coach/explain", json=REQ).json()
            b = self.client.post("/api/coach/explain", json=REQ).json()
        self.assertEqual(a["text"], "You grabbed a pawn.")
        self.assertEqual(a["lines"], {"best": REQ["best_line"]["moves"], "played": REQ["played_line"]["moves"]})
        self.assertEqual(b, a)
        self.assertEqual(create.await_count, 1)                 # second answer came from the cache
        kwargs = create.await_args.kwargs
        self.assertEqual(kwargs["model"], "gpt-6-luna")
        self.assertEqual(kwargs["reasoning"], {"effort": "low"})
        self.assertFalse(kwargs["store"])
        self.assertNotIn("temperature", kwargs)
        self.assertIn("takes the pawn on e5", kwargs["input"])

    def test_new_lines_or_fresh_ask_again(self):
        patch, create = self.fake(SimpleNamespace(status="completed", output_text="Text.", incomplete_details=None))
        with patch, mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test"}):
            self.client.post("/api/coach/explain", json=REQ)
            self.client.post("/api/coach/explain", json={**REQ, "best_line": {"moves": ["Nxd4", "exd4", "d3"], "eval": 70}})
            self.assertEqual(create.await_count, 2)             # a new analysis with other lines is not served the old answer
            self.client.post("/api/coach/explain", json={**REQ, "fresh": True})
            self.assertEqual(create.await_count, 3)             # "Explain again" skips the cache
            self.client.post("/api/coach/explain", json=REQ)
            self.assertEqual(create.await_count, 3)             # ...and its answer is cached for next time

    def test_cut_off_answer_is_502(self):
        patch, _ = self.fake(SimpleNamespace(status="incomplete", output_text="You", incomplete_details=SimpleNamespace(reason="max_output_tokens")))
        with patch, mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test"}):
            r = self.client.post("/api/coach/explain", json=REQ)
        self.assertEqual(r.status_code, 502)
        self.assertIn("cut off", r.json()["detail"])


@unittest.skipIf(shutil.which(os.environ.get("STOCKFISH_PATH", "stockfish")) is None, "stockfish not installed")
class ExtendTests(unittest.TestCase):
    def test_lines_are_played_on_legally_to_the_limit(self):
        from services import coach, engine
        import chess

        async def run():
            try:
                return await coach._extend(TRAP, ["Nxe5", "Qg5", "Nxf7", "Kxe2"])   # the illegal Kxe2 ends the given part
            finally:
                await engine._line_pool.close()
        moves = asyncio.run(run())
        self.assertEqual(moves[:3], ["Nxe5", "Qg5", "Nxf7"])
        self.assertTrue(3 < len(moves) <= coach.MAX_LINE_PLIES)
        board = chess.Board(TRAP)
        for san in moves:
            board.push_san(san)                                              # every move legal in turn

    def test_without_an_engine_the_line_comes_back_as_sent(self):
        from services import coach
        with mock.patch("services.engine.principal_variation", mock.AsyncMock(side_effect=FileNotFoundError)):
            self.assertEqual(asyncio.run(coach._extend(TRAP, ["Nxe5", "Qg5"])), ["Nxe5", "Qg5"])


if __name__ == "__main__":
    unittest.main()
