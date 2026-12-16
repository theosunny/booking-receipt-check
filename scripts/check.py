"""Offline reconciliation of booking promises and independent calendar snapshots."""
import argparse
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

MAX_ROWS = 50000
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
STAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)")
PROMISE = ["request_id", "expected_start"]
EVENT = ["request_id", "event_id", "start", "status"]
ACTIONS = {
    "MATCH": "One confirmed event at the promised instant. Only the supplied snapshot was checked.",
    "MISSING": "Check the booking receipt and calendar sync before any retry.",
    "WRONG_TIME": "Compare the intended time zone and calendar start before changing anything.",
    "DUPLICATE": "Inspect distinct active event IDs for this request. Do not cancel automatically.",
    "INCOMPLETE": "Obtain complete, settled calendar coverage and stable correlation IDs."
}


def timestamp(value):
    if not STAMP.fullmatch(value) or value.endswith("-00:00") or value[11:13] > "23":
        raise ValueError("time")
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def rows(path, fields):
    kind = "promises" if fields == PROMISE else "calendar"
    if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError(kind + ": supply a regular CSV up to 16 MiB")
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        if next(reader, None) != fields:
            raise ValueError(kind + ": expected header " + ",".join(fields))
        for number, row in enumerate(reader, 2):
            if number > MAX_ROWS + 1:
                raise ValueError(kind + ": row limit exceeded")
            if len(row) != len(fields):
                raise ValueError(f"{kind} row {number}: wrong number of fields")
            item = dict(zip(fields, row))
            for name in fields:
                if name.endswith("_id") and not ID.fullmatch(item[name]):
                    raise ValueError(f"{kind} row {number}: use a stable pseudonymous {name}")
                if name.endswith("start"):
                    try:
                        item[name] = timestamp(item[name])
                    except (ValueError, OverflowError):
                        raise ValueError(f"{kind} row {number}: use YYYY-MM-DDTHH:MM:SS with Z or an offset") from None
            if item.get("status", "confirmed") not in ("confirmed", "cancelled"):
                raise ValueError(f"{kind} row {number}: expected confirmed or cancelled")
            yield item


def reconcile(promises, calendar, complete):
    expected = {}
    for p in rows(promises, PROMISE):
        request = p["request_id"]
        if request in expected:
            raise ValueError("promises: duplicate request_id")
        expected[request] = p["expected_start"]
    if not expected:
        raise ValueError("promises: no promises supplied")

    unique = {}
    active = defaultdict(list)
    repeated = 0
    for event in rows(calendar, EVENT):
        key = event["event_id"]
        if key in unique:
            if unique[key] != event:
                raise ValueError("calendar: conflicting records for one event_id")
            repeated += 1
            continue
        unique[key] = event
        if event["status"] == "confirmed":
            active[event["request_id"]].append(event["start"])

    results = []
    for request, promised in expected.items():
        starts = active.get(request, [])
        if len(starts) > 1:
            verdict = "DUPLICATE"
        elif not complete:
            verdict = "INCOMPLETE"
        elif not starts:
            verdict = "MISSING"
        elif starts[0] != promised:
            verdict = "WRONG_TIME"
        else:
            verdict = "MATCH"
        results.append({"request_id": request, "verdict": verdict, "active_events_seen": len(starts),
                        "matching_instants_seen": starts.count(promised)})
    counts = Counter(r["verdict"] for r in results)
    return {"version": "1.0.0", "coverage_declared_complete": complete,
            "counts": dict(counts), "repeated_calendar_rows_ignored": repeated,
            "active_events_outside_promises": sum(len(v) for k, v in active.items() if k not in expected),
            "results": results, "interpretation": {key: ACTIONS[key] for key in counts}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("promises", type=Path)
    parser.add_argument("calendar", type=Path)
    parser.add_argument("--complete", action="store_true",
                        help="Declare full, settled coverage for all promised requests including retries and alternate times.")
    args = parser.parse_args()
    try:
        result = reconcile(args.promises, args.calendar, args.complete)
    except (OSError, UnicodeError, csv.Error):
        print(json.dumps({"error": "Cannot read input. Check paths, UTF-8 encoding and CSV quoting."}), file=sys.stderr)
        return 2
    except ValueError as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return int(any(row["verdict"] != "MATCH" for row in result["results"]))


if __name__ == "__main__":
    sys.exit(main())
