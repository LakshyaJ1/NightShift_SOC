"""Statically check the public Graftcode surface of the Nightshift modules.

Fails (exit 1) if any public function in a public class (or public top-level
function) lacks annotations, has a default value, or uses an annotation other
than plain str / int / float / bool / list[str]-style. One bad signature makes
the whole Graftcode package fail to generate (HTTP 422).
"""
import ast
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FILES = [
    "services/graft_ops/nightshift_ops.py",
    "services/graft_ai/nightshift_ai.py",
]
ALLOWED = {"str", "int", "float", "bool"}
BANNED_WORDS = ("dict", "tuple", "optional", "union", "any", "set", "none", "object")


def ann_problem(node):
    """Return a problem string for an annotation node, or None if acceptable."""
    if node is None:
        return "missing annotation"
    text = ast.unparse(node)
    low = text.lower()
    if text in ALLOWED:
        return None
    # allow list[str] / List[str] of primitives only
    if isinstance(node, ast.Subscript) and ast.unparse(node.value).lower() == "list":
        inner = ast.unparse(node.slice)
        if inner in ALLOWED:
            return None
    for w in BANNED_WORDS:
        if w in low:
            return "banned type '%s'" % text
    return "unsupported type '%s'" % text


def check_func(fn, where, problems, require_static=True):
    a = fn.args
    if a.defaults or any(d is not None for d in a.kw_defaults):
        problems.append("%s: has default parameter value(s)" % where)
    if a.vararg or a.kwarg or a.kwonlyargs:
        problems.append("%s: *args/**kwargs/keyword-only not allowed" % where)
    for arg in a.posonlyargs + a.args:
        p = ann_problem(arg.annotation)
        if p:
            problems.append("%s: param '%s': %s" % (where, arg.arg, p))
    p = ann_problem(fn.returns)
    if p:
        problems.append("%s: return: %s" % (where, p))
    elif ast.unparse(fn.returns) != "str":
        problems.append("%s: return must be str (JSON)" % where)
    if require_static and not any(ast.unparse(d) == "staticmethod" for d in fn.decorator_list):
        problems.append("%s: not a @staticmethod" % where)


def check_file(rel):
    path = os.path.join(ROOT, rel)
    tree = ast.parse(open(path, encoding="utf-8").read(), filename=path)
    problems, methods = [], []
    for node in tree.body:
        if isinstance(node, ast.ClassDef) and not node.name.startswith("_"):
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)) and not item.name.startswith("_"):
                    where = "%s:%s.%s" % (rel, node.name, item.name)
                    check_func(item, where, problems)
                    methods.append("%s.%s" % (node.name, item.name))
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            problems.append("%s: public top-level function '%s' (prefix with _)" % (rel, node.name))
        elif isinstance(node, ast.ClassDef) is False and isinstance(node, ast.Assign):
            pass
    return problems, methods


def main():
    allp = []
    for rel in FILES:
        problems, methods = check_file(rel)
        print("%s: %d public methods" % (rel, len(methods)))
        for m in methods:
            print("   " + m)
        allp += problems
    if allp:
        print("\nFAIL:")
        for p in allp:
            print("  - " + p)
        return 1
    print("\nOK: public surface is Graftcode-safe")
    return 0


if __name__ == "__main__":
    sys.exit(main())
