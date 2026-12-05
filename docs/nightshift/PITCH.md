# Nightshift: presenter's pitch guide

**The AI analyst that never clocks out, and never acts without sign-off.**

This file is for you, the presenter. It explains the project in plain English, tells you what to say to each judge, and keeps you honest about what is built and what is not. Run order and the click-by-click script are in [`DEMO.md`](DEMO.md); the diagram is in [`ARCHITECTURE.md`](ARCHITECTURE.md); the AI tool list is in [`MCP.md`](MCP.md).

Theme: *Build Without APIs, Powered by Graftcode*.
Judges: (1) an enterprise-AI founder/CTO who cares about trustworthy, auditable, human-in-the-loop AI for mid-market companies; (2) a Confluent solutions consultant who cares about clean, real-time, event-driven data architecture.

---

## 1. What it is

Nightshift is an AI security-operations console for companies too small to staff a 24/7 SOC (security operations center). It watches incoming alerts around the clock, checks the indicators (IPs, domains, file hashes) against threat intelligence, explains in plain English what is probably happening, and *prepares* a response such as "block this IP" or "isolate this laptop". Nothing is carried out until a person approves it, and every request and approval is written to a tamper-evident (hash-chained) audit trail. Its distinguishing feature is the **integration layer**: a React console, a Node.js service and an AI assistant (Claude) all use the same Python code by calling methods, through Graftcode, with no hand-written REST controllers, API clients or DTOs between them.

**Tagline:** *The AI analyst that never clocks out, and never acts without sign-off.*

Two ideas to keep in your head the whole time:

1. **The AI proposes, a human disposes.** The AI's gateway has no approve tool at all.
2. **Same method, three callers.** One Python function is a UI call, a Node call and an MCP tool.

---

## 2. The problem and the solution

### The problem

- **Alert fatigue.** Analysts drown in alerts; the real one is buried at 2 a.m.
- **24/7 staffing is out of reach for mid-market.** A round-the-clock SOC means several people on shifts. Most mid-sized companies have one or two security people, or none.
- **Autonomous AI is not trusted, for good reason.** An AI that can block IPs or disable accounts on its own is a liability: a wrong call takes down finance at month-end, and nobody can show an auditor who decided what.

So the choice today is "wake someone up" or "let the AI act unsupervised". Both are bad.

### The solution (four bullets)

- **Always-on triage.** A Node.js Watcher service scans new findings, checks indicators against shared threat-intel data (bad IPs, domains, hashes with campaign names and MITRE ATT&CK techniques) and proposes containment. An AI analyst (Gemini today, pluggable) explains any finding in plain English: summary, attack story, risk, recommended actions, confidence and caveats.
- **Human-in-the-loop by construction.** Proposals appear as gold cards in Home > "Needs your attention". Gold appears in the UI only where a human must act. The AI gateway exposes read and propose tools only; approve and reject do not exist there.
- **Auditable.** Request (by the watcher or the AI) and approval (by a named analyst) are entries in Nightshift's append-only, hash-chained audit trail, which you can verify from the UI.
- **Built without an API layer.** Browser, Node service and AI all call plain Python static methods through Graftcode: generated typed packages for the browser and Node, and MCP tools for the AI.

---

## 3. Why Graftcode matters here

### Before and after

| Need | Without Graftcode, we would have had to build | With Graftcode, what we actually wrote |
|---|---|---|
| React console reads findings, cases, approvals, audit | REST controllers and routes for each call, an OpenAPI spec, a generated or hand-written TypeScript client, request/response DTOs | A plain Python static method (for example `Findings.list_findings`). Graftcode generates the npm package `@graft/pypi-nightshift-ops`; React calls `Findings.listFindings(...)` |
| Node Watcher calls Python | A Node HTTP client: base URL, headers, serialization, status handling, error mapping, plus DTOs to match the server | `import` the same generated package and call `ops.Approvals.proposeContainment(...)`. No URL or client in the business code |
| Claude (an AI) calls our code | A separate MCP server: tool names, JSON schemas for every argument, descriptions, session handling, kept in sync with the real code by hand | Nothing extra. A second gateway auto-exposes the static methods of `nightshift_ai.py` as MCP tools at `/mcp`; the docstrings are written to serve as the tool descriptions |
| Add or change a capability | Update controller, spec, TS client, Node client and MCP schema. Five places to drift | Change the Python method; regenerate. UI, Node service and AI all see it, typed |
| Control what the AI can do | Careful prompt wording and hope | Host a different, smaller class on a different gateway. The AI surface simply has no approve method |

