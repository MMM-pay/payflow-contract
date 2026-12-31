# Contributing to Payflow Contracts
test
# # Before you start

Comment on the issue you want to take so two people do not build the same thing.
Issues carry a complexity label that maps to the Drips Wave point value.

## Setup

```bash
rustup toolchain install stable
rustup target add wasm32v1-none
cargo test --all
```

The Minimum Supported Rust Version (MSRV) for these contracts is **1.91.0**, pinned in `Cargo.toml` (`rust-version = "1.91.0"`) and verified in CI.

You will also want the Stellar CLI (27+) to build wasm and deploy:

```bash
stellar contract build
```

## What CI enforces

A PR cannot merge unless all CI jobs pass:

| Job | Command |
|---|---|
| `fmt` | `cargo fmt --all -- --check` |
| `clippy` | `cargo clippy --all-targets -- -D warnings` |
| `test` | `cargo test --all` |
| `msrv` | `cargo check --all --all-targets` (on Rust 1.91.0) |
| `build-wasm` | Two isolated `stellar contract build` runs; CI checks SHA-256 identity for `payflow_plan_registry.wasm`, `payflow_subscription.wasm` and `payflow_vault.wasm` |

Run all four locally before pushing. `RUSTFLAGS="-D warnings"` is set
globally in CI, so any new warning will fail the build — fix warnings
before pushing.

The reproducibility job intentionally checks the three deployable contracts by
name in both builds. A missing WASM fails the job rather than silently reducing
the set under comparison; test fixtures are not part of this check.

A separate `audit.yml` workflow runs `cargo audit` on a weekly schedule and
opens an issue automatically when a new advisory affects the dependency tree.

## Code standards

- **No `unwrap()` or `expect()` outside `#[cfg(test)]`.** Return a
  `contracterror` variant instead.
- **No floating point.** All proportional math is integer basis points against
  `BPS_DENOMINATOR` (10 000).
- **No panics for control flow.** Use `Result<T, Error>` and add a variant.
 - **Storage.** Config goes in `instance` storage; per-entity records go in
   `persistent`. Every persistent write must extend TTL, and reads of hot
   mandate/plan/reserve keys must extend it too (#247). Use the contract's
   central `read_*` helper so the bump cannot be forgotten.
- **Events.** Use the `#[contractevent]` macro, never the deprecated
  `env.events().publish` tuple form. Indexers depend on the typed shape.
  Follow the [event contribution guide](docs/adding-events.md) when adding or
  changing an event.
- **Auth.** State exactly whose `require_auth()` is required in the doc comment
  of any function that mutates state.
- **Doc comments.** Every `pub fn` in `#[contractimpl]` must have a `///` doc
  comment. soroban-sdk embeds these in the contract spec; the Stellar CLI then
  carries them into the generated TypeScript bindings as JSDoc. Use
  `./scripts/gen-bindings.sh` to regenerate bindings after any interface change.
- **File layout.** Keep the `lib.rs` / `types.rs` / `error.rs` / `events.rs` /
  `test.rs` split.

## Upgrades and storage compatibility

All three contracts expose an admin-gated `upgrade_wasm(new_wasm_hash)`; deploy the
new wasm with `scripts/upgrade.sh <contract> <network>`. An upgrade swaps only
the code — instance and persistent storage stay as they are, so the new code
must read exactly the keys and shapes the old code wrote:

- **Error enums are append-only.** Add new variants at the end with the next
  number; never renumber or remove one. The frontend maps codes to messages.
- **Stored types are append-only.** New struct fields go last; never rename,
  remove or retype an existing field of a stored type (`Plan`, `Mandate`,
  config entries).
- **Storage keys are stable.** Never rename a `DataKey` variant or change the
  shape of an already-used variant.
- Upgrading the plan registry also configures the deployed subscription
  contract address for token validation; `scripts/upgrade.sh` reads it from
  `deployments/<network>.env` and requires the admin signer.
- A change that cannot satisfy these needs a migration, not an upgrade.

## Tests

Every behavioural change needs a test. Follow the existing naming: describe the
behaviour, not the function — `keeper_outage_does_not_create_a_chargeable_backlog`,
not `test_charge_3`.

Test both directions: the happy path and the specific error variant returned on
the unhappy path, using `try_*` client methods.

### Resource budgets

Each contract commits per-call resource snapshots under
`contracts/<contract>/test_snapshots/budgets.csv` for representative entry
points: plan creation and reads in `plan-registry`, deposits, withdrawals,
debits and spend-limit writes in `vault`, and subscription plus charge paths
(including missing authorization and vault failures) in `subscription`.

Every row records the call's CPU instructions, memory bytes and ledger storage
footprint (write entries and write bytes) from `env.cost_estimate()`. The tests
print the measurements as a table, and the `resource-budgets` CI job runs
`bash scripts/check_resource_budgets.sh` to put that table in the job log and the
workflow step summary. CI fails when any metric grows by more than 5% beyond
its committed snapshot.

To intentionally refresh the reviewed baselines, run:

```bash
UPDATE_RESOURCE_BUDGETS=1 cargo test --all call_budgets
```

Review every changed `contracts/*/test_snapshots/budgets.csv` in the diff before
committing it.

### WASM size budgets

Each deployable contract has a byte budget in `ci/wasm_budgets.json`. The
`wasm-size-budget` CI job checks the packaged WASM from the `build` job against
it with `scripts/check_wasm_size.py`, writes a size/budget/headroom table to the
step summary, and fails when a contract is over budget, when a built contract
has no budget, or when a budgeted contract was not built.

If a change has to make a contract bigger, raise its `max_bytes` in the same PR
and update its `reason` to say why; reviewers see the increase in the diff.
The job also fails when a contract is over Stellar's deployable size limit
(`network_limit_bytes`), whatever its budget says.
Locally, run `just build` and then `just wasm-size`.

The packaged WASM comes from `scripts/strip_spec_docs.py`. soroban-sdk embeds
every `///` comment in the contract, which used to make the subscription
contract too large to deploy. The script empties those doc strings in a copy
under `target/deploy/` and changes nothing else, so write doc comments freely:
they cost no deployed bytes. Bindings are generated from the unstripped build.

### Event snapshots

Each contract event has a committed XDR snapshot under
`contracts/<contract>/test_snapshots/events/`. To update snapshots after an
intentional event layout change, run:

See the [event contribution guide](docs/adding-events.md) for the full sequence
of defining, emitting, testing, documenting and regenerating bindings for an
event.

```bash
UPDATE_SNAPSHOTS=1 cargo test --all
```

Review every changed snapshot in the diff before committing. Each snapshot
contains the emitted event XDR and generated event-spec XDR; together they pin
topic symbols, field names, types, order and topic/data locations. Intended
event changes also ripple into `payflow-backend`, `payflow-frontend` and
`payflow-docs`, whose indexers and clients may need coordinated updates.

## Commits

Conventional commits, one logical change per commit:

```
feat(subscription): add mandate pause and resume
fix(vault): reject zero-amount deposits
test(subscription): cover keeper outage backlog
docs(readme): document permissionless charge
```

## Pull requests

- Branch from `main`.
- Link the issue you are closing (`Closes #12`).
- Describe what invariant your change preserves or adds.
- Keep the diff scoped to the issue.
