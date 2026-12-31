<h1 align="center">Payflow — Contracts</h1>


<p align="center">
  <strong>Pull-based recurring payments for Stellar.</strong><br/>
  Soroban contracts that let a merchant charge a subscriber on a schedule,
  without the subscriber signing every payment.
</p>

<p align="center">
  <a href="https://github.com/MMM-pay/payflow-contract/actions/workflows/ci.yml">
    <img alt="CI" src="https://github.com/MMM-pay/payflow-contract/actions/workflows/ci.yml/badge.svg"/>
  </a>
  <a href="https://github.com/MMM-pay/payflow-contract/actions/workflows/ci.yml">
    <img alt="Coverage" src="https://github.com/MMM-pay/payflow-contract/actions/workflows/ci.yml/badge.svg?branch=main&amp;event=push&amp;job=coverage&amp;label=coverage"/>
  </a>
  <img alt="Rust" src="https://img.shields.io/badge/rust-1.96-orange"/>
  <img alt="soroban-sdk" src="https://img.shields.io/badge/soroban--sdk-26-blue"/>
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-green"/>
  <img alt="Network" src="https://img.shields.io/badge/network-testnet-yellow"/>
</p>

> **Live demo:** https://mmm-pay.github.io/payflow-frontend/ ·
> **Docs:** https://mmm-pay.github.io/payflow-docs/

---

## The problem

Stellar payments are push-only. The account holding the funds must sign every
transfer. That is correct for a one-off payment and useless for a subscription:
a merchant cannot bill a customer monthly without the customer signing a
transaction every month, and no consumer does that.

Every subscription business on Stellar today solves this by holding customer
funds off-chain or by asking for a custodial key. Both re-introduce exactly the
trust the chain was supposed to remove.

Payflow supplies the missing primitive: a **mandate**. A subscriber authorizes
a bounded, revocable standing charge once. After that, anyone can settle the
payment when it comes due — and nobody can take more than the mandate allows.

## How it works

```
  merchant                subscriber                 keeper (anyone)
     │                        │                            │
     │ create_plan            │ deposit                    │
     ▼                        ▼                            │
┌──────────────┐        ┌──────────────┐                   │
│ plan-registry│        │    vault     │                   │
│              │        │ holds funds  │                   │
│ price/period │        └──────┬───────┘                   │
└──────┬───────┘               │ debit (only)              │
       │ get_plan              │                           │
       ▼                       │                           │
┌──────────────────────────────┴───────┐                   │
│           subscription               │◄──── charge ──────┘
│  mandates · schedule · fee split     │
└──────────────────────────────────────┘
```

Three contracts, one direction of dependency:

| Contract | Owns | Depends on |
|---|---|---|
| `plan-registry` | Merchant plans: price, period, accepted tokens | — |
| `vault` | Custody of subscriber funds | token (SEP-41) |
| `subscription` | Mandates, scheduling, fee split | `plan-registry`, `vault` |

**Why the vault exists.** A pull payment fails the moment a subscriber's wallet
is empty at charge time. Separating custody from billing means subscribers fund
ahead, and the biller debits a balance that is already committed. It also means
custody logic can be audited on its own.

**Why `charge` is open to anyone.** The mandate *is* the authorization, so it
does not matter who triggers settlement. If the project's keeper goes offline,
the merchant — or the subscriber, or a stranger — can still settle. Billing does
not depend on us staying online. The caller signs only to receive the plan's
keeper tip, if it sets one; that signature gives it no power over the mandate.
A tip is paid out of the merchant's share, so it never raises what the
subscriber pays.

## Guarantees for the subscriber

- The price is copied into the mandate at subscribe time. A merchant editing a
  plan later **cannot** reprice an open mandate.
- The subscriber selects one of the plan's accepted SEP-41 tokens when opening
  a mandate. That token is frozen into the mandate and used for every charge.
- `max_charges` caps total collections. `0` means open-ended.
- `cancel` is unilateral and immediate; the merchant is not consulted.
- A merchant can end a mandate (`end_mandate`) when it stops offering the
  service. Ending can only stop future charges; it never takes anything.
- Withdrawing from the vault starves any mandate. Funds are never locked.
- A keeper outage delays billing; it never accumulates a backlog that drains a
  vault in one burst. `next_charge` advances to `now + period`, not
  `next_charge + period`.
