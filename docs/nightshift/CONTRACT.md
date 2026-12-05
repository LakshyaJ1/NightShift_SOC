# Nightshift x Graftcode: shared contract (source of truth for all workstreams)

Product: **Nightshift**. Tagline: "The AI analyst that never clocks out, and never acts without sign-off."
Time budget: hard. Build fast, keep it working, do not gold-plate. REST stays underneath wherever quicker.

## Runtime topology (all on one Windows 11 laptop)
| Piece | Where | Port |
|---|---|---|
| Nightshift core API (FastAPI, `DEV_MODE=true`, no auth) | WSL2 Ubuntu, venv `~/nightshift-venv` | 6987 |
| Nightshift web console (Vite dev, React) | Windows, `clients/web` | 6988 |
| Postgres, Redis | Docker | 5432, 6379 |
| **gg #1 "UI surface"** hosts `services/graft_ops` (Python receiver) | WSL | ws/Vision/MCP `8090`, http `8091` |
| **gg #2 "AI surface"** hosts `services/graft_ai` (Python receiver, read + propose only) | WSL | ws/Vision/MCP `8092`, http `8093` |
| **gg #3 "Intel"** hosts `services/intel` (Node receiver) | WSL | ws `8094`, http `8095` |

Browser -> gg#1 over `ws://localhost:8090/ws` using the generated npm Graft `@graft/pypi-nightshift-ops`.
Claude Desktop (MCP) -> gg#2 `http://localhost:8092/mcp` (package `nightshift-ai`).
Python facade -> gg#3 using a generated pip Graft of the Node module (`graft-npm-nightshift-intel`, import `graft_npm_nightshift_intel`; exact names are confirmed after publishing, so be tolerant and fall back to a local Python stub if it is not installed).

## Graftcode rules that bite (verified by spikes)
* Receiver is Python. **Every public method must use only `str`, `int`, `float`, `bool`, `list[str]` etc.** One `dict`, `tuple` or `Dict` anywhere on the public surface makes the whole package fail to generate (HTTP 422).
* Only **static methods** become MCP tools.
* Python module discovery: classes/functions *defined in the analyzed module* are exposed, imported symbols are not, leading-underscore names are excluded. **No heavy imports or side effects at import time**: import the core and other modules lazily inside functions.
* Model-object fields are async accessors in JS (slow for lists). So **every facade method returns a JSON `str`** with exactly the body the Nightshift core REST endpoint returns; the frontend does `JSON.parse`.
* No default argument values on public methods (callers pass `""` / `0`). No `Optional` needed.
* Generated JS names are camelCase: `list_findings` -> `listFindings`; class names unchanged.
* Python module dir needs a `pyproject.toml` (`[project] name = ...`). npm package = `@graft/pypi-<project name>`.

## Error convention (facade -> frontend)
Facade methods never raise for HTTP/application errors. They return:
`{"__error": true, "status": <int>, "detail": "<message>"}`
The frontend adapter converts that into an axios-like error `{response: {status, data: {detail}}, message}`.

