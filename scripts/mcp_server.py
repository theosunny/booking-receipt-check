"""Offline booking checks over MCP stdio. Start with python3 -B scripts/mcp_server.py."""
import csv
import io
import json
import sys
from types import SimpleNamespace

from check import reconcile

PREFIX = "io.modelcontextprotocol/"
MODERN = "2026-07-28"
LEGACY = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INFO = {"name": "booking-receipt-check", "version": "1.0.0"}
CAPABILITIES = {"tools": {}}
LINE_LIMIT = 1024 * 1024
CSV_LIMIT = 256 * 1024
TOOL = {
    "name": "check_booking_receipts",
    "description": (
        "Compare voice agent booking promises with an independent calendar snapshot. "
        "Use pseudonymous IDs and timestamps with explicit UTC offsets. Pass CSV text only, "
        "up to 256 KiB each. Keep retries under the same request ID. No network or file access. "
        "Use only in an approved client, which can see arguments and results."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "promises_csv": {"type": "string", "maxLength": CSV_LIMIT,
                             "description": "Header request_id,expected_start then one row per intended appointment."},
            "calendar_csv": {"type": "string", "maxLength": CSV_LIMIT,
                             "description": "Header request_id,event_id,start,status then confirmed or cancelled events. Use distinct event IDs."},
            "complete": {"type": "boolean", "default": False,
                         "description": "True only after establishing a full settled snapshot across calendars, pages, other slots and retries."}
        },
        "required": ["promises_csv", "calendar_csv"],
        "additionalProperties": False
    },
    "annotations": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}
}


class InlineCSV:
    """In-memory adapter for the checker's file interface. Never interprets paths."""
    def __init__(self, value):
        self.data = value.encode("utf-8")
        if len(self.data) > CSV_LIMIT:
            raise ValueError("Each CSV must be at most 256 KiB.")

    def is_file(self):
        return True

    def stat(self):
        return SimpleNamespace(st_size=len(self.data))

    def open(self, **options):
        return io.TextIOWrapper(io.BytesIO(self.data), **options)


def call(args, version):
    try:
        if (not isinstance(args, dict) or set(args) - TOOL["inputSchema"]["properties"].keys()
                or not all(isinstance(args.get(k), str) for k in ("promises_csv", "calendar_csv"))
                or not isinstance(args.get("complete", False), bool)):
            raise ValueError("Pass promises_csv and calendar_csv as text, plus optional boolean complete.")
        report = reconcile(InlineCSV(args["promises_csv"]), InlineCSV(args["calendar_csv"]),
                           args.get("complete", False))
    except (csv.Error, UnicodeError):
        message = "Invalid CSV. Check UTF-8 encoding and quoting."
    except ValueError as exc:
        # check.py uses fixed diagnostic messages with only row numbers and field labels.
        message = str(exc)
    else:
        result = {"content": [{"type": "text", "text": json.dumps(report)}], "isError": False}
        if version >= "2025-06-18":
            result["structuredContent"] = report
        return result
    return {"content": [{"type": "text", "text": message}], "isError": True}


def error(rid, code, message, data=None):
    obj = {"code": code, "message": message}
    if data is not None:
        obj["data"] = data
    return {"jsonrpc": "2.0", "id": rid, "error": obj}


class Session:
    def __init__(self):
        self.version = None
        self.ready = False

    def respond(self, request):
        if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
            return error(None, -32600, "Invalid request")
        method = request["method"]
        if "id" not in request:
            if method == "notifications/initialized" and self.version:
                self.ready = True
            return None
        rid = request["id"]
        if type(rid) not in (str, int):
            return error(None, -32600, "Invalid request id")
        params = request.get("params", {})
        if not isinstance(params, dict) or not isinstance(params.get("_meta", {}), dict):
            return error(rid, -32602, "Invalid params")
        meta = params.get("_meta", {})
        modern = PREFIX + "protocolVersion" in meta or method == "server/discover"
        if modern:
            version = meta.get(PREFIX + "protocolVersion")
            if not isinstance(version, str) or not isinstance(meta.get(PREFIX + "clientCapabilities"), dict):
                return error(rid, -32602, "Supply protocolVersion and clientCapabilities in MCP metadata")
            if version != MODERN:
                return error(rid, -32022, "Unsupported protocol version",
                             {"supported": [MODERN, *LEGACY], "requested": version})
        else:
            version = self.version

        if method == "initialize" and not modern:
            requested = params.get("protocolVersion")
            if not isinstance(requested, str) or self.version is not None:
                return error(rid, -32602, "Expected one initialization with protocolVersion")
            self.version = requested if requested in LEGACY else LEGACY[0]
            result = {"protocolVersion": self.version, "capabilities": CAPABILITIES, "serverInfo": INFO}
        elif method == "server/discover":
            result = {"supportedVersions": [MODERN, *LEGACY], "capabilities": CAPABILITIES}
        elif method == "ping":
            result = {}
        elif not modern and not self.ready:
            return error(rid, -32600, "Initialize and send notifications/initialized first")
        elif method == "tools/list":
            result = {"tools": [TOOL]}
        elif method == "tools/call":
            if params.get("name") != TOOL["name"]:
                return error(rid, -32602, "Unknown tool")
            result = call(params.get("arguments"), version)
        else:
            return error(rid, -32601, "Method not found")
        if modern:
            result.update({"resultType": "complete", "_meta": {PREFIX + "serverInfo": INFO}})
            if method in ("server/discover", "tools/list"):
                result.update({"ttlMs": 0, "cacheScope": "private"})
        return {"jsonrpc": "2.0", "id": rid, "result": result}


def main():
    server = Session()
    stream = sys.stdin.buffer
    while True:
        line = stream.readline(LINE_LIMIT + 1)
        if not line:
            return
        if len(line) > LINE_LIMIT:
            while line and not line.endswith(b"\n"):
                line = stream.readline(LINE_LIMIT + 1)
            response = error(None, -32600, "Maximum request size is 1 MiB")
        else:
            try:
                request = json.loads(line.decode("utf-8"))
            except (ValueError, RecursionError):
                response = error(None, -32700, "Parse error")
            else:
                response = server.respond(request)
        if response is not None:
            print(json.dumps(response, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
