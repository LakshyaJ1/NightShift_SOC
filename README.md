# NightShift_SOC

**The AI analyst that never clocks out, and never acts without sign-off.**

Nightshift is an AI security-operations console for companies too small to staff a 24/7 SOC. It watches incoming alerts around the clock, checks indicators (IPs, domains, file hashes) against threat intelligence, explains in plain English what is probably happening, and *prepares* a response such as "block this IP" or "isolate this laptop". Every action waits in an approval queue until a person signs off, and every request and approval is written to a tamper-evident, hash-chained audit trail. The console uses gold only where a human must act.

Built for the hackathon theme **Build Without APIs, Powered by Graftcode**: a React console, a Node.js service and an AI assistant all use the same Python code by calling methods, with no hand-written REST controllers, API clients or DTOs between them. The Nightshift core REST API stays underneath as the system of record.

## Three Graftcode paths

1. **UI to Python, no REST client.** The React console reads findings, cases, approvals, needs-you, audit and overview, and approves or rejects actions, by calling the generated npm Graft `@graft/pypi-nightshift-ops` over WebSocket (Graftcode Gateway on `:8090`, hosting `services/graft_ops/nightshift_ops.py`). A header badge shows the live transport and average latency; the **Mesh** screen runs a live REST-versus-Graftcode race on the same query, shows the service topology and call log, and falls back to REST automatically if the gateway is down. Streaming chat, uploads, exports and admin stay on REST.
2. **Node to Python, backend to backend.** `services/watcher/watch.mjs`, a Node.js service, imports the same generated Graft and calls Python (`Findings.listFindings`, `Approvals.proposeContainment`, `Mesh.heartbeat`) with no REST client. It checks indicators against the Node intel library and **proposes** `block_ip`, `block_domain` or `isolate_host`; proposals land as pending approvals.
3. **AI to Python, as MCP tools.** A second gateway (`:8092`, hosting `services/graft_ai/nightshift_ai.py`) exposes the `Investigator` methods as MCP tools at `http://localhost:8092/mcp`, which Claude Desktop reaches with `npx -y mcp-remote http://localhost:8092/mcp`. The AI surface is read and propose only (10 tools): approve and reject are deliberately not exposed, so governance is built into the interface.

With no firewall or EDR connected, approving an action records the human sign-off in the audit trail and the containment is **simulated** (`execution_result.state = "simulated"`).

## AI features

- **AI shift handover** (Home, top card; MCP tool `shift_brief`): headline, summary, top threats, decisions waiting with an approve / reject / investigate suggestion each, and next steps.
- **AI second opinion** (every gold approval card; MCP tool `advise_on_approval`): recommendation, confidence, rationale, blast radius, reversibility and checks to run first. The decision stays with the person.
- **Watcher asks the AI first**: before the Node.js Watcher proposes, it calls `Intel.explainFinding` over the same Graft, so each gold card arrives with a plain-English story.
- **AI analyst** (More > Mesh > AI analyst; MCP tool `explain_finding`): attack story, risk, recommended actions with Propose buttons, confidence and caveats. Guardrails live in code: only the allowed containment types survive, and a suggested target must appear in the evidence. Without an AI key it falls back to a rule-based explanation.

## How to run

Requires Docker Desktop, WSL2 (Ubuntu) and Node.js on Windows.

1. Start **Docker Desktop** and wait for "Engine running".
2. In PowerShell, from the `sentinelmesh` folder:

   ```powershell
   .\scripts\nightshift\start_all.cmd
   ```

   This brings up Postgres and Redis, the Nightshift core backend, both Graftcode gateways, the web console and the Node Watcher, skipping whatever is already running.
3. Open **http://127.0.0.1:6988**.
4. To trigger the live demo alert: `node scripts/nightshift/inject_alert.mjs`. Within about one 15 s poll the Watcher proposes `block_ip` and `isolate_host`, which appear as gold cards under Home > Needs your attention.

The Graftcode project key and the AI provider key are read from git-ignored `.env.graftcode` and `.env.ai` files and are never committed.

## Documentation

- [`docs/nightshift/PITCH.md`](docs/nightshift/PITCH.md): presenter's pitch guide, scripts, status table and judge Q&A
- [`docs/nightshift/DEMO.md`](docs/nightshift/DEMO.md): 3-minute demo script, start order and fallbacks
- [`docs/nightshift/ARCHITECTURE.md`](docs/nightshift/ARCHITECTURE.md): diagram, which hop is Graftcode and which is REST, lessons learned
- [`docs/nightshift/MCP.md`](docs/nightshift/MCP.md): the AI tool surface
- [`docs/nightshift/CONTRACT.md`](docs/nightshift/CONTRACT.md): the shared service contract
- [`docs/nightshift/pitch-deck.html`](docs/nightshift/pitch-deck.html): the 12-slide pitch deck (open in a browser; arrow keys navigate, `n` shows notes)

License: see LICENSE.
