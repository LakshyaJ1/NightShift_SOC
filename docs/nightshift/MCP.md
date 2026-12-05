# Nightshift AI surface over MCP

Nightshift exposes a second, separate Graftcode Gateway whose only job is to
let an AI assistant (Claude Desktop, any MCP client) investigate and *propose*.
It hosts `services/graft_ai/nightshift_ai.py` (class `Investigator`) and the
gateway auto-exposes its static methods as MCP tools over MCP Streamable HTTP:

    http://127.0.0.1:8092/mcp

The surface is **read + explain + propose-only**. There is deliberately no
`approve_action` / `reject_action` / `execute_*` tool: an AI can queue a
containment proposal, but only a human in the Nightshift console can approve it.
Exactly **10 tools** are exposed (verified with `tools/list`), and none of them
approve or reject.

## Tools (verbatim from `tools/list`)

| Tool | Arguments (all required) | What it does |
|---|---|---|
| `list_open_findings` | `severity` (string, `""` = all), `limit` (integer) | List recent security findings, newest first |
| `get_finding_detail` | `finding_id` | Full detail of one finding |
| `get_case_detail` | `case_id` | Full detail of one investigation case |
| `list_pending_approvals` | `limit` (integer) | Containment actions waiting for a human decision |
| `enrich_indicator` | `indicator` | Threat-intel reputation for one IP / domain / hash / URL |
| `assess_finding` | `finding_id` | Risk score, MITRE techniques, enriched indicators for a finding |
| `explain_finding` | `finding_id` | AI analyst briefing in plain English: summary, attack story, risk, recommended containment actions (proposals only), confidence and caveats |
| `shift_brief` | `hours` | AI shift handover: headline, summary, top threats, decisions waiting (each with an approve / reject / investigate suggestion) and next steps, from live findings, approvals and audit |
| `advise_on_approval` | `action_id` | Second opinion on one pending action: recommendation, confidence, rationale, blast radius, reversibility, checks. Advice only |
| `propose_containment` | `action_type`, `target`, `reason`, `finding_id`, `case_id` | Queue a containment action for human approval (never executes) |

### The AI analyst behind `explain_finding`

`explain_finding` is the same Python function the console uses (`Intel.explain_finding`
on gateway #1, surfaced here as `Investigator.explain_finding` on gateway #2), so the
Claude tool and the console's **More > Mesh > AI analyst** card give the same answer.
It sends the finding's evidence and threat-intel results to an LLM and returns JSON
with `summary`, `attack_story`, `risk`, `recommended_actions`, `confidence` and
`caveats` (plus provider, model and `latency_ms`).

- Provider is pluggable through the git-ignored `.env.ai` (read when the gateways
  start): **Gemini** is in use (`gemini-flash-lite-latest`, measured about 2.1 s),
  OpenRouter and SenseNova (OpenAI-compatible endpoints) are also supported.
  Without a key it returns a rule-based explanation and says so in `caveats`.
- The prompt tells the model to use only the evidence given and never invent hosts,
  IPs or users. Recommended actions are filtered to the six allowed containment types
  (`isolate_host`, `block_ip`, `block_domain`, `disable_user`, `revoke_session`,
  `quarantine_file`). They are proposals only: to queue one, call `propose_containment`
  (or press **Propose** in the console card); a human still approves.

Schema shape notes (from the gateway, not guesses):

- Tool names are bare (`list_open_findings`), no class prefix, and no
  `--mcpBaseClass` flag or `params.class` was needed.
- Every parameter is marked `required`, including ones that are optional in
  Python. Pass `""` for `severity` (all severities) and `""` for an unused
  `finding_id` / `case_id` on `propose_containment`.
- Parameter types are the union `["string","integer","number"]` (`limit` is
  `integer`).
- Every tool returns `structuredContent: {"value": "<JSON string>"}`, and
  `content[0].text` carries the same JSON string. The payload is itself JSON
  text, so clients parse `value` once more.
- Session: `initialize` returns an `Mcp-Session-Id` header; send it (plus
  `MCP-Protocol-Version: 2025-06-18`) on every later request. Requests sent
  before `initialize` completes are rejected with HTTP 403.

## Claude Desktop

Claude Desktop launches the server through `mcp-remote` (stdio to Streamable
HTTP bridge). Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "nightshift": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:8092/mcp"]
    }
  }
}
```

On this machine Claude Desktop is the Microsoft Store build, whose config lives at
`C:\Users\10jai\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`
(not `%APPDATA%\Claude`). Fully quit Claude Desktop (tray icon, Quit) and reopen
it so it re-reads the file. The gateway must be running first.

Verified: `npx -y mcp-remote http://127.0.0.1:8092/mcp` connects with
`StreamableHTTPClientTransport` and bridges `initialize` and `tools/list`
correctly (mcp-remote 0.17.4, Node 24).

