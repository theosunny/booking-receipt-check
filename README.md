# Booking Receipt Check

A voice agent said “booked”. Did the calendar actually get **one** appointment at the promised time?

Check a Vapi, Retell or n8n booking flow locally with an Agent Skill, a Python command or a read-only MCP tool. No calendar credentials, third-party packages or live calls are required. Bring an independent calendar snapshot. A tool's own success response cannot confirm what was saved.

[Try the browser checker](https://booking-receipt-check.valid-seal-1251.chatgpt.site/) · [Download the bundle](https://github.com/theosunny/booking-receipt-check/releases/latest) · [Read the skill](SKILL.md)

## Run the fictional regression test

With Python 3.9+ from this directory, run

```sh
python3 -B scripts/check.py examples/promises.csv examples/calendar.csv --complete
```

| Request | Promised UTC | Confirmed in calendar | Result |
| --- | --- | --- | --- |
| R01 | 14:00 | 14:00 | MATCH |
| R02 | 15:00 | None | MISSING |
| R03 | 16:00 | 16:00 and 16:30 | DUPLICATE |
| R04 | 17:00 | 18:00 | WRONG_TIME |

The demo returns **exit 1** because three cases need review. Exit 0 indicates all cases matched, exit 2 indicates invalid input. A missing event could also mean a later cancellation. Review the evidence before taking any action.

## Install as an Agent Skill

Review the source first. With the Skills CLI, run from the intended project

```sh
npx skills add theosunny/booking-receipt-check --skill booking-receipt-check
```

Alternatively, extract the release ZIP to a folder called `booking-receipt-check` in a supported skills directory. Ask the agent to check the two fictional examples with complete coverage. It should find three exceptions. Use local inputs only where permitted.

## Use as an MCP tool

Point a stdio client at the unpacked directory. Replace the absolute path in this example.

```json
{
  "mcpServers": {
    "booking-receipt-check": {
      "command": "python3",
      "args": ["-B", "/absolute/path/to/booking-receipt-check/scripts/mcp_server.py"]
    }
  }
}
```

Call `check_booking_receipts` using these synthetic arguments.

```json
{
  "promises_csv": "request_id,expected_start\nR1,2031-05-08T09:00:00+08:00\n",
  "calendar_csv": "request_id,event_id,start,status\nR1,E1,2031-05-08T01:00:00Z,confirmed\nR1,E2,2031-05-08T01:00:00Z,confirmed\n",
  "complete": true
}
```

Two confirmed event IDs at one instant yield DUPLICATE. Pass CSV text, up to 256 KiB per input. The server has no network calls and accepts no file paths. Your MCP client and its model can see tool inputs and results. Use synthetic or authorized pseudonymous records only. Never include contact information, raw call transcripts, secrets or tokens.

## Evidence that matters

- For a batch, use the same opaque request ID across retries. Keep separate intended appointments distinct. Supply the columns in the [promise](examples/promises.csv) and [calendar](examples/calendar.csv) examples. Include explicit time offsets.
- Leave `--complete` off unless all relevant calendars, pages, retries and alternate times are accounted for. A partial snapshot can reveal duplicates. Other cases remain INCOMPLETE. Do not automatically rebook or cancel.
- Without linked IDs, use [the isolated test](SKILL.md#one-test-without-shared-ids) on two complete Google Calendar events.list snapshots of an initially empty sandbox with a single test case. Never use that mode on a shared or production calendar.

Run the offline checks with `python3 -B -m unittest discover -s tests`. The project does not place bookings or connect to your provider.

## Delivering to multiple clients?

If you need to compare test runs across releases, [describe your reporting needs](https://github.com/theosunny/booking-receipt-check/issues/new?template=team-report.md). Issues are public. Keep the example fictional. Team reporting is being evaluated and there is no checkout.