### The line to remember

**Same method = UI call = Node call = MCP tool.**

### Two gateways, two security surfaces

- **Gateway #1 (`:8090`, `nightshift_ops.py`)** is for people and services: reads, propose, **approve, reject**. The React console and the Node Watcher use it.
- **Gateway #2 (`:8092`, `nightshift_ai.py`)** is for AI agents: ten tools, read, explain and **propose only**.

Same Python underneath, two different doors. A model cannot call a method that does not exist on its door. That is governance in the interface, not in a prompt.

### What Graftcode says (their words, not ours)

- Graftcode says it "makes public methods callable across languages, processes, and machines as if they lived in the same codebase", with "no hand-written REST clients, controllers, or DTOs for the integration".
- Graftcode says methods you expose "are automatically callable over MCP as well, so the same public surface serves both application callers and AI clients without extra integration code".
- Graftcode's own docs are candid too, and we agree: "You still operate a distributed system (hosts, auth, failures, observability)", REST "may remain the better boundary" for public third-party APIs, and "neither is universally faster". Quote them as "Graftcode says...", never as our measured fact.

### What it did *not* do for us (say this before anyone asks)

There is still a facade (about 860 lines of Python for the UI surface), because the Nightshift core REST API is the system of record and has to be wrapped. Graftcode removed the *protocol glue* between callers and that code, not the business logic. It also has rules: public signatures must be primitives, so the facade returns JSON strings (a `dict` or `tuple` on a public method broke generation with HTTP 422).

---

## 4. One section per judge

### Judge 1: the enterprise-AI founder/CTO (trustworthy, auditable, human-in-the-loop AI for mid-market)

**What will excite them**

- The AI **cannot** approve: ten MCP tools, none of them approve or reject. Prove it live by asking Claude "Now approve it" and watching it have nothing to call.
- A named human signs off, and the request/approve pair is on a **hash-chained, append-only audit trail** you can verify in one click.
- The system is honest about itself: approval is shown as **"Approve (simulated)"** because no firewall or EDR is connected, and the record says `simulated` instead of pretending something was blocked.
- Explanations are bounded: the AI is told to use only the evidence given and never invent hosts or IPs, its recommended actions are filtered to six allowed containment types, and it returns a **confidence** and **caveats**. If no AI key is set, a rule-based explanation takes over.
- It fits a mid-market stack: Postgres, Redis, one Python service, one Node service, a React console. No broker, no mesh to run.

**Which screen to show:** Home > Needs your attention (gold card, "Approve (simulated)"), then Settings > Audit with the Verify card, then Claude Desktop failing to approve.

**The one sentence:** "The AI can investigate and propose, but the interface it is given has no approve button to press, and every decision lands on a tamper-evident audit trail with a human's name on it."

### Judge 2: the Confluent solutions consultant (clean, real-time, event-driven architecture)

**What will excite them**

- A clear split of concerns: **Graftcode for synchronous commands and queries** (list, propose, approve) and, as the natural next step, **Kafka/Confluent for the event stream**. We do not pretend Graftcode is an event backbone.
- The Watcher is already shaped like a consumer: stateless apart from a seen-set, and **idempotent** on its output (proposal key `graft-proposal:<type>:<target>`), so at-least-once delivery would be safe. Swapping its 15-second poll for a consumer group changes the input side only.
- The audit trail is already log-shaped: `Audit.entries(after_seq, limit)` reads entries after a sequence number, which is how a consumer reads after an offset. It is a ready-made event log to publish.
- A concrete roadmap (below), with honest status.
- The Mesh screen shows the live topology, a heartbeat from the Watcher, and a call log with the transport of every call.

