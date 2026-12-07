"""/api/personal: the model of one player. Engine-free; the prediction test runs only where torch,
maia2 and the Maia-2 weights are present (MAIA2_DIR).  Run: python -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
except (ImportError, RuntimeError):   # starlette raises RuntimeError when httpx is missing
    TestClient = None

TRAP = "r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"   # after 3...Nd4


@unittest.skipIf(TestClient is None, "fastapi[testclient] not installed")
class PersonalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from routers import personal as router
        from services import personal

        cls.personal = personal
        app = FastAPI()
        app.include_router(router.router)
        cls.client = TestClient(app)

    def test_profile_is_committed(self):
        p = self.personal.profile("mic7aelro")
        self.assertEqual(p["classes"], ["blitz", "rapid"])
        self.assertEqual([len(v) for v in p["you"]], [128, 128])

    def test_unknown_player_is_404(self):
        self.assertEqual(self.client.get("/api/personal/nobody-here").status_code, 404)
        self.assertEqual(self.client.post("/api/personal/../etc", json={"positions": []}).status_code, 404)

    def test_rejects_bad_moves(self):
        r = self.client.post("/api/personal/mic7aelro/moves", json={"positions": [
            {"fen": TRAP, "move": "Nxe5", "my_rating": 1000, "opp_rating": 1000}]})
        self.assertEqual(r.status_code, 422)

    def test_predicts_when_weights_present(self):
        if not self.personal.available("mic7aelro"):
            self.skipTest("torch / maia2 / Maia-2 weights not available here")
        r = self.client.post("/api/personal/mic7aelro/moves", json={"positions": [
            {"fen": TRAP, "move": "f3e5", "my_rating": 1008, "opp_rating": 1008, "time_class": "blitz"},
            {"fen": TRAP.replace(" w ", " w "), "move": "f3d4", "my_rating": 1008, "opp_rating": 1008, "time_class": "blitz"}]})
        self.assertEqual(r.status_code, 200)
        a, b = r.json()["results"]
        self.assertEqual(a["top"][0]["uci"], "f3e5")      # the pawn grab is what this player expects to play
        self.assertEqual(a["rank"], 1)
        self.assertGreater(a["p_played"], b["p_played"])
        self.assertAlmostEqual(a["p_played"], 0.372, delta=0.01)   # matches ml/predict.py


if __name__ == "__main__":
    unittest.main()
