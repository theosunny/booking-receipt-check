# Booking Receipt Check

Did your AI receptionist say “booked” before the calendar responded?

[**Review test calls in the browser**](https://booking-receipt-check.valid-seal-1251.chatgpt.site/calls.html) · [**Download the offline review**](https://github.com/theosunny/booking-receipt-check/releases/download/v1.3.0/calls-offline.html) · [**Get six fictional test cases**](https://github.com/theosunny/booking-receipt-check/releases/download/v1.3.0/agency-acceptance-kit.zip)

### Test a Retell or Vapi release

Compare a new batch of test calls to a previous run, catch premature confirmations and review repeated booking attempts. No account or commands required. The English and Chinese interfaces work locally.

1. Open the sample. Four cases improve, but call 05 now confirms before a booking receipt arrives.
2. Select **Check my calls**. Choose your approved Retell or Vapi JSON test records with ordered messages and tool calls. Optional calendar evidence is a separate ICS file or Google Calendar events list. Use a previous run only when the same cases are in the same order and share a suitable calendar snapshot.
3. Open a row for a suggested retest. Export a printable report without contact details, event IDs, dates of appointments or transcript text.

The tool uses a limited set of English and Chinese phrases. It checks the requested start against a linked calendar entry by exact reference. A match cannot prove the spoken time, absence of other events or delivery of a notification. Without an independent record, a tool success remains unverified. Reschedules and multi-booking calls require manual review. No live calendar changes or automatic retries.

[查看六组复测结果](https://booking-receipt-check.valid-seal-1251.chatgpt.site/calls.html?lang=zh) · [核对自己的通话](https://booking-receipt-check.valid-seal-1251.chatgpt.site/calls.html?mode=check&lang=zh)

### Only have a calendar and the promised time?

[**Check one appointment**](https://booking-receipt-check.valid-seal-1251.chatgpt.site/?mode=one) · [**Check a batch**](https://booking-receipt-check.valid-seal-1251.chatgpt.site/?mode=many) · [**Download the offline app**](https://github.com/theosunny/booking-receipt-check/releases/download/v1.2.0/booking-offline.html)

Open the web app or double-click the downloaded HTML file. No account, terminal, setup or calendar access required. The checker works in English and Chinese.

1. Enter the time your receptionist promised and the times you actually found. For a batch, paste two tables with a shared booking ID.
2. Review missing, duplicate or wrong-time entries. If records are incomplete, leave the coverage box unchecked.
3. Open the summary report and save it as a PDF. It leaves out booking IDs and appointment times. Keep the separate detailed export private.

[查看中文示例](https://booking-receipt-check.valid-seal-1251.chatgpt.site/?lang=zh) · [核对一笔预约](https://booking-receipt-check.valid-seal-1251.chatgpt.site/?mode=one&lang=zh) · [如何核对](https://booking-receipt-check.valid-seal-1251.chatgpt.site/guide.html?lang=zh)

### Example

| Request | Promised UTC | Confirmed in calendar | Result |
| --- | --- | --- | --- |
| R01 | 14:00 | 14:00 | MATCH |
| R02 | 15:00 | None | MISSING |
| R03 | 16:00 | 16:00 and 16:30 | DUPLICATE |
| R04 | 17:00 | 18:00 | WRONG_TIME |

### For agents and developers

Test a Vapi, Retell or n8n booking flow with the [Agent Skill](SKILL.md), a local MCP tool or a Python command. Use an independent calendar snapshot. The original booking tool’s success message cannot confirm what was saved.

<details>
<summary>Developer instructions, local tools and tests</summary>

The [Agent Skill](SKILL.md) documents the local Node 18+ call review interface. It returns anonymous case numbers and verdicts over standard input and output. The optional local MCP tool and Python programs handle linked CSVs or sandbox tests separately. The synthetic voice fixtures are in examples/calls. Run the voice tests with Node’s built-in test runner on tests/*.cjs.

## Run the fictional regression test

With Python 3.9+ from this directory, run

```sh
python3 -B scripts/check.py examples/promises.csv examples/calendar.csv --complete
```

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

</details>

## Delivering to multiple clients?

If you need to compare test runs across releases, [describe your reporting needs](https://github.com/theosunny/booking-receipt-check/issues/new?template=team-report.md). Issues are public. Keep the example fictional. Team reporting is being evaluated and there is no checkout.
