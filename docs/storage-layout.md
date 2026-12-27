# Storage layout of `Mandate` and `Plan` (#445)

An audit of how a mandate and a plan are laid out in ledger storage, which
parts could be packed into fewer storage slots, and what was changed.

## What a "slot" costs on Soroban

Soroban has no 32-byte EVM storage slots. Every key is its own **ledger
entry**, and a `#[contracttype]` struct stored under one key is a single entry
however many fields it has: it is serialized as one XDR `ScMap`, one map entry
per field (the field name as a symbol, then the value). So there are two
different things to pack:

- **Entries.** Each entry a call touches is one footprint slot (a transaction
  may touch at most 400), and each persistent entry pays rent for as long as it
  lives. Merging entries that are always written and read together saves
  footprint, reads and rent.
- **Bytes within an entry.** Each field costs its key plus its value (a `u32`
  field named `fee_bps` is about 24 bytes). Merging fields shrinks the entry's
  write bytes and rent.

Measured with `to_xdr` on the test fixtures' default plan and mandate:

| Struct | Fields | Serialized size | Stored as |
|---|---:|---:|---|
| `Mandate` (subscription) | 32 | 1268 bytes | one entry, `Mandate(id)` |
| `Plan` (`payflow-shared`, stored by the registry) | 19 | 680 bytes | one entry, `Plan(id)` |

Each struct body is already a single entry. The packable slots are the
**satellite entries** stored beside it, keyed by the same id.

## Entries per mandate

Subscription contract, for one mandate:

