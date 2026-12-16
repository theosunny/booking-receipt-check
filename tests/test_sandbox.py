"""Offline CLI tests using synthetic Google Calendar events.list snapshots."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "scripts/sandbox.py"
)
EXPECTED = "2031-05-08T09:00:00+08:00"
UTC = "2031-05-08T01:00:00Z"
LATER = "2031-05-08T01:30:00Z"
EMAIL = "person.782@example.invalid"
FIRST, SECOND = "0b0abcde782", "0b0abcde783"
BEFORE_TOKEN, AFTER_TOKEN = "before_sync_782", "after_sync_782"
PAGE_TOKEN = "next_page_782"


def event(event_id=FIRST, time=UTC, **changes):
    return {
        "id": event_id,
        "status": "confirmed",
        "start": {"dateTime": time},
        "attendees": [{"email": EMAIL}],
        **changes,
    }


def snapshot(*events, token=AFTER_TOKEN, **changes):
    return {
        "kind": "calendar#events",
        "items": list(events),
        "nextSyncToken": token,
        "summary": EMAIL,
        **changes,
    }


class SandboxTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not SCRIPT.is_file():
            raise FileNotFoundError(SCRIPT)

    def run_case(self, after, *, before=None, expected=EXPECTED, isolated=True, verdict=None):
        if before is None:
            before = snapshot(token=BEFORE_TOKEN)
        with tempfile.TemporaryDirectory() as directory:
            for name, data in (("before.json", before), ("after.json", after)):
                raw = data if isinstance(data, str) else json.dumps(data)
                (Path(directory) / name).write_text(raw, encoding="utf-8")
            args = [sys.executable, "-B", str(SCRIPT), "before.json", "after.json",
                    "--expected", expected]
            if isolated:
                args.append("--isolated")
            result = subprocess.run(args, cwd=directory, capture_output=True, text=True, timeout=10)

        for stream in (result.stdout, result.stderr):
            for private in (EMAIL, FIRST, SECOND, BEFORE_TOKEN, AFTER_TOKEN, PAGE_TOKEN):
                self.assertNotIn(private, stream)
        if verdict is None:
            self.assertEqual(result.returncode, 2, result)
            self.assertNotRegex(result.stdout + result.stderr, r'"verdict"\s*:')
        else:
            self.assertEqual(result.returncode, 0 if verdict == "MATCH" else 1, result)
            self.assertEqual(json.loads(result.stdout)["verdict"], verdict)

    def test_verdicts(self):
        for label, after, verdict in (
            ("offset equivalent", snapshot(event()), "MATCH"),
            ("empty", snapshot(), "MISSING"),
            ("different instant", snapshot(event(time=LATER)), "WRONG_TIME"),
            ("same time distinct ids", snapshot(event(), event(SECOND)), "DUPLICATE"),
            ("different times distinct ids", snapshot(event(), event(SECOND, LATER)), "DUPLICATE"),
        ):
            with self.subTest(case=label):
                self.run_case(after, verdict=verdict)

    def test_requires_isolation_and_empty_baseline(self):
        self.run_case(snapshot(event()), isolated=False)
        self.run_case(snapshot(event()), before=snapshot(event(SECOND), token=BEFORE_TOKEN))

    def test_both_files_must_be_complete_event_lists(self):
        for side in ("before", "after"):
            no_token = snapshot()
            del no_token["nextSyncToken"]
            no_items = snapshot()
            del no_items["items"]
            for label, invalid in (
                ("pagination", snapshot(nextPageToken=PAGE_TOKEN)),
                ("missing sync token", no_token),
                ("missing items", no_items),
                ("wrong kind", snapshot(kind="calendar#calendarList")),
                ("items not array", snapshot(items={})),
                ("root not object", []),
                ("broken json", '{"summary": "' + EMAIL + '", "items": ['),
            ):
                with self.subTest(side=side, case=label):
                    if side == "before":
                        self.run_case(snapshot(event()), before=invalid)
                    else:
                        self.run_case(invalid)

    def test_unsupported_events_and_duplicate_ids_do_not_get_verdicts(self):
        for label, invalid in (
            ("recurring series", event(recurrence=["RRULE:FREQ=WEEKLY"])),
            ("recurring instance", event(recurringEventId=SECOND)),
            ("tentative", event(status="tentative")),
            ("cancelled", event(status="cancelled")),
            ("all-day", event(start={"date": "2031-05-08"})),
            ("empty id", event(event_id="")),
            ("missing start", event(start={})),
            ("invalid item", None),
        ):
            with self.subTest(case=label):
                self.run_case(snapshot(invalid))
        for time in (UTC, LATER):
            with self.subTest(duplicate_id_time=time):
                self.run_case(snapshot(event(), event(time=time)))

    def test_timestamps_must_be_valid_and_include_offsets(self):
        for stamp in ("2031-05-08T09:00:00", "2031-02-30T01:00:00Z", "invalid"):
            with self.subTest(event_start=stamp):
                self.run_case(snapshot(event(time=stamp)))
            with self.subTest(expected=stamp):
                self.run_case(snapshot(event()), expected=stamp)


if __name__ == "__main__":
    unittest.main()
