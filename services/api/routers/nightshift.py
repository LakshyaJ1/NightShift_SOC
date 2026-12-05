"""Nightshift AI and approval routes over plain REST.

The console calls these Python functions through Graftcode first. When a browser
cannot open the Graftcode WebSocket (a corporate proxy, a strict network, or a
browser's local-network rule), the console falls back to these routes, which run
the very same functions from services/graft_ops/nightshift_ops.py in-process.
Every body is the JSON string the Graftcode method returns.
"""

import asyncio
import importlib.util
import json
import os
import threading

from fastapi import APIRouter, Request
from fastapi.responses import Response, StreamingResponse

from core.routing import Auth, RouterMeta

router = APIRouter()

ROUTER_META = RouterMeta(
    prefix="/api/nightshift",
    tags=["nightshift"],
    auth=Auth.REQUIRED,
)

_OPS = None
_LOCK = threading.Lock()


def _ops():
    """Load the ops service module once (the same file the Graftcode gateway hosts)."""
    global _OPS
    with _LOCK:
        if _OPS is None:
            root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
            path = os.path.join(root, "graft_ops", "nightshift_ops.py")
            spec = importlib.util.spec_from_file_location("_nightshift_ops_rest", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            mod._DB_READY = True  # this process already owns the database connection
            _OPS = mod
    return _OPS


def _json(text: str) -> Response:
    """Pass the method's JSON through; an {"__error": ...} body keeps its HTTP status."""
    status = 200
    if '"__error"' in text[:40]:
        try:
            status = int(json.loads(text).get("status") or 500)
        except Exception:
            status = 500
    return Response(content=text, media_type="application/json", status_code=status)


@router.get("/shift-brief")
def shift_brief(hours: int = 12, refresh: int = 0):
    """AI shift handover (answers {"status": "pending"} while the model writes it)."""
    return _json(_ops().Overview.shift_brief(hours, refresh))


@router.get("/explain/{finding_id}")
def explain(finding_id: str):
    """AI analyst explanation of one finding."""
    return _json(_ops().Intel.explain_finding(finding_id))


@router.get("/advise/{action_id}")
def advise(action_id: str):
    """AI second opinion on one pending action. Advice only."""
    return _json(_ops().Approvals.advise(action_id))


@router.get("/enrich")
def enrich(indicator: str):
    """Threat-intel reputation for an IP, domain, URL or hash."""
    return _json(_ops().Intel.enrich_indicator(indicator))


@router.get("/ai-status")
def ai_status():
    """Which AI provider and model power Nightshift (never the key)."""
    return _json(_ops().Mesh.ai_status())


@router.get("/topology")
def topology():
    """Live service topology."""
    return _json(_ops().Mesh.topology())


@router.post("/approvals/{action_id}/approve")
def approve(action_id: str, approver: str = "", candidate: str = ""):
    """Human approval; simulated when no firewall or EDR integration can carry it."""
    return _json(_ops().Approvals.approve(action_id, approver, candidate))


@router.post("/propose")
def propose(action_type: str, target: str, reason: str = "", case_id: str = "", finding_id: str = "", agent_key: str = "nightshift-ai"):
    """Create a PENDING containment proposal. Never approves."""
    return _json(_ops().Approvals.propose_containment(action_type, target, reason, case_id, finding_id, agent_key))


@router.post("/chat/stream")
async def chat_stream(request: Request):
    """Ask Nightshift: answers with Nightshift's AI, grounded in live findings, pending decisions and the
    page being viewed. Same event-stream wire format as the console chat ({"type": "text", "content": ...})."""
    body = await request.json()
    loop = asyncio.get_running_loop()
    text = await loop.run_in_executor(
        None,
        lambda: _ops()._chat_answer(
            body.get("messages") or [],
            body.get("page_context") or "",
            body.get("page_snapshot") or "",
            body.get("case_id") or "",
        ),
    )

    async def events():
        words = text.split(" ")
        for i in range(0, len(words), 6):
            chunk = " ".join(words[i : i + 6]) + (" " if i + 6 < len(words) else "")
            yield "data: " + json.dumps({"type": "text", "content": chunk}) + "\n\n"
            await asyncio.sleep(0.015)
        yield "data: " + json.dumps({"type": "done"}) + "\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
