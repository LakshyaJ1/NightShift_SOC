# nightshift-ai (gg #2, AI surface, MCP)

Python Graftcode receiver `nightshift_ai.py`, class `Investigator` (7 static tools): list_open_findings, get_finding_detail,
get_case_detail, list_pending_approvals, enrich_indicator, assess_finding, propose_containment.
No approve/reject by design: proposals stay pending until a human approves in the Nightshift UI.
Same env vars as nightshift-ops. Check the surface: `python scripts/nightshift/check_surface.py`.