## Env vars the facade reads
* Core API base-URL variable (set in `scripts/nightshift/ns_env.sh`), default `http://127.0.0.1:6987` (REST base; paths are `/api/...` exactly as the web client's axios `baseURL` ends in `/api`).
* `INTEL_GRAFT_MODULE` default `graft_npm_nightshift_intel`, `INTEL_GRAFT_HOST` default `ws://127.0.0.1:8094/ws`.
* Core DB env (POSTGRES_*, DEV_MODE, ...) is already set in the gg process for the direct service call in `Approvals.propose_containment`.

## Module 1: `services/graft_ops/` (UI surface). pyproject name `nightshift-ops`, file `nightshift_ops.py`
All methods `@staticmethod`, all return `str` (JSON). All params required.
```
class Findings:
  list_findings(severity: str, data_source: str, search: str, limit: int, offset: int) -> str   # GET /api/findings
  get_finding(finding_id: str) -> str                                                        # GET /api/findings/{id}
  stats() -> str                                                                             # GET /api/findings/stats/summary
class Cases:
  list_cases(status: str, priority: str, limit: int, offset: int) -> str                     # GET /api/cases
  get_case(case_id: str) -> str                                                              # GET /api/cases/{id}
  stats() -> str                                                                             # GET /api/cases/stats/summary
class Approvals:
  list_approvals(status: str, case_id: str, limit: int) -> str                               # GET /api/approvals
  needs_you(case_id: str) -> str                                                             # GET /api/approvals/needs-you
  propose_containment(action_type: str, target: str, reason: str, case_id: str, finding_id: str, agent_key: str) -> str  # DIRECT service call, see below
  approve(action_id: str, approver: str, candidate: str) -> str                              # POST /api/approvals/{id}/approve
  reject(action_id: str, reason: str, rejected_by: str) -> str                               # POST /api/approvals/{id}/reject
class Audit:
  entries(after_seq: int, limit: int) -> str                                                 # GET /api/audit/entries
  verify() -> str                                                                            # GET /api/audit/verify
class Overview:
  summary(range: str) -> str                                                                 # GET /api/overview?range=
class Intel:
  enrich_indicator(indicator: str) -> str       # via Node intel Graft, local fallback
  assess_finding(finding_id: str) -> str        # fetch finding (REST) then Intel score; returns JSON {finding_id, risk_score, reasons[], techniques[], indicators[], source: "graftcode-node"|"local-fallback"}
class Mesh:
  topology() -> str   # JSON list of {name, language, role, transport, endpoint, status} for: web UI, graft_ops gg#1, graft_ai gg#2, intel gg#3, Nightshift core (REST). status = "up"/"down" via GET /status (gg) or /api/health (core) with 1s timeout
```
Query params: send only non-empty/non-zero ones. `propose_containment` (the one DIRECT call, copied from the proven path in `core/workflows/run_bridge_router.py:707-729`):
* lazily `from core.storage.connection import init_database` once (try/except if already initialised), `from core.response.approval_service import ApprovalService, ActionType`, `from core.proposal_targets import check_target` (find the real module path with grep), `from core.auth.principals import ensure_agent` (best effort).
* `ActionType` from `action_type` string (allowed: isolate_host, block_ip, block_domain, disable_user, revoke_session, quarantine_file); validate target with `check_target`; on invalid return the `__error` JSON with status 422.
* `ApprovalService()._put_action(...)` or `create_action(...)` with: title=f"{verb} {target}", description=reason, reason=reason, evidence=[case_id, finding_id] (non-empty only), created_by="agent", created_by_principal_id=f"agent:{agent_key}", parameters={"case_ids":[case_id] if case_id else [], "hostname": target if host else None}, idempotency_key=f"graft-proposal:{action_type}:{target}", human_only=True. Status must be `pending`. Return `json.dumps` of `dataclasses.asdict(action)` with datetimes as ISO strings (`default=str`).
* Never approve anything from the AI surface.

## Module 2: `services/graft_ai/` (AI/MCP surface). pyproject name `nightshift-ai`, file `nightshift_ai.py`
Thin, safe subset for AI agents. One class `Investigator`, static methods, docstrings written for LLM tool descriptions (what it does, when to use it), all return JSON `str`:
```
list_open_findings(severity: str, limit: int) -> str
get_finding_detail(finding_id: str) -> str
get_case_detail(case_id: str) -> str
list_pending_approvals(limit: int) -> str
enrich_indicator(indicator: str) -> str
assess_finding(finding_id: str) -> str
propose_containment(action_type: str, target: str, reason: str, finding_id: str, case_id: str) -> str   # creates a PENDING approval only; a human approves in the Nightshift UI
```
It must NOT expose approve/reject. It can import and call `nightshift_ops` helpers by path (add `services/graft_ops` to `sys.path` lazily) or duplicate the tiny REST helper; keep each module self-contained if simpler.

## Module 3: `services/intel/` (Node receiver). package.json name `nightshift-intel`
Plain CommonJS (or TS compiled) class `IntelService` with **static** methods returning JSON strings:
`enrichIndicator(indicator)`, `mitreForTechnique(technique)`, `scoreRisk(severity, anomalyScore, indicatorHits)`, `summarizeIndicators(indicatorsCsv)`. Local synthetic datasets only (known-bad IPs/domains/hashes, ~40 MITRE ATT&CK techniques), no network calls. Check `grft-dev/graftcode-demos` community `js-mcp-backend/index.js` (cloned at `C:\Users\10jai\AppData\Local\Temp\claude\s\621803943961\scratchpad\repos\grft-dev_graftcode-demos\community\js-mcp-backend`) for how Node receivers declare parameters (JSDoc types) so Gateway sees typed params. Node 22 syntax only.

## Frontend adapter contract (`clients/web/src/services/graft/`)
* Package `@graft/pypi-nightshift-ops` exports `GraftConfig`, `Findings`, `Cases`, `Approvals`, `Audit`, `Overview`, `Intel`, `Mesh`.
* Host from `import.meta.env.VITE_GRAFT_HOST` default `ws://localhost:8090/ws`; feature flag `VITE_USE_GRAFT` (`'true'` = prefer Graft; anything else = REST only).
* Every Graft read returns `{ data: JSON.parse(str) }`; `__error` JSON becomes a thrown axios-like error. Network/transport failure on a **read** falls back to REST automatically. Never auto-fall-back on a **write** after the Graft call reached the server.
* A tiny metrics store records per call: label, transport (`graft`|`rest`), ms, ok. Exposed to the badge and the Mesh screen.

## Branding
Name Nightshift. Palette "moonlight on slate; gold means a human must act":
dark: bg0 `#0F1923`, bg1 `#15212D`, bg2 `#1B2A38`, bg3 `#223445`, ln0 `#1F2E3C`, ln1 `#2B3E50`, ln2 `#3A5066`, tx0 `#E9EDF1`, tx1 `#B6C2CE`, tx2 `#8496A8`, tx3 `#6B7E92`, ac (moon blue) `#8FB8DE`, ac-tx `#0F1923`, **gold (needs a human)** `#F2C14E`, crit `#E8506E`, high `#EE7F3E`, med `#E3C766`, ok/good `#5FBF95`. light: bg0 `#EEF2F5`, bg1 `#FFFFFF`, ac `#2F6F9F`, gold `#B7791F`.
Logo: crescent moon in `currentColor` with a single gold dot inside the curve (the dot = the human sign-off). Wordmark "Nightshift".