## Demo prompts

1. `List the open critical findings in Nightshift.`
   (calls `list_open_findings` with `severity="critical"`)
2. `Assess finding <finding_id> and tell me if any indicator is malicious.`
   (calls `assess_finding`, then `enrich_indicator` per indicator)
3. `Propose blocking the malicious IP you found, with the reason. Do not approve it.`
   (calls `propose_containment`; it lands in the approval queue, nothing executes)
4. `What is waiting for human approval?`
   (calls `list_pending_approvals`)
5. `Explain finding <finding_id> to me like I am a busy analyst, then propose the containment you recommend. Do not approve anything.`
   (calls `explain_finding`, then `propose_containment`; then ask `Now approve it.` and Claude has no tool for it)

Demo data note: threat intel comes from the shared Nightshift datasets in
`services/intel/data` (40 IPs, 30 domains, 20 hashes, synthetic), read by both
gateways and by the Node Watcher, so every surface gives the same verdict. The demo
indicator `203.0.113.10` (beaconing from `fin-ws-042`, as injected by
`node scripts/nightshift/inject_alert.mjs`) is **malicious**, score 80, campaign
`NIGHTOWL-C2`, so prompts 2, 3 and 5 report it as a known-bad IP. For a fresh take use
`node scripts/nightshift/inject_alert.mjs 203.0.113.17 fin-ws-043` (also in the dataset).
Proposals use the idempotency key `graft-proposal:<type>:<target>`, so repeating a
proposal the Watcher already made returns the existing pending item.

## Check it yourself (curl / JSON-RPC)

```bash
URL=http://127.0.0.1:8092/mcp
ACC='Accept: application/json, text/event-stream'
CT='Content-Type: application/json'

# 1. initialize; note the Mcp-Session-Id response header
curl -si -X POST $URL -H "$ACC" -H "$CT" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0.1"}}}'

SID=<value of Mcp-Session-Id from above>
H=(-H "$ACC" -H "$CT" -H "Mcp-Session-Id: $SID" -H "MCP-Protocol-Version: 2025-06-18")

# 2. initialized notification (returns 202)
curl -si -X POST $URL "${H[@]}" -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

# 3. list tools
curl -s -X POST $URL "${H[@]}" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 4. call tools
curl -s -X POST $URL "${H[@]}" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_open_findings","arguments":{"severity":"","limit":3}}}'
curl -s -X POST $URL "${H[@]}" -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_pending_approvals","arguments":{"limit":5}}}'
```

Observed result: both calls return live data (3 findings with `total: 60`; one
pending `block_ip` action for `203.0.113.7`).


## New demo prompts (shift handover and second opinion)

6. "What happened overnight? Give me the shift handover." (calls `shift_brief`)
7. "Give me a second opinion on the pending isolation of fin-ws-042, then tell me who has to approve it." (calls `list_pending_approvals`, then `advise_on_approval`; Claude can advise but has no tool to approve)

Verified over MCP JSON-RPC today: `tools/list` returns 10 tools, and `shift_brief` returned a Gemini-written handover in about 4.8 s.
