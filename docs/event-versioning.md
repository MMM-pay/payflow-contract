# Event schema versioning

Contract events are part of the public interface, and indexers decode them by
field name. Every event struct in `plan-registry`, `subscription`, and `vault`
therefore carries a trailing `version: u32` field (#482), stamped from the
shared constant `payflow_shared::EVENT_SCHEMA_VERSION` (currently `1`).

## Why version on every event

Decoding is name-based: a map entry named `version` does not shift any existing
field, and older decoders can ignore keys they do not know. Stamping the schema
version in the event itself lets an indexer tell which layout produced a record
without guessing from the ledger sequence or asking the contract for its code
hash. It also gives downstream clients a stable, explicit signal when a layout
does change.

## Compatibility rules

1. **Additive changes keep the version.** Adding a new event, or a new trailing
   field to an existing event, is backwards compatible for name-based decoders.
   The existing snapshots are updated to include the new field, but the version
   does not change.
2. **Bump `EVENT_SCHEMA_VERSION` only for breaking layout changes.** Changing a
   field's type, removing or renaming a field, or changing a field's topic/data
   location breaks existing decoders. In that case bump the constant in
   `contracts/shared/src/lib.rs` and document the migration in the changelog.
3. **Append new fields last and add them as data, not topics.** Topics are
   positional filters used for subscriptions; adding a topic changes topic
   matching for every indexer. New data fields are visible to decoders that
   read the map by name.
4. **Update snapshots and bindings with every change.** The event layout tests
   pin both the emitted event XDR and the generated event spec XDR. Regenerate
   them with `UPDATE_SNAPSHOTS=1 cargo test -p <package>` after reviewing the
   diff, and regenerate bindings from the new wasm.

## Rollout path for a breaking change

- Bump `EVENT_SCHEMA_VERSION` in `contracts/shared/src/lib.rs`.
- Update affected event structs and their emitters, keeping the old layout
  available to decoders where practical (for example by emitting a new event
  name rather than mutating an old one).
- Regenerate snapshots and bindings, and note the new version in the changelog
  so indexers can deploy dual-version decoding before the contract upgrade.
- Indexers should read `version` from the event data map and route to the
  matching decoder; unknown versions should be recorded raw rather than dropped.
