"""Nightshift Graftcode receiver: UI surface (module 1, gg #1).

Every public method is a @staticmethod on a public class, uses only str / int
types, and returns a JSON string (the exact body the Nightshift core REST API returns).
Failures never raise: they return {"__error": true, "status": N, "detail": "..."}.

Rules that keep Graftcode happy: no heavy imports at module level, only
underscore-prefixed helpers, no defaults and no dict/tuple on public signatures.
"""
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# ---------------------------------------------------------------------------
# helpers (all private: leading underscore, so gg does not expose them)
# ---------------------------------------------------------------------------
_DB_READY = False
_INTEL_CACHE = {}


def _err(status, detail):
    return json.dumps({"__error": True, "status": int(status), "detail": str(detail)})


def _base():
    return os.environ.get("VIGIL_API_BASE", "http://127.0.0.1:6987").rstrip("/")


def _clean(params):
    out = {}
    for k, v in (params or {}).items():
        if v is None or v == "" or (isinstance(v, int) and not isinstance(v, bool) and v == 0):
            continue
        out[k] = v
    return out


def _rest(method, path, params=None, body=None):
    """Call the Nightshift core REST API. Returns the raw body text, or an __error JSON."""
    url = _base() + path
    q = _clean(params)
    if q:
        url += "?" + urllib.parse.urlencode(q)
    data = None
    headers = {"Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif method.upper() != "GET":
        headers["Content-Type"] = "application/json"
        data = b"{}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            text = resp.read().decode("utf-8", "replace")
            return text if text.strip() else "{}"
    except urllib.error.HTTPError as e:
        try:
            raw = e.read().decode("utf-8", "replace")
        except Exception:
            raw = ""
        detail = raw or str(e.reason or e)
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and "detail" in parsed:
                d = parsed["detail"]
                detail = d if isinstance(d, str) else json.dumps(d)
        except Exception:
            pass
        return _err(e.code, detail)
    except Exception as e:  # connection refused, timeout, DNS ...
        return _err(503, "Nightshift core API unreachable at %s: %s" % (_base(), e))


def _rest_json(path, params=None):
    """GET and parse. Returns (obj, None) or (None, error_json_text)."""
    text = _rest("GET", path, params)
    try:
        obj = json.loads(text)
    except Exception:
        return None, _err(502, "Non-JSON response from %s" % path)
    if isinstance(obj, dict) and obj.get("__error"):
        return None, text
    return obj, None


def _repo_root():
    env = os.environ.get("NIGHTSHIFT_REPO_ROOT")
    if env:
        return env
    here = os.path.abspath(__file__)
    return os.path.dirname(os.path.dirname(os.path.dirname(here)))


def _ensure_repo_on_path():
    root = _repo_root()
    if root not in sys.path:
        sys.path.insert(0, root)


def _ensure_db():
    global _DB_READY
    if _DB_READY:
        return
    _ensure_repo_on_path()
    try:
        from core.storage.connection import init_database

        init_database()
    except Exception:
        # already initialised (or will fail loudly on first query): proceed
        pass
    _DB_READY = True


def _propose_containment(action_type, target, reason, case_id, finding_id, agent_key):
    """Create a PENDING approval row directly via ApprovalService. Never approves."""
    try:
        _ensure_repo_on_path()
        _ensure_db()
        import dataclasses

        from core.response.approval_service import ActionType, ApprovalService
        from core.response.proposal_targets import REASON_SENTENCES, check_target

        action_type = (action_type or "").strip()
        allowed = (
            "isolate_host",
            "block_ip",
            "block_domain",
            "disable_user",
            "revoke_session",
            "quarantine_file",
        )
        if action_type not in allowed:
            return _err(422, "action_type must be one of: " + ", ".join(allowed))
        checked, code = check_target(action_type, target)
        if code:
            return _err(422, REASON_SENTENCES.get(code, code))
        target = checked
        agent_key = (agent_key or "").strip() or "nightshift-ai"
        principal_id = "agent:" + agent_key
        try:
            from core.auth.principals import ensure_agent
            from core.storage.unit_of_work import unit_of_work

            with unit_of_work() as session:
                ensure_agent(session, agent_key, agent_key)
        except Exception:
            pass  # best effort; the row may still insert if the principal exists
        verb = {
            "isolate_host": "Isolate host",
            "block_ip": "Block IP",
            "block_domain": "Block domain",
            "disable_user": "Disable user",
            "revoke_session": "Revoke sessions for",
            "quarantine_file": "Quarantine file",
        }[action_type]
        evidence = [x for x in (case_id, finding_id) if x]
        params = {"case_ids": [case_id] if case_id else []}
        if action_type == "isolate_host":
            params["hostname"] = target
        action, _inserted = ApprovalService()._put_action(
            action_type=ActionType(action_type),
            title="%s %s" % (verb, target),
            description=reason,
            target=target,
            reason=reason,
            evidence=evidence,
            created_by="agent",
            created_by_principal_id=principal_id,
            parameters=params,
            idempotency_key="graft-proposal:%s:%s" % (action_type, target),
            human_only=True,
        )
        return json.dumps(dataclasses.asdict(action), default=str)
    except Exception as e:
        return _err(500, "propose_containment failed: %s: %s" % (type(e).__name__, e))


# ----- AI explanation (OpenRouter / Gemini / SenseNova, all OpenAI-compatible) --------------

_AI_DEFAULTS = {
    "openrouter": ("https://openrouter.ai/api/v1", "google/gemini-2.5-flash"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-flash-lite-latest"),
    # Third-party documented OpenAI-compatible route; override with AI_BASE_URL / AI_MODEL if needed.
    "sensenova": ("https://token.sensenova.cn/v1", "deepseek-v4-flash"),
}
_CONTAINMENTS = ("isolate_host", "block_ip", "block_domain", "disable_user", "revoke_session", "quarantine_file")


def _llm_config():
    provider = (os.environ.get("AI_PROVIDER") or "").strip().lower()
    if not provider:
        for p in ("openrouter", "gemini", "sensenova"):
            if os.environ.get(p.upper() + "_API_KEY"):
                provider = p
                break
    if provider not in _AI_DEFAULTS:
        return None
    key = os.environ.get("AI_API_KEY") or os.environ.get(provider.upper() + "_API_KEY") or ""
    if not key:
        return None
    base, model = _AI_DEFAULTS[provider]
    return {
        "provider": provider,
        "key": key,
        "base": (os.environ.get("AI_BASE_URL") or base).rstrip("/"),
        "model": os.environ.get("AI_MODEL") or model,
    }


def _llm_chat(cfg, system, user, json_mode=True):
    body = {
        "model": cfg["model"],
        "temperature": 0.2,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    if json_mode and cfg["provider"] in ("gemini", "openrouter"):
        body["response_format"] = {"type": "json_object"}
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + cfg["key"]}
    if cfg["provider"] == "openrouter":
        headers["X-Title"] = "Nightshift"
    req = urllib.request.Request(cfg["base"] + "/chat/completions", data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=45) as resp:
        out = json.loads(resp.read().decode("utf-8", "replace"))
    return out["choices"][0]["message"]["content"]


def _parse_llm_json(text):
    t = (text or "").strip()
    if t.startswith("```"):
        t = t.strip("`")
        t = t[t.find("{"):] if "{" in t else t
    start, end = t.find("{"), t.rfind("}")
    return json.loads(t[start : end + 1])


def _rules_explanation(finding, assessment):
    ents = finding.get("entity_context") or {}
    host = (ents.get("hostnames") or [""])[0]
    bad = [i for i in assessment.get("indicators", []) if i.get("known_bad") or i.get("verdict") == "malicious"]
    actions = []
    for i in bad[:2]:
        actions.append({
            "action_type": "block_ip" if i.get("type") == "ip" else "block_domain",
            "target": i.get("indicator", ""),
            "why": "; ".join(i.get("reasons", [])) or "Known-bad indicator",
        })
    if finding.get("severity") == "critical" and host:
        actions.append({"action_type": "isolate_host", "target": host, "why": "Critical finding on this host"})
    techs = ", ".join(assessment.get("techniques", [])) or "no mapped technique"
    return {
        "summary": "%s %s finding from %s on %s (%s). Risk score %s/100."
        % (str(finding.get("severity", "")).capitalize(), finding.get("data_source", ""), finding.get("data_source", ""), host or "an unknown host", techs, assessment.get("risk_score")),
        "attack_story": [finding.get("description") or finding.get("title") or "No description"],
        "risk": "critical" if (assessment.get("risk_score") or 0) >= 75 else "high" if (assessment.get("risk_score") or 0) >= 50 else "medium",
        "recommended_actions": actions,
        "confidence": 0.6,
        "caveats": [] if _llm_config() else ["Rule-based explanation: no AI provider key is configured."],
    }


def _explain_finding_sync(finding_id):
    t0 = time.time()
    finding, err = _rest_json("/api/findings/" + urllib.parse.quote(finding_id or "", safe=""))
    if err:
        return err
    try:
        assessment = json.loads(_assess_finding(finding_id))
    except Exception:
        assessment = {}
    evidence = {
        "finding_id": finding.get("finding_id"),
        "severity": finding.get("severity"),
        "data_source": finding.get("data_source"),
        "title": finding.get("title"),
        "description": finding.get("description"),
        "anomaly_score": finding.get("anomaly_score"),
        "mitre_predictions": finding.get("mitre_predictions"),
        "entity_context": finding.get("entity_context"),
        "intel": assessment.get("indicators", []),
        "risk_score": assessment.get("risk_score"),
    }
    cfg = _llm_config()
    result, generated_by, note = None, "rules", ""
    if cfg:
        system = (
            "You are Nightshift, a careful SOC analyst assistant. Use ONLY the evidence given; never invent hosts, IPs or users. "
            "Reply with one JSON object and nothing else, with keys: summary (2-3 plain sentences for a busy analyst), "
            "attack_story (array of 2-5 short steps), risk (low|medium|high|critical), "
            "recommended_actions (array of {action_type, target, why}; action_type must be one of "
            + ", ".join(_CONTAINMENTS)
            + "; target must appear in the evidence), confidence (0..1), caveats (array of short strings). "
            "Actions are only proposals: a human approves them."
        )
        try:
            result = _parse_llm_json(_llm_chat(cfg, system, json.dumps(evidence, default=str)[:12000]))
            generated_by = "llm"
        except Exception as e:
            note = "AI provider call failed (%s: %s); showing the rule-based explanation." % (type(e).__name__, str(e)[:200])
    if not isinstance(result, dict):
        result = _rules_explanation(finding, assessment)
        if note:
            result.setdefault("caveats", []).append(note)
    # Guardrail in code, not just in the prompt: only allowed action types, and only targets present in the evidence.
    seen = json.dumps(evidence, default=str).lower()
    acts = [
        a for a in (result.get("recommended_actions") or [])
        if isinstance(a, dict) and a.get("action_type") in _CONTAINMENTS and a.get("target") and str(a["target"]).lower() in seen
    ]
    dropped = len(result.get("recommended_actions") or []) - len(acts)
    if dropped > 0:
        result.setdefault("caveats", []).append("%d AI suggestion(s) dropped: target not found in the evidence." % dropped)
    result["recommended_actions"] = acts
    result.update({
        "finding_id": finding_id,
        "generated_by": generated_by,
        "provider": cfg["provider"] if cfg and generated_by == "llm" else "none",
        "model": cfg["model"] if cfg and generated_by == "llm" else "",
        "risk_score": assessment.get("risk_score"),
        "indicators": assessment.get("indicators", []),
        "latency_ms": int((time.time() - t0) * 1000),
    })
    return json.dumps(result, default=str)


_AI_CACHE = {}
_AI_JOBS = {}
_AI_ERRS = {}
import threading as _threading

_AI_LOCK = _threading.Lock()
_PENDING = json.dumps({"status": "pending", "detail": "The AI is writing this; ask again in a moment."})


def _ai_async(key, ttl, build, refresh=False, wait=False):
    """Run slow LLM work off the gateway's call path. The gateway serves one call at a time, so a 4 s LLM call
    would stall every other read: instead the first call starts a background job and returns {"status":"pending"},
    and the caller asks again. wait=True (the MCP surface, its own gateway) blocks until the answer is ready."""
    with _AI_LOCK:
        if refresh:
            _AI_CACHE.pop(key, None)
        hit = _AI_CACHE.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        job = _AI_JOBS.get(key)
        if (job is None or not job.is_alive()) and key in _AI_ERRS and not refresh:
            return _AI_ERRS.pop(key)
        if job is None or not job.is_alive():
            def run():
                try:
                    out = build()
                except Exception as e:  # never let a job die silently
                    out = _err(500, "AI job failed: %s: %s" % (type(e).__name__, e))
                with _AI_LOCK:
                    if '"__error"' in out:
                        _AI_ERRS[key] = out
                    else:
                        _AI_CACHE[key] = (time.time(), out)
                    _AI_JOBS.pop(key, None)

            job = _threading.Thread(target=run, daemon=True)
            _AI_JOBS[key] = job
            job.start()
    if not wait:
        return _PENDING
    job.join(90)
    with _AI_LOCK:
        hit = _AI_CACHE.get(key)
        return hit[1] if hit else _AI_ERRS.pop(key, _err(504, "The AI did not answer in time"))


def _ai_cached(key, ttl, build):
    hit = _AI_CACHE.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    out = build()
    if '"__error"' not in out:
        _AI_CACHE[key] = (time.time(), out)
    return out


def _explain_finding(finding_id, wait=False):
    return _ai_async(("explain", finding_id), 300, lambda: _explain_finding_sync(finding_id), wait=wait)


def _ai_json(system, evidence, fallback):
    """Ask the configured LLM for one JSON object; on no key or failure use the rule-based fallback."""
    cfg = _llm_config()
    note = ""
    if cfg:
        try:
            out = _parse_llm_json(_llm_chat(cfg, system, json.dumps(evidence, default=str)[:14000]))
            if isinstance(out, dict):
                out.update({"generated_by": "llm", "provider": cfg["provider"], "model": cfg["model"]})
                return out
        except Exception as e:
            note = "AI provider call failed (%s); rule-based answer shown." % type(e).__name__
    out = fallback()
    out.update({"generated_by": "rules", "provider": "none", "model": ""})
    if note or not cfg:
        out.setdefault("caveats", []).append(note or "Rule-based: no AI provider key is configured.")
    return out


def _entities(f):
    ents = f.get("entity_context") or {}
    keep = {}
    for k in ("hostnames", "src_ips", "dst_ips", "usernames", "domains", "processes"):
        v = ents.get(k)
        if v:
            keep[k] = v[:4] if isinstance(v, list) else v
    return keep


def _shift_brief(hours, refresh, wait=False):
    def build():
        t0 = time.time()
        data, err = _rest_json("/api/findings", {"limit": 200})
        if err:
            return err
        findings = data.get("findings", []) if isinstance(data, dict) else []
        rank = {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
        findings.sort(key=lambda f: str(f.get("timestamp") or ""), reverse=True)
        findings.sort(key=lambda f: rank.get(str(f.get("severity")), 5))
        counts = {}
        for f in findings:
            counts[str(f.get("severity"))] = counts.get(str(f.get("severity")), 0) + 1
        ny, _ = _rest_json("/api/approvals/needs-you")
        items = (ny or {}).get("items", []) if isinstance(ny, dict) else []
        tip = 0
        au, _ = _rest_json("/api/audit/entries", {"after": 0, "limit": 1})
        if isinstance(au, dict):
            tip = int(((au.get("tip") or {}).get("seq")) or 0)
        recent, _ = _rest_json("/api/audit/entries", {"after": max(0, tip - 20), "limit": 20})
        audit = [
            {"seq": e.get("seq"), "action": (e.get("payload") or {}).get("action"), "actor": (e.get("actor") or {}).get("label") or e.get("actor_text")}
            for e in ((recent or {}).get("entries", []) if isinstance(recent, dict) else [])
        ]
        top = [
            {
                "finding_id": f.get("finding_id"),
                "severity": f.get("severity"),
                "source": f.get("data_source"),
                "when": f.get("timestamp"),
                "title": f.get("title") or "",
                "description": str(f.get("description") or "")[:220],
                "anomaly": f.get("anomaly_score"),
                "entities": _entities(f),
                "mitre": sorted((f.get("mitre_predictions") or {}).items(), key=lambda kv: -float(kv[1] or 0))[:3]
                if isinstance(f.get("mitre_predictions"), dict) else f.get("mitre_predictions"),
            }
            for f in findings[:14]
        ]
        decisions = [
            {"action_id": i.get("source_id"), "title": i.get("title"), "reason": str(i.get("reason") or "")[:300], "kind": i.get("kind"), "waiting_since": i.get("created_at")}
            for i in items[:10]
        ]
        evidence = {"window_hours": hours, "finding_counts": counts, "total_findings": len(findings), "top_findings": top, "decisions_waiting": decisions, "recent_audit": audit}
        system = (
            "You are Nightshift, the overnight SOC analyst, writing the shift handover for the morning team. Use ONLY the evidence; "
            "never invent hosts, IPs, users or ids. Reply with ONE JSON object only, keys: headline (max 12 words, specific), "
            "summary (2-3 sentences), top_threats (array, max 4, of {finding_id, severity, title, why}), "
            "decisions_waiting (array of {action_id, title, recommendation: approve|reject|investigate, why}), "
            "next_steps (array, max 4, short imperative strings), confidence (0..1), caveats (array of short strings). "
            "You advise; humans decide. Never claim an action was taken."
        )

        def fallback():
            crit = counts.get("critical", 0)
            return {
                "headline": "%d critical, %d high findings; %d decision(s) wait on you" % (crit, counts.get("high", 0), len(decisions)),
                "summary": "%d findings in the queue. The highest-severity items are listed below; pending containment needs a human sign-off." % len(findings),
                "top_threats": [
                    {"finding_id": t["finding_id"], "severity": t["severity"], "title": t["title"] or t["description"][:90], "why": "Severity %s, anomaly %s" % (t["severity"], t["anomaly"])}
                    for t in top[:4]
                ],
                "decisions_waiting": [{"action_id": d["action_id"], "title": d["title"], "recommendation": "investigate", "why": d["reason"][:160]} for d in decisions[:4]],
                "next_steps": ["Review the decisions waiting on you", "Open the top critical finding"],
                "confidence": 0.5,
            }

        out = _ai_json(system, evidence, fallback)
        ids = {t["finding_id"] for t in top}
        acts = {d["action_id"] for d in decisions}
        out["top_threats"] = [t for t in (out.get("top_threats") or []) if isinstance(t, dict) and t.get("finding_id") in ids][:4]
        out["decisions_waiting"] = [d for d in (out.get("decisions_waiting") or []) if isinstance(d, dict) and d.get("action_id") in acts]
        out.update({"counts": counts, "total_findings": len(findings), "pending_decisions": len(decisions), "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "latency_ms": int((time.time() - t0) * 1000)})
        return json.dumps(out, default=str)

    return _ai_async(("brief", hours), 120, build, refresh=bool(refresh), wait=wait)


def _advise(action_id, wait=False):
    def build():
        t0 = time.time()
        data, err = _rest_json("/api/approvals", {"status": "pending", "limit": 200})
        if err:
            return err
        action = next((a for a in (data or {}).get("actions", []) if a.get("action_id") == action_id), None)
        if not action:
            return _err(404, "No pending action %s" % action_id)
        evidence_ids = [e for e in (action.get("evidence") or []) if isinstance(e, str)]
        finding = None
        for eid in evidence_ids:
            if eid.startswith("f-"):
                finding, _ = _rest_json("/api/findings/" + urllib.parse.quote(eid, safe=""))
                break
        intel = _local_enrich(action.get("target") or "") if action.get("target") else {}
        evidence = {
            "action": {k: action.get(k) for k in ("action_id", "action_type", "target", "reason", "description", "created_by", "created_at")},
            "finding": {
                "finding_id": (finding or {}).get("finding_id"),
                "severity": (finding or {}).get("severity"),
                "description": str((finding or {}).get("description") or "")[:400],
                "anomaly": (finding or {}).get("anomaly_score"),
                "entities": _entities(finding or {}),
            } if finding else None,
            "target_intel": intel,
        }
        system = (
            "You are Nightshift, giving a SOC analyst a second opinion on ONE pending containment action before they decide. "
            "Use ONLY the evidence. Reply with ONE JSON object only, keys: recommendation (approve|reject|investigate), "
            "confidence (0..1), rationale (2 sentences max), blast_radius (1 sentence: who/what is affected if approved), "
            "reversible (yes|no|partly), checks (array, max 3, of quick things to verify first). "
            "The human makes the decision; you only advise."
        )

        def fallback():
            bad = intel.get("verdict") == "malicious"
            crit = (finding or {}).get("severity") == "critical"
            rec = "approve" if bad or crit else "investigate"
            return {
                "recommendation": rec,
                "confidence": 0.6 if rec == "approve" else 0.4,
                "rationale": "Target is listed as malicious in threat intel." if bad else "Linked finding is critical." if crit else "Evidence is thin: verify before acting.",
                "blast_radius": "Traffic to/from %s, or the host itself for isolation." % (action.get("target") or "the target"),
                "reversible": "yes",
                "checks": ["Confirm the target is not a business-critical system"],
            }

        out = _ai_json(system, evidence, fallback)
        if out.get("recommendation") not in ("approve", "reject", "investigate"):
            out["recommendation"] = "investigate"
        out.update({"action_id": action_id, "latency_ms": int((time.time() - t0) * 1000)})
        return json.dumps(out, default=str)

    return _ai_async(("advise", action_id), 300, build, wait=wait)


def _soc_context(limit=12):
    """Compact live picture for the AI: severity counts, the top findings and what waits on a person."""
    data, _ = _rest_json("/api/findings", {"limit": 200})
    findings = data.get("findings", []) if isinstance(data, dict) else []
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    findings.sort(key=lambda f: str(f.get("timestamp") or ""), reverse=True)
    findings.sort(key=lambda f: rank.get(str(f.get("severity")), 5))
    counts = {}
    for f in findings:
        counts[str(f.get("severity"))] = counts.get(str(f.get("severity")), 0) + 1
    ny, _ = _rest_json("/api/approvals/needs-you")
    items = ny.get("items", []) if isinstance(ny, dict) else []
    return {
        "finding_counts": counts,
        "total_findings": len(findings),
        "top_findings": [
            {
                "finding_id": f.get("finding_id"),
                "severity": f.get("severity"),
                "source": f.get("data_source"),
                "when": f.get("timestamp"),
                "title": f.get("title") or "",
                "description": str(f.get("description") or "")[:220],
                "entities": _entities(f),
            }
            for f in findings[:limit]
        ],
        "decisions_waiting": [
            {"action_id": i.get("source_id"), "title": i.get("title"), "reason": str(i.get("reason") or "")[:300]}
            for i in items[:10]
        ],
    }


def _chat_answer(messages, page_context="", page_snapshot="", case_id=""):
    """Answer an analyst's question in the console chat, grounded in live Nightshift data. Returns markdown text."""
    msgs = [m for m in (messages or []) if isinstance(m, dict) and m.get("content")]
    if not msgs:
        return "Ask me about tonight's alerts, a finding, or what is waiting for your sign-off."
    ctx = _soc_context()
    if case_id:
        case, _ = _rest_json("/api/cases/" + urllib.parse.quote(case_id, safe=""))
        if isinstance(case, dict):
            ctx["open_case"] = {k: case.get(k) for k in ("case_id", "title", "state", "priority", "summary", "description") if case.get(k)}
    cfg = _llm_config()
    if not cfg:
        crit = ctx["finding_counts"].get("critical", 0)
        return (
            "Nightshift's AI provider is not configured, so here is the live picture instead: "
            "%d findings (%d critical), %d decision(s) waiting for your sign-off." % (ctx["total_findings"], crit, len(ctx["decisions_waiting"]))
        )
    convo = "\n".join(("Analyst" if m.get("role") == "user" else "Nightshift") + ": " + str(m.get("content"))[:2000] for m in msgs[-8:])
    system = (
        "You are Nightshift, an AI security analyst working alongside a human SOC analyst. Answer the analyst's latest "
        "question using ONLY the live context below (findings, pending decisions, the page they are viewing). Be concise "
        "and specific: short paragraphs or bullet points in Markdown, cite finding ids, hosts and IPs exactly as given, and "
        "never invent any. You can investigate, explain and recommend, but you cannot approve or carry out actions: "
        "containment needs a person to approve it on the Home page. If the context does not contain the answer, say so."
    )
    user = (
        "LIVE CONTEXT (JSON):\n" + json.dumps(ctx, default=str)[:9000]
        + ("\n\nPAGE THE ANALYST IS VIEWING (%s):\n%s" % (page_context or "console", str(page_snapshot)[:4000]) if page_snapshot else "")
        + "\n\nCONVERSATION:\n" + convo
    )
    try:
        return _llm_chat(cfg, system, user, json_mode=False).strip()
    except Exception as e:
        return "The AI provider did not answer (%s). Try again in a moment." % type(e).__name__


def _approve_simulated(action_id, approver):
    """Human approval when no vendor integration can carry the action: the approval is recorded
    (with its hash-chained audit entry) and the remediation is simulated rather than sent to a vendor."""
    try:
        _ensure_repo_on_path()
        _ensure_db()
        import dataclasses

        from core.response.approval_service import ApprovalService

        who = (approver or "").strip() or "analyst"
        action = ApprovalService().approve_action(
            action_id, approved_by=who, approved_by_principal_id="user:" + who
        )
        if action is None:
            return _err(404, "No such action: %s" % action_id)
        payload = dataclasses.asdict(action)
        payload["execution_result"] = payload.get("execution_result") or {
            "state": "simulated",
            "detail": "No firewall/EDR integration is connected, so the containment was simulated.",
        }
        return json.dumps({"action": payload, "resume_result": None, "simulated": True}, default=str)
    except Exception as e:
        return _err(409, "approve failed: %s: %s" % (type(e).__name__, e))


# ----- intel -----------------------------------------------------------------

_BAD_IPS = {
    "185.220.101.7": ("Tor exit node scanning SSH", 85),
    "45.155.205.233": ("Known botnet C2 (synthetic)", 95),
    "194.26.29.102": ("Credential stuffing source (synthetic)", 80),
    "91.240.118.172": ("Malware distribution host (synthetic)", 90),
}
_BAD_DOMAINS = {
    "evil-login.example": ("Phishing kit landing domain (synthetic)", 92),
    "update-flash-player.example": ("Malware dropper domain (synthetic)", 88),
    "c2.badcorp.example": ("Command-and-control domain (synthetic)", 96),
    "free-crypto-giveaway.example": ("Scam / phishing domain (synthetic)", 70),
}
_BAD_HASHES = {
    "44d88612fea8a8f36de82e1278abb02f": ("EICAR test file", 100),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855": ("Empty-file hash, benign marker", 5),
    "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f": ("EICAR test file (SHA-256)", 100),
    "9de5069c5afe602b2ea0a04b66beb2c0": ("Ransomware loader (synthetic)", 97),
}
_RE_IP = re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b")
_RE_HASH = re.compile(r"\b(?:[a-fA-F0-9]{64}|[a-fA-F0-9]{40}|[a-fA-F0-9]{32})\b")
_RE_DOMAIN = re.compile(r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b", re.I)
_RE_URL = re.compile(r"^https?://", re.I)
_FILE_EXT = {"exe", "dll", "txt", "log", "json", "py", "js", "sys", "bat", "ps1", "zip", "tmp", "dat", "cfg", "ini"}
_SUSPICIOUS_TLDS = {"zip", "mov", "xyz", "top", "tk", "ml", "ga", "cf", "gq", "ru", "cn"}


def _classify(indicator):
    s = indicator.strip()
    if _RE_URL.match(s):
        return "url"
    if _RE_IP.fullmatch(s):
        return "ip"
    if _RE_HASH.fullmatch(s):
        return "hash"
    if _RE_DOMAIN.fullmatch(s):
        return "domain"
    return "unknown"


_INTEL_DATA = None


def _intel_dataset():
    """Indicator -> record, from the shared Nightshift intel datasets (services/intel/data)."""
    global _INTEL_DATA
    if _INTEL_DATA is not None:
        return _INTEL_DATA
    data = {}
    base = os.path.join(_repo_root(), "services", "intel", "data")
    for name in ("bad_ips.json", "bad_domains.json", "bad_hashes.json"):
        try:
            with open(os.path.join(base, name), encoding="utf-8") as fh:
                for rec in json.load(fh):
                    if isinstance(rec, dict) and rec.get("value"):
                        data[str(rec["value"]).lower()] = rec
        except Exception:
            continue
    _INTEL_DATA = data
    return data


def _local_enrich(indicator):
    ind = (indicator or "").strip()
    kind = _classify(ind)
    key = ind.lower()
    host = key
    if kind == "url":
        host = urllib.parse.urlparse(ind).hostname or key
    rec = _intel_dataset().get(host) or _intel_dataset().get(key)
    if rec:
        score = int(rec.get("score") or 0)
        rep = rec.get("reputation") or ("malicious" if score >= 80 else "suspicious")
        return {
            "indicator": ind,
            "type": kind,
            "reputation_score": score,
            "verdict": rep,
            "known_bad": rep == "malicious",
            "reasons": ["Seen in campaign %s" % c for c in rec.get("campaigns", [])] or ["Listed in Nightshift intel"],
            "tags": rec.get("tags", []),
            "campaigns": rec.get("campaigns", []),
            "mitre": rec.get("mitre", []),
            "first_seen": rec.get("first_seen", ""),
            "source": "nightshift-intel",
        }
    score = 10
    reasons = []
    if kind == "ip":
        hit = _BAD_IPS.get(ind)
        if hit:
            score, reasons = hit[1], [hit[0]]
        elif ind.startswith(("10.", "192.168.", "127.")) or re.match(r"^172\.(1[6-9]|2\d|3[01])\.", ind):
            score, reasons = 5, ["Private/internal address"]
        else:
            reasons = ["No threat-intel hit"]
    elif kind == "domain" or kind == "url":
        hit = _BAD_DOMAINS.get(host)
        if hit:
            score, reasons = hit[1], [hit[0]]
        else:
            tld = host.rsplit(".", 1)[-1]
            if tld in _SUSPICIOUS_TLDS:
                score, reasons = 45, ["Suspicious TLD ." + tld]
            else:
                reasons = ["No threat-intel hit"]
        if kind == "url" and not hit and ind.lower().startswith("http://"):
            score += 10
            reasons.append("Cleartext HTTP")
    elif kind == "hash":
        hit = _BAD_HASHES.get(key)
        if hit:
            score, reasons = hit[1], [hit[0]]
        else:
            reasons = ["Hash not seen in local dataset"]
    else:
        reasons = ["Unrecognised indicator format"]
    verdict = "malicious" if score >= 80 else "suspicious" if score >= 40 else "benign"
    return {
        "indicator": ind,
        "type": kind,
        "reputation_score": score,
        "verdict": verdict,
        "known_bad": score >= 80,
        "reasons": reasons,
        "source": "nightshift-intel",
    }


def _intel_client():
    """Return the Graftcode IntelService class, or None if unavailable."""
    if "client" in _INTEL_CACHE:
        return _INTEL_CACHE["client"]
    client = None
    try:
        import importlib

        modname = os.environ.get("INTEL_GRAFT_MODULE", "graft_npm_nightshift_intel")
        host = os.environ.get("INTEL_GRAFT_HOST", "ws://127.0.0.1:8094/ws")
        mod = importlib.import_module(modname)
        cfg = getattr(mod, "GraftConfig", None)
        if cfg is None:
            try:
                cfgmod = importlib.import_module(modname + ".graft_config")
                cfg = getattr(cfgmod, "GraftConfig", None)
            except Exception:
                cfg = None
        if cfg is not None:
            try:
                cfg.host = host
            except Exception:
                try:
                    setattr(cfg, "host", host)
                except Exception:
                    pass
        client = getattr(mod, "IntelService", None)
    except Exception:
        client = None
    _INTEL_CACHE["client"] = client
    return client


def _graft_intel_call(method_names, *args):
    """Call IntelService.<name>(*args) over Graftcode. Returns parsed JSON or None."""
    client = _intel_client()
    if client is None:
        return None
    for name in method_names:
        fn = getattr(client, name, None)
        if fn is None:
            continue
        try:
            res = fn(*args)
            if not isinstance(res, str):
                res = str(res) if res is not None else ""
            return json.loads(res)
        except Exception:
            return None
    return None


def _num(d, keys):
    for k in keys:
        v = d.get(k)
        if isinstance(v, bool):
            continue
        if isinstance(v, (int, float)):
            return float(v)
    return None


def _enrich(indicator):
    """Enrich via the Node Graft; fall back to the local dataset. Returns a dict."""
    got = _graft_intel_call(("enrich_indicator", "enrichIndicator"), indicator)
    if isinstance(got, dict) and not got.get("__error") and not got.get("error"):
        score = _num(got, ("reputation_score", "reputationScore", "score", "risk_score", "riskScore", "reputation"))
        if score is None:
            score = 85.0 if (got.get("known_bad") or got.get("knownBad") or got.get("malicious")) else 10.0
        if score <= 1.0 and score > 0 and isinstance(got.get("reputation"), float):
            score = score * 100.0
        got.setdefault("indicator", indicator)
        got["reputation_score"] = int(score)
        got["source"] = "graftcode-node"
        return got
    return _local_enrich(indicator)


def _enrich_indicator(indicator):
    ind = (indicator or "").strip()
    if not ind:
        return _err(422, "indicator is required")
    return json.dumps(_enrich(ind), default=str)


_SEV_BASE = {"critical": 85, "high": 65, "medium": 40, "low": 20, "info": 8, "informational": 8}


_KNOWN_TLDS = set('com net org io ru cn xyz top info biz example test invalid local co uk de app dev ai me us online site club tk ml ga cf gq pw cc su in jp fr nl br au ca eu tv ws to ly gg sh is it es pl kr vn ir tr ua kz id my th ph sg mobi pro name live link shop store tech cloud email zip mov lol fun icu buzz work'.split())


def _find_indicators(finding):
    text = json.dumps(
        {
            "entity_context": finding.get("entity_context"),
            "evidence": finding.get("evidence"),
            "source_evidence": finding.get("source_evidence"),
            "description": finding.get("description"),
        },
        default=str,
    )
    seen = []
    for rx in (_RE_IP, _RE_HASH):
        for m in rx.findall(text):
            if m not in seen:
                seen.append(m)
    # Dotted usernames (r.mehta) look like domains: skip known user names, and only accept a real
    # top-level domain or an indicator the intel dataset already lists.
    ents = finding.get("entity_context") or {}
    users = set()
    for k in ("usernames", "users", "user", "username", "accounts"):
        v = ents.get(k) if isinstance(ents, dict) else None
        for u in (v if isinstance(v, list) else [v] if v else []):
            users.add(str(u).lower())
    for m in _RE_DOMAIN.findall(text):
        low = m.lower()
        tld = low.rsplit(".", 1)[-1]
        if tld in _FILE_EXT or _RE_IP.fullmatch(m) or m in seen or low in users:
            continue
        if tld not in _KNOWN_TLDS and low not in _intel_dataset():
            continue
        seen.append(m)
    return seen


def _assess_finding(finding_id):
    fid = (finding_id or "").strip()
    if not fid:
        return _err(422, "finding_id is required")
    finding, err = _rest_json("/api/findings/" + urllib.parse.quote(fid, safe=""))
    if err:
        return err
    if not isinstance(finding, dict):
        return _err(502, "Unexpected finding payload")
    sev = str(finding.get("severity") or "").lower()
    base = _SEV_BASE.get(sev, 30)
    anomaly = finding.get("anomaly_score")
    try:
        anomaly = float(anomaly)
    except Exception:
        anomaly = None
    reasons = ["Severity %s sets base risk %d" % (sev or "unknown", base)]
    risk = float(base)
    if anomaly is not None:
        norm = anomaly if anomaly > 1.0 else anomaly * 100.0
        norm = max(0.0, min(100.0, norm))
        risk = base * 0.6 + norm * 0.4
        reasons.append("Anomaly score %.2f blended in (40%% weight)" % anomaly)
    indicators = []
    sources = set()
    worst = 0
    for ind in _find_indicators(finding)[:5]:
        e = _enrich(ind)
        sources.add(e.get("source", "nightshift-intel"))
        sc = int(e.get("reputation_score", 0) or 0)
        worst = max(worst, sc)
        indicators.append(
            {
                "indicator": ind,
                "type": e.get("type") or _classify(ind),
                "reputation_score": sc,
                "verdict": e.get("verdict") or ("malicious" if sc >= 80 else "suspicious" if sc >= 40 else "benign"),
                "reasons": e.get("reasons") if isinstance(e.get("reasons"), list) else [],
            }
        )
        if sc >= 40:
            reasons.append("Indicator %s: %s (reputation %d)" % (ind, "; ".join(indicators[-1]["reasons"][:1]) or "flagged", sc))
    if worst >= 80:
        risk = max(risk, 70) + 15
    elif worst >= 40:
        risk += 8
    risk = int(max(0, min(100, round(risk))))
    techniques = []
    mp = finding.get("mitre_predictions")
    if isinstance(mp, dict):
        techniques = [str(k) for k in list(mp.keys())[:3]]
    elif isinstance(mp, list):
        for item in mp[:3]:
            if isinstance(item, dict):
                techniques.append(str(item.get("technique_id") or item.get("id") or item.get("technique") or item))
            else:
                techniques.append(str(item))
    if techniques:
        reasons.append("MITRE: " + ", ".join(techniques))
    if not sources:
        # no indicators extracted: still report which path would serve intel
        sources.add("graftcode-node" if _intel_client() is not None else "nightshift-intel")
    source = "graftcode-node" if sources == {"graftcode-node"} else "nightshift-intel"
    return json.dumps(
        {
            "finding_id": fid,
            "risk_score": risk,
            "reasons": reasons,
            "techniques": techniques,
            "indicators": indicators,
            "source": source,
        },
        default=str,
    )


def _probe(url, timeout):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return "up" if 200 <= r.status < 500 else "down"
    except urllib.error.HTTPError as e:
        return "up" if e.code < 500 else "down"
    except Exception:
        return "down"


def _probe_tcp(host, port, timeout):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return "up"
    except Exception:
        return "down"


_HEARTBEATS = {}


def _watcher_status():
    beat = _HEARTBEATS.get("watcher")
    if not beat:
        return "down"
    return "up" if time.time() - beat["at"] < 120 else "down"


def _topology():
    t = 1.0
    nodes = [
        ("Nightshift Web Console", "TypeScript (React)", "Web console", "HTTP", "http://127.0.0.1:6988", _probe_tcp("127.0.0.1", 6988, t)),
        ("graft_ops (gg #1)", "Python", "UI surface (read + approve)", "Graftcode WebSocket", "ws://127.0.0.1:8090/ws", _probe("http://127.0.0.1:8090/status", t)),
        ("graft_ai (gg #2)", "Python", "AI surface (read + propose only)", "Graftcode WebSocket/MCP", "http://127.0.0.1:8092/mcp", _probe("http://127.0.0.1:8092/status", t)),
        ("Nightshift Watcher", "Node.js", "Autonomous triage (proposes only)", "Graftcode WebSocket (Node -> Python)", "node services/watcher", _watcher_status()),
        ("Nightshift core API", "Python (FastAPI)", "System of record (REST)", "REST", _base(), _probe(_base() + "/api/health", t)),
    ]
    return json.dumps(
        [
            {"name": n, "language": lang, "role": role, "transport": tr, "endpoint": ep, "status": st}
            for (n, lang, role, tr, ep, st) in nodes
        ]
    )


# ---------------------------------------------------------------------------
# public surface
# ---------------------------------------------------------------------------


class Findings:
    @staticmethod
    def list_findings(severity: str, data_source: str, search: str, limit: int, offset: int) -> str:
        """List security findings (alerts). Empty strings / 0 mean no filter. Returns JSON {findings, total, offset, limit, has_more}."""
        return _rest("GET", "/api/findings", {"severity": severity, "data_source": data_source, "search": search, "limit": limit, "offset": offset})

    @staticmethod
    def get_finding(finding_id: str) -> str:
        """Get one finding by id, with entity context, evidence and MITRE predictions. Returns JSON."""
        return _rest("GET", "/api/findings/" + urllib.parse.quote(finding_id or "", safe=""))

    @staticmethod
    def stats() -> str:
        """Summary statistics for findings (counts by severity and source). Returns JSON."""
        return _rest("GET", "/api/findings/stats/summary")

    @staticmethod
    def list_findings_view(severity: str, data_source: str, search: str, exclusions: str, limit: int, offset: int) -> str:
        """List findings as the console shows them. exclusions is 'hide', 'include' or 'only' ('' = server default). Returns JSON {findings, total, ...}."""
        return _rest(
            "GET",
            "/api/findings",
            {"severity": severity, "data_source": data_source, "search": search, "exclusions": exclusions, "limit": limit, "offset": offset},
        )

    @staticmethod
    def stats_view(exclusions: str) -> str:
        """Findings summary as the console shows it. exclusions is 'hide', 'include' or 'only' ('' = server default). Returns JSON."""
        return _rest("GET", "/api/findings/stats/summary", {"exclusions": exclusions})


class Cases:
    @staticmethod
    def list_cases(status: str, priority: str, limit: int, offset: int) -> str:
        """List investigation cases. status maps to the case state filter. Empty / 0 means no filter. Returns JSON."""
        return _rest("GET", "/api/cases", {"state": status, "priority": priority, "limit": limit, "offset": offset})

    @staticmethod
    def get_case(case_id: str) -> str:
        """Get one case with its details. Returns JSON."""
        return _rest("GET", "/api/cases/" + urllib.parse.quote(case_id or "", safe=""))

    @staticmethod
    def stats() -> str:
        """Summary statistics for cases. Returns JSON."""
        return _rest("GET", "/api/cases/stats/summary")


class Approvals:
    @staticmethod
    def list_approvals(status: str, case_id: str, limit: int) -> str:
        """List approval actions, newest first. status: pending|approved|rejected|executed|failed. Returns JSON {count, actions}."""
        return _rest("GET", "/api/approvals", {"status": status, "case_id": case_id, "limit": limit})

    @staticmethod
    def needs_you(case_id: str) -> str:
        """Pending approvals and checkpoints that need a human, oldest first. Optional case_id filter. Returns JSON {count, items}."""
        return _rest("GET", "/api/approvals/needs-you", {"case_id": case_id})

    @staticmethod
    def propose_containment(action_type: str, target: str, reason: str, case_id: str, finding_id: str, agent_key: str) -> str:
        """Propose a containment action. Creates a PENDING approval only; a human must approve it. action_type: isolate_host, block_ip, block_domain, disable_user, revoke_session, quarantine_file."""
        return _propose_containment(action_type, target, reason, case_id, finding_id, agent_key)

    @staticmethod
    def approve(action_id: str, approver: str, candidate: str) -> str:
        """Approve a pending action (human sign-off). candidate is only needed for isolation / account disable. Returns JSON."""
        body = {}
        if approver:
            body["approved_by"] = approver
        if candidate:
            body["candidate"] = candidate
        out = _rest("POST", "/api/approvals/%s/approve" % urllib.parse.quote(action_id or "", safe=""), None, body)
        if '"__error"' in out and "No connected integration" in out:
            # No firewall/EDR connected in this install: record the human sign-off and simulate execution.
            return _approve_simulated(action_id, approver)
        return out

    @staticmethod
    def reject(action_id: str, reason: str, rejected_by: str) -> str:
        """Reject a pending action with a reason. Returns JSON."""
        body = {"reason": reason or ""}
        if rejected_by:
            body["rejected_by"] = rejected_by
        return _rest("POST", "/api/approvals/%s/reject" % urllib.parse.quote(action_id or "", safe=""), None, body)

    @staticmethod
    def advise(action_id: str) -> str:
        """AI second opinion on one pending action: recommendation (approve|reject|investigate), rationale, blast radius, reversibility, checks. Advice only; a human decides. Returns JSON."""
        return _advise(action_id)


class Audit:
    @staticmethod
    def entries(after_seq: int, limit: int) -> str:
        """Tamper-evident audit trail entries, oldest first, after a sequence number (0 = from start). Returns JSON {entries, tip}."""
        return _rest("GET", "/api/audit/entries", {"after": after_seq, "limit": limit})

    @staticmethod
    def verify() -> str:
        """Verify the audit trail hash chain. Returns JSON with first_bad (null when intact)."""
        return _rest("GET", "/api/audit/verify")


class Overview:
    @staticmethod
    def summary(range: str) -> str:
        """Dashboard overview payload for a time range (e.g. 24h, 7d; empty = default). Returns JSON."""
        return _rest("GET", "/api/overview", {"range": range})

    @staticmethod
    def shift_brief(hours: int, refresh: int) -> str:
        """AI shift handover: headline, summary, top threats, decisions waiting (with a recommendation each) and next steps, written from live findings, approvals and the audit trail. Cached 2 minutes; refresh=1 forces a new one. Returns JSON."""
        return _shift_brief(int(hours or 12), int(refresh or 0))


class Intel:
    @staticmethod
    def enrich_indicator(indicator: str) -> str:
        """Enrich an IP, domain, URL or file hash with threat-intel reputation. Returns JSON with source graftcode-node or local-fallback."""
        return _enrich_indicator(indicator)

    @staticmethod
    def assess_finding(finding_id: str) -> str:
        """Risk-assess a finding: extracts indicators, scores them, returns {finding_id, risk_score, reasons, techniques, indicators, source}."""
        return _assess_finding(finding_id)

    @staticmethod
    def explain_finding(finding_id: str) -> str:
        """AI explanation of a finding (OpenRouter, Gemini or SenseNova; rule-based without a key): summary, attack story, risk and proposed containment. Returns JSON."""
        return _explain_finding(finding_id)


class Mesh:
    @staticmethod
    def topology() -> str:
        """Live topology of the Nightshift Graftcode mesh: JSON list of {name, language, role, transport, endpoint, status}."""
        return _topology()

    @staticmethod
    def ai_status() -> str:
        """Which AI provider and model power Nightshift's AI features (never the key). Returns JSON {configured, provider, model, features}."""
        cfg = _llm_config()
        return json.dumps({
            "configured": bool(cfg),
            "provider": cfg["provider"] if cfg else "none",
            "model": cfg["model"] if cfg else "",
            "endpoint_host": urllib.parse.urlparse(cfg["base"]).hostname if cfg else "",
            "features": [
                {"name": "AI shift handover", "method": "Overview.shift_brief", "where": "Home"},
                {"name": "AI analyst", "method": "Intel.explain_finding", "where": "Mesh, Watcher, Claude"},
                {"name": "AI second opinion", "method": "Approvals.advise", "where": "Gold approval cards, Claude"},
            ],
            "fallback": "rule-based answers when no key is configured or the provider fails",
        })

    @staticmethod
    def heartbeat(service: str, summary: str) -> str:
        """A mesh service (e.g. the Node watcher) reports it is alive with a one-line summary. Returns JSON {ok, at}."""
        now = time.time()
        _HEARTBEATS[(service or "unknown").strip()] = {"at": now, "summary": (summary or "")[:500]}
        return json.dumps({"ok": True, "at": now})

    @staticmethod
    def activity() -> str:
        """Last heartbeat summaries from mesh services. Returns JSON list of {service, seconds_ago, summary}."""
        now = time.time()
        return json.dumps(
            [{"service": k, "seconds_ago": round(now - v["at"], 1), "summary": v["summary"]} for k, v in _HEARTBEATS.items()]
        )
