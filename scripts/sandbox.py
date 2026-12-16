"""Check a single synthetic appointment on an isolated, initially empty calendar."""
import argparse
import json
import sys
from pathlib import Path

from check import timestamp


def distinct_keys(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def clean_string(s):
    return isinstance(s, str) and bool(s.strip()) and s == s.strip()


def snapshot(path):
    if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError
    data = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=distinct_keys)
    if (not isinstance(data, dict) or data.get("kind") != "calendar#events" or
            "error" in data or "nextPageToken" in data or
            not clean_string(data.get("nextSyncToken")) or
            not isinstance(data.get("items"), list)):
        raise ValueError
    return data["items"]


def read_starts(items):
    seen = set()
    for row in items:
        if (not isinstance(row, dict) or row.get("status") != "confirmed" or
                row.get("eventType", "default") != "default" or
                any(k in row for k in ("recurrence", "recurringEventId", "originalStartTime")) or
                not clean_string(row.get("id")) or row["id"] in seen):
            raise ValueError
        seen.add(row["id"])
        start = row.get("start")
        if (not isinstance(start, dict) or "date" in start or
                not clean_string(start.get("dateTime"))):
            raise ValueError
        yield timestamp(start["dateTime"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--expected", required=True, help="Intended start with a UTC offset")
    parser.add_argument("--isolated", action="store_true", required=True,
                        help="I verified two full reads of the same empty test calendar around one settled test, with no other writers.")
    args = parser.parse_args()
    try:
        expected = timestamp(args.expected)
        if snapshot(args.before):
            raise ValueError
        starts = list(read_starts(snapshot(args.after)))
    except (ValueError, OSError, OverflowError, RecursionError):
        print(json.dumps({"error": "Cannot verify this test. Check the time offset, empty baseline, complete single-page lists and unique confirmed nonrecurring timed events."}), file=sys.stderr)
        return 2
    if not starts:
        verdict = "MISSING"
    elif len(starts) > 1:
        verdict = "DUPLICATE"
    elif starts[0] == expected:
        verdict = "MATCH"
    else:
        verdict = "WRONG_TIME"
    print(json.dumps({"verdict": verdict, "events_seen": len(starts),
                      "matching_instants_seen": starts.count(expected),
                      "scope": "one isolated synthetic test, coverage declared by caller"}))
    return int(verdict != "MATCH")


if __name__ == "__main__":
    sys.exit(main())
