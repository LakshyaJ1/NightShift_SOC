# Nightshift architecture

**The AI analyst that never clocks out, and never acts without sign-off.**

Nightshift's answer to the hackathon theme, *Build Without APIs, Powered by Graftcode*, is its **integration surface**: three kinds of callers (a browser, a Node.js service, an AI assistant) reach the same Python code by calling methods, with no hand-written REST controllers, API clients or DTOs between them.

Design rule: gold appears in the UI only where a human must act.

## The picture

```mermaid
flowchart LR
  subgraph Callers
    B["Browser<br/>React/Vite console :6988"]
    C["Claude Desktop<br/>(MCP client via mcp-remote)"]
    W["Node.js Watcher<br/>services/watcher/watch.mjs"]
    NI["Node intel library<br/>services/intel (in-process)"]
  end

  subgraph WSL2["WSL2: Graftcode Gateways + Nightshift core"]
    G1["gg #1 :8090<br/>graft_ops (Python facade)<br/>Findings Cases Approvals Audit<br/>Overview Intel Mesh"]
    G2["gg #2 :8092<br/>graft_ai (Python facade)<br/>Investigator: read + propose only"]
    V["Nightshift core + FastAPI REST :6987<br/>system of record"]
  end

  subgraph Docker
    PG[("Postgres")]
    RD[("Redis")]
  end

  B == "Graftcode WebSocket<br/>@graft/pypi-nightshift-ops" ==> G1
  W == "Graftcode WebSocket<br/>same generated Graft (Node to Python)" ==> G1
  C == "MCP over HTTP<br/>/mcp (auto-exposed static methods)" ==> G2
  W -. "require() in-process" .-> NI
  B -. "REST: chat stream, uploads, exports, admin<br/>+ automatic fallback if gg #1 is down" .-> V
  G1 -- "REST for reads, approve, reject" --> V
  G1 -- "direct ApprovalService call<br/>(propose_containment: PENDING)" --> PG
  G2 -- "REST for reads" --> V
  G2 -- "direct ApprovalService call<br/>(propose_containment: PENDING)" --> PG
  V --> PG
  V --> RD
```

Thick arrows are Graftcode or MCP-through-Graftcode. Dotted arrows are plain REST or in-process calls. Approve and reject exist on gg #1 only; the AI surface (gg #2) has no such method.

### ASCII fallback

```
  CALLERS                         GRAFTCODE GATEWAYS (WSL2)                 NIGHTSHIFT CORE + DATA

  Browser (React :6988) ====+
                            |     +--------------------------------+
  Node Watcher ============+=+===> | gg #1  :8090  graft_ops        |--- REST (reads, approve, reject) ---+
  (Node -> Python)          |     | Findings Cases Approvals Audit |                                     |
        |                   |     | Overview Intel Mesh            |--- direct ApprovalService --+       v
        | require()         |     +--------------------------------+    (propose -> PENDING)     |   +----------------+      +----------+
        v                   |                                                                    |   | Core +         |----> | Postgres |
  Node intel library        |     +--------------------------------+                             |   | FastAPI :6987  |----> | Redis    |
  (services/intel,          |     | gg #2  :8092  graft_ai         |--- REST (reads) ----------->+-->| system of      |      +----------+
   in-process)              |     | Investigator: read + propose   |                             |   | record         |
                            |     | (NO approve / reject)          |--- direct ApprovalService --+   +----------------+
  Claude Desktop (MCP) =====+===> +--------------------------------+    (propose -> PENDING)             ^
  npx mcp-remote /mcp                                                                                    |
                                                                                                         |
  Browser ---- REST: chat stream, uploads, exports, admin; automatic fallback if gg #1 is down ----------+

  ====  Graftcode / MCP served by Graftcode          ----  plain REST or in-process
```

Note: the original `CONTRACT.md` planned a third gateway for a Node intel service. That was dropped. The Node side participates as a **caller** (the Watcher) and the intel library is loaded in-process by the Watcher.

## Which hop is Graftcode, which is REST

| Hop | Transport | Notes |
|---|---|---|
| Browser to gg #1: reads (findings, cases, approvals, needs-you, audit, overview), Mesh screen, threat-intel lookup | **Graftcode** (WebSocket, generated npm Graft `@graft/pypi-nightshift-ops`) | Automatic REST fallback on transport failure; header badge shows the live transport and average ms |
| Browser: approve and reject | **Graftcode** | Writes are not silently retried over REST once the Graft call has reached the server |
| Browser: streaming chat, uploads, exports, admin | REST (Nightshift core API, unchanged) | Deliberately left alone: system of record, streaming and file transfer |
| Node Watcher to gg #1 (`Findings.listFindings`, `Approvals.proposeContainment`, `Mesh.heartbeat`) | **Graftcode** (Node.js caller, Python callee) | Same generated Graft the browser uses; no REST client in the Watcher |
| Claude Desktop to gg #2 | **MCP over HTTP**, served by Graftcode | `npx -y mcp-remote http://localhost:8092/mcp`; static methods become MCP tools automatically |
| Watcher to intel library | In-process `require()` | Synthetic datasets, no network |
| gg #1 / gg #2 facade to the core: reads, approve, reject | REST on localhost | Inside the Python service; callers never see it |
| gg #1 / gg #2 facade to the core: `propose_containment` | Direct in-process `ApprovalService` call | Creates a PENDING approval, `human_only`, idempotency key `graft-proposal:<type>:<target>` |
| Demo helper `inject_alert.mjs` to the Nightshift core | REST ingest | Stands in for a SIEM/EDR sending an alert |
| Nightshift core to Postgres / Redis | Native drivers | Unchanged |

