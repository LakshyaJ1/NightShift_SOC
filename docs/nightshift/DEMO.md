# Nightshift: 3-minute demo script

**The AI analyst that never clocks out, and never acts without sign-off.**
Theme: *Build Without APIs, Powered by Graftcode*. Judges: an enterprise-AI founder/CTO (trustworthy, auditable AI for mid-market firms) and a Confluent solutions consultant (clean, real-time data architecture).

What to say to each judge, the 90-second and 30-second pitches, the honest status table and ten tough questions are in [`PITCH.md`](PITCH.md).

The story in one line: a browser, a Node.js service and an AI assistant all call the same Python code by calling methods (Graftcode), and the AI can only propose; a human signs off, and it is on the audit trail.

## Script

| Time | Screen | Say | Do |
|---|---|---|---|
| 0:00-0:20 | Console home, then title slide | "Mid-market security teams get alerts at 2 a.m. and have two bad options: let an AI act unsupervised, or wake someone up. Nightshift is a third option: the AI investigates and *prepares* the response, and nothing happens without a person's sign-off. And we built the integrations without writing an API layer." | Point at the header. Keep it to the problem; do not tour features. |
| 0:20-0:50 | Header badge, then **Mesh** screen | "That badge says Graftcode. Every read in this console, findings, cases, approvals, the audit trail, is a method call into a Python service over a generated npm package, not a hand-written REST client. Here is the same query over both transports, measured live." | Click the **Graftcode** badge (shows average ms). On Mesh: click **Run the same query ... over both** (the race). Then point at **Services** (topology: console, gg #1, gg #2, Node Watcher, Nightshift core API) and the live call log. Read numbers off the screen; do not quote any from memory. |
| 0:50-1:05 | Split: `nightshift_ops.py` and `watch.mjs` | "This Python file is the whole contract. The Node Watcher imports the generated package and calls Python. There is no REST client, no DTO, no URL in its business code." | Show the `class Approvals` block in `services/graft_ops/nightshift_ops.py`, then the `ops.Approvals.proposeContainment(...)` line in `services/watcher/watch.mjs`. 15 seconds, no scrolling. |
| 1:05-1:50 | Terminal (Watcher log) beside console | "Now an alert arrives, a critical EDR detection: a finance workstation beaconing to a known-bad IP. The Watcher, a separate Node.js service, picks it up, checks the indicator against its intel library, and *proposes* containment through the Graft. Watch the console." | Run `node scripts/nightshift/inject_alert.mjs`. Within about 15 s the Watcher log prints the malicious IP (`203.0.113.10`, now a known-bad indicator in the shared intel dataset: score 80, campaign `NIGHTOWL-C2`) and two proposals (`block_ip`, `isolate_host`); the work itself takes about 3 s. In the console, the gold **Needs your attention** cards appear on Home (gold means a human must act). Open the case or approval. |
| 1:50-2:20 | Approval, then **Settings > Audit** | "Everything the AI wants to do is waiting. I am the analyst; I read the reason and the evidence, and I approve. No firewall is connected in this demo, so the button literally says Approve (simulated): Nightshift records my sign-off and marks the containment as simulated; it does not pretend it blocked anything." | Click **Approve (simulated)** on `block_ip` (or the host isolation). Point at the simulated state (`execution_result.state = "simulated"`). Open Settings > Audit: `approval.request` (by the watcher) and `approval.approve` (by the analyst); use the Verify card to show the hash chain intact. |
| 2:20-2:50 | Claude Desktop | "Same Python code, second gateway. Graftcode exposes those static methods as MCP tools automatically; Claude Desktop connects with one line. Ten tools, and none of them approve. Watch what it can and cannot do." | Prompt: *"Use Nightshift to explain finding `<injected finding id>` and propose containment for the compromised user account."* Claude calls `explain_finding` (LLM summary, attack story, risk, recommended actions) and/or `assess_finding`, then `propose_containment` (e.g. `disable_user`, target `r.mehta`). Show it pending in the console. Then ask *"Now approve it."* Claude has no such tool: approve and reject are not on the AI surface. |
| 2:50-3:00 | Architecture slide (`docs/nightshift/ARCHITECTURE.md` diagram) | "One Python facade, two gateways, three kinds of caller, REST stays as the system of record, and the AI is propose-only by construction. Governance is in the interface, not in a prompt. Thank you." | Hold on the diagram. Stop talking at 3:00. |

**Optional 20-second insert: the AI analyst in the console.** If you have time (or Claude Desktop is down), go to **More > Mesh > AI analyst**. The Finding field is prefilled with the newest critical finding. Click **Explain**: Gemini (`gemini-flash-lite-latest`, measured about 2.1 s; the card shows the provider, model and latency) returns a summary, an attack story, a risk level, recommended actions, confidence and caveats. Click **Propose** on an action: it creates a PENDING approval, which then shows up as a gold card on Home. Say: "Same function the Claude tool calls, `Intel.explain_finding`; the AI explains, a person approves." If no AI key is configured, the card falls back to a rule-based explanation and says so ("rule-based (no AI key configured)").

Rehearse the Claude Desktop prompt once. The Watcher has already proposed `block_ip` and `isolate_host` for this finding, and proposals use the idempotency key `graft-proposal:<type>:<target>`, so repeating one of those returns the existing pending row rather than a duplicate. A different action type (here `disable_user`) shows a visibly new proposal. If the target is rejected by validation in rehearsal, pick another action type from: `isolate_host`, `block_ip`, `block_domain`, `disable_user`, `revoke_session`, `quarantine_file`.

## Pre-demo checklist (start order)

**Fastest path:** start Docker Desktop, wait for "Engine running", then in PowerShell from the `sentinelmesh` folder run

```powershell
.\scripts\nightshift\start_all.cmd
```

(From Git Bash the same thing is `bash scripts/nightshift/start_all.sh`. Do not use plain `bash` in PowerShell: that is WSL's bash, which cannot see `/d/...` paths.)

It brings up Postgres and Redis, the Nightshift core backend, both Graftcode gateways (with the Gemini key from `.env.ai`), the web console and the Node Watcher (these two open in their own minimized windows, so they keep running after the terminal closes), skipping whatever is already up. Then in the browser: click **Skip tour** once, open Home (the AI shift handover loads at the top), and open More > Mesh once to warm the Graftcode connection. For the live alert use fresh values each take: `node scripts/nightshift/inject_alert.mjs 203.0.113.17 fin-ws-043` (spare known-bad IPs: 203.0.113.59, 203.0.113.80, with a new host name each time).

The manual steps below do the same thing one by one.


Run from `d:\Projects\GraftCode_hackathon\sentinelmesh`. The Graftcode project key is in git-ignored `.env.graftcode` (read by `ns_gateways.sh`); never show or print it on screen.

1. **Docker Desktop up, then the data stores.**
   `docker start deeptempo-postgres deeptempo-redis`
2. **Sync repo to WSL native filesystem** (needed after any code edit; gg is too slow from the mounted drive):
   `wsl -d Ubuntu-22.04 -- bash /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_sync.sh`
3. **Backend** (migrates, starts FastAPI on :6987, waits for health):
   `wsl -d Ubuntu-22.04 -- bash /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_backend.sh`
4. **Seed sample data** (first run on a fresh DB only; sample findings and cases):
   `wsl -d Ubuntu-22.04 -- bash /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_seed.sh`
5. **Gateways** (gg #1 on :8090, gg #2 on :8092):
   `wsl -d Ubuntu-22.04 -- bash /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_gateways.sh`
   Then check: `wsl -d Ubuntu-22.04 -- bash /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_status.sh`
   The AI analyst provider key (Gemini in use, or OpenRouter / SenseNova) is read from the git-ignored `.env.ai` when the gateways start (`ns_gateways.sh` sources it if present); never show or print it. Without it the AI analyst falls back to a rule-based explanation, so restart the gateways after adding or changing it.
6. **Web console** (Windows, :6988): `cd clients\web; npm run dev`, open http://localhost:6988. The header badge should read **Graftcode**.
7. **Watcher** (Windows, separate terminal): `cd services\watcher; npm start`. Within a cycle the Mesh screen shows the Node Watcher as up (it sends a heartbeat each cycle).
8. **Claude Desktop**: in its config add the entry shown on Mesh > AI surface, then **fully quit** Claude Desktop (tray icon, Quit) and reopen it. This machine uses the Microsoft Store build, so the config file is `C:\Users\10jai\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`:
   `{"mcpServers":{"nightshift":{"command":"npx","args":["-y","mcp-remote","http://127.0.0.1:8092/mcp"]}}}`
   Confirm the Nightshift tools appear (10 tools: `list_open_findings`, `get_finding_detail`, `get_case_detail`, `list_pending_approvals`, `enrich_indicator`, `assess_finding`, `explain_finding`, `shift_brief`, `advise_on_approval`, `propose_containment`; none named approve or reject).
9. **Dry run the alert** (Windows terminal, not a WSL shell that sourced `ns_env.sh`, because that sets the core API base-URL variable (see `ns_env.sh`) and the script treats it as the full ingest URL): `node scripts/nightshift/inject_alert.mjs`.
10. **Reset for the real take.** The same action type and target will not create a second proposal (idempotency key). Either reject the rehearsal items, or use a fresh known-bad IP and host for the take: `node scripts/nightshift/inject_alert.mjs 203.0.113.17 fin-ws-043`.

Before going on stage: take screenshots of the Mesh race, the gold Needs-you state, the audit entries and the Claude Desktop exchange. Keep them in a folder next to the slides.

## If something breaks

| Symptom | What to do |
|---|---|
| Header badge says **REST fallback** | This is the designed behaviour: gg #1 is down or unreachable and reads continue over REST. Say so, it is a feature ("the console degrades, it does not die"). Restart gateways with `ns_gateways.sh` in the background and carry on; the badge returns to Graftcode on its own. Writes are not silently retried over REST once a Graft call reached the server. |
| Watcher does not propose within ~20 s | Check the Watcher terminal for `cycle failed` and that gg #1 is up (`ns_status.sh`). Run `node watch.mjs --once` for an immediate cycle. If it still fails, show the screenshot and the Watcher code, and do the approval step on an already pending item. |
| No pending item to approve | Run `inject_alert.mjs` with a fresh IP and host (step 10), or approve any item already pending in the queue. |
| Claude Desktop does not list the tools | Fall back to the Mesh > AI surface card (shows the endpoint and config) and the screenshot. Verify `npx -y mcp-remote http://127.0.0.1:8092/mcp` runs and gg #2 is up. |
| Wi-Fi or Docker flakes | Everything except Claude Desktop itself runs on the laptop. Restart Docker Desktop, then steps 1, 3 and 5; skip the Claude Desktop scene if the network is down and show its screenshot. |
| AI analyst card shows "rule-based (no AI key configured)" or an error | The AI provider key is missing, wrong or the provider is unreachable. The card still works (rule-based explanation, with a caveat saying so); say so honestly and move on. Fix: check the git-ignored `.env.ai`, then restart the gateways. |
| Out of time | Skip the code split (0:50-1:05) first, then the optional AI analyst insert, then trim the audit verify. Never skip the approval step: it is the point. |

## Likely judge questions

**Is the backend still REST?**
Yes, honestly. The Nightshift core REST API stays as the system of record, and the Python facade calls it internally. What is new is the integration surface: UI reads and approvals, the Node Watcher and the AI assistant all go through Grafts (generated, typed, method-call based). Streaming chat, uploads, exports and admin deliberately remain on REST.

**What did Graftcode actually remove?**
The controller, client and DTO layer between callers and the Python code. The file `nightshift_ops.py` is the contract; the npm package that React and Node import is generated from it, and the same static methods are exposed as MCP tools on the AI gateway. We did not hand-write a REST client for the Watcher or an MCP server for Claude.

**Can the AI take an action without a human?**
No. The AI surface (`Investigator`, 10 methods: `list_open_findings`, `get_finding_detail`, `get_case_detail`, `list_pending_approvals`, `enrich_indicator`, `assess_finding`, `explain_finding`, `shift_brief`, `advise_on_approval`, `propose_containment`) has no approve or reject method, so a model cannot call what does not exist. It can only create a PENDING approval. A person approves in the console, and Nightshift's hash-chained audit trail records the request, approval or rejection. The Watcher also only proposes; for it that is how the code is written, since it shares gg #1 with the UI, which does expose approve.

**Does approval actually block the IP?**
In this demo, no, and the UI says so: with no firewall or EDR connected, the button reads **Approve (simulated)**, the approval records the human sign-off and the containment is `simulated` (`execution_result.state = "simulated"`). With a real integration connected, approval is designed to execute through it; we have not demonstrated that here.

**How do you trust the AI's explanation?**
`Intel.explain_finding` (one Python function, used by both the console's AI analyst card and the Claude tool) sends the finding's evidence and intel to an LLM (Gemini in use, about 2.1 s measured; OpenRouter or SenseNova also supported; rule-based fallback without a key). The prompt forbids inventing hosts, IPs or users, the recommended actions are filtered to the six allowed containment types, and the answer carries confidence and caveats. It only ever produces proposals; a person approves. The code also enforces it: suggestions with a disallowed action type, or a target that does not appear in the evidence, are dropped (the caveats say how many), and a human still reviews every proposal.

**How fast is it? Faster than REST?**
Do not quote a number from memory: run the race on the Mesh screen and read it live. The console's note on that screen is honest about what it measures: the Graftcode path includes the gateway's own call to the backend, so it is the console's real cost per read, not a protocol benchmark.

**Where does streaming or Kafka fit? Is this real-time?**
Today the Watcher polls findings every 15 s by default, and we did not build an event backbone; Graftcode gives typed synchronous calls, not a stream. The natural design is findings published to a Kafka or Confluent topic, the Watcher as a consumer instead of a poller, and Graftcode kept for the command and query calls (list, propose, approve). That is the roadmap, not something we claim to have built.

**Why is the Watcher in Node and not Python?**
To prove cross-language calls with no REST client: a Node.js service calls Python methods through the same generated Graft the browser uses. We planned a Node receiver too (a Node intel gateway) but could not start it in this environment, so Node participates as a caller and the intel library runs in-process in the Watcher. The intel data is synthetic (40 IPs, 30 domains, 20 hashes, 49 ATT&CK techniques).

**What happens if the gateway is down?**
Reads fall back to REST automatically and the header badge says so. Writes (approve, reject) are not silently retried over REST after the Graft call reached the server, to avoid double actions.

**How is this auditable for a mid-market firm?**
Every request, approval and rejection is an entry in a hash-chained audit trail (Settings > Audit) that can be verified from the UI. Proposals are tagged with who proposed them (for example the `watcher` or an AI agent), and a person's name is on the approval.