| Entry | When present | Before #445 | After this PR |
|---|---|---:|---:|
| `Mandate(id)` | always | 1 | 1 |
| `SubscriberMandate`, `MerchantMandate`, `PlanMandate` index slots | always | 3 | 3 |
| `MandateMerchantSlot(id)`, merchant-index position (#444) | from sign-up until cancelled | – | 1 |
| `MandateGracePeriod(id)` | plan had a grace period at sign-up | 0–1 | 0–1 |
| `MandateRetryWindow(id)` | plan had a retry window at sign-up | 0–1 | 0–1 |
| `MandateTrialPeriod(id)` | plan had a trial at sign-up (#217) | 0–1 | 0–1 |
| `MandateSetupFee(id)` | plan had a setup fee at sign-up, until first charge settles it (#217) | 0–1 | 0–1 |
| `MandateSpendLimit(id)`, `MandateSpendWindow(id)` | the subscriber set a rolling-window spending limit (#480) | – | 0–2 |
| `MandateDispute(id)` | a dispute is open on the mandate (#483) | – | 0–1 |
| `PendingMandateOwner(id)` + `PendingSubscriberPosition(id)` | while an ownership transfer is pending | **0–2** | **0–1** |
| `FirstFailedCharge`, `PastDueSince`, `PendingUsage`, `ChargeNoticeSent`, `PartialShortfall` | while that state applies | 0–5 | 0–5 |
| `MandateTombstone(id)` | after `delete_mandate` | 0–1 | 0–1 |

The merchant position entry is #444's: it lets a cancellation mark the
mandate's merchant-index position closed, so `due_mandates` skips it unread. It
is listed here because it is one more satellite. It is removed when the
mandate is cancelled by `cancel`, `cancel_with_reason`, `end_mandate`,
`expire_past_due` or a deleted plan's sweep, and otherwise (`cancel_page`, or a
completed mandate) when the mandate is deleted.

## Entries per plan

Plan registry, for one plan:

| Entry | When present | Count |
|---|---|---:|
| `Plan(id)` | always | 1 |
| `PlanIndex(id)`, `MerchantPlan` slot, one `TokenPlan` slot per accepted token | always | 2 + tokens |
| `PlanChargesPaused(id)`, `PlanGracePeriod(id)`, `PlanMinimumCommitment(id)`, `PlanPreChargeNotice(id)`, `PlanExpiryLedger(id)`, `PlanActivationLedger(id)`, `PlanMetadata(id)`, `PlanTrialPeriod(id)`, `PlanSetupFee(id)`, `PlanFeeBps(id)` | when the merchant set that option | 0–10 |
| `PlanExpiryNotified(id)` | after the plan's expiry was announced (#479) | 0–1 |
| `PlanTombstone(id)` | after the plan was soft-deleted (#218) | 0–1 |
| `PlanOwnerProposal(id)` | while an ownership transfer is pending | 0–1 |

## Candidates, and what was done

### 1. Pending ownership transfer: 2 entries → 1 (implemented)

`propose_mandate_owner` wrote two entries (the proposed subscriber and the
current subscriber's index position). `accept_mandate_owner` read both and
removed both, and nothing ever reads one without the other. They are now one
`PendingMandateTransfer { new_subscriber, subscriber_position }` stored under
the existing `PendingMandateOwner(id)` key.

Measured on one mandate, unmodified `main` against this branch:

| Call | Before | After |
|---|---|---|
| `propose_mandate_owner` | 3 writes, 8 reads, 344 write bytes | 2 writes, 7 reads, 292 write bytes |
| `accept_mandate_owner` | 8 writes, 10 reads | 7 writes, 9 reads |

A pending proposal also holds one rent-paying entry instead of two.

**Compatibility.** No key was renamed or retyped: a proposal stored in the
two-entry form before this change still decodes. `read_pending_transfer`
accepts either form, and a packed proposal never pays for the second read. The
code that moves a pending proposal's index position when another mandate is
transferred out, and `delete_mandate`, handle both forms. Tests:
`a_pending_transfer_is_stored_as_one_entry_and_accepted_from_it`,
`a_transfer_proposed_before_445_is_still_accepted_and_fully_removed`,
`a_packed_proposal_follows_its_mandate_when_the_index_is_reshuffled`,
`deleting_a_mandate_removes_a_proposal_in_either_form` and
`accepting_a_packed_proposal_touches_fewer_entries_than_the_two_entry_form`.

### 2. Frozen sign-up terms: 0–2 entries → 0–1 (proposed)

`MandateGracePeriod(id)` and `MandateRetryWindow(id)` are both frozen at
sign-up and never change. Storing them as one entry would save a write entry
and its rent on every mandate whose plan sets both.

It was not done here because of one cost: after the change, a missing entry
would be ambiguous. It could mean a new mandate with neither term, or an old
mandate with a retry window but no grace period, which the old code stored only
under `MandateRetryWindow`. Resolving that needs a fallback read of the old key
on every retry-window lookup for mandates with no terms, which is the common
case. Doing it without that read needs a way to tell old mandates from new ones
(mandate ids cannot serve, because `subscribe_with_id` lets the caller choose
them), for example an instance-storage cut-over marker written by an explicit
migration.

### 3. Plan options: 0–8 entries → 0–1 (proposed)

The four per-plan option entries could be one `PlanSettings` entry. Each setter
would then read-modify-write that entry instead of writing its own key, and the
subscription contract, which reads the grace period and the minimum commitment
at sign-up through two cross-contract calls, could read both in one. This
changes the registry's interface to the subscription contract and needs the
same old-key fallback as candidate 2, so it belongs in its own change, made
together with a registry and subscription upgrade.

### 4. Repacking the struct bodies (rejected)

The fields of `Mandate` themselves could be packed. For example, `fee_bps`,
`keeper_bps`, `referral_bps` and `discount_bps` (four `u32`, each at most
10 000) fit in one `u64`. By the XDR encoding that saves about 84 of the
mandate's 1268 bytes (about 7%), and similar merges exist for the counters and
in `Plan`. It was rejected:

- `Mandate` is returned by `get_mandate` and carried whole by the
  `MandateUpdated` event, so its shape is part of the contract interface and of
  every indexer's event decoder. `Plan` is shared by the registry and the
  subscription contract through `payflow-shared`.
- Stored types are append-only (CONTRIBUTING, "Upgrades and storage
  compatibility"): fields cannot be merged or retyped in place, so this needs a
  storage migration plus a new event layout, not a refactor.
- It saves bytes inside one entry that is already a single slot. It would not
  reduce the number of entries any call touches.

## Summary of slot counts

| | Before | After this PR | With candidates 2 and 3 |
|---|---:|---:|---:|
| Pending mandate transfer | 2 | **1** | 1 |
| Mandate sign-up terms (both set) | 2 | 2 | 1 |
| Plan options (all set) | 8 | 8 | 1 |
| `Mandate` struct body | 1 | 1 | 1 |
| `Plan` struct body | 1 | 1 | 1 |
