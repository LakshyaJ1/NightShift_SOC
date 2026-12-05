"""Smoke-test the Nightshift facade modules directly (no Graftcode needed).

Usage: python scripts/nightshift/smoke_facade.py   (backend must be up for real data)
Env: VIGIL_API_BASE (default http://127.0.0.1:6987)
"""
import importlib.util
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, rel))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def show(label, text, n=400):
    text = text if isinstance(text, str) else repr(text)
    print("== %s\n%s%s\n" % (label, text[:n], " ...[truncated %d chars]" % (len(text) - n) if len(text) > n else ""))


def main():
    ops = load("nightshift_ops", "services/graft_ops/nightshift_ops.py")
    ai = load("nightshift_ai", "services/graft_ai/nightshift_ai.py")
    show("Findings.list_findings('','','',5,0)", ops.Findings.list_findings("", "", "", 5, 0))
    show("Cases.stats()", ops.Cases.stats())
    show("Approvals.needs_you('')", ops.Approvals.needs_you(""))
    show("Mesh.topology()", ops.Mesh.topology(), 1500)
    show("Intel.enrich_indicator('185.220.101.7')", ops.Intel.enrich_indicator("185.220.101.7"))
    show("Investigator.list_pending_approvals(5)", ai.Investigator.list_pending_approvals(5))
    return 0


if __name__ == "__main__":
    sys.exit(main())
