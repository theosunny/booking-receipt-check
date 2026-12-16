"""Run with python3 -B tests/test_booking.py from the project root."""

import csv
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CHECK = (
    Path(__file__).resolve().parents[1]
    / "scripts/check.py"
)
PROMISE_HEADER = ("request_id", "expected_start")
CALENDAR_HEADER = ("request_id", "event_id", "start", "status")
START = "2031-05-08T09:00:00+08:00"
SAME_INSTANT = "2031-05-08T01:00:00Z"
LATER = "2031-05-08T01:30:00Z"
PROMISE = ("r1", START)
BOOKING = ("r1", "e1", SAME_INSTANT, "confirmed")


class BookingReceiptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Python also exits 2 for a missing script, which could hide bad-input failures.
        if not CHECK.is_file():
            raise FileNotFoundError(CHECK)

    def run_check(self, promises, events, *, complete=True,
                  promise_header=PROMISE_HEADER, calendar_header=CALENDAR_HEADER):
        with tempfile.TemporaryDirectory() as folder:
            for name, header, rows in (
                ("promises.csv", promise_header, promises),
                ("calendar.csv", calendar_header, events),
            ):
                with (Path(folder) / name).open("w", encoding="utf-8", newline="") as f:
                    writer = csv.writer(f)
                    writer.writerow(header)
                    writer.writerows(rows)
            args = [sys.executable, "-B", str(CHECK), "promises.csv", "calendar.csv"]
            if complete:
                args.append("--complete")
            return subprocess.run(args, cwd=folder, capture_output=True, text=True, timeout=10)

    def assert_verdicts(self, result, expected, exit_code):
        self.assertEqual(result.returncode, exit_code, result.stderr or result.stdout)
        rows = json.loads(result.stdout)["results"]
        self.assertIsInstance(rows, list)
        self.assertCountEqual(
            [(row["request_id"], row["verdict"]) for row in rows],
            expected.items(),
        )

    def test_same_instant_repeated_row_and_cancelled_event(self):
        events = [BOOKING, BOOKING, ("r1", "e2", LATER, "cancelled")]
        self.assert_verdicts(self.run_check([PROMISE], events), {"r1": "MATCH"}, 0)

    def test_empty_calendar_with_and_without_completeness(self):
        for complete, verdict in ((True, "MISSING"), (False, "INCOMPLETE")):
            with self.subTest(complete=complete):
                result = self.run_check([PROMISE], [], complete=complete)
                self.assert_verdicts(result, {"r1": verdict}, 1)

    def test_verdicts_are_per_request_and_depend_on_completeness(self):
        promises = [PROMISE, ("r2", START), ("r3", START), ("r4", START), ("r5", START)]
        events = [
            ("r4", "e4", START, "confirmed"),
            ("r3", "e3", LATER, "confirmed"),
            BOOKING,
            ("r2", "e2", START, "cancelled"),
            ("r4", "e5", START, "confirmed"),
            ("r5", "e6", START, "confirmed"),
            ("r5", "e7", LATER, "confirmed"),
        ]
        expected = {
            "r1": "MATCH", "r2": "MISSING", "r3": "WRONG_TIME",
            "r4": "DUPLICATE", "r5": "DUPLICATE",
        }
        self.assert_verdicts(self.run_check(promises, events), expected, 1)
        partial = {
            "r1": "INCOMPLETE", "r2": "INCOMPLETE", "r3": "INCOMPLETE",
            "r4": "DUPLICATE", "r5": "DUPLICATE",
        }
        self.assert_verdicts(self.run_check(promises, events, complete=False), partial, 1)

    def test_invalid_rows_exit_two(self):
        naive = "2031-05-08T09:00:00"
        cases = [
            ("no promises", [], []),
            ("repeated promise", [PROMISE, PROMISE], [BOOKING]),
            ("conflicting promise", [PROMISE, ("r1", LATER)], [BOOKING]),
            ("empty promise id", [("", START)], []),
            ("empty calendar request id", [PROMISE], [("", "e1", START, "confirmed")]),
            ("empty event id", [PROMISE], [("r1", "", START, "confirmed")]),
            ("naive promise", [("r1", naive)], [BOOKING]),
            ("naive event", [PROMISE], [("r1", "e1", naive, "confirmed")]),
            ("malformed promise", [("r1", "bad-date")], [BOOKING]),
            ("malformed event", [PROMISE], [("r1", "e1", "bad-date", "confirmed")]),
            ("invalid status", [PROMISE], [("r1", "e1", START, "pending")]),
            ("short promise", [("r1",)], [BOOKING]),
            ("short event", [PROMISE], [BOOKING[:-1]]),
            ("extra event field", [PROMISE], [BOOKING + ("extra",)]),
            ("event time conflict", [PROMISE], [BOOKING, ("r1", "e1", LATER, "confirmed")]),
            ("event status conflict", [PROMISE], [BOOKING, ("r1", "e1", SAME_INSTANT, "cancelled")]),
            ("event request conflict", [PROMISE, ("r2", START)],
             [BOOKING, ("r2", "e1", SAME_INSTANT, "confirmed")]),
        ]
        for label, promises, events in cases:
            with self.subTest(label=label):
                result = self.run_check(promises, events)
                self.assertEqual(result.returncode, 2, result.stderr or result.stdout)

    def test_strict_headers(self):
        for headers in (
            {"promise_header": ("request_id", "start")},
            {"promise_header": PROMISE_HEADER + ("extra",)},
            {"calendar_header": CALENDAR_HEADER[:-1]},
            {"calendar_header": ("request_id", "event_id", "start", "state")},
        ):
            with self.subTest(headers=headers):
                result = self.run_check([PROMISE], [BOOKING], **headers)
                self.assertEqual(result.returncode, 2, result.stderr or result.stdout)


if __name__ == "__main__":
    unittest.main()