- The protocol fee is capped at 10% (`MAX_FEE_BPS = 1000`) and is integer basis
  points, frozen into each mandate when it is opened. A merchant may set a
  per-plan fee override with `set_plan_fee_bps`, also bounded by `MAX_FEE_BPS`,
  for promotional pricing; it only applies to new mandates. An admin fee change
  only applies to new mandates, and only after a minimum delay set at deployment
  (72 hours by default). There is no floating point anywhere in the contracts.
- A keeper tip is capped at 5% of the merchant's share (`MAX_KEEPER_BPS = 500`)
  and comes out of that share, never out of the subscriber's payment. It is
  frozen into the mandate when it is opened.
- `upgrade` moves a mandate onto another plan of the same merchant that accepts
  the mandate's frozen token.
  A more expensive plan collects the price difference for the part of the
  current period that is still ahead, prorated and rounded in the subscriber's
  favour; a cheaper plan takes effect at the next charge and never refunds
  anything. See [Plan Upgrade and Downgrade Semantics](docs/plan-changes.md)
  and [ADR 0006](docs/adr/0006-prorated-upgrade-charging.md).
  anything. See [ADR 0006](docs/adr/0006-prorated-upgrade-charging.md).
- A subscriber can authorize one separate additional charge with
  `set_extra_charge_cap`. Anyone may settle an amount up to that cap once;
  it counts toward the mandate's charge and spend limits but does not move the
  next recurring due date.
- A merchant can pause charging for one plan without ending its mandates or
  closing it to new subscribers. Pausing only blocks settlement; resuming
  restores the same mandates.
- A plan's grace window is copied into each mandate at sign-up. When a due
  charge fails and the mandate is marked past due, `GracePeriodStarted`
  announces the deadline and `is_in_grace_period` lets a wallet warn the
  subscriber. A successful `charge` before the deadline restores the mandate;
  otherwise the window expiring cancels it. The read view itself never changes
  or cancels the mandate.
- Vault deposits and withdrawals are limited to 8 operations per `(user,
  token)` in each 60-second window. Charges are not affected, and the window
  resets on a fixed epoch-aligned boundary.

## Design notes

**Constructors, not `initialize`.** Every contract receives its admin and
wiring as constructor arguments, so it is configured in the same transaction
that deploys it. A separate `initialize` call leaves a window in which anyone
can call it first and become admin.

**Indexes that cannot be griefed.** The lists of a merchant's plans, a
merchant's mandates and a subscriber's mandates are stored one ledger entry per
position plus a count, not as a single growing `Vec`. Opening a subscription
costs the same whether the merchant has one subscriber or a million, and nobody
can block a merchant by opening throwaway mandates until a list outgrows the
ledger's entry size limit.

**Paged reads.** `merchant_plans`, `token_plans`, `merchant_mandates` and `subscriber_mandates`
take `start` and `limit` and return at most 50 ids (`MAX_PAGE`), because one
transaction may touch at most 100 ledger entries. `list_plans_by_token(token,
start, limit)` searches the catalogue for every plan that accepts a token; it
reads the per-token index, so its cost does not grow with the number of plans
in other tokens. Each has a matching
`*_count` function, and `next_plan_id` tells a client how many plans exist.
`mandate_terms` returns a mandate's price, period, fee, charge/spend/pause
caps, one-off cap, current pause state and next due time in one read.

## Sequence diagrams

[`docs/events.md`](docs/events.md) is the events reference: every event each
contract emits, with its topics and data fields.

[`docs/sequence-diagrams.md`](docs/sequence-diagrams.md) shows the
cross-contract calls (Subscription → PlanRegistry → Vault → token) for
`subscribe`, `charge` and `cancel`, the errors each step can stop on, the
events each flow emits, and what the protocol pause blocks.
[`docs/settlement-threat-model.md`](docs/settlement-threat-model.md) explains
the trust assumptions and attack surface for charge, vault debit and refund.

See the [event contribution guide](docs/adding-events.md) to add or change a
typed contract event, test its wire layout and regenerate bindings, and
[`docs/event-versioning.md`](docs/event-versioning.md) for the `version` field
stamped into every event and when to bump the schema version.
typed contract event, test its wire layout and regenerate bindings.
[`docs/notifications.md`](docs/notifications.md) lists the notification events
an off-chain service can subscribe to: charge upcoming, charge succeeded,
charge failed and mandate expiring, with their schemas.

