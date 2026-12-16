"""Offline MCP contract checks. Run python3 -B tests/test_mcp.py."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SKILL = Path(__file__).resolve().parents[1]
SERVER = SKILL / "scripts/mcp_server.py"
TOOL = "check_booking_receipts"
META = {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {}}
ARGS = {name + "_csv": (SKILL / f"examples/{name}.csv").read_text()
        for name in ("promises", "calendar")}


def rpc(rid, method, **params):
    return {"jsonrpc": "2.0", "id": rid, "method": method, "params": params}


INIT = rpc(1, "initialize", protocolVersion="2025-11-25", capabilities={},
           clientInfo={"name": "qa", "version": "1"})
READY = {"jsonrpc": "2.0", "method": "notifications/initialized"}


class TestMCP(unittest.TestCase):
    def run_stdio(self, *messages):
        payload = "".join((msg if isinstance(msg, str) else json.dumps(msg)) + "\n" for msg in messages)
        with tempfile.TemporaryDirectory() as cwd:
            proc = subprocess.run([sys.executable, "-B", str(SERVER)], input=payload, text=True, cwd=cwd,
                                  timeout=10, capture_output=True, check=True)
            self.assertEqual(list(Path(cwd).iterdir()), [])
        self.assertFalse(proc.stderr)
        self.assertNotIn("PRIVATE_MARKER", proc.stdout)
        return [json.loads(row) for row in proc.stdout.splitlines()]

    def test_legacy_list_call_and_incomplete_default(self):
        init, tools, default, full = self.run_stdio(
            INIT, READY, rpc(2, "tools/list"), rpc(3, "tools/call", name=TOOL, arguments=ARGS),
            rpc(4, "tools/call", name=TOOL, arguments=dict(ARGS, complete=True)))
        self.assertEqual(init["result"]["protocolVersion"], "2025-11-25")
        self.assertEqual([t["name"] for t in tools["result"]["tools"]], [TOOL])
        self.assertEqual(default["result"]["structuredContent"]["counts"], {"INCOMPLETE": 3, "DUPLICATE": 1})
        report = full["result"]["structuredContent"]
        self.assertEqual(report, json.loads(full["result"]["content"][0]["text"]))
        self.assertFalse(full["result"]["isError"])
        self.assertEqual(report["counts"], {"DUPLICATE": 1, "WRONG_TIME": 1, "MATCH": 1, "MISSING": 1})

    def test_stateless_discovery_and_invocation(self):
        discover, tools, result, invalid, missing = self.run_stdio(
            rpc(1, "server/discover", _meta=META), rpc(2, "tools/list", _meta=META),
            rpc(3, "tools/call", name=TOOL, arguments=ARGS, _meta=META),
            rpc(4, "server/discover", _meta={**META, "io.modelcontextprotocol/protocolVersion": "2099-01-01"}),
            rpc(5, "server/discover"))
        self.assertIn("2026-07-28", discover["result"]["supportedVersions"])
        self.assertEqual(tools["result"]["resultType"], "complete")
        self.assertEqual(tools["result"]["cacheScope"], "private")
        self.assertEqual(tools["result"]["ttlMs"], 0)
        self.assertEqual(result["result"]["structuredContent"]["counts"]["INCOMPLETE"], 3)
        self.assertEqual(invalid["error"]["code"], -32022)
        self.assertEqual(missing["error"]["code"], -32602)

    def test_reject_paths_invalid_data_and_unsupported_parameters(self):
        cases = [
            {"promises_csv": str(SKILL / "examples/promises.csv"),
             "calendar_csv": str(SKILL / "examples/calendar.csv")},
            dict(ARGS, promises_csv="request_id,expected_start\nPRIVATE_MARKER@example.com,invalid"),
            dict(ARGS, calendar_csv="PRIVATE_MARKER" * 40000), dict(ARGS, path="PRIVATE_MARKER"),
            dict(ARGS, complete=1), dict(ARGS, complete="false"), None, [],
        ]
        responses = self.run_stdio(INIT, READY, *(rpc(i, "tools/call", name=TOOL, arguments=arg)
                                   for i, arg in enumerate(cases, start=2)))[1:]
        self.assertEqual(len(responses), len(cases))
        for entry in responses:
            self.assertTrue(entry["result"]["isError"])
            self.assertNotIn("structuredContent", entry["result"])

    def test_recovery_and_notifications(self):
        msgs = self.run_stdio("{", "x" * (1024 ** 2 + 5), INIT, READY,
                              rpc("a", "tools/call", name="PRIVATE_MARKER"), rpc("b", "other"),
                              {"jsonrpc": "2.0", "method": "notifications/cancelled"},
                              rpc("c", "ping"))
        self.assertEqual([msgs[i]["error"]["code"] for i in (0, 1, 3, 4)],
                         [-32700, -32600, -32602, -32601])
        self.assertEqual(msgs[5], {"jsonrpc": "2.0", "id": "c", "result": {}})


if __name__ == "__main__":
    unittest.main()
