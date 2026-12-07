"""Background review jobs (/api/analysis/jobs), with the engine stubbed out.  Run: python -m unittest discover -s tests"""
import asyncio
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
except (ImportError, RuntimeError):  # httpx / fastapi missing: skip rather than fail
    TestClient = None

PGN = "1. e4 e5 2. Nf3 Nc6 *"


@unittest.skipIf(TestClient is None, "fastapi[testclient] not installed")
class JobTests(unittest.TestCase):
    def setUp(self):
        from routers import analysis

        self.analysis = analysis
        analysis._jobs.clear()
        self.release = asyncio.Event()

        async def fake_analyse(pgn, on_progress=None):
            on_progress(1, 5)
            await self.release.wait()
            return {"moves": [], "pgn": pgn}

        self.patch = mock.patch.object(analysis, "analyse_game", fake_analyse)
        self.patch.start()
        app = FastAPI()
        app.include_router(analysis.router)
        self.client = TestClient(app)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.patch.stop()

    def start(self, job_id="job-12345678", pgn=PGN):
        # Sent the way navigator.sendBeacon sends it: JSON in a text/plain body.
        return self.client.post("/api/analysis/jobs", content=json.dumps({"id": job_id, "pgn": pgn}),
                                headers={"Content-Type": "text/plain;charset=UTF-8"})

    def finish(self):
        self.client.portal.call(self.release.set)

    def test_runs_to_completion_and_reports_progress(self):
        self.assertEqual(self.start().status_code, 202)
        job = self.client.get("/api/analysis/jobs/job-12345678").json()
        self.assertEqual((job["status"], job["analyzed"], job["total"]), ("running", 1, 5))
        self.assertIsNone(job["result"])
        self.finish()
        for _ in range(50):
            job = self.client.get("/api/analysis/jobs/job-12345678").json()
            if job["status"] == "done":
                break
        self.assertEqual(job["status"], "done")
        self.assertEqual(job["result"]["pgn"], PGN)
        self.assertIn("duration_ms", job["result"])

    def test_same_id_is_idempotent(self):
        self.start()
        self.start()
        self.assertEqual(len(self.analysis._jobs), 1)

    def test_cancel_removes_job(self):
        self.start()
        self.assertEqual(self.client.delete("/api/analysis/jobs/job-12345678").status_code, 204)
        self.assertEqual(self.client.get("/api/analysis/jobs/job-12345678").status_code, 404)

    def test_rejects_bad_input(self):
        self.assertEqual(self.start(job_id="bad id!").status_code, 400)
        self.assertEqual(self.start(pgn="1. e4 e5 2. Ke3 Ke6 3. Qxh8 *").status_code, 400)
        r = self.client.post("/api/analysis/jobs", content="not json", headers={"Content-Type": "text/plain"})
        self.assertEqual(r.status_code, 400)

    def test_limits_concurrent_jobs(self):
        for i in range(self.analysis._MAX_RUNNING_JOBS):
            self.assertEqual(self.start(job_id=f"job-{i:08d}").status_code, 202)
        self.assertEqual(self.start(job_id="job-overflow").status_code, 429)

    def test_unknown_job_is_404(self):
        self.assertEqual(self.client.get("/api/analysis/jobs/nope-nope-nope").status_code, 404)


if __name__ == "__main__":
    unittest.main()
