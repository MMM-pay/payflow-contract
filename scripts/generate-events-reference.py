#!/usr/bin/env python3
"""Regenerate docs/events.md from each contract's src/events.rs.

The Rust event definitions are the source of truth: this script copies their
doc comments, topics and data fields into one reference page so indexers and
backend services can see every event in one place.

Usage: python3 scripts/generate-events-reference.py
"""

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTRACTS = [
    ("Plan registry", "plan-registry"),
    ("Subscription", "subscription"),
    ("Vault", "vault"),
]

HEADER = """# Events reference

Every event the contracts emit, generated from each contract's
`src/events.rs` by `scripts/generate-events-reference.py`. Do not edit this
page by hand: change the event's Rust documentation and rerun the script.

Each event is published with its name in `snake_case` as the first topic,
followed by the fields marked as topics below, in order. The remaining fields
form the event data, which Soroban encodes as a map keyed by field name.
Every event's data carries `version`, the version of that event's
layout: read it first and pick the decoder it names. An event without the
field was emitted before versions existed (#227).
Layouts are pinned by the snapshot tests in each contract's
`src/test_events.rs`; see [adding-events.md](adding-events.md) before changing
one.
"""


def snake(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def doc_text(lines: list[str]) -> str:
    text = " ".join(line.strip()[3:].strip() for line in lines)
    # Rustdoc intra-doc links ([`Name`]) have no target on this page.
    text = re.sub(r"\[(`[^`\]]+`)\](?!\()", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def parse(path: pathlib.Path):
    lines = path.read_text().splitlines()
    events = []
    i = 0
    docs: list[str] = []
    while i < len(lines):
        line = lines[i].strip()
        if line.startswith("///"):
            docs.append(line)
        elif line.startswith("#[contractevent"):
            pass
        elif line.startswith("#[") or line.startswith("//"):
            pass
        elif line.startswith("pub struct ") and line.endswith("{"):
            name = line.split()[2]
            fields = []
            field_docs: list[str] = []
            topic = False
            i += 1
            while not lines[i].strip().startswith("}"):
                inner = lines[i].strip()
                if inner.startswith("///"):
                    field_docs.append(inner)
                elif inner == "#[topic]":
                    topic = True
                elif inner.startswith("pub "):
                    field, ty = inner[4:].rstrip(",").split(":", 1)
                    fields.append((field.strip(), ty.strip(), topic, doc_text(field_docs)))
                    field_docs, topic = [], False
                i += 1
            events.append((name, doc_text(docs), fields))
            docs = []
        else:
            docs = []
        i += 1
    return events


def render() -> str:
    out = [HEADER]
    for title, crate in CONTRACTS:
        events = parse(ROOT / "contracts" / crate / "src" / "events.rs")
        out.append(f"## {title}\n")
        out.append(
            f"Source: [`contracts/{crate}/src/events.rs`]"
            f"(../contracts/{crate}/src/events.rs)\n"
        )
        for name, doc, fields in sorted(events, key=lambda e: e[0]):
            out.append(f"### `{name}` (`{snake(name)}`)\n")
            if doc:
                out.append(f"{doc}\n")
            out.append("| Field | Type | Topic | Description |")
            out.append("| --- | --- | --- | --- |")
            for field, ty, topic, fdoc in fields:
                ty = ty.replace("|", "\\|")
                out.append(f"| `{field}` | `{ty}` | {'yes' if topic else ''} | {fdoc} |")
            out.append("")
    return "\n".join(out).rstrip() + "\n"


if __name__ == "__main__":
    (ROOT / "docs" / "events.md").write_text(render())