**Which screen to show:** More > Mesh: the services topology (console, gateway #1, gateway #2, Node Watcher with heartbeat, Nightshift core) and the live call log. Then the Watcher terminal reacting to `inject_alert.mjs`.

**The one sentence:** "Today the Watcher polls every 15 seconds and we built the command-and-query layer without API plumbing; the event backbone is where Confluent slots in, with findings in and proposal and audit events out, and none of the Graftcode calls change."

**Roadmap sketch to have ready (clearly labelled as not built):**

| Topic (proposed) | Producer | Consumer |
|---|---|---|
| `findings.raw` (key: host or entity) | SIEM/EDR ingest | Watcher (consumer group), Nightshift core |
| `approvals.events` (requested, approved, rejected) | Python facade / core approval service | Console notifications, audit, downstream automation |
| `audit.log` (hash-chained entries) | Nightshift audit trail | Compliance sinks, SIEM |

Graftcode's own docs say message-queue and broker transports are plugin-based and not built in, which supports the split: Graftcode for calls, Kafka for events. The core also ships an optional Kafka ingestion profile (see `core/ingestion/`); it was not enabled or tested here, so mention it only as "a natural on-ramp".

---

## 5. Pitch scripts

### 90-second spoken pitch (about 240 words; practice to land between 85 and 95 seconds)

> It is 2 a.m. An alert fires: a finance laptop is beaconing to a known command-and-control address. A mid-sized company has two bad options: wake someone up, or let an AI act on its own.
>
> Nightshift is a third option: the AI analyst that never clocks out, and never acts without sign-off. Everything in it connects through Graftcode, with no API layer.
>
> Watch. *[run `node scripts/nightshift/inject_alert.mjs`]* A separate Node.js service picks up the alert, checks it against threat intel and proposes blocking the IP and isolating the host. It never calls a REST endpoint. It calls a Python method through a generated package. The same Python file feeds this React console, that badge says Graftcode, and a second gateway hands the same code to Claude as MCP tools.
>
> Here is the part I care about. That AI gateway has ten tools, and none of them approve. The AI can investigate, explain in plain English and propose. Only a person can approve, here, and it lands on a hash-chained audit trail. That is governance by construction, not a prompt asking nicely.
>
> Honestly: remediation is simulated, because no firewall is connected, and today the Watcher polls every fifteen seconds. The natural next step is Kafka. The Watcher becomes a consumer, and the Graftcode calls stay exactly the same.
>
> Nightshift. Never clocks out. Never acts without sign-off.

Delivery notes: pause after "a third option"; point at the badge on "that badge says Graftcode"; hold up one finger on "none of them approve"; do not rush the "Honestly" paragraph, it is where you earn trust.

### 30-second elevator version (about 75 words)

> Mid-market security teams cannot staff a 24/7 SOC, and they should not trust an AI to act alone. Nightshift is an AI analyst that investigates around the clock and prepares the response, but nothing happens until a person signs off, on a tamper-evident audit trail. We connected a React console, a Node service and Claude to the same Python code with Graftcode, no REST layer, and the AI's gateway has no approve tool by construction.

---

## 6. How it works: one alert, end to end

1. **Inject.** `node scripts/nightshift/inject_alert.mjs` posts one critical EDR finding to the Nightshift core ingest endpoint (this stands in for a SIEM or EDR): `fin-ws-042` beaconing to `203.0.113.10`. This one hop is plain REST, on purpose.
2. **Store.** The Nightshift core writes the finding to **Postgres** (Redis is its cache).
3. **Watcher (Node.js).** `services/watcher/watch.mjs` wakes on its 15-second poll and calls `Findings.listFindings` through the **generated Graft** over WebSocket to **gateway #1**.
4. **Python.** Gateway #1 hosts `nightshift_ops.py`; the facade fetches the findings from the Nightshift core and returns a JSON string.
5. **Check intel.** The Watcher pulls IPs and domains out of each new finding and checks them against the shared intel datasets (`services/intel/data`). `203.0.113.10` is malicious, score 80, campaign `NIGHTOWL-C2`. The same dataset serves the Python side, so the console and the AI see the same verdict.
6. **Propose.** The Watcher calls `Approvals.proposeContainment`: `block_ip 203.0.113.10`, and, because the finding is critical with a high anomaly score, `isolate_host fin-ws-042`. The Python facade calls the core `ApprovalService` directly and creates a **PENDING**, human-only approval with the idempotency key `graft-proposal:<type>:<target>`. Verified: both proposals appeared within one 15 s poll (about 3 s of actual work). The Watcher then sends `Mesh.heartbeat`, which is the "up" light on the Mesh screen.
7. **Gold card.** In the console, Home > **Needs your attention** shows the proposals as gold cards. Gold means a human must act.
8. **Human approves.** The analyst reads the reason and evidence and clicks **Approve (simulated)**. That is `Approvals.approve` over Graftcode. With no firewall or EDR connected, the facade records the approval through the core `ApprovalService` and sets `execution_result.state = "simulated"`.
9. **Audit chain.** The trail now holds `approval.request` (by the watcher) and `approval.approve` (by the analyst), hash-chained. Settings > Audit > Verify shows the chain intact.
10. **The AI path (same code, second door).** In Claude Desktop (via `npx -y mcp-remote http://127.0.0.1:8092/mcp`), ask it to explain the finding and propose containing the compromised account. Claude calls `explain_finding` (LLM summary, attack story, risk, recommended actions) then `propose_containment` (for example `disable_user r.mehta`); a new gold card appears. Ask "Now approve it": Claude has no tool for that. In the console you get the same analyst in More > Mesh > **AI analyst**: Explain, read the story, press **Propose**, and a PENDING approval is created.

If the live Watcher misses its window, run `node watch.mjs --once` for an immediate cycle (see `DEMO.md`).

---

## 7. Status: built, partial, roadmap

| Area | Status | Notes |
|---|---|---|
| UI to Python over Graftcode (reads, approve, reject) | **Built and verified** | Generated npm Graft `@graft/pypi-nightshift-ops@1.0.3`, WebSocket to gateway #1; header badge shows live average ms (observed about 74 to 89 ms in the browser) |
| Automatic REST fallback | **Built and verified** | Badge turns "REST fallback", 10 s cool-off; writes are not silently retried over REST once a Graft call reached the server |
| Node to Python (Watcher) | **Built and verified** | Same Graft, no REST client; `inject_alert.mjs` produced `block_ip` and `isolate_host` proposals in one poll; idempotent |
| AI to Python via MCP | **Built and verified** | Gateway #2, exactly 10 tools verified with `tools/list`; no approve or reject tool |
| Claude Desktop connection | **Built and configured** | `mcpServers.nightshift` via `mcp-remote`; Claude Desktop must be fully quit and reopened to load it |
| AI analyst (`explain_finding`) | **Built and verified** | Gemini `gemini-flash-lite-latest`, about 2.1 s measured; OpenRouter and SenseNova also supported; rule-based fallback without a key; same function on both surfaces |
| Human-in-the-loop approval | **Built and verified** | Gold cards, "Approve (simulated)", named approver |
| Hash-chained audit trail | **Built and verified** | Nightshift's; request and approve entries visible and verifiable |
| Mesh screen | **Built and verified** | AI analyst card, REST-vs-Graftcode race, topology, call log with transport per call, AI-surface card, threat-intel lookup |
| Real containment (firewall/EDR) | **Partial: simulated** | Approval is recorded; execution is marked `simulated`. Nothing is actually blocked |
| REST as system of record | **Partial, by design** | The Nightshift core REST API stays underneath; the facade calls it. Graftcode is the integration layer for UI, Node and AI. Streaming chat, uploads, exports, admin and less central screens stay on REST |
| Node as a Graftcode receiver | **Partial** | A Node.js gateway receiver could not start in this environment; Node participates as a caller, and the intel library is loaded in-process by the Watcher |
| Threat intel data | **Partial** | Synthetic datasets (40 IPs, 30 domains, 20 hashes, 49 ATT&CK techniques) |
| "Watcher only proposes" | **Partial** | True because of how the code is written (it only calls `proposeContainment`); the Watcher shares gateway #1 with the UI, so the gateway itself does not enforce it. The hard guarantee is on the AI gateway |
| Auth on the Graftcode channel | **Not in the demo** | The Nightshift core runs in `DEV_MODE` (no auth) for the demo |
| Kafka / Confluent event streaming | **Roadmap, not built** | Watcher polls every 15 s today; see section 4 |
| Real firewall/EDR connectors | **Roadmap** | Approval is designed to execute through a connected integration; not demonstrated here |
| Per-call auth, a propose-only gateway for the Watcher, persistent heartbeats | **Roadmap** | Heartbeats live in memory in the gateway process and reset on restart |

---

## 8. Ten tough judge questions, with crisp honest answers

**1. "Isn't this still REST underneath?"**
Partly, yes, and we say so. The Nightshift core REST API is the system of record and the Python facade calls it internally. What changed is the layer between callers and that code: the browser, the Node service and the AI call methods through generated packages and MCP, with no controllers, clients or DTOs for them. Streaming chat, uploads, exports and admin deliberately stay on REST.

**2. "Why not just MCP?"**
MCP only serves AI clients. We also needed a typed browser client and a Node-to-Python call, and without Graftcode that would be a REST layer, an OpenAPI spec and two clients next to a hand-written MCP server. Here one Python method is all three. And MCP alone does not give governance; separating the two gateways does.

**3. "What stops the AI from approving?"**
There is nothing to call. The AI gateway (gateway #2) hosts a class with ten methods and no approve or reject, so the model cannot call what does not exist, whatever it is told. Proposals are created PENDING and `human_only`. The Watcher shares gateway #1 with the UI, so for it, propose-only is how the code is written, not something the gateway enforces; a filtered third gateway is the hardening step.

**4. "How does this scale, and where does Kafka fit?"**
Today the Watcher polls every 15 seconds and keeps a seen-set in memory; that is fine for one mid-market tenant, not for a firehose. Graftcode is synchronous request/response; it is not an event backbone and we did not build one. The design: findings on a Kafka topic, the Watcher as a consumer group instead of a poller, proposal and audit events published back out, and Graftcode kept for list, propose and approve. Because proposals carry an idempotency key, at-least-once consumption is safe.

**5. "What is the latency?"**
We measured these, nothing more: the header badge showed about 74 to 89 ms average per read in the browser, an AI explanation took about 2.1 s with Gemini flash-lite, and the Watcher did its work in about 3 s inside one 15 s poll. The Graftcode figure includes the gateway's own call to the core API, so it is the console's real cost per read, not a protocol benchmark, and we do not claim it beats REST. Run the race on the Mesh screen and read the number live.

**6. "What if the gateway dies?"**
Reads fall back to REST automatically with a 10 s cool-off, and the badge turns "REST fallback", so the console degrades instead of dying. Approve and reject are not silently retried over REST once a Graft call reached the server, to avoid double actions. If the Watcher cannot reach the gateway it logs `cycle failed` and tries again next cycle. If the AI gateway is down, Claude simply has no tools; nothing unsafe can happen.

**7. "Does approval actually block the IP?"**
Not in this demo. No firewall or EDR is connected, so the button says "Approve (simulated)", the human sign-off is recorded in the audit trail, and the result is stored as `simulated`. With a real integration connected, approval is designed to execute through it; we have not demonstrated that.

**8. "How do you stop the AI hallucinating, and what data goes to the LLM?"**
The prompt tells the model to use only the evidence provided and never invent hosts, IPs or users, and to return confidence and caveats. The code then enforces two guardrails itself: only the six allowed containment types survive, and any suggestion whose target does not appear in the evidence is dropped (and the caveats say how many were dropped). On top of that, a human reads every proposal before anything happens. The model sees the finding's evidence and intel (capped at 12,000 characters) and nothing else; the provider is pluggable, the base URL is overridable, and without a key it falls back to a rule-based explanation.

**9. "Is the Graftcode channel secured?"**
Not in this demo: the Nightshift core runs in `DEV_MODE` and the gateways listen locally. Graftcode says its project key authenticates publication, not each invocation, and that per-call credentials are validated inside receiver methods or via generated header configuration. For production we would add that, plus network isolation, and the core already enforces controls such as four-eyes approval when configured.

**10. "What are the main pieces, and what was hard?"**
The pieces: the "gold means a human must act" UI, the two Python facades, the generated-Graft integration in the console (badge, Mesh screen, REST fallback), the Node Watcher, the AI analyst and the MCP surface. What bit us: a `dict` or `tuple` on a public signature broke Graft generation (422), so we use primitives and JSON strings; the gateway had to run from the WSL native filesystem; a CommonJS `buffer` dependency needed Vite pre-bundling for the browser; and a Node.js gateway receiver would not start here, so Node is a caller.

**Quick extras**
- *"Why is the Watcher in Node, not Python?"* To prove a cross-language call with no REST client: Node calls Python through the same generated package the browser uses.
- *"Does the console show the AI is acting?"* Proposals carry who proposed them (`watcher`, `nightshift-ai`) and the approver is named in the audit entry.

---

## Numbers you may quote (all observed, none invented)

| Fact | Value |
|---|---|
| Graftcode scenarios live | 3 (UI to Python, Node to Python, AI to Python over MCP) |
| MCP tools on gateway #2 | 10, none approve or reject |
| Badge latency in the browser | about 74 to 89 ms average |
| AI explanation (Gemini flash-lite) | about 2.1 s |
| Watcher: alert to proposals | within one 15 s poll, about 3 s of work |
| Watcher poll interval | 15 s |
| Demo indicator | `203.0.113.10`, malicious, score 80, campaign `NIGHTOWL-C2` |
| Fresh take indicator | `node scripts/nightshift/inject_alert.mjs 203.0.113.17 fin-ws-043` |

## Do not say

- "There is no REST anywhere." (There is, underneath, and that is fine.)
- "Graftcode is faster than REST." (We did not benchmark that; Graftcode's docs do not claim it either.)
- "It is real-time streaming." (It polls today; Kafka is roadmap.)
- "It blocks the IP." (It records approval and simulates execution.)
- "The Watcher cannot approve." (It does not, by how the code is written; the gateway does not stop it. The AI gateway is the hard guarantee.)
- Any Graftcode benefit as your own measurement. Say "Graftcode says...".


## New AI features (built and verified today)

| Feature | Where | What it does | Measured |
|---|---|---|---|
| AI shift handover | Home, top card; MCP tool `shift_brief` | Gemini reads live findings, pending approvals and the last audit entries, and writes the morning handover: headline, summary, top threats (linked to the alerts), decisions waiting with an approve / reject / investigate suggestion each, and next steps. Cached 2 minutes; "Rewrite" forces a fresh one. | about 4.6 s fresh, instant when cached |
| AI second opinion | Every gold approval card ("AI second opinion"); MCP tool `advise_on_approval` | For one pending action: recommendation, confidence, rationale, blast radius, reversibility, and checks to run first. The decision stays with the person. | about 1.4 s |
| Watcher asks the AI first | `services/watcher/watch.mjs` | Before the Node.js Watcher proposes, it calls `Intel.explainFinding` over the same Graft, so each gold card arrives with a plain-English story ("AI (gemini-flash-lite-latest): ..."). | adds about 4 s per new finding with a proposal |
| AI analyst | Mesh > AI analyst; MCP `explain_finding` | Attack story, risk, recommended actions with Propose buttons; guardrails in code (allowed types, target must be in the evidence). | about 2.4 s |

The AI is used at three points of the loop: when an alert arrives (Watcher story), when a person decides (second opinion), and when the shift changes (handover). It never approves anything: the AI gateway has no approve tool, and the UI's approve is a human click recorded in the hash-chained audit trail.

One line for the AI judge: "Same Python function, three callers: the console, a Node service and Claude. And the AI is everywhere except the one place it must not be: the approve button."
