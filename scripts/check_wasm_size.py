#!/usr/bin/env python3
"""Check compiled contract WASM sizes against ci/wasm_budgets.json (#457).

    python3 scripts/check_wasm_size.py [wasm-dir] [budget-file]

Defaults: target/wasm32v1-none/release and ci/wasm_budgets.json. Run it after
`stellar contract build`.

Every deployable contract has a byte budget. The check fails when:

- a contract is larger than its budget: shrink it, or raise the budget in the
  same PR and say why in that entry's "reason" (reviewers see the diff);
- a built contract has no budget, so a new contract cannot skip the check;
- a budgeted contract was not built, so a rename cannot either.

It also warns, without failing, when a contract is larger than the budget
file's optional "network_limit_bytes": the network refuses to deploy it.

A table of size, budget, change against the budget and headroom is printed,
and appended to the GitHub job summary when one is available.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WASM_DIR = ROOT / "target" / "wasm32v1-none" / "release"
DEFAULT_BUDGETS = ROOT / "ci" / "wasm_budgets.json"

# Headroom above which a budget is worth tightening. Informational only.
LOOSE_HEADROOM = 0.10


def load_budgets(path: Path) -> tuple[dict[str, dict], int | None]:
    data = json.loads(path.read_text())
    budgets = data.get("contracts")
    if not isinstance(budgets, dict) or not budgets:
        raise ValueError(f'{path}: expected a non-empty "contracts" object')
    for name, entry in budgets.items():
        if not isinstance(entry, dict):
            raise ValueError(f"{path}: {name} must be an object")
        max_bytes = entry.get("max_bytes")
        if not isinstance(max_bytes, int) or isinstance(max_bytes, bool) or max_bytes <= 0:
            raise ValueError(f"{path}: {name}.max_bytes must be a positive integer")
        reason = entry.get("reason")
        if not isinstance(reason, str) or not reason.strip():
            raise ValueError(
                f"{path}: {name}.reason must say why the budget is what it is"
            )
    limit = data.get("network_limit_bytes")
    if limit is not None and (type(limit) is not int or limit <= 0):
        raise ValueError(f"{path}: network_limit_bytes must be a positive integer")
    return budgets, limit


def display(path: Path) -> str:
    """`path` relative to the repository when it is inside it."""
    resolved = path.resolve()
    return str(resolved.relative_to(ROOT)) if resolved.is_relative_to(ROOT) else str(path)


def fmt_signed(n: int) -> str:
    return f"+{n:,}" if n > 0 else f"{n:,}"


def main(argv: list[str]) -> int:
    wasm_dir = Path(argv[1]) if len(argv) > 1 else DEFAULT_WASM_DIR
    budget_file = Path(argv[2]) if len(argv) > 2 else DEFAULT_BUDGETS

    try:
        budgets, network_limit = load_budgets(budget_file)
    except (OSError, ValueError) as err:
        print(f"::error::{err}", file=sys.stderr)
        return 1

    built = {p.stem: p.stat().st_size for p in sorted(wasm_dir.glob("*.wasm"))}
    if not built:
        print(
            f"::error::No .wasm files in {wasm_dir}; run 'stellar contract build' first",
            file=sys.stderr,
        )
        return 1

    errors: list[str] = []
    notes: list[str] = []
    warnings: list[str] = []
    for name, size in built.items():
        if network_limit is not None and size > network_limit:
            warnings.append(
                f"{name}.wasm is {size:,} bytes, {size - network_limit:,} over the "
                f"{network_limit:,}-byte network limit: it cannot be deployed."
            )

    rows = ["| Contract | Size (bytes) | Budget (bytes) | vs budget | Headroom |",
            "| --- | ---: | ---: | ---: | ---: |"]

    for name in sorted(set(budgets) | set(built)):
        size = built.get(name)
        budget = budgets.get(name, {}).get("max_bytes")
        if budget is None:
            errors.append(f"{name}.wasm has no budget: add it to {display(budget_file)}")
            rows.append(f"| `{name}` | {size:,} | — | — | — |")
            continue
        if size is None:
            errors.append(
                f"{name} has a budget but no {name}.wasm was built: "
                "remove or rename the entry"
            )
            rows.append(f"| `{name}` | — | {budget:,} | — | — |")
            continue

        delta = size - budget
        headroom = (budget - size) / budget
        status = "❌" if delta > 0 else "✅"
        rows.append(
            f"| `{name}` | {size:,} | {budget:,} | {fmt_signed(delta)} {status} | {headroom:.1%} |"
        )
        if delta > 0:
            errors.append(
                f"{name}.wasm is {size:,} bytes, {delta:,} over its {budget:,}-byte budget. "
                "Shrink it, or raise max_bytes in the budget file and explain the "
                "increase in its reason."
            )
        elif headroom > LOOSE_HEADROOM:
            notes.append(
                f"{name}.wasm has {headroom:.0%} headroom; consider tightening its budget "
                f"to lock in the saving."
            )

    table = "\n".join(rows)
    print(table)

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("### WASM size budget\n\n")
            fh.write(table + "\n\n")
            for line in errors:
                fh.write(f"- ❌ {line}\n")
            for line in warnings:
                fh.write(f"- ⚠️ {line}\n")
            for line in notes:
                fh.write(f"- ℹ️ {line}\n")

    for line in warnings:
        print(f"::warning::{line}")
    for line in notes:
        print(f"::notice::{line}")
    for line in errors:
        print(f"::error::{line}", file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