Honest summary: the Nightshift core REST API remains the system of record and the facade still calls it internally. Graftcode replaces the *integration layer* between callers (UI, Node service, AI) and that Python code.

## Why this matters

- **No controllers, clients or DTOs for the integration.** The Python file `services/graft_ops/nightshift_ops.py` is the contract. Graftcode generates the npm package the browser and the Watcher import. Calling `Approvals.proposeContainment(...)` from Node or `Findings.listFindings(...)` from React is a method call, typed by the generated package.
- **One method, three consumers.** The same Python static method is a UI call, a Node service call and (on the AI surface) an MCP tool. Same Python code, two surfaces, two gateways: gg #1 for people and services, gg #2 for AI. There is no separate "MCP server" to write and keep in sync.
- **Governance by construction.** `Investigator` on gg #2 exposes ten methods: `list_open_findings`, `get_finding_detail`, `get_case_detail`, `list_pending_approvals`, `enrich_indicator`, `assess_finding`, `explain_finding`, `shift_brief`, `advise_on_approval`, `propose_containment`. Approve and reject are not on the AI surface, so an AI client cannot approve, regardless of what the model is told. The Watcher shares gg #1 with the UI, so for it "propose only" is how the code is written (it calls only `proposeContainment`), not something the gateway enforces; the hard guarantee is on the AI surface.
- **Auditable.** Proposals land as PENDING approvals. A person approves in the console. Nightshift's hash-chained audit trail (Settings, Audit) records request, approve and reject. With no firewall or EDR connected, approval records the human sign-off and the containment is **simulated** (`execution_result.state = "simulated"`); we say so in the UI data rather than pretend something was blocked.
- **Fits a mid-market stack.** Postgres and Redis in Docker, one Python service, one Node service, a React console. No message broker, no service mesh to operate.

### Data-flow note (for the real-time architecture question)

Today the Watcher **polls** (`Findings.listFindings`, every 15 s by default, `WATCH_INTERVAL_MS`) and keeps a seen-set in memory. Graftcode gives us typed synchronous calls between services; it is not an event backbone, and we did not build one. The natural next step is to publish findings as events (for example to a Kafka or Confluent topic), have the Watcher consume them instead of polling, and keep Graftcode for the command and query calls (list, propose, approve). Mesh heartbeats are held in memory in the gg #1 process and reset on restart. None of the streaming layer exists yet; this is a roadmap item, not a claim.

## Lessons learned

- **Keep the public signature primitive.** One `dict` or `tuple` anywhere on a public method makes Graft generation fail (HTTP 422), so the facade takes primitives (`str`, `int`, `list[str]`) and returns **JSON strings**. Model fields also arrive as async accessors in JS, which is slow for lists, so returning the JSON body the REST endpoint would have returned is both safe and fast. Errors use one convention: `{"__error": true, "status": N, "detail": "..."}`.
- **Run the gateway from the WSL native filesystem.** Running `gg` from the mounted Windows drive (9P) is too slow, so `scripts/nightshift/ns_sync.sh` copies the repo to `~/nightshift` and the gateways start from there. After editing a facade file, re-sync and restart the gateways.
- **Node participates as a caller.** The Node.js receiver could not be started in this environment, so the planned Node intel gateway was dropped. Node still takes part in the mesh as a Graftcode **caller**: the Watcher imports the generated Graft and calls Python methods directly, which is the cross-language path we needed to show.

## Where things live

| Piece | Path |
|---|---|
| UI surface (gg #1) | `services/graft_ops/nightshift_ops.py` (22 static methods; classes Findings, Cases, Approvals, Audit, Overview, Intel, Mesh) |
| AI surface (gg #2) | `services/graft_ai/nightshift_ai.py` (class `Investigator`, 10 tools) |
| Node Watcher | `services/watcher/watch.mjs` |
| Node intel library | `services/intel/` (synthetic data: 40 IPs, 30 domains, 20 hashes, 49 ATT&CK techniques) |
| Web adapter, badge, Mesh screen | `clients/web/src/services/graft/`, `clients/web/src/shell/TransportBadge.tsx`, `clients/web/src/screens/mesh/MeshScreen.tsx` |
| Start/stop/seed scripts | `scripts/nightshift/` (`ns_sync.sh`, `ns_backend.sh`, `ns_gateways.sh`, `ns_seed.sh`, `ns_status.sh`, `inject_alert.mjs`) |
| Original contract | `docs/nightshift/CONTRACT.md` (superseded where it mentions a Node intel gateway) |

The Graftcode project key lives in the git-ignored `.env.graftcode` and is never printed or committed.
