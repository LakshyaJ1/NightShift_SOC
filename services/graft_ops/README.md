# nightshift-ops (gg #1, UI surface)

Python Graftcode receiver `nightshift_ops.py`. Classes: Findings, Cases, Approvals, Audit, Overview, Intel, Mesh.
Every method is static and returns a JSON string; errors return `{"__error":true,"status":N,"detail":"..."}`.

Env: `VIGIL_API_BASE` (default http://127.0.0.1:6987), `NIGHTSHIFT_REPO_ROOT`, `INTEL_GRAFT_MODULE`, `INTEL_GRAFT_HOST`.
`Approvals.propose_containment` writes a pending approval directly via `ApprovalService` (needs the Vigil DB env in the gg process).
Check the public surface: `python scripts/nightshift/check_surface.py`.
