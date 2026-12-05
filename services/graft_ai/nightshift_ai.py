"""Nightshift Graftcode receiver: AI surface (module 2, gg #2, MCP).

A deliberately small, SAFE tool set for AI agents: read findings, cases and
pending approvals, enrich indicators, assess risk, and PROPOSE containment.
There is intentionally no approve / reject here: only a human can approve, in
the Nightshift UI. Self-contained: it does not import nightshift_ops.

All public methods are static, take str / int only, and return a JSON string.
Errors come back as {"__error": true, "status": N, "detail": "..."}.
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


_OPS_MOD = None


def _shared_ops(fn, *args, **kw):
    """Call a helper of the ops service module (same code the console's Graft uses) in this process."""
    global _OPS_MOD
    try:
        if _OPS_MOD is None:
            import importlib.util

            path = os.path.join(_repo_root(), "services", "graft_ops", "nightshift_ops.py")
            spec = importlib.util.spec_from_file_location("_nightshift_ops_shared", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            _OPS_MOD = mod
        return getattr(_OPS_MOD, fn)(*args, **kw)
    except Exception as e:
        return json.dumps({"__error": True, "status": 500, "detail": "%s failed: %s" % (fn, e)})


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
        sc = int(rec.get("score") or 0)
        rep = rec.get("reputation") or ("malicious" if sc >= 80 else "suspicious")
        return {
            "indicator": ind,
            "type": kind,
            "reputation_score": sc,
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


def _topology():
    t = 1.0
    nodes = [
        ("Nightshift Web Console", "TypeScript (React)", "Web console", "HTTP", "http://127.0.0.1:6988", _probe_tcp("127.0.0.1", 6988, t)),
        ("graft_ops (gg #1)", "Python", "UI surface (read + approve)", "Graftcode WebSocket", "ws://127.0.0.1:8090/ws", _probe("http://127.0.0.1:8090/status", t)),
        ("graft_ai (gg #2)", "Python", "AI surface (read + propose only)", "Graftcode WebSocket/MCP", "http://127.0.0.1:8092/mcp", _probe("http://127.0.0.1:8092/status", t)),
        ("intel (gg #3)", "Node.js", "Threat intel", "Graftcode WebSocket", "ws://127.0.0.1:8094/ws", _probe("http://127.0.0.1:8094/status", t)),
        ("Nightshift core API", "Python (FastAPI)", "System of record (REST)", "REST", _base(), _probe(_base() + "/api/health", t)),
    ]
    return json.dumps(
        [
            {"name": n, "language": lang, "role": role, "transport": tr, "endpoint": ep, "status": st}
            for (n, lang, role, tr, ep, st) in nodes
        ]
    )


# ---------------------------------------------------------------------------
# public surface (MCP tools)
# ---------------------------------------------------------------------------


class Investigator:
    @staticmethod
    def list_open_findings(severity: str, limit: int) -> str:
        """List recent security findings (alerts) from Nightshift, newest first.

        Use this first to see what is happening. severity filters by level
        (critical, high, medium, low); pass an empty string for all severities.
        limit is the maximum number of findings to return (use 10 to 25).
        Returns JSON with findings, total and has_more.
        """
        return _rest("GET", "/api/findings", {"severity": severity, "limit": limit})

    @staticmethod
    def get_finding_detail(finding_id: str) -> str:
        """Get the full detail of one finding by its id.

        Use this after list_open_findings to read entity context (hosts, users,
        IPs), evidence, anomaly score and predicted MITRE ATT&CK techniques.
        Returns JSON, or an error object if the id is unknown.
        """
        return _rest("GET", "/api/findings/" + urllib.parse.quote(finding_id or "", safe=""))

    @staticmethod
    def get_case_detail(case_id: str) -> str:
        """Get the full detail of one investigation case by its id.

        Use this to see a case's status, priority, linked alerts and history
        before deciding whether containment is needed. Returns JSON.
        """
        return _rest("GET", "/api/cases/" + urllib.parse.quote(case_id or "", safe=""))

    @staticmethod
    def list_pending_approvals(limit: int) -> str:
        """List containment actions currently waiting for a human decision.

        Use this to avoid proposing something that is already queued, and to
        report what still needs sign-off. Returns JSON with count and items.
        limit caps how many items come back (0 for the default).
        """
        return _rest("GET", "/api/approvals", {"status": "pending", "limit": limit})

    @staticmethod
    def enrich_indicator(indicator: str) -> str:
        """Look up threat-intelligence reputation for one indicator.

        Accepts an IPv4 address, a domain, a URL or a file hash (MD5, SHA-1,
        SHA-256). Returns JSON with type, reputation_score (0-100, higher is
        worse), verdict (benign, suspicious, malicious), reasons and source.
        """
        return _enrich_indicator(indicator)

    @staticmethod
    def assess_finding(finding_id: str) -> str:
        """Compute a risk assessment for a finding.

        Fetches the finding, extracts its IPs, domains and hashes, enriches
        each one, and combines severity, anomaly score and indicator
        reputation into a risk_score from 0 to 100. Returns JSON with
        risk_score, reasons, MITRE techniques and the scored indicators.
        Use this to prioritise findings or justify a containment proposal.
        """
        return _assess_finding(finding_id)

    @staticmethod
    def explain_finding(finding_id: str) -> str:
        """Explain a finding in plain English for an analyst: summary, attack story, risk, and recommended
        containment actions (proposals only). Uses the configured AI provider (OpenRouter, Gemini or SenseNova),
        or a rule-based explanation when none is configured. Use after list_open_findings to brief a human."""
        return _shared_ops("_explain_finding", finding_id, wait=True)

    @staticmethod
    def shift_brief(hours: int) -> str:
        """The AI shift handover for the morning team: headline, summary, top threats, decisions waiting on a
        human (each with an approve/reject/investigate recommendation) and next steps, written from live findings,
        pending approvals and the audit trail. Start here when asked 'what happened overnight?'."""
        return _shared_ops("_shift_brief", int(hours or 12), 0, wait=True)

    @staticmethod
    def advise_on_approval(action_id: str) -> str:
        """Second opinion on ONE pending containment action (ids come from list_pending_approvals):
        recommendation approve|reject|investigate, rationale, blast radius, reversibility and checks.
        Advice only: approving is a human decision made in the Nightshift console, not available to AI."""
        return _shared_ops("_advise", action_id, wait=True)

    @staticmethod
    def propose_containment(action_type: str, target: str, reason: str, finding_id: str, case_id: str) -> str:
        """Propose a containment action for a human to approve.

        This ONLY creates a PENDING approval request; nothing is executed and
        you cannot approve it. A human analyst must approve it in the
        Nightshift UI. action_type is one of: isolate_host, block_ip,
        block_domain, disable_user, revoke_session, quarantine_file. target is
        the host name, IP, domain, user or file hash/path. reason must explain
        the evidence. finding_id and case_id link the request (empty if none).
        Returns JSON of the pending action, or an error object.
        """
        return _propose_containment(action_type, target, reason, case_id, finding_id, "nightshift-ai")
