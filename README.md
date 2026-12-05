# NightShift_SOC

**Nightshift: the AI analyst that never clocks out, and never acts without sign-off.**

[![Live demo](https://img.shields.io/badge/live%20demo-nightshift--soc.vercel.app-F6B93B?style=for-the-badge)](https://nightshift-soc.vercel.app)
[![Built with Graftcode](https://img.shields.io/badge/built%20with-Graftcode-A9CBEB?style=for-the-badge)](https://graftcode.com)
![Python](https://img.shields.io/badge/Python-FastAPI-3776AB?style=flat-square&logo=python&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Watcher-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Gemini](https://img.shields.io/badge/AI-Gemini-8E75B2?style=flat-square&logo=googlegemini&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-10%20tools-111827?style=flat-square)

### Live demo: **https://nightshift-soc.vercel.app**

> The live console talks to the Nightshift backend on our demo machine through a secure tunnel, so it is online during the hackathon demo and judging window. Login is turned off in demo mode: please be gentle with the Approve buttons. If the demo is offline, [run it locally](#run-it-locally) in a few minutes.

![Nightshift Home: AI shift handover and decisions waiting](docs/nightshift/img/home.png)

---

## The problem

Mid-market companies get the same attacks as large enterprises, but they cannot staff a security operations centre around the clock. Alerts pile up overnight, the critical one gets buried, and fully autonomous "AI SOC" tools ask you to trust a model to block IPs and isolate laptops on its own. Most teams won't.

## What Nightshift does

Nightshift is an AI security analyst that works the night shift for you, and hands every risky decision to a person.

- **Watches every alert.** A Node.js Watcher checks each new alert against threat intelligence the moment it lands.
- **Explains it in plain English.** The AI analyst writes the attack story: what happened, how bad it is, and what to contain.
- **Proposes, never acts.** Containment (block an IP, isolate a host, disable a user) arrives as a gold card that waits for a human.
- **Leaves an audit trail.** Every request, approval and rejection lands in a hash-chained, append-only audit log.
- **Briefs the morning team.** An AI shift handover summarises the night: top threats, decisions waiting, next steps.

![Gold sign-off cards with the Watcher's finding, the AI story and an AI second opinion](docs/nightshift/img/approvals.png)

---

## Built without APIs, powered by Graftcode

Nightshift spans three languages: a **TypeScript/React** console, a **Node.js** Watcher service and **Python** services. Normally connecting them means writing REST controllers, an OpenAPI spec, a TypeScript client, request and response DTOs, a Node HTTP client, and a separate MCP server with hand-written tool schemas.

With [Graftcode](https://graftcode.com) we wrote plain Python static methods. Graftcode turns each one into a typed call for every caller:

```python
# services/graft_ops/nightshift_ops.py  (Python, hosted by a Graftcode Gateway)
class Approvals:
    @staticmethod
    def propose_containment(action_type: str, target: str, reason: str,
                            case_id: str, finding_id: str, agent_key: str) -> str:
        """Propose a containment action. Creates a PENDING approval only; a human must approve it."""
        return _propose_containment(action_type, target, reason, case_id, finding_id, agent_key)
```

```ts
// TypeScript console and Node.js Watcher: the same generated npm package, no HTTP client, no DTOs
import { Approvals } from '@graft/pypi-nightshift-ops'
await Approvals.proposeContainment('block_ip', '203.0.113.17', why, '', findingId, 'watcher')
```

```text
Claude (MCP):  propose_containment   <- exposed automatically by the second gateway
```

**One Python method, three callers:**

| Caller | How it reaches Python | Graftcode surface |
|---|---|---|
| Web console (TypeScript) | Generated npm Graft over WebSocket | Gateway #1 `:8090`: read **and approve** |
| Node.js Watcher | The same generated npm Graft | Gateway #1 `:8090` |
| Claude Desktop / any MCP client | MCP tools, generated from the same static methods | Gateway #2 `:8092`: read and **propose only** |

**Governance by construction.** The AI gateway simply has no approve or reject method, so an AI agent cannot approve anything, whatever it is prompted to do. Only a person in the console can.

The console falls back to plain REST automatically if a browser cannot reach the gateway, and its header badge always shows which transport is live (`Graftcode · NN ms` or `REST fallback`).

![Mesh screen: live Graftcode topology, REST-vs-Graftcode race and the AI analyst](docs/nightshift/img/mesh.png)

---

## AI features

All AI runs inside Nightshift's Python services and is called over Graftcode. The provider is pluggable (Gemini by default, or OpenRouter or SenseNova through their OpenAI-compatible APIs), with a rule-based fallback when no key is set.

| Feature | Where | What it does |
|---|---|---|
| **AI shift handover** | Home, top card. MCP `shift_brief` | Reads live findings, pending approvals and the audit trail, then writes the handover: headline, top threats, decisions waiting (each with an approve / reject / investigate suggestion), next steps. |
| **AI analyst** | Mesh screen, Watcher. MCP `explain_finding` | The attack story, the risk and recommended containment, each with a **Propose** button. |
| **AI second opinion** | Every gold approval card. MCP `advise_on_approval` | Recommendation, confidence, rationale, blast radius, reversibility and checks to run first. The decision stays with the person. |
| **Watcher stories** | Node.js Watcher | Before proposing, the Watcher asks the AI analyst to explain the finding, so each gold card arrives with a plain-English story. |
| **Ask Nightshift** | Header button and the Home command bar | A chat that answers from live findings, pending decisions and the page you are looking at, citing real finding ids, hosts and IPs. It explains and recommends; approving stays with you. |

**Guardrails in code, not just in prompts:** only six containment types are allowed, any AI suggestion whose target does not appear in the evidence is dropped, the AI surface has no approve tool, and slow model calls run off the gateway's call path so the console never waits on them.

![Settings: the live AI provider and model](docs/nightshift/img/settings-ai.png)

---

## Architecture

```mermaid
flowchart LR
  subgraph Callers
    B["Web console<br/>TypeScript · React"]
    W["Watcher<br/>Node.js"]
    C["Claude Desktop<br/>MCP client"]
  end
  subgraph Graftcode
    G1["Gateway #1 :8090<br/>UI surface<br/>read + approve"]
    G2["Gateway #2 :8092<br/>AI surface (MCP)<br/>read + propose only"]
  end
  P["Python services<br/>graft_ops · graft_ai<br/>Findings · Cases · Approvals<br/>Audit · Intel · Mesh"]
  AI["LLM<br/>Gemini / OpenRouter / SenseNova"]
  CORE["Nightshift core API<br/>FastAPI"]
  DB[("Postgres + Redis")]
  H{{"Human sign-off"}}

  B -- Graftcode --> G1
  W -- Graftcode --> G1
  C -- MCP --> G2
  G1 --> P
  G2 --> P
  P --> AI
  P -- REST --> CORE
  CORE --> DB
  G2 -. proposals wait .-> H
  H -. approve in console .-> G1
```

| Hop | Transport |
|---|---|
| Console to Python services | **Graftcode** (WebSocket), REST fallback |
| Watcher to Python services | **Graftcode** |
| Claude / AI agents to Python services | **Graftcode MCP** |
| Python services to the core API (system of record) | REST |
| Chat streaming, uploads, exports, admin | REST |

---

## Try the demo

1. Open **https://nightshift-soc.vercel.app**. Home shows the AI shift handover and the gold **Needs your attention** cards.
2. On a gold card, click **AI second opinion**, then **Approve (simulated)**. No firewall or EDR is connected in the demo, so the sign-off is recorded in the audit trail and the containment is simulated.
3. Open **More > Mesh**: the live service topology, a REST vs Graftcode race on the same query, and the **AI analyst**. Click **Explain**, then **Propose** an action.
4. Watch a new alert arrive (on the demo machine):
   ```powershell
   node scripts\nightshift\inject_alert.mjs 203.0.113.17 fin-ws-043
   ```
   Within about 15 seconds the Node.js Watcher spots the known-bad IP, asks the AI for a story and proposes `block_ip` and `isolate_host`. New gold cards appear on Home.
5. Connect Claude Desktop (below), ask *"What happened overnight?"*, then *"Now approve it."* Claude can investigate and propose, but it has no tool to approve.

---

## Run it locally

**Requirements**

- Windows 11 with WSL2 (Ubuntu 22.04) and Docker Desktop
- Node.js 20+ on Windows
- Python 3.12 virtual environment in WSL at `~/nightshift-venv` (backend dependencies)
- Graftcode Gateway (`gg`) 1.5.x in WSL, and a Graftcode project key
- An AI key: Gemini, OpenRouter or SenseNova

**Configure** two git-ignored files in the project root:

```bash
# .env.graftcode
GC_PROJECT_KEY=<your Graftcode project key>

# .env.ai
AI_PROVIDER=gemini            # gemini | openrouter | sensenova
AI_API_KEY=<your key>
AI_MODEL=                     # optional, defaults: gemini-flash-lite-latest / google/gemini-2.5-flash / deepseek-v4-flash
AI_BASE_URL=                  # optional override
```

**Start everything** (Docker Desktop running first). From PowerShell in the project folder:

```powershell
.\scripts\nightshift\start_all.cmd
```

It starts Postgres and Redis, the core API (`:6987`), both Graftcode gateways (`:8090`, `:8092`), the web console (`:6988`) and the Node.js Watcher, skipping whatever is already running. Then open **http://127.0.0.1:6988**.

> The helper scripts currently expect the project at `D:\Projects\GraftCode_hackathon\sentinelmesh`. Adjust the paths at the top of `scripts/nightshift/*.sh` if yours differs.

**Connect Claude Desktop (MCP)**, then fully quit and reopen Claude Desktop:

```json
{
  "mcpServers": {
    "nightshift": { "command": "npx", "args": ["-y", "mcp-remote", "http://127.0.0.1:8092/mcp"] }
  }
}
```

Tools: `list_open_findings`, `get_finding_detail`, `get_case_detail`, `list_pending_approvals`, `enrich_indicator`, `assess_finding`, `explain_finding`, `shift_brief`, `advise_on_approval`, `propose_containment`. There is no approve tool, by design.

---

## Project layout

| Path | What lives there |
|---|---|
| `services/graft_ops/` | Python UI surface hosted by Graftcode Gateway #1: findings, cases, approvals, audit, intel, AI analyst, shift handover, mesh |
| `services/graft_ai/` | Python AI surface hosted by Gateway #2, exposed as MCP tools (propose only) |
| `services/watcher/` | Node.js Watcher: autonomous triage, calls Python through the generated Graft |
| `services/intel/` | Threat-intel datasets (IPs, domains, hashes with campaigns and MITRE techniques) |
| `services/api/` | Core API (FastAPI), the system of record |
| `clients/web/` | React console (Home, Mesh, Overview, Triage, Cases, Settings) |
| `scripts/nightshift/` | Start scripts and the `inject_alert.mjs` demo helper |
| `docs/nightshift/` | Architecture, demo script, pitch notes, MCP guide and the [interactive pitch deck](docs/nightshift/pitch-deck.html) |

## Status

| Built and verified | Roadmap |
|---|---|
| Three Graftcode paths: console, Node.js Watcher, MCP | Event streaming (Kafka) so the Watcher consumes alerts instead of polling every 15 s |
| AI shift handover, AI analyst, AI second opinion, Watcher stories | Real firewall and EDR connectors (approval is simulated today) |
| Propose-only AI surface; human approval with a hash-chained audit trail | Single sign-on and per-team roles in the public demo |
| Automatic REST fallback with a live transport badge | Managed cloud deployment of the backend |

## Documentation

- [Architecture](docs/nightshift/ARCHITECTURE.md)
- [Demo script](docs/nightshift/DEMO.md)
- [Pitch notes](docs/nightshift/PITCH.md)
- [MCP guide](docs/nightshift/MCP.md)
- [Interactive pitch deck](docs/nightshift/pitch-deck.html) (download and open in a browser; arrow keys to move, `f` for full screen)

## License

Apache-2.0. See [LICENSE](LICENSE).