The complete numeric error reference is in [`docs/ERRORS.md`](docs/ERRORS.md), including the trigger condition for every contract error.

Detailed lifecycle guides:

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — the three contracts and the full subscribe → charge → settle sequence
- [`docs/INTEGRATION_FEE_COLLECTOR.md`](docs/INTEGRATION_FEE_COLLECTOR.md) — how an external protocol receives, splits and claims a share of fees
- [`docs/plan-changes.md`](docs/plan-changes.md) — plan upgrade proration, downgrade behaviour, and state transitions for `Subscription::upgrade`
- [`docs/economic-terms-frozen.md`](docs/economic-terms-frozen.md) — which economic terms are snapshotted at subscribe time and which can change, with examples
- [`docs/vault-reserves.md`](docs/vault-reserves.md) — per-mandate vault reserve lifecycle, reserve delta table, and expired vs. cancelled mandate behaviour
- [`docs/storage-ttl.md`](docs/storage-ttl.md) — storage TTLs, archival, which entries can expire, and how callers keep a mandate alive

## Architecture decision records

Settled design choices are written up as short ADRs (context, decision,
consequences) in [`docs/adr/`](docs/adr/index.md):

- [0001: Vault separate from billing](docs/adr/0001-vault-separate-from-billing.md)
- [0002: `now + period` scheduling](docs/adr/0002-now-plus-period-scheduling.md)
- [0003: Constructors instead of `initialize`](docs/adr/0003-constructors-not-initialize.md)
- [0004: Per-position indexes](docs/adr/0004-per-position-indexes.md)
- [0005: Permissionless `charge`](docs/adr/0005-permissionless-charge.md)
- [0006: Prorated upgrade charging](docs/adr/0006-prorated-upgrade-charging.md)
- [0007: TTL refresh on access for hot keys](docs/adr/0007-ttl-refresh-on-access.md)
- [0008: Grace period cancellation for failed charges](docs/adr/0008-grace-period-cancellation.md)

Add a new ADR whenever a design choice changes.

## Glossary

