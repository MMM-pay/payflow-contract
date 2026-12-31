#!/usr/bin/env python3
"""Package contract WASMs for deployment by dropping doc strings from the spec.

soroban-sdk copies every `///` comment on an entry point, type, field and event
into the `contractspecv0` custom section. For payflow_subscription that is more
than half of the file, and it alone pushes the contract over the network's
131,072-byte limit. The doc strings are never executed, and no client needs
them to encode a call, so this tool replaces each one with an empty string.

Everything else is preserved: the code, the data and the metadata byte for
byte, and every function, type, field, error and event in the interface.

    python3 scripts/strip_spec_docs.py [src-dir] [out-dir]

Defaults: target/wasm32v1-none/release and target/deploy. Run it after
`stellar contract build`. Bindings and docs are still generated from the
unstripped build, so they keep the comments.

The parser is strict: an entry it does not fully understand is an error, never
a guess. The output depends only on the input, so builds stay reproducible.
"""

from __future__ import annotations

import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SRC = ROOT / "target" / "wasm32v1-none" / "release"
DEFAULT_OUT = ROOT / "target" / "deploy"

CONTRACTS = ("payflow_plan_registry", "payflow_vault", "payflow_subscription")
SPEC_SECTION = b"contractspecv0"
WASM_HEADER = b"\0asm\x01\0\0\0"

# ScSpecType values, from Stellar-contract-spec.x.
PLAIN_TYPES = frozenset([*range(0, 15), 16, 17, 19, 20])
OPTION, RESULT, VEC, MAP, TUPLE, BYTES_N, UDT = 1000, 1001, 1002, 1004, 1005, 1006, 2000


class FormatError(ValueError):
    """The input is not a layout this tool understands."""


class SpecStripper:
    """Copies a stream of XDR `ScSpecEntry` values, emptying every `doc`."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0
        self.out = bytearray()

    def run(self) -> bytes:
        while self.pos < len(self.data):
            self.entry()
        return bytes(self.out)

    # XDR primitives

    def take(self, size: int) -> bytes:
        end = self.pos + size
        if end > len(self.data):
            raise FormatError("spec entry is truncated")
        chunk = self.data[self.pos : end]
        self.pos = end
        return chunk

    def u32(self) -> int:
        raw = self.take(4)
        self.out += raw
        return struct.unpack(">I", raw)[0]

    def string(self) -> None:
        size = self.u32()
        self.out += self.take(size + -size % 4)

    def doc(self) -> None:
        size = struct.unpack(">I", self.take(4))[0]
        self.take(size + -size % 4)
        self.out += bytes(4)

    def many(self, item) -> None:
        for _ in range(self.u32()):
            item()

    # Spec structures

    def entry(self) -> None:
        kind = self.u32()
        self.doc()
        if kind == 0:  # function
            self.string()
            self.many(self.field)
            self.many(self.type_def)
            return
        if kind not in (1, 2, 3, 4, 5):
            raise FormatError(f"unknown spec entry kind {kind}")
        self.string()  # lib
        self.string()  # name
        if kind == 1:
            self.many(self.field)
        elif kind == 2:
            self.many(self.union_case)
        elif kind in (3, 4):
            self.many(self.enum_case)
        else:  # event
            self.many(self.string)  # prefix topics
            self.many(self.event_param)
            self.u32()  # data format

    def field(self) -> None:
        self.doc()
        self.string()
        self.type_def()

    def event_param(self) -> None:
        self.field()
        self.u32()  # location

    def enum_case(self) -> None:
        self.doc()
        self.string()
        self.u32()  # value

    def union_case(self) -> None:
        kind = self.u32()
        if kind not in (0, 1):
            raise FormatError(f"unknown union case kind {kind}")
        self.doc()
        self.string()
        if kind == 1:
            self.many(self.type_def)

    def type_def(self) -> None:
        kind = self.u32()
        if kind in PLAIN_TYPES:
            return
        if kind in (OPTION, VEC):
            self.type_def()
        elif kind in (RESULT, MAP):
            self.type_def()
            self.type_def()
        elif kind == TUPLE:
            self.many(self.type_def)
        elif kind == BYTES_N:
            self.u32()
        elif kind == UDT:
            self.string()
        else:
            raise FormatError(f"unknown spec type {kind}")


def read_leb(data: bytes, pos: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        if pos >= len(data) or shift > 28:
            raise FormatError("bad LEB128 integer")
        byte = data[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        shift += 7
        if byte < 0x80:
            return result, pos


def write_leb(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def strip_wasm(wasm: bytes) -> bytes:
    """`wasm` with every spec doc string emptied and all else unchanged."""
    if wasm[:8] != WASM_HEADER:
        raise FormatError("not a WASM module")
    out = bytearray(WASM_HEADER)
    pos, found = 8, False
    while pos < len(wasm):
        start = pos
        section = wasm[pos]
        size, body = read_leb(wasm, pos + 1)
        pos = body + size
        if pos > len(wasm):
            raise FormatError("section runs past the end of the module")
        if section == 0:
            name_len, name_at = read_leb(wasm, body)
            data_at = name_at + name_len
            if wasm[name_at:data_at] == SPEC_SECTION:
                found = True
                payload = wasm[body:data_at] + SpecStripper(wasm[data_at:pos]).run()
                out += b"\0" + write_leb(len(payload)) + payload
                continue
        out += wasm[start:pos]
    if not found:
        raise FormatError("no contractspecv0 section")
    return bytes(out)


def main(argv: list[str]) -> int:
    src = Path(argv[1]) if len(argv) > 1 else DEFAULT_SRC
    out = Path(argv[2]) if len(argv) > 2 else DEFAULT_OUT
    if src.resolve() == out.resolve():
        print("::error::src-dir and out-dir must differ", file=sys.stderr)
        return 1
    try:
        packaged = {}
        for name in CONTRACTS:
            wasm = (src / f"{name}.wasm").read_bytes()
            packaged[name] = (len(wasm), strip_wasm(wasm))
    except (OSError, FormatError) as err:
        print(f"::error::{name}: {err}", file=sys.stderr)
        return 1
    out.mkdir(parents=True, exist_ok=True)
    for name, (before, wasm) in packaged.items():
        (out / f"{name}.wasm").write_bytes(wasm)
        print(f"{name}.wasm: {before:,} -> {len(wasm):,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
