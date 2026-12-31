"""Tests for strip_spec_docs.py. Run: python3 -m unittest discover -s scripts"""

import struct
import unittest

from strip_spec_docs import (
    BYTES_N, MAP, OPTION, RESULT, SPEC_SECTION, TUPLE, UDT, VEC, WASM_HEADER,
    FormatError, strip_wasm, write_leb,
)


def u32(value):
    return struct.pack(">I", value)


def text(value):
    raw = value.encode()
    return u32(len(raw)) + raw + bytes(-len(raw) % 4)


def spec(doc):
    """One entry of every kind, using every compound type, with `doc` as each doc."""
    d = text(doc)
    u64 = u32(6)
    nested = u32(RESULT) + u32(OPTION) + u32(VEC) + u64 + u32(MAP) + u32(17) + (
        u32(TUPLE) + u32(2) + u32(BYTES_N) + u32(32) + u32(UDT) + text("Plan"))
    return b"".join([
        u32(0) + d + text("charge") + u32(1) + d + text("id") + u64 + u32(1) + nested,
        u32(1) + d + text("") + text("Plan") + u32(1) + d + text("amount") + u32(11),
        u32(2) + d + text("") + text("Key") + u32(2)
        + u32(0) + d + text("Admin") + u32(1) + d + text("Plan") + u32(1) + u64,
        u32(3) + d + text("") + text("Status") + u32(1) + d + text("Active") + u32(7),
        u32(4) + d + text("") + text("Error") + u32(1) + d + text("NotDue") + u32(6),
        u32(5) + d + text("") + text("Charged") + u32(1) + text("charged")
        + u32(1) + d + text("id") + u64 + u32(1) + u32(2),
    ])


def section(kind, payload):
    return bytes([kind]) + write_leb(len(payload)) + payload


def module(spec_bytes):
    name = write_leb(len(SPEC_SECTION)) + SPEC_SECTION
    return (WASM_HEADER + section(10, b"code") + section(0, name + spec_bytes)
            + section(0, b"\x04metakeep"))


class StripTest(unittest.TestCase):
    def test_only_docs_are_removed(self):
        documented = module(spec("A long doc comment. " * 20))
        self.assertEqual(strip_wasm(documented), module(spec("")))

    def test_is_idempotent(self):
        once = strip_wasm(module(spec("doc")))
        self.assertEqual(strip_wasm(once), once)

    def test_rejects_what_it_does_not_understand(self):
        bad = {
            "entry kind": u32(9) + text(""),
            "type": u32(0) + text("") + text("f") + u32(0) + u32(1) + u32(4242),
            "truncated": spec("doc")[:-4],
        }
        for label, payload in bad.items():
            with self.subTest(label), self.assertRaises(FormatError):
                strip_wasm(module(payload))

    def test_rejects_non_contracts(self):
        for wasm in (b"not wasm", WASM_HEADER + section(10, b"code")):
            with self.assertRaises(FormatError):
                strip_wasm(wasm)


if __name__ == "__main__":
    unittest.main()