[`docs/glossary.md`](docs/glossary.md) maps the terms on the
[docs site glossary](https://mmm-pay.github.io/payflow-docs/glossary.html)
(mandate, plan, vault, charge, keeper, …) to the contract, type, function and
storage key that implement each one, and lists where the two have drifted.

## Try it in five minutes

You need [Freighter](https://www.freighter.app/) (or another wallet supported
by Stellar Wallets Kit) set to **Testnet**.

1. **Get test XLM.** Copy your address from the wallet and open
   `https://friendbot.stellar.org/?addr=<your address>`.
2. **Fund your vault.** In the [demo](https://mmm-pay.github.io/payflow-frontend/),
   connect your wallet, open **Account** and deposit 5 XLM. The vault is the
   only balance a mandate can draw from, and you can withdraw it at any time.
3. **Subscribe.** Open **Subscribe**, pick **Demo Monthly** (1 XLM every
   minute; the name predates the period), set a charge limit of 3 and confirm.
4. **Watch it bill.** The first charge is due at once. A scheduled keeper
   settles due mandates about every 15 minutes, and **Account** shows the
   charges. Anyone can settle a due mandate, so a merchant does not have to
   wait for the keeper.
5. **Stay in control.** Pause, resume or cancel from **Account**. Withdrawing
   your vault balance also stops further charges.
6. **Be the merchant.** On **Merchant**, publish your own plan, charge due
   mandates yourself, or end a subscriber's mandate.

## Deployed — Stellar Testnet

| Contract | ID |
|---|---|
| `plan-registry` | [`CDQ5EJTVXXX2CBMHWP3BGGUDHSK6D4I25IF5XXH3QGL2TNTBMJUOFKDB`](https://stellar.expert/explorer/testnet/contract/CDQ5EJTVXXX2CBMHWP3BGGUDHSK6D4I25IF5XXH3QGL2TNTBMJUOFKDB) |
| `vault` | [`CBNQEWSYYQOKNX5KB62OFT6ID5TCVSWN4PS4AXAJK6IWUEXOLVN6DXII`](https://stellar.expert/explorer/testnet/contract/CBNQEWSYYQOKNX5KB62OFT6ID5TCVSWN4PS4AXAJK6IWUEXOLVN6DXII) |
| `subscription` | [`CD5YZUJU6WLFIHGAV4J2BV42GCVZE5ZGDUGSW5CBRIA47TQHSZZW3XMM`](https://stellar.expert/explorer/testnet/contract/CD5YZUJU6WLFIHGAV4J2BV42GCVZE5ZGDUGSW5CBRIA47TQHSZZW3XMM) |

Settlement token: the native XLM Stellar Asset Contract
(`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`). The same ids, the admin and the ledger the suite was
deployed at are in [`deployments/testnet.env`](deployments/testnet.env).

**Which code is deployed.** These ids run the contracts as of
[`31b6a4c`](https://github.com/MMM-pay/payflow-contract/tree/31b6a4c)
(2026-10-09): plans, the vault, and mandates with subscribe, permissionless
`charge`, pause, cancel and merchant-side end, plus a protocol fee frozen
into each mandate. `main` has grown well past that, with trials, discounts,
plan versions and upgrades, refunds, mandate transfers, profiles,
`deposit_for`, batch charging and keeper fees. All of it is covered by
`cargo test`, but **none of it is deployed**: `payflow_subscription.wasm`
on `main` is about 192 KB, over the network's 131,072-byte contract size
limit (`ci/wasm_budgets.json`, `scripts/check_wasm_size.py`). Deploying it
first needs the subscription contract split into smaller contracts.

**Verify it on-chain in one command.** `npm run demo` in
[payflow-frontend](https://github.com/MMM-pay/payflow-frontend#1-judges-guide)
drives these deployed contracts end to end with fresh Friendbot accounts:
create a plan, deposit, subscribe, have a third-party keeper charge, refuse
an early charge, charge again, cancel, withdraw. It prints every
transaction hash.

## Testing networks

See [TESTING_NETWORKS.md](docs/TESTING_NETWORKS.md) for guidance on testing on testnet vs Futurenet, including how to get Friendboard XLM, deploy contracts to each network, and run the full test suite.

## Rustdoc

[rustdoc](https://mmm-pay.github.io/payflow-contract/) is published to GitHub Pages on each tag via the `docs` workflow.

## Quick start

```bash
# prerequisites: Rust 1.96+, stellar-cli 27+
rustup target add wasm32v1-none

cargo test --all          # 250 tests
stellar contract build    # wasm -> target/wasm32v1-none/release
```

Deploy your own suite:

```bash
stellar keys generate payflow-deployer --network testnet --fund
./scripts/deploy.sh testnet payflow-deployer
```

The script deploys in dependency order, passing each contract its configuration
as constructor arguments, grants the subscription contract debit rights on the
vault, and writes the ids to `deployments/<network>.env`.

Upgrade a deployed suite to new wasm (admin-signed; storage is preserved):

```bash
./scripts/upgrade.sh subscription testnet payflow-deployer
```

For a full step-by-step walkthrough including prerequisites, smoke-testing,
and troubleshooting, see [docs/testnet-quickstart.md](docs/testnet-quickstart.md).

Smoke-test a live deployment end to end:

```bash
./scripts/demo.sh testnet   # reads deployments/testnet.env
```

## TypeScript clients

Install the generated clients from npm:

```bash
npm install @mmm-pay/contracts @stellar/stellar-sdk
```

Use the generated client with the testnet RPC to read contract state:

```ts
import { Networks } from "@stellar/stellar-sdk";
import { PlanRegistryClient } from "@mmm-pay/contracts";

const registry = new PlanRegistryClient({
  contractId: "YOUR_PLAN_REGISTRY_ID",
  networkPassphrase: Networks.TESTNET,
  rpcUrl: "https://soroban-testnet.stellar.org",
});

const transaction = await registry.next_plan_id();
await transaction.simulate();
const nextPlanId = transaction.result.unwrap();
```

The package also exports `VaultClient` and `SubscriptionClient`, with
contract-specific types under `PlanRegistryTypes`, `VaultTypes` and
`SubscriptionTypes`. Mutating methods return transactions that integrators
must authorize and submit with the Stellar SDK.

CI builds and verifies the bindings on contract changes. Publishing a GitHub
release publishes the matching version to npm; the repository needs an
`NPM_TOKEN` secret. Every merge to `main` also publishes a prerelease,
generated from that commit's contracts, as
`@mmm-pay/payflow-contracts@0.0.0-nightly.<commit sha>` under the `nightly`
dist-tag (`npm install @mmm-pay/payflow-contracts@nightly`), so `latest` stays
on tagged releases. The manual **TypeScript bindings testnet smoke** workflow
checks the live registry's `next_plan_id` read without a signing key.

To regenerate and check the package locally after changing a contract:

```bash
stellar contract build
./scripts/generate-bindings.sh
npm ci --prefix bindings
npm test --prefix bindings
```

Verify that a deployment runs the WASM built from this source:

```bash
./scripts/verify.sh testnet # fetches IDs from deployments/testnet.env
```

The verifier builds the contracts, fetches each deployed WASM, and compares
SHA-256 hashes. It exits non-zero if any deployed contract differs.

## Repository layout

```
contracts/
  plan-registry/   merchant plan catalogue
  vault/           subscriber custody
  subscription/    mandates, scheduling, fee split
  test-token/      test-only SEP-41 fixture (never deploy as a real asset)
  shared/          types shared across contract boundaries
scripts/
  deploy.sh        ordered deploy + wiring
  demo.sh          end-to-end smoke test
  upgrade.sh       admin-gated in-place wasm upgrade
  verify.sh        compare deployed WASMs with source
deployments/
  testnet.env      ids of the live testnet suite
```

Each contract follows the same file split: `lib.rs` (entry points), `types.rs`
(storage types), `error.rs` (`contracterror`), `events.rs` (`contractevent`),
`test.rs`.

The extra `contracts/test-token` crate is not part of the deployed suite: it is
a test-only token fixture with minting and failure injection, documented in
[`docs/test-token.md`](docs/test-token.md). Never deploy it as a real asset.

## Related repositories

| Repo | Role |
|---|---|
| [payflow-contract](https://github.com/MMM-pay/payflow-contract) | Soroban contracts (this repo) |
| [payflow-backend](https://github.com/MMM-pay/payflow-backend) | Event indexer + keeper that settles due mandates |
| [payflow-frontend](https://github.com/MMM-pay/payflow-frontend) | Merchant dashboard and subscriber portal |
| [payflow-docs](https://github.com/MMM-pay/payflow-docs) | Protocol documentation |

## Local CI checks

Install [just](https://github.com/casey/just), the Rust toolchain specified in
[`rust-toolchain.toml`](rust-toolchain.toml) (including `rustfmt`, `clippy`
and the `wasm32v1-none` target), and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli)
used by CI (`stellar/stellar-cli@v30.0.1`). The auth-coverage script
requires a POSIX-compatible shell.

From the repository root, run:

```sh
just check
# or: just ci
```

This runs the core CI checks **sequentially**, stopping on the first failure:

1. `cargo fmt --all -- --check`
2. `cargo clippy --all-targets -- -D warnings`
3. `cargo test --all` and `./scripts/check_auth_tests.sh`
4. `stellar contract build` (Wasm artifacts in `target/wasm32v1-none/release/`)

You can run an individual stage with `just fmt`, `just clippy`,
`just test`, or `just build`. These recipes match CI's **core** fmt,
clippy, test and Wasm build jobs. The separate CI coverage, dependency-audit,
minimum-supported-Rust-version, and reproducible-Wasm-build jobs are **not**
part of this local command; the pull-request workflow remains authoritative.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Good first issues are labelled
`good-first-issue`. Changes are recorded in [CHANGELOG.md](CHANGELOG.md). Every PR must pass `cargo fmt --check`, `cargo clippy -D
warnings`, and `cargo test --all`.

## Security

Unaudited. Testnet only. Do not use with real funds. See [SECURITY.md](SECURITY.md).

## Maintainers

| Name | Role | Contact |
|---|---|---|
| Victor Adeleke | Lead maintainer | [@titilope12](https://github.com/titilope12) |

## Contributors

<a href="https://github.com/MMM-pay/payflow-contract/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=MMM-pay/payflow-contract"/>
</a>

## License

Apache-2.0. See [LICENSE](LICENSE).
