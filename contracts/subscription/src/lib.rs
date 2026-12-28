//! Subscription billing engine for Payflow recurring payments.
//!
//! Subscribers open mandates against merchant plans. Charges are triggered
//! permissionlessly when due, debiting the subscriber's vault balance and
//! splitting proceeds between merchant, protocol fees, and optional keeper tips.
//!
//! ## Authorization and cross-network replay (#440)
//!
//! Every mutating entry point authorizes its signer with the host's
//! `require_auth`; none accepts a signature as an argument or verifies one
//! itself. What a signer signs for `require_auth` is the hash of a
//! `HashIdPreimageSorobanAuthorization`, which carries the network id
//! (SHA-256 of the network passphrase), a single-use nonce, an expiration
//! ledger and the exact contract, function and arguments. An authorization
//! signed for testnet therefore commits to testnet's passphrase and fails on
//! mainnet, and the reverse.
//!
//! Keep it that way: an entry point that verified a signature over its own
//! arguments (an ed25519 or secp256 check in contract code) would sit outside that envelope
//! and need to bind the network id, this contract's address and a nonce by
//! hand. `cross_network_replay` in the tests forges a cross-network
//! authorization against subscriber entry points and fails if any accepts it,
//! and a source check there fails the build if a raw signature check appears.
//!
//! ## Roles (#424)
//!
//! | Role | Entry points |
//! |---|---|
//! | admin | `set_fee_bps`, `set_protocol_paused`, `pause_protocol`, `unpause_protocol`, `set_operator`, `remove_operator`, `propose_admin`, `upgrade_wasm` |
//! | operator | `charge_batch`, `set_charge_batch_limit` |
//!
//! Neither role includes the other. The admin may appoint itself operator.
//! `charge` stays permissionless, so billing never depends on the operator.
//!
//! ## Resource costs
//!
//! All storage TTLs are expressed in ledgers (~5s each). Instance storage
//! (configuration) uses a 30-day bump with a 29-day threshold. Persistent
//! storage (mandates, indexes) uses a 90-day bump with an 89-day threshold.
//!
//! | Entry point | Instance reads | Instance writes | Persistent reads | Persistent writes | Notes |
//! |---|---|---|---|---|---|
//! | `__constructor` | 0 | 6 (config keys) | 0 | 0 | Extends instance TTL |
//! | `subscribe` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace, optional retry window) | Plus registry grace read; extends TTLs |
//! | `subscribe_with_id` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace, optional retry window) | Explicit ID checked against tombstones; extends TTLs |
//! | `subscribe_at` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace, optional retry window) | Plus registry grace read; extends TTLs |
//! | `subscribe_with_deposit` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace, optional retry window) | Plus registry grace read and vault deposit; extends TTLs |
//! | `__constructor` | 0 | 7 (config keys) | 0 | 0 | Extends instance TTL |
//! | `subscribe` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 4–7 (Mandate, 3 index slots, 1 count, optional grace, optional retry window) | Plus registry grace read; extends TTLs |
//! | `subscribe_with_id` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 4–7 (Mandate, 3 index slots, 1 count, optional grace, optional retry window) | Explicit ID checked against tombstones; extends TTLs |
//! | `subscribe_at` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 4–7 (Mandate, 3 index slots, 1 count, optional grace, optional retry window) | Plus registry grace read; extends TTLs |
//! | `subscribe_with_deposit` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 4–7 (Mandate, 3 index slots, 1 count, optional grace, optional retry window) | Plus registry grace read and vault deposit; extends TTLs |
//! | `subscribe_batch` | 4 (config) | 1 (NextMandateId) | As `subscribe`, per subscriber | As `subscribe`, per subscriber | At most `MAX_SUBSCRIBE_BATCH` (#473); committed revenue recomputed once |
//! | `delete_mandate` | 0 | 0 | 1 (Mandate) | 1 (MandateTombstone, removes Mandate + side keys) | Terminal mandates only; extends tombstone TTL |
//! | `subscribe` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace; commitment is in Mandate) | Plus registry grace and commitment reads; extends TTLs |
//! | `subscribe_at` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace; commitment is in Mandate) | Plus registry grace and commitment reads; extends TTLs |
//! | `subscribe_with_deposit` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–8 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace; commitment is in Mandate) | Plus registry grace and commitment reads and vault deposit; extends TTLs |
//! | `charge` | 4 (config) | 0 | 2–4 (Mandate, Plan, Vault balance) | 2–3 (Mandate, Vault balance) | Vault debit; extends persistent TTLs |
//! | `subscribe` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–7 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace) | Plus registry grace read; extends TTLs |
//! | `subscribe_at` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–7 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace) | Plus registry grace read; extends TTLs |
//! | `subscribe_with_deposit` | 4 (config) | 1 (NextMandateId) | 1 (Plan) | 5–7 (Mandate, 3 index slots, 1 count, merchant position (#444), optional grace) | Plus registry grace read and vault deposit; extends TTLs |
//! | `charge` | 4 (config) | 0 | 2–6 (Mandate, mutable plan pause, Vault balance, optional dispute, optional spend limit/window) | 2–4 (Mandate, Vault balance, optional spend window) | Plan snapshot avoids a full plan read on non-completing charges; a disputed mandate is refused (#483) and a spend limit is enforced before the debit (#480) |
//! | `upgrade` | 4 (config) | 0 | 2–4 (Mandate, Plan, pause view) | 2–3 (Mandate, index slots) | Extends persistent TTLs; vault debit if prorated |
//! | `cancel` / `cancel_with_reason` | 0 | 0 | 1–3 (Mandate, merchant position, index slot) | 1–4 (Mandate, index, merchant position removed, closed-slot bitmask word) | Closing the merchant slot (#444) applies to mandates opened after it |
//! | `cancel_page` | 0 | 0 | ≤100 (index + Mandates) | ≤50 (Mandates) | Page ≤50, extends persistent TTLs |
//! | `propose_mandate_owner` | 0 | 0 | 1 (Mandate) | 1 (PendingMandateTransfer) | One packed entry (#445); extends persistent TTLs |
//! | `accept_mandate_owner` | 0 | 0 | 2–3 (PendingMandateTransfer, Mandate; a pre-#445 proposal also reads Position) | 3 (Mandate, index slots) | Extends persistent TTLs |
//! | `transfer_mandate` | 0 | 0 | 2–3 (Mandate, index slots, any PendingMandateTransfer) | 3 (Mandate, index slots) | Both subscribers sign (#471); extends persistent TTLs |
//! | `end_mandate` | 0 | 0 | 1–3 (Mandate, merchant position, index slot) | 1–4 (Mandate, index, merchant position removed, closed-slot bitmask word) | Closes the merchant slot like `cancel` (#444) |
//! | `set_paused` | 0 | 0 | 1 (Mandate) | 1 (Mandate) | Extends persistent TTL |
//! | `pause_until` | 0 | 0 | 1 (Mandate) | 1 (Mandate) | Extends persistent TTL |
//! | `refund` | 0 | 0 | 1 (Mandate) | 1 (Mandate) | Token transfer merchant→subscriber |
//! | `set_seats` | 0 | 0 | 1 (Mandate) | 1 (Mandate) | Extends persistent TTL |
//! | `set_fee_bps` | 4 (Admin, FeeBps, MinFeeDelay, PendingFee) | 1–2 (PendingFee, FeeBps) | 0 | 0 | Admin only, timelocked (#426); extends instance TTL |
//! | `activate_fee` | 2 (PendingFee, FeeBps) | 2 (FeeBps, PendingFee) | 0 | 0 | Permissionless once due (#426); extends instance TTL |
//! | `pending_fee` / `min_fee_delay` | 1 | 0 | 0 | 0 | |
//! | `set_operator` / `remove_operator` | 1–2 (Admin, Operator) | 1 (Operator) | 0 | 0 | Admin only (#424); extends instance TTL |
//! | `set_charge_batch_limit` | 1 (Operator) | 1 (ChargeBatchLimit) | 0 | 0 | Operator only (#424); extends instance TTL |
//! | `charge_batch` | As `charge`, per mandate | 0 | As `charge`, per mandate | As `charge`, per mandate | Operator only (#424); at most `MAX_CHARGE_BATCH` |
//! | `pause_protocol` / `unpause_protocol` | 2 (Admin, MandateCreationPaused) | 0–1 (MandateCreationPaused) | 0 | 0 | Admin only (#425); extends instance TTL |
//! | `set_protocol_paused` | 2 (Admin, ProtocolPaused) | 0–1 (ProtocolPaused) | 0 | 0 | Admin only, extends instance TTL |
//! | `protocol_paused` | 1 (ProtocolPaused) | 0 | 0 | 0 | |
//! | `extend_merchant_mandates_ttl` | 0 | 0 | ≤103 (count, ≤2 closed-slot words, index slots and Mandates of positions not closed) | 0 | TTL bumps only; page ≤50; skips closed positions unread (#444) |
//! | `get_mandate` | 0 | 0 | 1 (Mandate) | 0 | |
//! | `estimated_end` | 0 | 0 | 1 (Mandate) | 0 | |
//! | `is_due` | 0 | 0 | 1–2 (Mandate, Plan) | 0 | |
//! | `quote_upgrade` | 2 (PlanRegistry, ProtocolPaused) | 0 | 2–3 (Mandate, Plan, seat count) | 0 | Same checks as `upgrade` (#427) |
//! | `cancel_plan_mandates` | 1 (PlanRegistry) | 0 | ≤50 (index slots + Mandates) | ≤25 Mandates + cursor, seat count, revenue | Registry only (#428) |
//! | `cancel_deleted_plan_page` | 0 | 0 | ≤50 (index slots + Mandates) | ≤25 Mandates + cursor, seat count | Permissionless (#428) |
//! | `quote_charge` | 0 | 0 | 1–3 (Mandate, Plan, retry window) | 0 | |
//! | `estimate_storage_cost` | 0 | 0 | 0 | 0 | Pure view (#487); no storage access |
//! | `is_in_grace_period` | 0 | 0 | 1–2 (Mandate, MandateGracePeriod) | 0 | |
//! | `notify_upcoming_charge` | 1 (PlanRegistry) | 0 | 2 (Mandate, ChargeNoticeSent) + registry notice and pause reads | 1 (ChargeNoticeSent) | Permissionless (#437); emits ChargeUpcoming once per cycle |
//! | `can_notify_upcoming_charge` | 1 (PlanRegistry) | 0 | 2 (Mandate, ChargeNoticeSent) + registry notice and pause reads | 0 | |
//! | `mandate_grace_period` | 0 | 0 | 2 (Mandate, MandateGracePeriod) | 0 | |
//! | `mandate_minimum_commitment` | 0 | 0 | 1 (Mandate) | 0 | |
//! | `due_mandates` | 0 | 0 | ≤102 (≤2 closed-slot words, index + Mandates of positions not closed) | 0 | Page ≤50; cancelled mandates are skipped unread (#444) |
//! | `committed_per_period` | 0 | 0 | ≤50 (index + Mandates) | 0 | Page ≤50 |
//! | `plan_committed_per_period` | 0 | 0 | 1 (PlanCommittedRevenue) | 0 | |
//! | `subscriber_mandate_count` | 0 | 0 | 1 (count) | 0 | |
//! | `subscriber_mandates` | 0 | 0 | ≤50 (index) | 0 | Page ≤50 |
//! | `subscriber_mandate_summaries` | 0 | 0 | ≤100 (index + Mandates) | 0 | Page ≤50 |
//! | `merchant_mandate_count` | 0 | 0 | 1 (count) | 0 | |
//! | `merchant_mandates` | 0 | 0 | ≤50 (index) | 0 | Page ≤50 |
//! | `plan_mandate_count` | 0 | 0 | 1 (count) | 0 | |
//! | `plan_mandates` | 0 | 0 | ≤50 (index) | 0 | Page ≤50 |
//! | `plan_subscriber_count` | 0 | 0 | 1 (count) | 0 | |
//! | `set_max_charges` | 0 | 0 | 1 (Mandate) | 1–2 (Mandate, index) | Extends persistent TTL |
//! | `set_spend_limit` | 0 | 0 | 1 (Mandate) | 1–2 (`MandateSpendLimit`, `MandateSpendWindow`) | Subscriber only (#480); extends persistent TTL |
//! | `mandate_spend_limit` | 0 | 0 | 1 (`MandateSpendLimit`) | 0 | View (#480) |
//! | `dispute_charge` | 0 | 0 | 2 (Mandate, `MandateDispute`) | 1 (`MandateDispute`) | Subscriber only (#483); extends persistent TTL |
//! | `resolve_dispute` | 0 | 0 | 2 (Mandate, `MandateDispute`) | 1–2 (Mandate, removes dispute) | Merchant only (#483); token transfer to the subscriber when refunding |
//! | `finalize_dispute` | 0 | 0 | 2 (`MandateDispute`, Mandate) | 1–2 (Mandate, removes dispute) | Permissionless once the timeout passed (#483) |
//! | `set_dispute_timeout` | 1 (Admin) | 1 (`DisputeTimeout`) | 0 | 0 | Admin only (#483); extends instance TTL |
//! | `mandate_dispute` / `dispute_timeout` | 0 | 0 | 1 | 0 | Views (#483) |
//! | `upgrade_wasm` | 1 (Admin) | 0 | 0 | 0 | Extends instance TTL |
//! | `next_mandate_id` | 1 (NextMandateId) | 0 | 0–N (tombstone/mandate check) | 0 | |
//! | `is_mandate_tombstoned` | 0 | 0 | 1 (MandateTombstone) | 0 | |
//! | `fee_bps` | 1 (FeeBps) | 0 | 0 | 0 | |
//! | `propose_admin` | 1 (Admin) | 1 (PendingAdmin) | 0 | 0 | Extends instance TTL |
//! | `accept_admin` | 2 (Admin, PendingAdmin) | 1 (Admin) | 0 | 0 | Removes PendingAdmin; extends instance TTL |
//! | `admin` | 1 (Admin) | 0 | 0 | 0 | |
//! | `plan_registry` | 1 (PlanRegistry) | 0 | 0 | 0 | |
//! | `vault` | 1 (Vault) | 0 | 0 | 0 | |

#![no_std]
#![deny(missing_docs)]
// `deny`, not `forbid`: soroban-sdk's #[contractimpl] expansion carries its
// own #[allow(unsafe_code)], which `forbid` cannot be overridden by. `deny`
// still fails the build on any unsafe block written in this crate.
#![deny(unsafe_code)]

mod charge;
#[allow(missing_docs)]
mod error;
#[allow(missing_docs)]
mod events;
#[allow(missing_docs)]
mod interfaces;
mod lifecycle;
#[allow(missing_docs)]
mod storage_keys;
#[allow(missing_docs)]
mod types;
mod views;

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_errors;
#[cfg(test)]
mod test_events;
#[cfg(test)]
mod test_fuzz;
#[cfg(test)]
mod test_zero_address;

pub use error::Error;
pub use events::{
    AdminOperationApproved, AdminOperationExecuted, AdminOperationProposed, AdminSignersSet,
    Cancelled, ChargeBatchLimitChanged, ChargeFailed, ChargeReceipt, ChargeUpcoming, Charged,
    CommittedRevenueChanged, ContractUpgraded, DiscountAttached, DisputeOpened, DisputeResolved,
    DisputeTimeoutChanged, EarlyTerminationCharged, ExtraChargeCapChanged, ExtraCharged,
    FeeActivated, FeePending, GracePeriodStarted,
    MandateActivated, MandateCancelled, MandateCompleted, MandateDeleted, MandateEnded,
    MandateTransferred, MandateUpdated, MandateUpgraded, MarkedPastDue, MaxChargesChanged,
    OperatorChanged, PartialCharge, PastDueExpired, PauseChanged, ProtocolPauseChanged,
    ProtocolPaused, ProtocolUnpaused, ReferralPaid, Refunded, SeatsChanged, SpendLimitChanged,
    SpendLimitReached, Subscribed, Upgraded, UsageReported,
};
pub use interfaces::{PlanRegistryClient, VaultClient};
pub use types::{
    AdminOperation, BatchChargeResult, ChargeQuote, ChargeResult, ChargeSimulation, ContractHealth,
    DataKey, Dispute, DisputeOutcome, EarlyTerminationTerms, EstimatedEnd, LegacyMandate, Mandate,
    MandateStatus, MandateSummary, MandateTerms, PendingFee, PendingMandateTransfer, PendingOperation,
    Plan, PlanChargeTerms, PlanSnapshot, ProrationQuote, SpendLimit, SpendWindow, UpgradeRecord,
};

use payflow_shared::{EVENT_SCHEMA_VERSION, MAX_KEEPER_BPS, MAX_REFERRAL_BPS};
use soroban_sdk::{
    contract, contractimpl, token, Address, BytesN, ContractExecutable, Env, String, Symbol,
    TryFromVal, Val, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
const PERSIST_BUMP: u32 = 90 * DAY_IN_LEDGERS;
const PERSIST_THRESHOLD: u32 = PERSIST_BUMP - DAY_IN_LEDGERS;

/// Basis-point denominator. All fee math is integer basis points; the contract
/// contains no floating point arithmetic.
pub const BPS_DENOMINATOR: i128 = 10_000;

/// Hard ceiling on the protocol fee: 10%. Prevents an admin from setting a
/// confiscatory fee on mandates that are already open. Shared with the plan
/// registry so a per-plan fee override cannot exceed the same policy ceiling.
pub use payflow_shared::MAX_FEE_BPS;

/// Fee-change delay used by a contract upgraded in place from a version without
/// one, and the `scripts/deploy.sh` default: 72 hours of 5-second ledgers
/// (#426).
pub const DEFAULT_MIN_FEE_DELAY: u32 = 3 * DAY_IN_LEDGERS;

/// Hard ceiling on the `charge_batch` limit (#424). The binding constraint is
/// the network's 16 KiB of contract events per transaction: a plain charge
/// publishes about 3.4 KiB, so a fifth one would not fit. Four fit only when
/// they are plain: referrals, completed mandates and the vault's low-balance
/// alerts (#472) add events, and a batch that outgrows the limit fails as a
/// whole and has to be split.
pub const MAX_CHARGE_BATCH: u32 = 4;

/// `charge_batch` limit until the operator sets one (#424). Fits even when
/// every charge also pays a referral, completes its mandate, emits the
/// [`MandateExpiring`] notice (#486) and raises a low-balance alert (#472):
/// a completing charge publishes about 5.8 KiB of events, so three of them
/// would exceed the network's 16 KiB limit.
pub const DEFAULT_CHARGE_BATCH: u32 = 2;

/// Most mandates one `subscribe_batch` may open (#473). As for
/// [`MAX_CHARGE_BATCH`], the binding constraint is the network's 16 KiB of
/// contract events per transaction: a mandate publishes about 2 KiB, so an
/// eighth one would not fit.
pub const MAX_SUBSCRIBE_BATCH: u32 = 7;

/// Largest page the index getters return. Each index position is its own
/// storage entry, and a transaction may touch at most 100 entries in total,
/// so a page of 50 leaves room for the entries the caller reads alongside it.
pub const MAX_PAGE: u32 = 50;

/// Cancellation code reported by [`Subscription::cancel`] and
/// [`Subscription::cancel_page`]: the subscriber gave no reason. Also accepted
/// by [`Subscription::cancel_with_reason`], so a client that always sends a
/// code can still let the subscriber skip the question.
pub const CANCEL_REASON_NONE: u32 = 0;
/// Cancellation code: the subscription cost more than the subscriber is
/// willing to pay.
pub const CANCEL_REASON_TOO_EXPENSIVE: u32 = 1;
/// Cancellation code: the subscriber stopped using the service.
pub const CANCEL_REASON_NOT_USING: u32 = 2;
/// Cancellation code: the service is missing something the subscriber needs.
pub const CANCEL_REASON_MISSING_FEATURE: u32 = 3;
/// Cancellation code: the subscriber was unhappy with the quality of the
/// service.
pub const CANCEL_REASON_SERVICE_QUALITY: u32 = 4;
/// Cancellation code: anything the codes above do not describe.
pub const CANCEL_REASON_OTHER: u32 = 5;
/// Highest documented cancellation code. The set is closed: a code above it is
/// rejected with [`Error::InvalidCancelReason`] and leaves the mandate
/// untouched, so an indexer can map every [`Cancelled`] event without a
/// catch-all branch.
pub const MAX_CANCEL_REASON: u32 = CANCEL_REASON_OTHER;

/// `MandateCancelled.reason` for a mandate whose plan was deleted (#428).
pub const CANCELLED_PLAN_DELETED: &str = "plan_deleted";

/// Most mandate index positions one call scans when cancelling a deleted
/// plan's mandates (#428). Smaller than [`MAX_PAGE`] because the first page
/// shares its transaction with the registry's own deletion.
pub const MAX_PLAN_CANCEL_PAGE: u32 = 25;

/// How far ahead of the current ledger timestamp billing may be scheduled
/// with `subscribe_at`: one year, in seconds. Far ahead enough to set up an
/// annual subscription in advance, close enough that a mandate cannot be
/// scheduled so far out that the subscriber forgets it exists.
pub const MAX_START_OFFSET: u64 = 365 * 24 * 60 * 60;

/// Nominal Stellar ledger close time, used only to translate a timestamp into
/// an expected ledger sequence for display (#287).
pub const SECONDS_PER_LEDGER: u64 = 5;

/// Largest admin multisig signer set accepted by `configure_admin_signers`
/// (#478). Bounds instance-storage size and approval iteration cost.
pub const MAX_ADMIN_SIGNERS: u32 = 20;

/// Ledgers a dispute waits for the merchant to answer before anyone may
/// finalize it (#483): fourteen days of 5-second ledgers. Used until the admin
/// calls `set_dispute_timeout`.
pub const DEFAULT_DISPUTE_TIMEOUT_LEDGERS: u32 = 14 * DAY_IN_LEDGERS;

/// Hard ceiling on the configurable dispute timeout (#483): one year of
/// ledgers. A merchant can never park a dispute longer than this, and the
/// subscriber's mandate cannot be frozen indefinitely by a long window.
pub const MAX_DISPUTE_TIMEOUT_LEDGERS: u32 = 365 * DAY_IN_LEDGERS;

// Interface changes are published as spec JSON under `spec/` by CI. A PR that
// changes a contract's public interface must update the committed spec file
// and be labelled `interface-change`; list the change under `Unreleased` in
// CHANGELOG.md and note any follow-up issues for payflow-backend,
// payflow-frontend and payflow-docs in the PR.

#[allow(missing_docs)]
mod contract {
    use super::{
        contract, contractimpl, token, Address, AdminOperation, AdminOperationApproved,
        AdminOperationExecuted, AdminOperationProposed, AdminSignersSet, BatchChargeResult, BytesN,
        Cancelled, ChargeBatchLimitChanged, ChargeFailed, ChargeQuote, ChargeReceipt, ChargeResult,
        ChargeSimulation, ChargeUpcoming, Charged, CommittedRevenueChanged, ContractExecutable,
        ContractHealth, ContractUpgraded, DataKey, DiscountAttached, Dispute, DisputeOpened,
        DisputeOutcome, DisputeResolved, DisputeTimeoutChanged, EarlyTerminationCharged,
        EarlyTerminationTerms, Env, Error, EstimatedEnd, ExtraChargeCapChanged, ExtraCharged,
        FeeActivated, FeePending, GracePeriodStarted, LegacyMandate, Mandate,
        MandateActivated, MandateCancelled, MandateCompleted, MandateDeleted, MandateEnded,
        MandateStatus, MandateSummary, MandateTerms, MandateTransferred, MandateUpdated,
        MandateUpgraded, MarkedPastDue, MaxChargesChanged, OperatorChanged, PartialCharge,
        PastDueExpired, PauseChanged, PendingFee, PendingMandateTransfer, PendingOperation, Plan,
        PlanChargeTerms, PlanRegistryClient, PlanSnapshot, ProrationQuote, ProtocolPauseChanged,
        ProtocolPaused, ProtocolUnpaused, ReferralPaid, Refunded, SeatsChanged, SpendLimit,
        SpendLimitChanged, SpendLimitReached, SpendWindow, String, Subscribed, Symbol, TryFromVal,
        UpgradeRecord, Upgraded, UsageReported, Val, VaultClient, Vec, BPS_DENOMINATOR,
        CANCELLED_PLAN_DELETED, CANCEL_REASON_NONE, CLOSED_SLOT_WORD_BITS, DEFAULT_CHARGE_BATCH,
        DEFAULT_DISPUTE_TIMEOUT_LEDGERS, DEFAULT_MIN_FEE_DELAY, EVENT_SCHEMA_VERSION, INSTANCE_BUMP,
        INSTANCE_THRESHOLD, MAX_ADMIN_SIGNERS, MAX_CANCEL_REASON, MAX_CHARGE_BATCH,
        MAX_DISPUTE_TIMEOUT_LEDGERS, MAX_FEE_BPS, MAX_KEEPER_BPS, MAX_PAGE, MAX_PLAN_CANCEL_PAGE,
        MAX_REFERRAL_BPS, MAX_START_OFFSET, MAX_SUBSCRIBE_BATCH, PERSIST_BUMP, PERSIST_THRESHOLD,
        SECONDS_PER_LEDGER,
    };
    use payflow_common::{
        estimated_last_due, load_instance_or_err, load_or_err, next_due_at, prorated_upgrade,
    };

    /// Billing engine for pull-based recurring payments.
    ///
    /// Classic Stellar has no pull-payment primitive: a payment must be pushed by
    /// the account that holds the funds. This contract supplies the missing half.
    /// A subscriber opens a `Mandate` once, and thereafter any caller may trigger
    /// `charge` when the mandate falls due. The mandate is the only thing standing
    /// between a merchant and a subscriber's balance, and it is bounded on every
    /// axis the subscriber cares about: fixed amount, fixed period, capped count,
    /// and cancellable after any minimum commitment frozen into the mandate.
    #[contract]
    pub struct Subscription;

    #[contractimpl]
    impl Subscription {
        /// This contract's name and version, as `name@semver`, for example
        /// `payflow-subscription@1.0.0`. Both parts come from Cargo at compile
        /// time (#423). [`ContractHealth::version`] stays the bare semver.
        pub fn version(env: Env) -> String {
            String::from_str(
                &env,
                concat!(env!("CARGO_PKG_NAME"), "@", env!("CARGO_PKG_VERSION")),
            )
        }

        /// Estimate the XLM rent, in stroops, of the storage a Payflow
        /// operation creates (#487): publishing a plan, opening a vault
        /// balance or opening a mandate.
        ///
        /// A pure view: it reads nothing from storage, writes nothing and
        /// charges no authorization, so a UI can call it before a user signs
        /// and show the expected cost. It covers the rent of the entries the
        /// operation writes for their 90-day lifetime, and nothing else. See
        /// [`payflow_common::estimate_storage_cost`] for the model.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits no events.
        pub fn estimate_storage_cost(operation: payflow_common::StorageOperation) -> i128 {
            payflow_common::estimate_storage_cost(operation)
        }

        /// Read-only deployment identity and linked contract addresses.
        pub fn health(env: Env) -> Result<ContractHealth, Error> {
            let registry = Self::cfg_address(&env, DataKey::PlanRegistry)?;
            let vault = Self::cfg_address(&env, DataKey::Vault)?;
            Ok(ContractHealth {
                version: String::from_str(&env, env!("CARGO_PKG_VERSION")),
                registry: Some(registry),
                vault: Some(vault),
                subscription: None,
                token: None,
            })
        }

        /// Runs once, in the same transaction that deploys the contract. With a
        /// separate `initialize` call, anyone watching the ledger could call it
        /// between the deploy and the owner's own call and make themselves admin.
        ///
        /// `min_fee_delay` is the fewest ledgers between scheduling a fee change
        /// and it taking effect (#426); it cannot be changed afterwards.
        ///
        /// # Auth
        /// None (invoked during deployment).
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::FeeTooHigh`] if `fee_bps > MAX_FEE_BPS`, or
        /// [`Error::InvalidAddress`] if `plan_registry` or `vault` is this
        /// contract, or if `vault` equals `plan_registry`.
        pub fn __constructor(
            env: Env,
            admin: Address,
            plan_registry: Address,
            vault: Address,
            fee_bps: u32,
            fee_to: Address,
            min_fee_delay: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&admin, &plan_registry, &vault, &fee_to],
                Error::InvalidAddress,
            )?;
            if fee_bps > MAX_FEE_BPS {
                return Err(Error::FeeTooHigh);
            }
            let self_addr = env.current_contract_address();
            if plan_registry == self_addr || vault == self_addr || vault == plan_registry {
                return Err(Error::InvalidAddress);
            }

            let s = env.storage().instance();
            s.set(&DataKey::Admin, &admin);
            s.set(&DataKey::PlanRegistry, &plan_registry);
            s.set(&DataKey::Vault, &vault);
            s.set(&DataKey::FeeBps, &fee_bps);
            s.set(&DataKey::FeeTo, &fee_to);
            s.set(&DataKey::NextMandateId, &1u64);
            s.set(&DataKey::MinFeeDelay, &min_fee_delay);
            s.extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        /// Open a mandate against a published plan.
        ///
        /// The plan's terms and the subscriber's selected token are copied into
        /// the mandate here and never re-read, so a merchant cannot change the
        /// price or settlement token of a subscription after the fact.
        /// The first charge is due immediately: this is `subscribe_at(..., now)`.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Subscribed`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidMaxTotal`] if `max_total < 0`,
        /// [`Error::MinimumCommitmentNotMet`] if `max_charges` or `max_total`
        /// would let this mandate end before its plan's commitment,
        /// Returns [`Error::TokenNotAccepted`] if `token` is not accepted by the
        /// plan, [`Error::InvalidMaxTotal`] if `max_total < 0`,
        /// [`Error::PlanInactive`] if the target plan is inactive,
        /// [`Error::PlanExpired`] if its expiry ledger has been reached
        /// (#479), or [`Error::NotInitialized`] if configuration keys are
        /// missing.
        pub fn subscribe(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            referrer: Option<Address>,
        ) -> Result<u64, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &token],
                Error::InvalidAddress,
            )?;
            payflow_common::validate_optional_address(
                &env,
                referrer.as_ref(),
                Error::InvalidAddress,
            )?;
            let now = env.ledger().timestamp();
            Self::subscribe_at(
                env,
                subscriber,
                plan_id,
                token,
                max_charges,
                max_total,
                now,
                None,
                referrer,
            )
        }

        /// Open a mandate against a published plan with an explicitly requested
        /// `mandate_id` (#368).
        ///
        /// Behaves like [`Subscription::subscribe`], except the caller chooses
        /// the mandate ID instead of using `NextMandateId`. Rejects `0`
        /// ([`Error::InvalidMandateId`]), any tombstoned ID from a previously
        /// deleted mandate ([`Error::MandateIdTombstoned`]), and any ID
        /// currently held by an existing mandate
        /// ([`Error::MandateAlreadyExists`]).
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Subscribed`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidMandateId`] if `mandate_id == 0`,
        /// [`Error::MandateIdTombstoned`] if `mandate_id` has been tombstoned,
        /// [`Error::MandateAlreadyExists`] if `mandate_id` already exists,
        /// [`Error::TokenNotAccepted`] if `token` is not accepted by the plan,
        /// [`Error::InvalidMaxTotal`] if `max_total < 0`,
        /// [`Error::PlanInactive`] if the target plan is inactive, or
        /// [`Error::NotInitialized`] if configuration keys are missing.
        #[allow(clippy::too_many_arguments)]
        pub fn subscribe_with_id(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            mandate_id: u64,
            max_charges: u32,
            max_total: i128,
            referrer: Option<Address>,
        ) -> Result<u64, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &token],
                Error::InvalidAddress,
            )?;
            payflow_common::validate_optional_address(
                &env,
                referrer.as_ref(),
                Error::InvalidAddress,
            )?;
            subscriber.require_auth();
            Self::require_creation_open(&env)?;
            let now = env.ledger().timestamp();
            Self::do_subscribe_at(
                env,
                subscriber,
                plan_id,
                token,
                max_charges,
                max_total,
                now,
                None,
                referrer,
                Some(mandate_id),
            )
        }

        /// Fund the vault and open a mandate in one transaction, so a new
        /// subscriber signs once instead of signing a deposit and then a
        /// subscribe — the gap between the two is where sign-ups were lost.
        ///
        /// The subscriber's one `require_auth` at the top is the only signature
        /// needed: the nested `vault.deposit` (and the token transfer it makes)
        /// run as sub-invocations of this same authorization, and the mandate
        /// is then created through the normal `subscribe_at` path (start =
        /// now), so it carries the full, current mandate terms.
        ///
        /// Atomic by construction: if the deposit fails the whole invocation
        /// aborts and no mandate is created; if mandate creation then fails,
        /// the deposit is rolled back with it.
        ///
        /// (Merged from #134, extended with `max_total` for parity with the
        /// current `subscribe`, which #134 predated.)
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Errors
        /// As `subscribe`, plus any error the vault's `deposit` can return.
        #[allow(clippy::too_many_arguments)]
        pub fn subscribe_with_deposit(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            deposit: i128,
            referrer: Option<Address>,
        ) -> Result<u64, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &token],
                Error::InvalidAddress,
            )?;
            payflow_common::validate_optional_address(
                &env,
                referrer.as_ref(),
                Error::InvalidAddress,
            )?;
            subscriber.require_auth();
            Self::require_creation_open(&env)?;

            let registry: Address = Self::cfg_address(&env, DataKey::PlanRegistry)?;
            let plan = Self::read_plan(&env, &registry, plan_id)?;
            if !Self::plan_accepts_token(&plan, &token) {
                return Err(Error::TokenNotAccepted);
            }

            let vault_addr: Address = Self::cfg_address(&env, DataKey::Vault)?;
            if VaultClient::new(&env, &vault_addr)
                .try_deposit(&subscriber, &token, &deposit)
                .is_err()
            {
                return Err(Error::VaultCallFailed);
            }

            let now = env.ledger().timestamp();
            Self::do_subscribe_at(
                env,
                subscriber,
                plan_id,
                token,
                max_charges,
                max_total,
                now,
                None,
                referrer,
                None,
            )
        }

        /// Open a mandate whose first charge falls due at `start` rather than
        /// now, so a subscriber can set up billing ahead of time.
        ///
        /// `start` must be the current ledger timestamp or later, and no more
        /// than `MAX_START_OFFSET` (one year) after it: a mandate may be
        /// scheduled in advance, but neither backdated nor locked away in the
        /// distant future. Everything else is identical to `subscribe` — the
        /// plan's terms are copied into the mandate and never re-read — and
        /// `Subscribed` carries `start` as `next_charge`, so indexers learn when
        /// billing begins from the event alone.
        ///
        /// `start_ledger` optionally schedules mandate activation at a ledger
        /// sequence (#508): before that ledger, `charge`, `charge_batch` and
        /// `charge_extra` fail with [`Error::NotYetActive`] even when the
        /// mandate is otherwise due. `None` leaves the mandate active from
        /// creation. The mandate emits [`MandateActivated`] on its first
        /// settled charge when a `start_ledger` was set.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Subscribed`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidStart`] if `start` is before the current
        /// ledger timestamp or more than `MAX_START_OFFSET` after it, or if
        /// `start_ledger` is before the current ledger sequence,
        /// [`Error::InvalidMaxTotal`] if `max_total < 0`,
        /// [`Error::MinimumCommitmentNotMet`] if `max_charges` or `max_total`
        /// would let this mandate end before its plan's commitment, [`Error::PlanInactive`]
        /// [`Error::TokenNotAccepted`] if `token` is not accepted by the plan,
        /// [`Error::InvalidMaxTotal`] if `max_total < 0`, [`Error::PlanInactive`]
        /// if the target plan is inactive, or [`Error::NotInitialized`] if
        /// configuration keys are missing.
        #[allow(clippy::too_many_arguments)]
        pub fn subscribe_at(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            start: u64,
            start_ledger: Option<u32>,
            referrer: Option<Address>,
        ) -> Result<u64, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &token],
                Error::InvalidAddress,
            )?;
            payflow_common::validate_optional_address(
                &env,
                referrer.as_ref(),
                Error::InvalidAddress,
            )?;
            subscriber.require_auth();
            Self::require_creation_open(&env)?;
            Self::do_subscribe_at(
                env,
                subscriber,
                plan_id,
                token,
                max_charges,
                max_total,
                start,
                start_ledger,
                referrer,
                None,
            )
        }

        /// Open one mandate per subscriber against the same plan in a single
        /// transaction, for onboarding many accounts at once (#473).
        ///
        /// Each mandate is exactly what `subscribe` would have created: the
        /// caps and `referrer` apply to every mandate separately, each
        /// subscriber's own vault balance must cover the first charge, and the
        /// first charge is due immediately.
        ///
        /// Atomic: if any subscriber cannot be subscribed, the call fails with
        /// that error and no mandate is created. Returns the mandate IDs in the
        /// order of `subscribers`.
        ///
        /// # Auth
        /// Requires authorization from every address in `subscribers`. Each
        /// one signs the whole call, so nobody can be added to, or moved
        /// between, batches they did not sign.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Subscribed`] per mandate, then at
        /// most one [`CommittedRevenueChanged`] per accepted token.
        ///
        /// # Errors
        /// Returns [`Error::EmptyBatch`] if `subscribers` is empty,
        /// [`Error::BatchTooLarge`] if it holds more than
        /// [`MAX_SUBSCRIBE_BATCH`] addresses, [`Error::DuplicateSubscriber`] if
        /// an address appears twice, and otherwise the same errors as
        /// `subscribe` for the first subscriber that fails.
        #[allow(clippy::too_many_arguments)]
        pub fn subscribe_batch(
            env: Env,
            subscribers: Vec<Address>,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            referrer: Option<Address>,
        ) -> Result<Vec<u64>, Error> {
            payflow_common::validate_address(&env, &token, Error::InvalidAddress)?;
            payflow_common::validate_optional_address(
                &env,
                referrer.as_ref(),
                Error::InvalidAddress,
            )?;
            // Bound the list before walking it.
            if subscribers.is_empty() {
                return Err(Error::EmptyBatch);
            }
            if subscribers.len() > MAX_SUBSCRIBE_BATCH {
                return Err(Error::BatchTooLarge);
            }
            payflow_common::validate_address_list(&env, &subscribers, Error::InvalidAddress)?;
            for (i, subscriber) in (0u32..).zip(subscribers.iter()) {
                // `first_index_of` finds an earlier copy if there is one. The
                // host would trap on authorizing one address twice in a call.
                if subscribers.first_index_of(&subscriber) != Some(i) {
                    return Err(Error::DuplicateSubscriber);
                }
                subscriber.require_auth();
            }
            Self::require_creation_open(&env)?;

            let now = env.ledger().timestamp();
            let mut mandate_ids = Vec::new(&env);
            for subscriber in subscribers.iter() {
                // An error here fails the invocation, and the host then rolls
                // back the mandates already opened by this loop.
                mandate_ids.push_back(Self::open_mandate(
                    env.clone(),
                    subscriber,
                    plan_id,
                    token.clone(),
                    max_charges,
                    max_total,
                    now,
                    None,
                    referrer.clone(),
                    None,
                )?);
            }
            Self::recompute_committed_revenue(&env, plan_id);
            Ok(mandate_ids)
        }

        /// `open_mandate` for a single sign-up: also refreshes the plan's
        /// committed revenue.
        #[allow(clippy::too_many_arguments)]
        fn do_subscribe_at(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            start: u64,
            start_ledger: Option<u32>,
            referrer: Option<Address>,
            requested_id: Option<u64>,
        ) -> Result<u64, Error> {
            let id = Self::open_mandate(
                env.clone(),
                subscriber,
                plan_id,
                token,
                max_charges,
                max_total,
                start,
                start_ledger,
                referrer,
                requested_id,
            )?;
            Self::recompute_committed_revenue(&env, plan_id);
            Ok(id)
        }

        /// Core mandate creation shared by `subscribe_at` (which authorizes the
        /// subscriber first), `subscribe_with_id` (which authorizes and passes an
        /// explicit `requested_id`), `subscribe_with_deposit` (whose single
        /// top-level `require_auth` already covers it — re-authorizing here
        /// would add a second, uncovered auth entry), and `subscribe_batch`
        /// (which authorizes every subscriber first). Not a contract entry
        /// point: it performs no authorization of its own.
        ///
        /// Leaves the plan's committed revenue stale: that scan covers the
        /// whole plan, so the caller runs `recompute_committed_revenue` once
        /// after opening all of its mandates.
        #[allow(clippy::too_many_arguments)]
        fn open_mandate(
            env: Env,
            subscriber: Address,
            plan_id: u64,
            token: Address,
            max_charges: u32,
            max_total: i128,
            start: u64,
            start_ledger: Option<u32>,
            referrer: Option<Address>,
            requested_id: Option<u64>,
        ) -> Result<u64, Error> {
            if max_total < 0 {
                return Err(Error::InvalidMaxTotal);
            }

            // `start - now` only after the past check, so it cannot underflow.
            let now = env.ledger().timestamp();
            if start < now || start - now > MAX_START_OFFSET {
                return Err(Error::InvalidStart);
            }
            if let Some(ledger) = start_ledger {
                if ledger < env.ledger().sequence() {
                    return Err(Error::InvalidStart);
                }
            }

            if let Some(req_id) = requested_id {
                if req_id == 0 {
                    return Err(Error::InvalidMandateId);
                }
                if Self::is_tombstoned(&env, req_id) {
                    return Err(Error::MandateIdTombstoned);
                }
                if Self::has_mandate(&env, req_id) {
                    return Err(Error::MandateAlreadyExists);
                }
            }

            let registry: Address = Self::cfg_address(&env, DataKey::PlanRegistry)?;
            let plan = Self::read_plan(&env, &registry, plan_id)?;
            let trial_period_secs = Self::read_plan_trial_period(&env, &registry, plan_id);
            let setup_fee = Self::read_plan_setup_fee(&env, &registry, plan_id);
            if !Self::plan_accepts_token(&plan, &token) {
                return Err(Error::TokenNotAccepted);
            }

            // A plan that is switched off, or whose availability window has
            // passed, accepts no new subscribers. Existing mandates never
            // re-read the plan, so both checks only ever stop new sign-ups.
            if !plan.active || (plan.available_until != 0 && now >= plan.available_until) {
                return Err(Error::PlanInactive);
            }

            // The same for a plan whose expiry ledger has been reached
            // (#479). Rejecting here rolls the whole transaction back,
            // including the registry's one-time `PlanExpired` announcement
            // from the `get_plan` above, so that event fires on the first
            // later access that succeeds. Mandates opened before the expiry
            // never re-read it and keep charging.
            if let Some(expiry) = Self::read_plan_expiry_ledger(&env, &registry, plan_id) {
                if env.ledger().sequence() >= expiry {
                    return Err(Error::PlanExpired);
                }
            }

            // A plan scheduled to activate at a future ledger (#216) refuses
            // new sign-ups until that ledger is reached. Existing mandates
            // are unaffected, exactly as for expiry above.
            if let Some(activation) = Self::read_plan_activation_ledger(&env, &registry, plan_id) {
                if env.ledger().sequence() < activation {
                    return Err(Error::PlanNotYetActive);
                }
            }

            // Seat cap (from #158): a plan with a non-zero `max_subscribers`
            // refuses a new mandate once that many are already open. The count
            // is maintained incrementally (inc here, dec when a mandate closes).
            let open = Self::plan_open_count(&env, plan_id);
            if plan.max_subscribers != 0 && open >= plan.max_subscribers {
                return Err(Error::PlanFull);
            }

            let next_id: u64 =
                load_instance_or_err(&env, &DataKey::NextMandateId, Error::NotInitialized)?;
            let (id, next_mandate_id) = if let Some(req_id) = requested_id {
                let updated = if req_id == next_id {
                    next_id.checked_add(1).ok_or(Error::AmountOverflow)?
                } else {
                    next_id
                };
                (req_id, updated)
            } else {
                let mut candidate = next_id;
                while Self::is_tombstoned(&env, candidate) || Self::has_mandate(&env, candidate) {
                    candidate = candidate.checked_add(1).ok_or(Error::AmountOverflow)?;
                }
                let updated = candidate.checked_add(1).ok_or(Error::AmountOverflow)?;
                (candidate, updated)
            };
            let vault_addr: Address = Self::cfg_address(&env, DataKey::Vault)?;
            let vault = VaultClient::new(&env, &vault_addr);
            let Ok(Ok(unreserved)) = vault.try_unreserved_balance(&subscriber, &token) else {
                return Err(Error::VaultCallFailed);
            };
            // The first debit is the plan price plus any one-time setup fee.
            let first_debit = plan
                .amount
                .checked_add(setup_fee)
                .ok_or(Error::AmountOverflow)?;
            if unreserved < first_debit {
                return Err(Error::InsufficientBalance);
            }

            // A trial pushes the first charge out by its length. A schedule
            // past u64::MAX is a schedule overflow, not an amount overflow.
            let first_charge = start
                .checked_add(trial_period_secs)
                .ok_or(Error::ScheduleOverflow)?;

            // Freeze the plan's current grace window into this mandate. The
            // registry is the source of truth, and existing mandates never
            // re-read it, so later plan edits cannot shorten a window an open
            // mandate was promised (#312).
            let grace_period_secs = Self::read_plan_grace_period(&env, &registry, plan_id)?;
            // Freeze the plan's early termination terms the same way (#475):
            // later plan edits never change the exit cost of an open mandate.
            let early_termination =
                Self::read_plan_early_termination(&env, &registry, plan_id);
            let minimum_commitment = Self::read_plan_minimum_commitment(&env, &registry, plan_id)
                .max(early_termination.minimum_periods);
            if minimum_commitment != 0 {
                if max_charges != 0 && max_charges < minimum_commitment {
                    return Err(Error::MinimumCommitmentNotMet);
                }
                let minimum_total = plan
                    .amount
                    .checked_mul(i128::from(minimum_commitment))
                    .ok_or(Error::AmountOverflow)?;
                if max_total != 0 && max_total < minimum_total {
                    return Err(Error::MinimumCommitmentNotMet);
                }
            }

            // A plan may carry its own promotional fee override, bounded by
            // MAX_FEE_BPS (#224). Without one, the protocol fee in force now
            // applies. Either way the chosen rate is frozen into this mandate.
            let plan_fee_bps = Self::read_plan_fee_bps(&env, &registry, plan_id);

            // Last fallible step, so a fee activated here is never left behind
            // by a sign-up that then fails.
            let fee_bps = match plan_fee_bps {
                Some(fee) => fee.min(MAX_FEE_BPS),
                None => Self::settle_fee(&env)?,
            };

            // The registry already caps this, but clamp again here: the mandate's
            // tip must never exceed MAX_KEEPER_BPS even if the registry contract
            // passed to this deployment does not enforce the cap.
            let keeper_bps = plan.keeper_bps.min(MAX_KEEPER_BPS);
            // Defensive clamp, same as keeper_bps: the referral share is frozen
            // into the mandate and can never exceed MAX_REFERRAL_BPS even if a
            // registry passed to this deployment failed to enforce the cap.
            let referral_bps = plan.referral_bps.min(MAX_REFERRAL_BPS);

            let mandate = Mandate {
                id,
                subscriber: subscriber.clone(),
                plan_id,
                merchant: plan.merchant.clone(),
                token: token.clone(),
                amount: plan.amount,
                period: plan.period,
                created_at: now,
                next_charge: first_charge,
                last_charge: 0,
                charges_made: 0,
                max_charges,
                fee_bps,
                keeper_bps,
                paused_until: 0,
                refunded: 0,
                seats: 1,
                max_total,
                total_spent: 0,

                max_pause_secs: 0,
                payout: plan.payout.clone(),
                referrer: referrer.clone(),
                referral_bps,
                minimum_commitment,
                status: MandateStatus::Active,
                discount_bps: 0,
                discount_charges: 0,
                max_amount: 0,
                extra_charge_cap: 0,
                extra_charge_merchant_received: 0,
                extra_charge_used: false,
                plan_snapshot: PlanSnapshot {
                    name: plan.name.clone(),
                    amount: plan.amount,
                    period: plan.period,
                },
                start_ledger,
            };

            Self::write_mandate(&env, &mandate);
            if grace_period_secs != 0 {
                Self::write_grace_period(&env, id, grace_period_secs);
            }
            // Freeze the plan's trial length and setup fee the same way
            // (#217): both are read once at sign-up, so a later plan edit
            // cannot change an open mandate's first charge.
            if trial_period_secs != 0 {
                Self::write_trial_period(&env, id, trial_period_secs);
            }
            if setup_fee != 0 {
                Self::write_setup_fee(&env, id, setup_fee);
            }
            if early_termination.fee_amount != 0 {
                let fee_key = DataKey::MandateEarlyTerminationFee(id);
                env.storage()
                    .persistent()
                    .set(&fee_key, &early_termination.fee_amount);
                env.storage()
                    .persistent()
                    .extend_ttl(&fee_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
            // Freeze the plan's retry window the same way (#343): the registry
            // is the source of truth at sign-up, and a later plan edit cannot
            // shorten what this mandate was promised.
            if let Some(ledgers) = plan.retry_window_ledgers {
                if ledgers != 0 {
                    Self::write_retry_window(&env, id, ledgers);
                }
            }
            Self::index_push(
                &env,
                DataKey::SubscriberMandateCount(subscriber.clone()),
                |i| DataKey::SubscriberMandate(subscriber.clone(), i),
                id,
            );
            let merchant_position = Self::index_push(
                &env,
                DataKey::MerchantMandateCount(plan.merchant.clone()),
                |i| DataKey::MerchantMandate(plan.merchant.clone(), i),
                id,
            );
            // Remembered so a cancellation can close this slot (#444).
            let position_key = DataKey::MandateMerchantSlot(id);
            env.storage()
                .persistent()
                .set(&position_key, &merchant_position);
            env.storage()
                .persistent()
                .extend_ttl(&position_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            // Per-plan index (from #134): hooked into subscribe_at — the single
            // mandate-creation path — so every sign-up route keeps it in sync.
            Self::index_push(
                &env,
                DataKey::PlanMandateCount(plan_id),
                |i| DataKey::PlanMandate(plan_id, i),
                id,
            );
            // Take a seat against the plan's cap (from #158); released when the
            // mandate is cancelled, ended or completed.
            Self::plan_open_inc(&env, plan_id);

            env.storage()
                .instance()
                .set(&DataKey::NextMandateId, &next_mandate_id);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            MandateUpdated {
                mandate_id: id,
                mandate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Subscribed {
                mandate_id: id,
                subscriber,
                merchant: plan.merchant,
                plan_id,
                max_total,
                amount: plan.amount,
                period: plan.period,
                next_charge: first_charge,
                max_charges,
                fee_bps,
                keeper_bps,
                referrer,
                referral_bps,
                minimum_commitment,
                start_ledger,
                trial_period_secs,
                setup_fee,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(id)
        }

        /// Execute a due charge.
        ///
        /// Open to any caller: the mandate itself is the authorization, so the
        /// merchant, a keeper bot, or the subscriber may all settle it. `keeper`
        /// must authorize this call, because the plan's tip is paid to it; that is
        /// the only signature required, and it grants no power over the mandate.
        /// Competing keepers are what keeps billing alive without trusting one
        /// operator to stay online.
        ///
        /// The tip is paid out of the merchant's share (see the plan's
        /// `keeper_bps`), so the subscriber is debited exactly `mandate.amount`
        /// whether or not a tip is paid, and the protocol fee is unaffected.
        ///
        /// `next_charge` advances to `now + period` rather than
        /// `next_charge + period`. A keeper outage therefore delays billing instead
        /// of accumulating a backlog that could drain a vault in one burst. The
        /// tradeoff is slow forward drift, which favours the subscriber.
        ///
        /// See [ADR 0005](../../docs/adr/0005-permissionless-charge.md) for a
        /// detailed explanation of why permissionless charging is safe and
        /// keeper operational guidance.
        ///
        /// # Auth
        /// Requires authorization from `keeper`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`], [`Charged`] and [`ChargeReceipt`], then
        /// [`PartialCharge`] if the vault could not cover the full price and
        /// the plan allows partial charges (#429). If this charge completes
        /// the mandate, also emits [`MandateCompleted`] and the structured
        /// [`MandateExpiring`] notice (#486).
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::MandateNotActive`] if the mandate is cancelled, completed,
        /// or otherwise not active,
        /// [`Error::NotYetActive`] if the ledger sequence is before the
        /// mandate's `start_ledger` (#508),
        /// [`Error::NotDue`] if the ledger timestamp is before `next_charge`,
        /// [`Error::MaxChargesReached`] if the mandate reached its cap,
        /// [`Error::PlanChargesPaused`] if the plan's merchant paused charging,
        /// or [`Error::AmountOverflow`] if math overflows.
        pub fn charge(env: Env, keeper: Address, mandate_id: u64) -> Result<ChargeResult, Error> {
            payflow_common::validate_address(&env, &keeper, Error::InvalidAddress)?;
            keeper.require_auth();
            Self::require_not_protocol_paused(&env)?;
            Self::do_charge(&env, keeper, mandate_id)
        }

        /// Charge several mandates in one transaction (#424).
        ///
        /// Each mandate is settled exactly as by `charge`, with `operator` as
        /// the keeper that receives any tip. One that cannot be charged is
        /// skipped with its error code in the result, and the rest still
        /// settle. Results are in the order of `mandate_ids`.
        ///
        /// # Role
        /// **operator** (#424).
        ///
        /// # Auth
        /// Requires authorization from `operator`.
        ///
        /// # Events
        /// As `charge`, for each mandate charged.
        ///
        /// # Errors
        /// Returns [`Error::NotOperator`] if `operator` does not hold the role,
        /// [`Error::ProtocolPaused`] while `set_protocol_paused` is on, or
        /// [`Error::InvalidBatchSize`] if `mandate_ids` is empty or longer than
        /// `charge_batch_limit`.
        pub fn charge_batch(
            env: Env,
            operator: Address,
            mandate_ids: Vec<u64>,
        ) -> Result<Vec<BatchChargeResult>, Error> {
            Self::require_operator(&env, &operator)?;
            Self::require_not_protocol_paused(&env)?;
            if mandate_ids.is_empty() || mandate_ids.len() > Self::charge_batch_limit(env.clone()) {
                return Err(Error::InvalidBatchSize);
            }

            let mut results = Vec::new(&env);
            for mandate_id in mandate_ids.iter() {
                let error_code = match Self::do_charge(&env, operator.clone(), mandate_id) {
                    Ok(_) => 0,
                    Err(error) => error as u32,
                };
                results.push_back(BatchChargeResult {
                    mandate_id,
                    charged: error_code == 0,
                    error_code,
                });
            }
            Ok(results)
        }

        /// Settlement shared by `charge` and `charge_batch`, which authorize the
        /// keeper first. `charge_batch` continues after an error, so every
        /// error must be returned before the vault debit and any state write.
        fn do_charge(env: &Env, keeper: Address, mandate_id: u64) -> Result<ChargeResult, Error> {
            let mut mandate = Self::read_mandate(env, mandate_id)?;
            if matches!(
                mandate.status,
                MandateStatus::Cancelled | MandateStatus::Completed
            ) {
                return Err(Error::MandateNotActive);
            }
            Self::apply_plan_snapshot(&mut mandate);

            // An open dispute holds the mandate (#483): nothing may settle
            // until the merchant answers or the dispute's timeout passes.
            if Self::read_dispute(env, mandate_id).is_some() {
                return Err(Error::MandateDisputed);
            }

            let now = env.ledger().timestamp();
            if !super::lifecycle::active_at(&mandate, now) {
                return Err(Error::MandateNotActive);
            }
            if !super::lifecycle::ledger_active(&mandate, env.ledger().sequence()) {
                return Err(Error::NotYetActive);
            }

            // Once the frozen grace window has closed without a successful
            // charge, the mandate has lapsed: a late top-up cannot resurrect it.
            if mandate.status == MandateStatus::PastDue && Self::grace_elapsed(env, mandate_id) {
                return Err(Error::MandatePastDue);
            }

            if now < mandate.next_charge {
                return Err(Error::NotDue);
            }
            if mandate.max_charges != 0 && mandate.charges_made >= mandate.max_charges {
                return Err(Error::MaxChargesReached);
            }
            // A scheduled mandate emits MandateActivated once, with its first
            // settled charge (#508). Capture it before charges_made moves.
            let activating_start_ledger = if mandate.charges_made == 0 {
                mandate.start_ledger
            } else {
                None
            };

            // Determine the effective charge amount, applying metering (#35)
            // and discount (#37), then add any still-unpaid one-time setup fee
            // (#217) before the total-spend cap check.
            let pending_setup_fee = Self::read_setup_fee(env, mandate_id);
            let amount_due = Self::effective_charge_amount(env, &mandate)
                .checked_add(pending_setup_fee)
                .ok_or(Error::AmountOverflow)?;

            // A charge that would cross the total-spend cap is not settled at
            // all: a partial debit would bill the subscriber for something the
            // merchant never agreed to deliver.
            let full_total = mandate
                .total_spent
                .checked_add(amount_due)
                .ok_or(Error::AmountOverflow)?;
            if mandate.max_total != 0 && full_total > mandate.max_total {
                return Err(Error::MaxChargesReached);
            }
            // One registry call yields both the paused flag checked here and
            // the plan fields the committed-revenue refresh needs below.
            let terms = Self::read_plan_charge_terms(env, mandate.plan_id)?;
            if terms.charges_paused {
                return Err(Error::PlanChargesPaused);
            }

            let vault_addr: Address = Self::cfg_address(env, DataKey::Vault)?;
            let vault = VaultClient::new(env, &vault_addr);

            // A plan may let a short vault pay what it can (#429). An empty
            // one still fails at the debit below, exactly as without the flag.
            let mut charge_amount = amount_due;
            if terms.allow_partial_charge {
                let billable = Self::billable(&vault, &mandate, amount_due)?;
                if billable > 0 {
                    charge_amount = billable;
                }
            }
            let partial = charge_amount < amount_due;
            let next_total = mandate.total_spent + charge_amount;

            // Rolling-window spend limit (#480). Checked before the debit, so a
            // refused charge moves nothing; the window tracker is written only
            // once the debit succeeds.
            let spend_window = Self::spend_after_charge(env, mandate_id, charge_amount)?;

            let (fee, tip, referral, merchant_amount) =
                super::charge::split_amount(&mandate, charge_amount)?;
            let charges_made = mandate
                .charges_made
                .checked_add(1)
                .ok_or(Error::AmountOverflow)?;
            // A next due date past u64::MAX is a schedule overflow, not an
            // amount overflow (#290).
            let next_charge = next_due_at(now, mandate.period).ok_or(Error::ScheduleOverflow)?;
            let completed = (mandate.max_charges != 0 && charges_made >= mandate.max_charges)
                || (mandate.max_total != 0 && next_total >= mandate.max_total);

            let fee_to: Address = Self::cfg_address(env, DataKey::FeeTo)?;

            // Build all payment legs for a single vault call. This replaces the
            // three separate calls (merchant+fee split, tip, referral) with one
            // call that does a single authorization check and balance update.
            // Order matches the original sequential execution so Debit event
            // balances are identical: merchant, fee, tip, referral.
            let mut legs = soroban_sdk::Vec::new(env);
            legs.push_back((mandate.payout.clone(), merchant_amount));
            if fee > 0 {
                legs.push_back((fee_to.clone(), fee));
            }
            if tip > 0 {
                legs.push_back((keeper.clone(), tip));
            }
            if referral > 0 {
                if let Some(referrer) = &mandate.referrer {
                    legs.push_back((referrer.clone(), referral));
                }
            }

            // The refund ceiling assumes every charge paid the full price, so
            // record what this one fell short by.
            let shortfall_total = if partial {
                let (_, _, _, full_merchant_amount) = super::charge::split(&mandate)?;
                let shortfall = (full_merchant_amount - merchant_amount).max(0);
                Some(
                    Self::read_partial_shortfall(env, mandate_id)
                        .checked_add(shortfall)
                        .ok_or(Error::AmountOverflow)?,
                )
            } else {
                None
            };

            if vault
                .try_debit_multi_mandate(&mandate.subscriber, &mandate.token, &mandate_id, &legs)
                .is_err()
            {
                return Err(Error::VaultCallFailed);
            }

            if let Some((window, limit, reached)) = spend_window {
                Self::write_spend_window(env, mandate_id, &window);
                // A charge that would go past the ceiling is refused above and
                // rolls back, so reaching it is always the settled charge that
                // landed exactly on the limit.
                if reached {
                    SpendLimitReached {
                        mandate_id,
                        subscriber: mandate.subscriber.clone(),
                        amount: limit.amount,
                        spent: window.spent,
                        window_start_ledger: window.start_ledger,
                        window_ledgers: limit.window_ledgers,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);
                }
            }

            if let Some(total) = shortfall_total {
                let key = DataKey::PartialShortfall(mandate_id);
                let p = env.storage().persistent();
                p.set(&key, &total);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            // Settling through a scheduled pause that has run its course resumes
            // the mandate: the subscriber never has to send a transaction just to
            // come back from a pause they themselves timed.
            if mandate.status == MandateStatus::Paused {
                mandate.status = MandateStatus::Active;
                mandate.paused_until = 0;
            }

            // A successful charge on a past-due mandate restores it to Active (#34).
            if mandate.status == MandateStatus::PastDue {
                mandate.status = MandateStatus::Active;
                env.storage()
                    .persistent()
                    .remove(&DataKey::PastDueSince(mandate_id));
            }

            // Consume one discount period (#37).
            if mandate.discount_charges > 0 {
                mandate.discount_charges -= 1;
                if mandate.discount_charges == 0 {
                    mandate.discount_bps = 0;
                }
            }

            // Clear reported usage after charge (#35).
            env.storage()
                .persistent()
                .remove(&DataKey::PendingUsage(mandate_id));

            mandate.charges_made = charges_made;
            mandate.total_spent = next_total;
            mandate.last_charge = now;
            mandate.next_charge = next_charge;
            // The setup fee is settled with this first charge; remove the
            // entry so later cycles bill the normal price only (#217).
            if pending_setup_fee != 0 {
                env.storage()
                    .persistent()
                    .remove(&DataKey::MandateSetupFee(mandate_id));
            }

            if completed {
                mandate.status = MandateStatus::Completed;
                // A completed mandate releases its seat on the plan (#158).
                Self::plan_open_dec(env, mandate.plan_id);
            }

            Self::write_mandate(env, &mandate);
            // A settled charge ends any run of failures (#296), so the next
            // failure notifies the merchant again.
            Self::clear_failed_charge(env, mandate_id);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            if let Some(start_ledger) = activating_start_ledger {
                MandateActivated {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    start_ledger,
                    ledger: env.ledger().sequence(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            Charged {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                merchant: mandate.merchant.clone(),
                token: mandate.token.clone(),
                amount: merchant_amount,
                fee,
                tip,
                keeper,
                charges_made: mandate.charges_made,
                next_charge: mandate.next_charge,
                referral,
                referrer: mandate.referrer.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            let vault_balance_remaining = vault.balance(&mandate.subscriber, &mandate.token);
            ChargeReceipt {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                merchant: mandate.merchant.clone(),
                token: mandate.token.clone(),
                gross_amount: charge_amount,
                protocol_fee: fee,
                keeper_tip: tip,
                referral,
                merchant_net: merchant_amount,
                vault_balance_remaining,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            if partial {
                PartialCharge {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    merchant: mandate.merchant.clone(),
                    token: mandate.token.clone(),
                    amount_due,
                    amount_billed: charge_amount,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            if let Some(ref referrer) = mandate.referrer {
                if referral > 0 {
                    ReferralPaid {
                        mandate_id,
                        referrer: referrer.clone(),
                        token: mandate.token.clone(),
                        amount: referral,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);
                }
            }

            if completed {
                // Structured expiry notice (#486), in the same transaction as
                // the completion it reports.
                crate::events::MandateExpiring {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    merchant: mandate.merchant.clone(),
                    plan_id: mandate.plan_id,
                    token: mandate.token.clone(),
                    charges_made: mandate.charges_made,
                    last_charge: now,
                    max_charges_reached: mandate.max_charges != 0
                        && mandate.charges_made >= mandate.max_charges,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
                MandateCompleted {
                    mandate_id,
                    subscriber: mandate.subscriber,
                    charges_made: mandate.charges_made,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            Self::recompute_committed_revenue_with(
                env,
                mandate.plan_id,
                &terms.merchant,
                &terms.token,
                terms.period,
            );
            if completed {
                Self::recompute_committed_revenue(env, mandate.plan_id);
            }

            Ok(ChargeResult {
                merchant_amount,
                fee,
                charges_made,
                next_charge,
                completed,
            })
        }

        /// Set or revoke a one-time authorization for an additional charge.
        ///
        /// The cap is consumed by one successful `charge_extra`; a failed
        /// settlement leaves it available. Setting the cap to 0 revokes it.
        /// The extra charge counts toward `max_charges` and `max_total`, but
        /// does not advance the recurring `next_charge`.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`ExtraChargeCapChanged`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not its subscriber,
        /// [`Error::MandateNotActive`] if it is cancelled or completed,
        /// [`Error::InvalidAmount`] if `cap` is negative, or
        /// [`Error::ExtraChargeAlreadyUsed`] if a new non-zero cap is set after
        /// the authorization has been consumed.
        pub fn set_extra_charge_cap(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            cap: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();
            if cap < 0 {
                return Err(Error::InvalidAmount);
            }

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if !matches!(
                mandate.status,
                MandateStatus::Active | MandateStatus::Paused
            ) {
                return Err(Error::MandateNotActive);
            }
            if mandate.extra_charge_used && cap != 0 {
                return Err(Error::ExtraChargeAlreadyUsed);
            }

            mandate.extra_charge_cap = cap;
            Self::write_mandate(&env, &mandate);
            MandateUpdated {
                mandate_id,
                mandate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            ExtraChargeCapChanged {
                mandate_id,
                subscriber,
                cap,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Settle the subscriber's single pre-authorized additional charge.
        ///
        /// The amount must be positive and no greater than the subscriber's
        /// current cap. Settlement is permissionless once authorized, like a
        /// recurring charge. It may happen before the next recurring due date;
        /// the authorization is consumed only if the vault debit succeeds.
        /// The extra charge counts toward the mandate's charge and spend caps,
        /// but leaves its recurring schedule unchanged.
        ///
        /// # Auth
        /// Requires authorization from `keeper`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`ExtraCharged`]. If this charge reaches
        /// a mandate cap, also emits [`MandateCompleted`] and [`MandateExpiring`]
        /// (#486). When it is the first
        /// settled charge of a mandate with a `start_ledger`, also emits
        /// [`MandateActivated`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::MandateNotActive`] if it is not chargeable,
        /// [`Error::NotYetActive`] before the mandate's `start_ledger` (#508),
        /// [`Error::ExtraChargeNotAuthorized`] if no authorization is pending,
        /// [`Error::ExtraChargeExceedsCap`] if the amount exceeds its cap,
        /// [`Error::MaxChargesReached`] if a mandate cap would be exceeded,
        /// [`Error::ExtraChargeAlreadyUsed`] if the authorization was consumed,
        /// [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::PlanChargesPaused`] if the merchant paused the plan,
        /// [`Error::ProtocolPaused`] if the admin paused settlement,
        /// [`Error::AmountOverflow`] if amount or fee math overflows,
        /// [`Error::VaultCallFailed`] if the debit fails, or
        /// [`Error::PlanNotFound`] if the registry cannot provide the plan's
        /// pause state.
        pub fn charge_extra(
            env: Env,
            keeper: Address,
            mandate_id: u64,
            amount: i128,
        ) -> Result<ChargeResult, Error> {
            payflow_common::validate_address(&env, &keeper, Error::InvalidAddress)?;
            keeper.require_auth();
            Self::require_not_protocol_paused(&env)?;

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            let now = env.ledger().timestamp();
            if !super::lifecycle::active_at(&mandate, now) {
                return Err(Error::MandateNotActive);
            }
            if mandate.status == MandateStatus::PastDue && Self::grace_elapsed(&env, mandate_id) {
                return Err(Error::MandatePastDue);
            }
            if !super::lifecycle::ledger_active(&mandate, env.ledger().sequence()) {
                return Err(Error::NotYetActive);
            }
            let activating_start_ledger = if mandate.charges_made == 0 {
                mandate.start_ledger
            } else {
                None
            };
            if mandate.extra_charge_used {
                return Err(Error::ExtraChargeAlreadyUsed);
            }
            if mandate.extra_charge_cap == 0 {
                return Err(Error::ExtraChargeNotAuthorized);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            if amount > mandate.extra_charge_cap {
                return Err(Error::ExtraChargeExceedsCap);
            }
            if mandate.max_charges != 0 && mandate.charges_made >= mandate.max_charges {
                return Err(Error::MaxChargesReached);
            }
            if Self::plan_charges_paused(&env, mandate.plan_id)? {
                return Err(Error::PlanChargesPaused);
            }

            let next_total = mandate
                .total_spent
                .checked_add(amount)
                .ok_or(Error::AmountOverflow)?;
            if mandate.max_total != 0 && next_total > mandate.max_total {
                return Err(Error::MaxChargesReached);
            }
            let (fee, tip, referral, merchant_amount) =
                super::charge::split_amount(&mandate, amount)?;
            let charges_made = mandate
                .charges_made
                .checked_add(1)
                .ok_or(Error::AmountOverflow)?;
            let completed = (mandate.max_charges != 0 && charges_made >= mandate.max_charges)
                || (mandate.max_total != 0 && next_total >= mandate.max_total);

            let vault_addr: Address = Self::cfg_address(&env, DataKey::Vault)?;
            let fee_to: Address = Self::cfg_address(&env, DataKey::FeeTo)?;
            let mut legs = Vec::new(&env);
            legs.push_back((mandate.payout.clone(), merchant_amount));
            if fee > 0 {
                legs.push_back((fee_to, fee));
            }
            if tip > 0 {
                legs.push_back((keeper.clone(), tip));
            }
            if referral > 0 {
                if let Some(referrer) = &mandate.referrer {
                    legs.push_back((referrer.clone(), referral));
                }
            }
            if VaultClient::new(&env, &vault_addr)
                .try_debit_multi_mandate(&mandate.subscriber, &mandate.token, &mandate_id, &legs)
                .is_err()
            {
                return Err(Error::VaultCallFailed);
            }

            if mandate.status == MandateStatus::Paused {
                mandate.status = MandateStatus::Active;
                mandate.paused_until = 0;
            }
            mandate.charges_made = charges_made;
            mandate.total_spent = next_total;
            mandate.last_charge = now;
            mandate.extra_charge_cap = 0;
            mandate.extra_charge_merchant_received = merchant_amount;
            mandate.extra_charge_used = true;
            if completed {
                mandate.status = MandateStatus::Completed;
                Self::plan_open_dec(&env, mandate.plan_id);
            }

            Self::write_mandate(&env, &mandate);
            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            if let Some(start_ledger) = activating_start_ledger {
                MandateActivated {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    start_ledger,
                    ledger: env.ledger().sequence(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            ExtraCharged {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                merchant: mandate.merchant.clone(),
                token: mandate.token.clone(),
                amount,
                merchant_amount,
                fee,
                tip,
                keeper,
                referral,
                referrer: mandate.referrer.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            if completed {
                // Structured expiry notice (#486): an extra charge that
                // reaches a cap ends the mandate just as a recurring one can.
                crate::events::MandateExpiring {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    merchant: mandate.merchant.clone(),
                    plan_id: mandate.plan_id,
                    token: mandate.token.clone(),
                    charges_made: mandate.charges_made,
                    last_charge: now,
                    max_charges_reached: mandate.max_charges != 0
                        && mandate.charges_made >= mandate.max_charges,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
                MandateCompleted {
                    mandate_id,
                    subscriber: mandate.subscriber,
                    charges_made: mandate.charges_made,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Self::recompute_committed_revenue(&env, mandate.plan_id);

            Ok(ChargeResult {
                merchant_amount,
                fee,
                charges_made,
                next_charge: mandate.next_charge,
                completed,
            })
        }

        /// Announce a mandate's next charge before it falls due (#437).
        ///
        /// A contract cannot wake itself up, so a keeper or indexer calls this
        /// once the plan's pre-charge notice window has opened, that is at or
        /// after `next_charge - pre_charge_notice_ledgers * SECONDS_PER_LEDGER`
        /// and before `next_charge`. It emits [`ChargeUpcoming`] for the
        /// backend to notify the subscriber and returns the due timestamp.
        /// Each billing cycle is announced once: after a notice, further calls
        /// fail until `charge` moves `next_charge` on.
        ///
        /// Permissionless, like `charge`: it moves no money and only reports
        /// what anyone can read. A mandate that would not be charged at its
        /// due time (cancelled, completed, paused past it, at a cap, or on a
        /// plan whose charges are paused) is not announced.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits [`ChargeUpcoming`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::MandateNotActive`] if it will not be active when the
        /// charge falls due, [`Error::MaxChargesReached`] if it reached a cap,
        /// [`Error::ChargeAlreadyDue`] if the charge is already due,
        /// [`Error::PlanChargesPaused`] if the merchant paused charging,
        /// [`Error::ChargeNoticeDisabled`] if the plan has no notice window,
        /// [`Error::ChargeNoticeTooEarly`] if the window has not opened yet,
        /// or [`Error::ChargeNoticeAlreadySent`] if this cycle was already
        /// announced.
        pub fn notify_upcoming_charge(env: Env, mandate_id: u64) -> Result<u64, Error> {
            let (mandate, notice_ledgers) = Self::upcoming_charge_notice(&env, mandate_id)?;

            let key = DataKey::ChargeNoticeSent(mandate_id);
            let p = env.storage().persistent();
            p.set(&key, &mandate.next_charge);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            ChargeUpcoming {
                mandate_id,
                merchant: mandate.merchant.clone(),
                subscriber: mandate.subscriber.clone(),
                plan_id: mandate.plan_id,
                token: mandate.token.clone(),
                amount: Self::effective_charge_amount(&env, &mandate),
                due_at: mandate.next_charge,
                notice_ledgers,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(mandate.next_charge)
        }

        /// Whether [`Subscription::notify_upcoming_charge`] would emit a
        /// notice for `mandate_id` right now (#437). Reads only, so a keeper
        /// can scan mandates without simulating each call.
        pub fn can_notify_upcoming_charge(env: Env, mandate_id: u64) -> bool {
            Self::upcoming_charge_notice(&env, mandate_id).is_ok()
        }

        /// Record that a due charge fails, and notify the merchant the first
        /// time it does (#296).
        ///
        /// A failed `charge` is rolled back together with any event it would
        /// emit, so a keeper whose charge fails calls this instead. It proves
        /// the failure on chain before recording anything: the mandate must be
        /// due exactly as `charge` requires, and the vault must be unable to
        /// cover the charge right now (balance, this mandate's reserve and the
        /// subscriber's spend limit all considered). A flag can therefore
        /// never be raised against a mandate that would have paid.
        ///
        /// The first flag in a run of failures stores the timestamp and emits
        /// [`ChargeFailed`] with the merchant as a topic, so off-chain dunning
        /// can react promptly. Further flags return `false` and emit nothing,
        /// so retries cannot spam the merchant. The next successful `charge`
        /// ends the run; the failure after that notifies again.
        ///
        /// Permissionless, like `charge`: it moves no money and only records
        /// a fact anyone can check.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits [`ChargeFailed`] on the first flag of a run of failures, and
        /// nothing otherwise.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::MandateNotActive`] if it is cancelled, completed, or not
        /// active,
        /// [`Error::NotYetActive`] before the mandate's `start_ledger` (#508),
        /// [`Error::NotDue`] if the ledger timestamp is before `next_charge`,
        /// [`Error::MaxChargesReached`] if it reached a cap,
        /// [`Error::PlanChargesPaused`] if the plan's merchant paused charging,
        /// [`Error::RetryWindowActive`] if the plan's frozen retry window has
        /// not elapsed yet (#343),
        /// [`Error::ChargeWouldSucceed`] if the vault covers the charge, or
        /// [`Error::AmountOverflow`] if math overflows.
        pub fn flag_failed_charge(env: Env, mandate_id: u64) -> Result<bool, Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;
            if matches!(
                mandate.status,
                MandateStatus::Cancelled | MandateStatus::Completed
            ) {
                return Err(Error::MandateNotActive);
            }
            // A past-due mandate whose grace window has elapsed is cancelled
            // here on the keeper's next call, with no extra transaction (#469).
            if mandate.status == MandateStatus::PastDue && Self::grace_elapsed(&env, mandate_id) {
                Self::cancel_past_due_mandate(&env, mandate_id)?;
                return Ok(false);
            }
            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            Self::apply_plan_snapshot(&mut mandate);

            // The same gates `charge` applies, in the same order, so a mandate
            // that `charge` would reject for timing, status or caps is
            // rejected here for the same reason, not flagged as unpaid.
            let now = env.ledger().timestamp();
            if !super::lifecycle::active_at(&mandate, now) {
                return Err(Error::MandateNotActive);
            }
            if !super::lifecycle::ledger_active(&mandate, env.ledger().sequence()) {
                return Err(Error::NotYetActive);
            }
            if now < mandate.next_charge {
                return Err(Error::NotDue);
            }
            if mandate.max_charges != 0 && mandate.charges_made >= mandate.max_charges {
                return Err(Error::MaxChargesReached);
            }
            let next_total = mandate
                .total_spent
                .checked_add(mandate.amount)
                .ok_or(Error::AmountOverflow)?;
            if mandate.max_total != 0 && next_total > mandate.max_total {
                return Err(Error::MaxChargesReached);
            }
            if Self::plan_charges_paused(&env, mandate.plan_id)? {
                return Err(Error::PlanChargesPaused);
            }

            // A plan can extend the time a failed charge may be retried before
            // it is marked failed (#343). Within that frozen window the retry
            // deserves a chance to settle, so no failure is recorded yet.
            let retry_window_ledgers = Self::read_retry_window(&env, mandate_id);
            if now < Self::retry_ends_at(mandate.next_charge, retry_window_ledgers) {
                return Err(Error::RetryWindowActive);
            }

            // The subscriber is debited exactly `amount` across all legs, so
            // one check for the full price covers merchant, fee, tip and
            // referral together.
            let vault_addr: Address = Self::cfg_address(&env, DataKey::Vault)?;
            let Ok(Ok(can_debit)) = VaultClient::new(&env, &vault_addr).try_can_debit(
                &mandate.subscriber,
                &mandate.token,
                &mandate_id,
                &mandate.amount,
            ) else {
                return Err(Error::VaultCallFailed);
            };
            if can_debit || Self::partial_would_settle(&env, &mandate, mandate.amount)? {
                return Err(Error::ChargeWouldSucceed);
            }

            let key = DataKey::FirstFailedCharge(mandate_id);
            if env.storage().persistent().has(&key) {
                // Already notified for this run of failures.
                return Ok(false);
            }
            env.storage().persistent().set(&key, &now);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            ChargeFailed {
                mandate_id,
                merchant: mandate.merchant,
                subscriber: mandate.subscriber,
                plan_id: mandate.plan_id,
                token: mandate.token,
                amount: mandate.amount,
                due_at: mandate.next_charge,
                failed_at: now,
                charges_made: mandate.charges_made,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(true)
        }

        /// When the mandate's current run of failed charges was first flagged
        /// by `flag_failed_charge`, or `None` if its last charge attempt has
        /// not been flagged as failed (#296).
        pub fn first_failed_charge(env: Env, mandate_id: u64) -> Option<u64> {
            env.storage()
                .persistent()
                .get(&DataKey::FirstFailedCharge(mandate_id))
        }

        /// Grace window in seconds frozen into `mandate_id` when it was opened
        /// (#312). `0` means the plan had no grace window at sign-up.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist.
        pub fn mandate_grace_period(env: Env, mandate_id: u64) -> Result<u64, Error> {
            let _ = Self::read_mandate(&env, mandate_id)?;
            Ok(Self::read_grace_period(&env, mandate_id))
        }

        /// Minimum committed billing periods frozen into `mandate_id` when it
        /// was opened. Existing mandates from before this setting default to 0.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist.
        pub fn mandate_minimum_commitment(env: Env, mandate_id: u64) -> Result<u32, Error> {
            Ok(Self::read_mandate(&env, mandate_id)?.minimum_commitment)
        }

        /// Free trial length in seconds frozen into this mandate at sign-up
        /// (#217); `0` means no trial.
        pub fn mandate_trial_period(env: Env, mandate_id: u64) -> Result<u64, Error> {
            let _ = Self::read_mandate(&env, mandate_id)?;
            Ok(Self::read_trial_period(&env, mandate_id))
        }

        /// One-time setup fee still owed by this mandate (#217); `0` means
        /// none is configured or it has already been paid.
        pub fn mandate_setup_fee(env: Env, mandate_id: u64) -> Result<i128, Error> {
            let _ = Self::read_mandate(&env, mandate_id)?;
            Ok(Self::read_setup_fee(&env, mandate_id))
        }

        /// Whether `mandate_id` is inside the grace window it was opened with
        /// (#312), so a wallet can warn the subscriber before the mandate
        /// lapses.
        ///
        /// The window starts when the charge falls due (`next_charge`), not
        /// when a keeper gets around to flagging the failure, and lasts for the
        /// mandate's frozen grace window. A mandate with a zero window is never
        /// in grace. Indefinitely paused, cancelled and completed mandates are
        /// not in grace either; a scheduled pause that has run its course is
        /// treated as active, matching `charge`.
        ///
        /// The window is inclusive of its start and exclusive of its end: at
        /// exactly `next_charge + grace_period_secs` the grace period has
        /// elapsed. This is a pure read: no storage writes and no events.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist.
        pub fn is_in_grace_period(env: Env, mandate_id: u64) -> Result<bool, Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;
            let grace_period_secs = Self::read_grace_period(&env, mandate_id);
            let now = env.ledger().timestamp();
            Ok(super::lifecycle::in_grace_period_at(
                &mandate,
                grace_period_secs,
                now,
                env.ledger().sequence(),
            ))
        }

        /// Move a mandate onto a different plan.
        ///
        /// Moving to a more expensive plan collects the price difference for the
        /// part of the current period that is still ahead, prorated and rounded
        /// in the subscriber's favour. Moving to a cheaper plan takes effect at
        /// the next charge and never refunds anything: the subscriber has
        /// already paid for the period they are in.
        ///
        /// The rules that keep this safe:
        ///
        /// - Only the subscriber may call it, and only for their own mandate.
        /// - The new plan must be active, denominated in the same token (a
        ///   mandate's token is frozen when it is opened) and belong to the same
        ///   merchant (the mandate's merchant decides who is paid and who may
        ///   refund).
        /// - The amount charged now is the price difference multiplied by the
        ///   fraction of the current period that is left, truncated towards zero.
        ///   The subscriber therefore never pays more than the exact difference,
        ///   and never less than zero.
        /// - The billing date does not move: the next charge still falls due at
        ///   `next_charge`, and carries the new plan's price from then on.
        ///
        /// See [ADR 0006](../../docs/adr/0006-prorated-upgrade-charging.md) for
        /// the rounding rule and why it is written this way.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`], [`Upgraded`] and [`MandateUpgraded`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber,
        /// [`Error::MandateNotActive`] if the mandate is not active,
        /// [`Error::PlanInactive`] if the new plan is inactive,
        /// [`Error::PlanChargesPaused`] if the new plan has charging paused,
        /// [`Error::DifferentToken`] if the new plan is denominated in a different token,
        /// [`Error::DifferentMerchant`] if the new plan belongs to a different merchant, or
        /// [`Error::AmountOverflow`] if math overflows.
        pub fn upgrade(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            new_plan_id: u64,
        ) -> Result<(), Error> {
            Self::do_upgrade(&env, &subscriber, mandate_id, new_plan_id)?;
            Ok(())
        }

        /// Move a mandate onto another plan and return the prorated credit.
        ///
        /// Same behaviour, authorization, events and errors as
        /// [`upgrade`](Self::upgrade). The return value is the prorated credit
        /// collected for the unused part of the current billing period and
        /// applied to the new plan (zero for a downgrade or when the share
        /// truncates to zero).
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`], [`Upgraded`] and [`MandateUpgraded`].
        pub fn upgrade_mandate(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            new_plan_id: u64,
        ) -> Result<i128, Error> {
            Self::do_upgrade(&env, &subscriber, mandate_id, new_plan_id)
        }

        fn do_upgrade(
            env: &Env,
            subscriber: &Address,
            mandate_id: u64,
            new_plan_id: u64,
        ) -> Result<i128, Error> {
            payflow_common::validate_address(env, subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();
            Self::require_not_protocol_paused(env)?;

            let mut mandate = Self::read_mandate(env, mandate_id)?;
            if mandate.subscriber != *subscriber {
                return Err(Error::NotSubscriber);
            }

            let (plan, charged) = Self::plan_upgrade(env, &mandate, new_plan_id)?;
            let old_plan_id = mandate.plan_id;
            let old_amount = mandate.amount;

            if charged > 0 {
                // The protocol fee on the difference, at the rate frozen into the
                // mandate. The keeper tip is not paid here: no charge was
                // settled, so nobody earned it.
                let fee = charged
                    .checked_mul(i128::from(mandate.fee_bps))
                    .ok_or(Error::AmountOverflow)?
                    / BPS_DENOMINATOR;
                let merchant_gross = charged - fee;

                let vault_addr: Address = Self::cfg_address(env, DataKey::Vault)?;
                let fee_to: Address = Self::cfg_address(env, DataKey::FeeTo)?;
                let vault = VaultClient::new(env, &vault_addr);
                // The prorated difference is settled the same way a charge is:
                // merchant share and protocol fee from one debit, drawing on
                // this mandate's reserve (#295) first.
                if vault
                    .try_debit_split_mandate(
                        subscriber,
                        &mandate.token,
                        &mandate_id,
                        &mandate.merchant,
                        &merchant_gross,
                        &fee_to,
                        &fee,
                    )
                    .is_err()
                {
                    return Err(Error::VaultCallFailed);
                }
            }

            // The mandate carries the new plan's terms from now on. A downgrade
            // therefore bills the cheaper price at the next charge, and an
            // upgrade has already collected the difference for the rest of the
            // current period.
            // Move the seat between plans (#158): release the old plan's seat
            // and take one on the new plan. Guarded above so the counts stay
            // right and a full target plan was already rejected.
            if new_plan_id != old_plan_id {
                Self::plan_open_dec(env, old_plan_id);
                Self::plan_open_inc(env, new_plan_id);
                // `plan_mandates` lists sign-ups only; deleting the new plan
                // must find the mandates that moved onto it as well (#428).
                Self::index_push(
                    env,
                    DataKey::PlanMovedCount(new_plan_id),
                    |i| DataKey::PlanMoved(new_plan_id, i),
                    mandate_id,
                );
            }

            mandate.plan_id = new_plan_id;
            mandate.amount = plan.amount;
            mandate.period = plan.period;
            mandate.keeper_bps = plan.keeper_bps.min(MAX_KEEPER_BPS);
            mandate.plan_snapshot = PlanSnapshot {
                name: plan.name.clone(),
                amount: plan.amount,
                period: plan.period,
            };
            Self::write_mandate(env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            Upgraded {
                mandate_id,
                subscriber: subscriber.clone(),
                merchant: mandate.merchant.clone(),
                old_plan_id,
                new_plan_id,
                old_amount,
                new_amount: plan.amount,
                charged,
                period: plan.period,
                next_charge: mandate.next_charge,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            MandateUpgraded {
                mandate_id,
                subscriber: subscriber.clone(),
                merchant: mandate.merchant.clone(),
                old_plan_id,
                new_plan_id,
                old_amount,
                new_amount: plan.amount,
                credit: charged,
                credit_amount: charged,
                period: plan.period,
                next_charge: mandate.next_charge,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            Self::recompute_committed_revenue(env, old_plan_id);
            if new_plan_id != old_plan_id {
                Self::recompute_committed_revenue(env, new_plan_id);
            }

            Ok(charged)
        }

        /// Terminate a mandate permanently. Only the subscriber may do this, and
        /// it is allowed once the mandate's minimum commitment has been met.
        ///
        /// This is [`Subscription::cancel_with_reason`] with
        /// [`CANCEL_REASON_NONE`]: the mandate is cancelled exactly as before and
        /// the [`Cancelled`] event reports reason `0`.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Cancelled`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber,
        /// [`Error::MandateNotActive`] if the mandate is already cancelled or completed,
        /// or [`Error::MinimumCommitmentNotMet`] if its committed periods have not elapsed.
        pub fn cancel(env: Env, subscriber: Address, mandate_id: u64) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            Self::cancel_with_reason(env, subscriber, mandate_id, CANCEL_REASON_NONE)
        }

        /// Terminate a mandate permanently and record why.
        ///
        /// Behave exactly like [`Subscription::cancel`] — same authorization,
        /// same state change, same events — and additionally report the
        /// subscriber's reason in the [`Cancelled`] event, so a merchant can
        /// measure churn from chain data alone instead of asking its users.
        ///
        /// The reason cannot change what the call does: the mandate is
        /// cancelled either way, so a code can never keep a mandate alive, move
        /// money, or make a charge cost more. The set is closed:
        ///
        /// | Code | Constant | Meaning |
        /// |---|---|---|
        /// | 0 | [`CANCEL_REASON_NONE`] | No reason given; what `cancel` emits |
        /// | 1 | [`CANCEL_REASON_TOO_EXPENSIVE`] | Too expensive |
        /// | 2 | [`CANCEL_REASON_NOT_USING`] | No longer using the service |
        /// | 3 | [`CANCEL_REASON_MISSING_FEATURE`] | Missing a needed feature |
        /// | 4 | [`CANCEL_REASON_SERVICE_QUALITY`] | Unhappy with the service |
        /// | 5 | [`CANCEL_REASON_OTHER`] | Something else |
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Cancelled`], whose `reason` is the
        /// code passed in.
        ///
        /// # Errors
        /// Returns [`Error::InvalidCancelReason`] if `reason > MAX_CANCEL_REASON`,
        /// [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber,
        /// [`Error::MandateNotActive`] if the mandate is already cancelled or completed, or
        /// [`Error::MinimumCommitmentNotMet`] if its committed periods have not elapsed.
        pub fn cancel_with_reason(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            reason: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            // Validate before touching storage: a rejected call must not change
            // the mandate, and a closed code set keeps the event space small.
            if reason > MAX_CANCEL_REASON {
                return Err(Error::InvalidCancelReason);
            }

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status == MandateStatus::Cancelled
                || mandate.status == MandateStatus::Completed
            {
                return Err(Error::MandateNotActive);
            }
            let early_termination_fee: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::MandateEarlyTerminationFee(mandate_id))
                .unwrap_or(0);
            if mandate.charges_made < mandate.minimum_commitment && early_termination_fee <= 0 {
                return Err(Error::MinimumCommitmentNotMet);
            }

            // Charge the optional early termination fee before closing the
            // mandate (#475). The fee is waived once the minimum commitment
            // is met; if it applies but cannot be debited, the cancel fails
            // and the mandate stays open.
            Self::charge_early_termination_fee(&env, &mandate)?;

            mandate.status = MandateStatus::Cancelled;
            Self::close_merchant_slot(&env, &mandate);
            // Cancelling releases the mandate's seat on the plan (#158); the
            // guard above means an already-closed mandate never dec's twice.
            Self::plan_open_dec(&env, mandate.plan_id);
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Cancelled {
                mandate_id,
                subscriber,
                charges_made: mandate.charges_made,
                reason,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Self::recompute_committed_revenue(&env, mandate.plan_id);
            Ok(())
        }

        /// Propose moving a mandate to `new_subscriber`. The current subscriber
        /// supplies the position from `subscriber_mandates`; this lets transfers
        /// update old indexes in constant time, including mandates created before
        /// reverse-position metadata existed.
        pub fn propose_mandate_owner(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            new_subscriber: Address,
            subscriber_position: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &new_subscriber],
                Error::InvalidAddress,
            )?;
            subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status != MandateStatus::Active && mandate.status != MandateStatus::Paused {
                return Err(Error::MandateNotActive);
            }
            if subscriber == new_subscriber {
                return Err(Error::SameSubscriber);
            }
            Self::validate_subscriber_index(&env, &subscriber, subscriber_position, mandate_id)?;

            Self::write_pending_transfer(&env, mandate_id, &new_subscriber, subscriber_position);
            Ok(())
        }

        /// Accept a pending mandate ownership transfer. Future charges are debited
        /// from the new subscriber's vault balance; the merchant index and all
        /// frozen mandate terms remain unchanged. An unused one-off charge
        /// authorization is revoked (#471).
        ///
        /// # Auth
        /// Requires authorization from `new_subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`MandateTransferred`].
        pub fn accept_mandate_owner(
            env: Env,
            new_subscriber: Address,
            mandate_id: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_subscriber, Error::InvalidAddress)?;
            new_subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.status != MandateStatus::Active && mandate.status != MandateStatus::Paused {
                return Err(Error::MandateNotActive);
            }

            let pending =
                Self::read_pending_transfer(&env, mandate_id).ok_or(Error::NoPendingTransfer)?;
            if pending.new_subscriber != new_subscriber {
                return Err(Error::NotProposedOwner);
            }
            let subscriber_position = pending
                .subscriber_position
                .ok_or(Error::NoPendingTransfer)?;

            Self::remove_pending_transfer(&env, mandate_id, pending.packed);
            Self::move_mandate(&env, mandate, new_subscriber, subscriber_position)
        }

        /// Move a mandate to `new_subscriber` in one call that both parties
        /// sign (#471), for example when a company changes accounts.
        ///
        /// Has the same effect as `propose_mandate_owner` followed by
        /// `accept_mandate_owner`, for parties that can sign one transaction
        /// together. The mandate keeps its ID, charge history, schedule, caps
        /// and frozen terms, so the new subscriber inherits exactly the charges
        /// that remain, debited from their own vault balance.
        ///
        /// Two things do not carry over. An unused one-off charge authorization
        /// (`set_extra_charge_cap`) is revoked, because it was the old
        /// subscriber's consent. A reserve the old subscriber made for this
        /// mandate stays in their vault balance; they release it with the
        /// vault's `set_reserve(.., 0)`.
        ///
        /// `subscriber_position` is the mandate's position in the current
        /// subscriber's `subscriber_mandates`, as for `propose_mandate_owner`.
        /// Any pending proposal for the mandate is discarded.
        ///
        /// # Auth
        /// Requires authorization from both `subscriber` and `new_subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`MandateTransferred`].
        ///
        /// # Errors
        /// Returns [`Error::SameSubscriber`] if both addresses are the same,
        /// [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if `subscriber` does not own it,
        /// [`Error::MandateNotActive`] if it is neither active nor paused,
        /// [`Error::InvalidSubscriberIndex`] if `subscriber_position` does not
        /// hold it, or [`Error::MandateIndexFull`] if the new subscriber's
        /// index is full.
        pub fn transfer_mandate(
            env: Env,
            subscriber: Address,
            new_subscriber: Address,
            mandate_id: u64,
            subscriber_position: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &new_subscriber],
                Error::InvalidAddress,
            )?;
            if subscriber == new_subscriber {
                return Err(Error::SameSubscriber);
            }
            subscriber.require_auth();
            new_subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status != MandateStatus::Active && mandate.status != MandateStatus::Paused {
                return Err(Error::MandateNotActive);
            }

            // A proposal the old subscriber left behind must not let a third
            // party take the mandate from its new owner.
            if let Some(pending) = Self::read_pending_transfer(&env, mandate_id) {
                Self::remove_pending_transfer(&env, mandate_id, pending.packed);
            }
            Self::move_mandate(&env, mandate, new_subscriber, subscriber_position)
        }

        /// End a mandate from the merchant's side, for example when the service is
        /// discontinued. Deactivating a plan only stops new subscriptions; this is
        /// how a merchant stops billing the ones already open. Like `cancel`, it
        /// is permanent, and it can only ever reduce what the subscriber pays.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`MandateEnded`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotMerchant`] if the caller is not the merchant, or
        /// [`Error::MandateNotActive`] if the mandate is already cancelled or completed.
        pub fn end_mandate(env: Env, merchant: Address, mandate_id: u64) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.merchant != merchant {
                return Err(Error::NotMerchant);
            }
            if mandate.status == MandateStatus::Cancelled
                || mandate.status == MandateStatus::Completed
            {
                return Err(Error::MandateNotActive);
            }

            mandate.status = MandateStatus::Cancelled;
            Self::close_merchant_slot(&env, &mandate);
            // Ending a mandate releases its seat on the plan (#158); the guard
            // above means an already-closed mandate never dec's twice.
            Self::plan_open_dec(&env, mandate.plan_id);
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            MandateEnded {
                mandate_id,
                merchant,
                subscriber: mandate.subscriber,
                charges_made: mandate.charges_made,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Self::recompute_committed_revenue(&env, mandate.plan_id);
            Ok(())
        }

        /// Permanently delete a cancelled or completed mandate and record its ID
        /// in the tombstone set so it can never be recycled (#368).
        ///
        /// Removes the mandate record and its auxiliary per-mandate keys from
        /// storage while marking `mandate_id` as tombstoned in persistent
        /// storage. Only terminal mandates (`Cancelled` or `Completed`) may be
        /// deleted; open mandates must be cancelled or completed first.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateDeleted`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber, or
        /// [`Error::MandateStillActive`] if the mandate is still active or paused.
        pub fn delete_mandate(env: Env, subscriber: Address, mandate_id: u64) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status != MandateStatus::Cancelled
                && mandate.status != MandateStatus::Completed
            {
                return Err(Error::MandateStillActive);
            }

            let p = env.storage().persistent();
            p.remove(&DataKey::Mandate(mandate_id));
            p.remove(&DataKey::MandateGracePeriod(mandate_id));
            p.remove(&DataKey::MandateTrialPeriod(mandate_id));
            p.remove(&DataKey::MandateSetupFee(mandate_id));
            p.remove(&DataKey::FirstFailedCharge(mandate_id));
            p.remove(&DataKey::ChargeNoticeSent(mandate_id));
            p.remove(&DataKey::PartialShortfall(mandate_id));
            p.remove(&DataKey::MandateSpendLimit(mandate_id));
            p.remove(&DataKey::MandateSpendWindow(mandate_id));
            p.remove(&DataKey::MandateDispute(mandate_id));
            // A completed mandate never passed through a cancellation, so its
            // merchant position may still be recorded (#444).
            p.remove(&DataKey::MandateMerchantSlot(mandate_id));
            // Either stored form of a proposal may be present (#445).
            Self::remove_pending_transfer(&env, mandate_id, false);
            Self::write_tombstone(&env, mandate_id);

            MandateDeleted {
                mandate_id,
                subscriber,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Pause or resume billing without losing the mandate's history.
        ///
        /// An open-ended pause: a mandate paused this way stays paused until it is
        /// resumed here. `pause_until` is the alternative for a pause that should
        /// lift by itself.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`PauseChanged`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber, or
        /// [`Error::MandateNotActive`] if the mandate cannot be transitioned (e.g. cancelled/completed).
        pub fn set_paused(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            paused: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            let plan_id = mandate.plan_id;

            mandate.status = match (mandate.status, paused) {
                (MandateStatus::Active, true) => MandateStatus::Paused,
                (MandateStatus::Paused, false) => MandateStatus::Active,
                _ => return Err(Error::MandateNotActive),
            };
            // This call owns the pause schedule: pausing opens an indefinite
            // pause, resuming cancels whatever schedule was set before.
            mandate.paused_until = 0;

            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            PauseChanged {
                mandate_id,
                subscriber,
                paused,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Self::recompute_committed_revenue(&env, plan_id);
            Ok(())
        }

        /// Pause billing until a given date, without needing a transaction from
        /// the subscriber afterwards.
        ///
        /// The mandate is paused like `set_paused` does, but it carries a
        /// schedule: once the ledger clock reaches `until`, `charge` and `is_due`
        /// treat it as Active again on their own. The resume is therefore free —
        /// no keeper window is missed because the subscriber forgot to resume,
        /// which is what loses merchants their returning customers.
        ///
        /// `next_charge` is pushed to at least `until`, so billing continues from
        /// the end of the pause rather than from a date that has already passed.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`PauseChanged`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber,
        /// [`Error::MandateNotActive`] if the mandate is cancelled or completed, or
        /// [`Error::InvalidUntil`] if `until` is earlier than or equal to current timestamp.
        pub fn pause_until(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            until: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status == MandateStatus::Cancelled
                || mandate.status == MandateStatus::Completed
            {
                return Err(Error::MandateNotActive);
            }
            let plan_id = mandate.plan_id;

            let now = env.ledger().timestamp();
            if until <= now {
                return Err(Error::InvalidUntil);
            }

            mandate.status = MandateStatus::Paused;
            mandate.paused_until = until;
            mandate.next_charge = mandate.next_charge.max(until);
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            PauseChanged {
                mandate_id,
                subscriber,
                paused: true,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Self::recompute_committed_revenue(&env, plan_id);
            Ok(())
        }

        /// Refund part of what this mandate paid the merchant.
        ///
        /// The merchant returns money from its own wallet, straight to the
        /// subscriber's wallet, and the contract records the refund on the
        /// mandate and emits `Refunded`, so the dispute trail lives on chain
        /// instead of in ad-hoc transfers nobody can attribute. It deliberately
        /// does not touch the vault: crediting internal balances without moving
        /// tokens would break the vault's invariant that internal balances sum to
        /// its holdings.
        ///
        /// Total refunds are capped at what the merchant actually collected for
        /// this mandate (price minus the frozen fee and tip, per settled charge),
        /// so a merchant can never "refund" more than it ever received. The cap
        /// holds regardless of mandate status, which is why a cancelled mandate
        /// remains refundable.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`Refunded`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotMerchant`] if the caller is not the merchant,
        /// [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::RefundExceedsReceived`] if refund exceeds collected revenue, or
        /// [`Error::AmountOverflow`] if math overflows.
        pub fn refund(
            env: Env,
            merchant: Address,
            mandate_id: u64,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.merchant != merchant {
                return Err(Error::NotMerchant);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let remaining = super::charge::merchant_received(&mandate)?
                - Self::read_partial_shortfall(&env, mandate_id)
                - mandate.refunded;
            if amount > remaining {
                return Err(Error::RefundExceedsReceived);
            }

            // Checks-effects-interactions (#233): record the refund and
            // publish its events before calling the token contract, so a
            // hostile token never observes a stale refund ceiling and cannot
            // be used to refund the same proceeds twice. Any failure in the
            // transfer or the received-amount check below returns an error,
            // which rolls this whole invocation back, storage and events
            // included.
            mandate.refunded += amount;
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Refunded {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                merchant: merchant.clone(),
                amount,
                refunded_total: mandate.refunded,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            let token_client = token::TokenClient::new(&env, &mandate.token);
            let received_before = token_client.balance(&mandate.subscriber);
            token_client.transfer(&merchant, &mandate.subscriber, &amount);
            let received = token_client
                .balance(&mandate.subscriber)
                .checked_sub(received_before)
                .ok_or(Error::UnexpectedTransferAmount)?;
            if received != amount {
                return Err(Error::UnexpectedTransferAmount);
            }
            Ok(())
        }

        /// Change the seat count on an active mandate.
        ///
        /// Seat-based plans price by the number of users on a team. This function
        /// lets the subscriber grow or shrink the seat count; the new count takes
        /// effect from the next charge so no proration is needed. Only the
        /// subscriber may call it, the mandate must be active (not cancelled or
        /// completed), and `seats` must be at least 1.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`MandateUpdated`] and [`SeatsChanged`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not the subscriber,
        /// [`Error::MandateNotActive`] if the mandate is cancelled or completed, or
        /// [`Error::InvalidSeats`] if `seats` is zero.
        pub fn set_seats(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            seats: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            if seats == 0 {
                return Err(Error::InvalidSeats);
            }

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status == MandateStatus::Cancelled
                || mandate.status == MandateStatus::Completed
            {
                return Err(Error::MandateNotActive);
            }

            let old_seats = mandate.seats;
            mandate.seats = seats;
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            SeatsChanged {
                mandate_id,
                subscriber,
                old_seats,
                new_seats: seats,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Self::recompute_committed_revenue(&env, mandate.plan_id);
            Ok(())
        }

        /// Schedule a protocol fee change (#426).
        ///
        /// `new_bps` applies from ledger sequence `effective_at`, which must be
        /// at least `min_fee_delay` ledgers away. Until then new mandates still
        /// get the old fee. Every open mandate keeps the fee it was created
        /// with, so a change never reprices an existing subscriber. Scheduling
        /// again replaces a change that has not taken effect.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`FeePending`], preceded by [`FeeActivated`] if an earlier
        /// change had taken effect but was not yet activated.
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role,
        /// [`Error::FeeTooHigh`] if `new_bps > MAX_FEE_BPS`, or
        /// [`Error::FeeDelayTooShort`] if `effective_at` is too soon.
        pub fn set_fee_bps(
            env: Env,
            admin: Address,
            new_bps: u32,
            effective_at: u64,
        ) -> Result<(), Error> {
            Self::require_admin(&env, &admin)?;
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            if new_bps > MAX_FEE_BPS {
                return Err(Error::FeeTooHigh);
            }
            let earliest =
                u64::from(env.ledger().sequence()) + u64::from(Self::min_fee_delay(env.clone()));
            if effective_at < earliest {
                return Err(Error::FeeDelayTooShort);
            }

            let old_fee_bps = Self::settle_fee(&env)?;
            env.storage().instance().set(
                &DataKey::PendingFee,
                &PendingFee {
                    fee_bps: new_bps,
                    effective_at,
                },
            );
            Self::bump_instance(&env);
            FeePending {
                admin,
                old_fee_bps,
                new_fee_bps: new_bps,
                effective_at,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Write a scheduled fee that has reached its ledger as the current fee
        /// and return it (#426).
        ///
        /// Optional: the fee applies from `effective_at` either way, and the
        /// next new mandate activates it too. Calling this publishes
        /// [`FeeActivated`] without waiting for one.
        ///
        /// # Auth
        /// None. Anyone may call it; the admin already chose the outcome.
        ///
        /// # Events
        /// Emits [`FeeActivated`].
        ///
        /// # Errors
        /// Returns [`Error::NoPendingFee`] if nothing is scheduled, or
        /// [`Error::FeeNotEffective`] before `effective_at`.
        pub fn activate_fee(env: Env) -> Result<u32, Error> {
            let pending = Self::pending_fee(env.clone()).ok_or(Error::NoPendingFee)?;
            if !Self::fee_is_effective(&env, &pending) {
                return Err(Error::FeeNotEffective);
            }
            let fee_bps = Self::settle_fee(&env)?;
            Self::bump_instance(&env);
            Ok(fee_bps)
        }

        /// The scheduled fee change that has not been activated, if any (#426).
        pub fn pending_fee(env: Env) -> Option<PendingFee> {
            env.storage().instance().get(&DataKey::PendingFee)
        }

        /// Fewest ledgers between scheduling a fee change and it taking effect
        /// (#426).
        pub fn min_fee_delay(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::MinFeeDelay)
                .unwrap_or(DEFAULT_MIN_FEE_DELAY)
        }

        /// Give `operator` the operator role, replacing any current one (#424).
        ///
        /// The operator can call `charge_batch` and `set_charge_batch_limit`,
        /// and nothing reserved for the admin.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`OperatorChanged`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role.
        pub fn set_operator(env: Env, admin: Address, operator: Address) -> Result<(), Error> {
            Self::require_admin(&env, &admin)?;
            env.storage().instance().set(&DataKey::Operator, &operator);
            Self::bump_instance(&env);
            OperatorChanged {
                admin,
                operator: Some(operator),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Remove the operator (#424). A no-op without an event if none is set.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`OperatorChanged`] with `operator: None`.
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role.
        pub fn remove_operator(env: Env, admin: Address) -> Result<(), Error> {
            Self::require_admin(&env, &admin)?;
            if Self::operator(env.clone()).is_some() {
                env.storage().instance().remove(&DataKey::Operator);
                OperatorChanged {
                    admin,
                    operator: None,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Self::bump_instance(&env);
            Ok(())
        }

        /// The address holding the operator role, if any (#424).
        pub fn operator(env: Env) -> Option<Address> {
            env.storage().instance().get(&DataKey::Operator)
        }

        /// Set how many mandates one `charge_batch` may take (#424).
        ///
        /// # Role
        /// **operator** (#424).
        ///
        /// # Auth
        /// Requires authorization from `operator`.
        ///
        /// # Events
        /// Emits [`ChargeBatchLimitChanged`].
        ///
        /// # Errors
        /// Returns [`Error::NotOperator`] if `operator` does not hold the role,
        /// or [`Error::InvalidBatchSize`] if `limit` is 0 or above
        /// `MAX_CHARGE_BATCH`.
        pub fn set_charge_batch_limit(
            env: Env,
            operator: Address,
            limit: u32,
        ) -> Result<(), Error> {
            Self::require_operator(&env, &operator)?;
            if limit == 0 || limit > MAX_CHARGE_BATCH {
                return Err(Error::InvalidBatchSize);
            }
            env.storage()
                .instance()
                .set(&DataKey::ChargeBatchLimit, &limit);
            Self::bump_instance(&env);
            ChargeBatchLimitChanged { operator, limit, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// Most mandates one `charge_batch` may take (#424).
        pub fn charge_batch_limit(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::ChargeBatchLimit)
                .unwrap_or(DEFAULT_CHARGE_BATCH)
        }

        /// Stop new mandates from being created (#425).
        ///
        /// While on, `subscribe`, `subscribe_with_id`, `subscribe_at` and
        /// `subscribe_with_deposit` fail with [`Error::ProtocolPaused`].
        /// Existing mandates are unaffected: they can still be charged,
        /// upgraded and cancelled. To halt charges as well, use
        /// `set_protocol_paused`; the two switches are independent.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`ProtocolPaused`], unless already paused.
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role.
        pub fn pause_protocol(env: Env, admin: Address) -> Result<(), Error> {
            Self::set_creation_paused(&env, admin, true)
        }

        /// Allow new mandates again after `pause_protocol` (#425). Does not
        /// lift `set_protocol_paused`.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`ProtocolUnpaused`], unless already unpaused.
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role.
        pub fn unpause_protocol(env: Env, admin: Address) -> Result<(), Error> {
            Self::set_creation_paused(&env, admin, false)
        }

        /// Whether `pause_protocol` is in force (#425). `protocol_paused`
        /// reports the separate full pause.
        pub fn mandate_creation_paused(env: Env) -> bool {
            env.storage()
                .instance()
                .get(&DataKey::MandateCreationPaused)
                .unwrap_or(false)
        }

        /// Pause or resume the whole protocol during an incident (#285).
        /// Admin only.
        ///
        /// While paused, `subscribe`, `subscribe_with_id`, `subscribe_at`,
        /// `subscribe_with_deposit`, `charge` and `upgrade` fail with
        /// [`Error::ProtocolPaused`] before touching any state. Everything that
        /// lets a subscriber or merchant get out keeps working: every view,
        /// `cancel`, `cancel_page`, `end_mandate`, `delete_mandate`,
        /// per-mandate pausing, `refund`, and the vault's withdrawals (the vault
        /// is a separate contract and never reads this switch). A mandate that
        /// falls due during the pause is not lost: its `next_charge` is
        /// unchanged, so it is chargeable as soon as the protocol resumes.
        ///
        /// Setting the switch to its current value is a no-op and emits no
        /// event; otherwise [`ProtocolPauseChanged`] is published.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_protocol_paused(env: Env, paused: bool) -> Result<(), Error> {
            let admin: Address = Self::cfg_address(&env, DataKey::Admin)?;
            admin.require_auth();
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::apply_set_protocol_paused(&env, admin, paused)
        }

        /// Whether the admin has paused the protocol (#285).
        pub fn protocol_paused(env: Env) -> bool {
            env.storage()
                .instance()
                .get(&DataKey::ProtocolPaused)
                .unwrap_or(false)
        }

        /// Extend the storage TTL of a page of `merchant`'s open mandates in
        /// one call (#284), instead of one transaction per mandate.
        ///
        /// Walks positions `start .. start + min(limit, MAX_PAGE)` of the
        /// merchant index and, for every mandate that is still `Active` or
        /// `Paused`, bumps the mandate entry and its index slot to the
        /// standard persistent TTL. The index count is bumped too, so the
        /// index stays readable. Cancelled and completed mandates are skipped:
        /// they can no longer be charged, so keeping them alive only costs rent.
        ///
        /// Permissionless: extending a TTL changes no contract state that any
        /// read can observe, and Soroban lets anyone extend any entry anyway.
        /// Works while the protocol is paused, so a long incident cannot let
        /// mandates expire. Returns the number of mandates extended.
        ///
        /// Cost: one call reads at most 1 count + 50 slots + 50 mandates
        /// (101 entries, the transaction footprint limit) and writes none, so a
        /// keeper covering N open mandates needs `ceil(N / 50)` transactions
        /// instead of N.
        pub fn extend_merchant_mandates_ttl(
            env: Env,
            merchant: Address,
            start: u32,
            limit: u32,
        ) -> u32 {
            let count_key = DataKey::MerchantMandateCount(merchant.clone());
            let len = Self::index_len(&env, count_key.clone());
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            if start >= end {
                return 0;
            }
            let p = env.storage().persistent();
            p.extend_ttl(&count_key, PERSIST_THRESHOLD, PERSIST_BUMP);

            let mut extended = 0u32;
            let mut closed = None;
            for i in start..end {
                // Cancelled mandates are never extended; the closed bitmask says
                // so without reading the slot or the mandate (#444).
                if Self::slot_is_closed(&env, &merchant, i, &mut closed) {
                    continue;
                }
                let slot_key = DataKey::MerchantMandate(merchant.clone(), i);
                let Some(id) = p.get::<_, u64>(&slot_key) else {
                    continue;
                };
                let mandate_key = DataKey::Mandate(id);
                let Some(m) = p.get::<_, Mandate>(&mandate_key) else {
                    continue;
                };
                if !matches!(m.status, MandateStatus::Active | MandateStatus::Paused) {
                    continue;
                }
                p.extend_ttl(&mandate_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                p.extend_ttl(&slot_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                extended = extended.saturating_add(1);
            }
            extended
        }

        /// Look up a mandate by its unique ID.
        pub fn get_mandate(env: Env, mandate_id: u64) -> Result<Mandate, Error> {
            Self::read_mandate(&env, mandate_id)
        }

        /// Read the mandate's price, billing period, fees, caps, pause state
        /// and next scheduled charge in one call.
        ///
        /// `paused` is true only while a mandate-level pause currently blocks
        /// charging; an expired scheduled pause is reported as resumed. It does
        /// not include plan-level or protocol-wide pauses.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist.
        pub fn mandate_terms(env: Env, mandate_id: u64) -> Result<MandateTerms, Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;
            let now = env.ledger().timestamp();
            let paused = mandate.status == MandateStatus::Paused
                && !super::lifecycle::active_at(&mandate, now);
            Ok(MandateTerms {
                amount: mandate.amount,
                period: mandate.period,
                fee_bps: mandate.fee_bps,
                max_charges: mandate.max_charges,
                max_total: mandate.max_total,
                max_pause_secs: mandate.max_pause_secs,
                extra_charge_cap: mandate.extra_charge_cap,
                paused,
                next_charge: mandate.next_charge,
                next_charge_ledger: super::views::next_charge_ledger(
                    mandate.next_charge,
                    now,
                    env.ledger().sequence(),
                ),
                minimum_commitment: mandate.minimum_commitment,
                plan_snapshot: mandate.plan_snapshot,
            })
        }

        /// The mandate view (#360): everything
        /// [`mandate_terms`](Self::mandate_terms) returns, including the
        /// estimated `next_charge_ledger` at which `charge` would accept the
        /// next charge as due. Alias of `mandate_terms`, kept as a named
        /// mandate-info view for clients that ask for it.
        ///
        /// # Auth
        /// None.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist.
        pub fn mandate_info(env: Env, mandate_id: u64) -> Result<MandateTerms, Error> {
            Self::mandate_terms(env, mandate_id)
        }

        /// Estimate when the mandate's final capped charge is scheduled.
        ///
        /// The estimate follows the current schedule, including any drift from
        /// late charges. Returns `None` for an open-ended mandate and its actual
        /// final charge time once the cap has been reached.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist, or
        /// [`Error::ScheduleOverflow`] if the remaining schedule overflows `u64`.
        pub fn estimated_end(env: Env, mandate_id: u64) -> Result<Option<u64>, Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.max_charges == 0 {
                return Ok(None);
            }

            let remaining_charges = mandate.max_charges.saturating_sub(mandate.charges_made);
            if remaining_charges == 0 {
                return Ok(Some(mandate.last_charge));
            }

            let estimated_end =
                estimated_last_due(mandate.next_charge, mandate.period, remaining_charges)
                    .ok_or(Error::ScheduleOverflow)?;

            Ok(Some(estimated_end))
        }

        /// [`estimated_end`](Self::estimated_end) expressed as a timestamp,
        /// an expected ledger sequence and a period count (#287), so UIs need
        /// no extra math. Returns `None` for an open-ended mandate.
        ///
        /// The ledger figure assumes [`SECONDS_PER_LEDGER`]-second ledgers and
        /// saturates at `u32::MAX`; it is a hint, not a guarantee.
        ///
        /// # Errors
        /// Same as [`estimated_end`](Self::estimated_end).
        pub fn estimated_end_detail(
            env: Env,
            mandate_id: u64,
        ) -> Result<Option<EstimatedEnd>, Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;
            let Some(timestamp) = Self::estimated_end(env.clone(), mandate_id)? else {
                return Ok(None);
            };
            let remaining_charges = mandate.max_charges.saturating_sub(mandate.charges_made);
            let now = env.ledger().timestamp();
            let ahead = timestamp.saturating_sub(now);
            let ledgers_ahead = ahead.div_ceil(SECONDS_PER_LEDGER);
            // Clamped to `u32::MAX` first, so the conversion cannot fail.
            let ledger = u32::try_from(
                u64::from(env.ledger().sequence())
                    .saturating_add(ledgers_ahead)
                    .min(u64::from(u32::MAX)),
            )
            .unwrap_or(u32::MAX);
            let periods_remaining = if mandate.period == 0 {
                0
            } else {
                ahead.div_ceil(mandate.period)
            };
            Ok(Some(EstimatedEnd {
                timestamp,
                ledger,
                remaining_charges,
                periods_remaining,
            }))
        }

        /// True when `charge` would succeed on timing, status and activation
        /// ledger grounds. Does not check vault balance; a funded-ness check
        /// is the caller's job.
        pub fn is_due(env: Env, mandate_id: u64) -> Result<bool, Error> {
            let m = Self::read_mandate(&env, mandate_id)?;
            if !super::views::mandate_is_due(&m, env.ledger().timestamp(), env.ledger().sequence())
            {
                return Ok(false);
            }
            Ok(!Self::plan_charges_paused(&env, m.plan_id)?)
        }

        /// Read-only preview of what `charge` would pay right now.
        ///
        /// `amount` is the subscriber's total debit, `fee` the protocol share
        /// and `merchant_amount` the merchant's net share after both the fee
        /// and the keeper tip. `due_at` is the mandate's next charge
        /// timestamp, and `chargeable` mirrors `is_due`: active status, cap
        /// not reached, and the ledger time has reached `due_at`. Like
        /// `is_due`, it does not check the vault balance. Quoting reads
        /// storage but never writes it.
        ///
        /// The split comes from the same private helper `charge` uses, so a
        /// client can display the exact integers settlement will move rather
        /// than reimplementing the rounding.
        ///
        /// `retry_window_ledgers` and `retry_at` expose the plan's retry window
        /// frozen into this mandate (#343). While `now < retry_at`, a failed
        /// charge cannot be marked failed and may still be retried.
        pub fn quote_charge(env: Env, mandate_id: u64) -> Result<ChargeQuote, Error> {
            let m = Self::read_mandate(&env, mandate_id)?;
            let pending_setup_fee = Self::read_setup_fee(&env, mandate_id);
            let quoted_amount = m
                .amount
                .checked_add(pending_setup_fee)
                .ok_or(Error::AmountOverflow)?;
            let (fee, _tip, _referral, merchant_amount) =
                super::charge::split_amount(&m, quoted_amount)?;
            let now = env.ledger().timestamp();
            let chargeable = super::lifecycle::active_at(&m, now)
                && super::lifecycle::ledger_active(&m, env.ledger().sequence())
                && (m.max_charges == 0 || m.charges_made < m.max_charges)
                && (m.max_total == 0 || m.total_spent.saturating_add(quoted_amount) <= m.max_total)
                && now >= m.next_charge
                && !Self::plan_charges_paused(&env, m.plan_id)?;
            let retry_window_ledgers = Self::read_retry_window(&env, mandate_id);

            Ok(ChargeQuote {
                amount: quoted_amount,
                fee,
                merchant_amount,
                due_at: m.next_charge,
                chargeable,
                retry_window_ledgers: if retry_window_ledgers == 0 {
                    None
                } else {
                    Some(retry_window_ledgers)
                },
                retry_at: Self::retry_ends_at(m.next_charge, retry_window_ledgers),
            })
        }

        /// Pure view function for the prorated upgrade credit.
        ///
        /// Returns the amount collected for the unused part of the current
        /// billing period when moving from `old_amount` to `new_amount`:
        /// `(new_amount - old_amount) * remaining / old_period`, truncated
        /// towards zero. It reads no storage, emits no events and requires no
        /// authorization, so a client can compute a quote offline.
        ///
        /// # Errors
        /// Returns [`Error::AmountOverflow`] if the multiplication overflows.
        pub fn calculate_proration(
            env: Env,
            old_amount: i128,
            new_amount: i128,
            old_period: u64,
            next_charge: u64,
            now: u64,
        ) -> Result<i128, Error> {
            let _ = env;
            prorated_upgrade(old_amount, new_amount, old_period, next_charge, now)
                .ok_or(Error::AmountOverflow)
        }

        /// Read-only preview of what `upgrade` to `new_plan_id` would charge
        /// right now (#427).
        ///
        /// Runs the same checks and the same proration as `upgrade`, so an
        /// upgrade that would be refused is refused here with the same error.
        /// Like `quote_charge`, it does not check the vault balance.
        /// `debit_now` shrinks as the period runs out, so quote again shortly
        /// before upgrading.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns the same errors as [`upgrade`](Self::upgrade), except
        /// [`Error::NotSubscriber`] and [`Error::VaultCallFailed`].
        pub fn quote_upgrade(
            env: Env,
            mandate_id: u64,
            new_plan_id: u64,
        ) -> Result<ProrationQuote, Error> {
            Self::require_not_protocol_paused(&env)?;
            let mandate = Self::read_mandate(&env, mandate_id)?;
            let (plan, debit_now) = Self::plan_upgrade(&env, &mandate, new_plan_id)?;
            Ok(ProrationQuote {
                debit_now,
                new_period_amount: plan.amount,
                effective_at: mandate.next_charge,
            })
        }

        /// Cancel the mandates of a plan the registry is deleting (#428).
        ///
        /// Called by the plan registry's `delete_plan`. Scans up to
        /// [`MAX_PLAN_CANCEL_PAGE`] mandates and returns how many are still to
        /// be scanned; `cancel_deleted_plan_page` does the rest. Minimum
        /// commitments do not apply: they bind the subscriber, not the
        /// merchant. Works while the protocol is paused, like `cancel`.
        ///
        /// # Auth
        /// Requires authorization from the plan registry contract.
        ///
        /// # Events
        /// Emits [`MandateCancelled`] per cancelled mandate, and
        /// [`CommittedRevenueChanged`] per token whose revenue drops to 0.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no registry is configured.
        pub fn cancel_plan_mandates(
            env: Env,
            plan_id: u64,
            merchant: Address,
            tokens: Vec<Address>,
            period: u64,
        ) -> Result<u32, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            payflow_common::validate_address_list(&env, &tokens, Error::InvalidAddress)?;
            let registry: Address = Self::cfg_address(&env, DataKey::PlanRegistry)?;
            registry.require_auth();

            // Nothing on a deleted plan can be charged again, scanned or not.
            for token in tokens.iter() {
                Self::write_committed_revenue(&env, plan_id, &merchant, &token, period, 0);
            }
            Ok(Self::cancel_deleted_page(&env, plan_id, 0))
        }

        /// Cancel the next page of mandates on an already deleted plan (#428)
        /// and return how many are still to be scanned. Call it until it
        /// returns 0 when `delete_plan` could not cover them all.
        ///
        /// Permissionless: it only finishes what the merchant authorized by
        /// deleting the plan, and moves no money.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits [`MandateCancelled`] per cancelled mandate.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotDeleted`] if the plan was not deleted.
        pub fn cancel_deleted_plan_page(env: Env, plan_id: u64) -> Result<u32, Error> {
            let cursor: u32 = load_or_err(
                &env,
                &DataKey::DeletedPlanCursor(plan_id),
                Error::PlanNotDeleted,
            )?;
            Ok(Self::cancel_deleted_page(&env, plan_id, cursor))
        }

        /// Preview the exact recipients and amounts the next `charge` would
        /// transfer, without requiring authorization or changing state.
        ///
        /// `chargeable` covers protocol and plan pauses, timing, mandate status
        /// and spend caps. Like [`quote_charge`](Self::quote_charge), it does
        /// not check authorization or vault funds. `keeper` is the proposed
        /// charge caller and receives the tip if one is due.
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::PlanNotFound`] if the registry cannot provide its pause
        /// state,
        /// [`Error::NotInitialized`] if configuration is missing, or
        /// [`Error::AmountOverflow`] if the split calculation overflows.
        pub fn simulate_charge(
            env: Env,
            keeper: Address,
            mandate_id: u64,
        ) -> Result<ChargeSimulation, Error> {
            payflow_common::validate_address(&env, &keeper, Error::InvalidAddress)?;
            let mandate = Self::read_mandate(&env, mandate_id)?;
            let pending_setup_fee = Self::read_setup_fee(&env, mandate_id);
            let simulated_amount = mandate
                .amount
                .checked_add(pending_setup_fee)
                .ok_or(Error::AmountOverflow)?;
            let (fee, tip, referral, merchant_amount) =
                super::charge::split_amount(&mandate, simulated_amount)?;
            let fee_to: Address = Self::cfg_address(&env, DataKey::FeeTo)?;
            let now = env.ledger().timestamp();
            let next_total = mandate
                .total_spent
                .checked_add(simulated_amount)
                .ok_or(Error::AmountOverflow)?;
            let within_cap = mandate.max_total == 0 || next_total <= mandate.max_total;
            let locally_chargeable = super::lifecycle::active_at(&mandate, now)
                && super::lifecycle::ledger_active(&mandate, env.ledger().sequence())
                && (mandate.max_charges == 0 || mandate.charges_made < mandate.max_charges)
                && within_cap
                && now >= mandate.next_charge;
            let chargeable = if locally_chargeable && !Self::protocol_paused(env.clone()) {
                !Self::plan_charges_paused(&env, mandate.plan_id)?
            } else {
                false
            };

            Ok(ChargeSimulation {
                subscriber: mandate.subscriber,
                token: mandate.token,
                amount: simulated_amount,
                payout: mandate.payout,
                merchant_amount,
                fee_to,
                fee,
                keeper,
                tip,
                referrer: mandate.referrer,
                referral,
                due_at: mandate.next_charge,
                chargeable,
            })
        }

        /// Permanently cancel every cancellable mandate in one page of the
        /// subscriber's index. The scan is capped at `MAX_PAGE`; reading index
        /// slots directly avoids touching the separate count entry, keeping a
        /// full page within the 100-entry transaction limit.
        ///
        /// Mandates already cancelled or completed are skipped, so calling it
        /// twice is harmless. Open mandates whose minimum commitment has not
        /// been met are also skipped. Returns how many this call cancelled. Each
        /// [`Cancelled`] event reports reason [`CANCEL_REASON_NONE`]: a
        /// subscriber who clears out everything is not explaining one by one.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits one [`Cancelled`] per mandate it cancels.
        pub fn cancel_page(
            env: Env,
            subscriber: Address,
            start: u32,
            limit: u32,
        ) -> Result<u32, Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let end = start.saturating_add(limit.min(MAX_PAGE));
            let mut cancelled = 0;
            let mut affected_plans: soroban_sdk::Vec<u64> = soroban_sdk::Vec::new(&env);
            for position in start..end {
                let slot = DataKey::SubscriberMandate(subscriber.clone(), position);
                let Some(mandate_id) = env.storage().persistent().get::<_, u64>(&slot) else {
                    continue;
                };
                let Some(mut mandate) = Self::read_mandate_opt(&env, mandate_id) else {
                    continue;
                };
                if mandate.subscriber != subscriber {
                    return Err(Error::NotSubscriber);
                }
                if mandate.status == MandateStatus::Cancelled
                    || mandate.status == MandateStatus::Completed
                {
                    continue;
                }
                let early_termination_fee: i128 = env
                    .storage()
                    .persistent()
                    .get(&DataKey::MandateEarlyTerminationFee(mandate_id))
                    .unwrap_or(0);
                if mandate.charges_made < mandate.minimum_commitment && early_termination_fee <= 0
                {
                    continue;
                }

                let plan_id = mandate.plan_id;
                Self::charge_early_termination_fee(&env, &mandate)?;
                mandate.status = MandateStatus::Cancelled;
                // No `close_merchant_slot` here (#444): closing costs up to three
                // more footprint entries per mandate, and a full page of 50 would
                // exceed the 400-entry transaction limit. Mandates cancelled in
                // bulk are still read by `due_mandates`, and never reported due.
                // Each cancelled mandate releases its seat (#158); the guard
                // above skips already-closed ones so no seat dec's twice.
                Self::plan_open_dec(&env, plan_id);
                Self::write_mandate(&env, &mandate);
                Cancelled {
                    mandate_id,
                    subscriber: subscriber.clone(),
                    charges_made: mandate.charges_made,
                    // A bulk cancel is not an explained cancellation: the
                    // subscriber chose to stop everything, not to say why.
                    reason: CANCEL_REASON_NONE,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
                cancelled += 1;

                // Track affected plans for committed revenue recomputation
                let mut already_tracked = false;
                for p in affected_plans.iter() {
                    if p == plan_id {
                        already_tracked = true;
                        break;
                    }
                }
                if !already_tracked {
                    affected_plans.push_back(plan_id);
                }
            }

            // Recompute committed revenue for all affected plans
            for plan_id in affected_plans.iter() {
                Self::recompute_committed_revenue(&env, plan_id);
            }

            Ok(cancelled)
        }

        /// Ids of due mandates opened against `merchant`'s plans, in index
        /// order. A keeper settling one merchant otherwise has to read every
        /// mandate the merchant has ever had and test each one itself.
        ///
        /// Reads at most one page of index slots and their mandate entries,
        /// plus at most two words of the merchant's closed-position bitmask:
        /// a cancelled mandate opened after #444 is skipped without reading
        /// its slot or its record. It cannot afford a plan-registry read per
        /// candidate, so it reports the mandates whose own schedule is due;
        /// `is_due` and `charge` add the plan-pause check and are the final
        /// authority before settlement (#315).
        pub fn due_mandates(env: Env, merchant: Address, start: u32, limit: u32) -> Vec<u64> {
            let end = start.saturating_add(limit.min(MAX_PAGE));
            let now = env.ledger().timestamp();
            let mut due = Vec::new(&env);

            // Avoid a separate count read: a full page reads at most two
            // bitmask words, 50 index slots and 50 mandates.
            let storage = env.storage().persistent();
            let mut closed = None;
            for position in start..end {
                // A cancelled mandate can never be due: the merchant's closed
                // bitmask says so, and neither its slot nor the mandate is read
                // (#444). At most two bitmask words cover a page.
                if Self::slot_is_closed(&env, &merchant, position, &mut closed) {
                    continue;
                }
                let Some(id) =
                    storage.get::<_, u64>(&DataKey::MerchantMandate(merchant.clone(), position))
                else {
                    continue;
                };
                let Some(mandate) = Self::read_mandate_opt(&env, id) else {
                    continue;
                };
                if super::views::mandate_is_due(&mandate, now, env.ledger().sequence()) {
                    due.push_back(id);
                }
            }
            due
        }

        /// Total committed spend of `subscriber` in `token` per `period_secs`,
        /// normalising mandates with different billing periods to the period the
        /// caller asks about. Monthly and weekly mandates therefore add up to one
        /// figure the subscriber can fund their vault against.
        ///
        /// Only mandates that `charge` would treat as active are counted:
        /// cancelled, completed, indefinitely paused and not-yet-due-scheduled
        /// mandates contribute nothing. At most `MAX_PAGE` mandates (the first
        /// page of the subscriber's index) are read, so the call stays well
        /// inside the ledger's 100-entry footprint limit.
        pub fn committed_per_period(
            env: Env,
            subscriber: Address,
            token: Address,
            period_secs: u64,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &token],
                Error::InvalidAddress,
            )?;
            let now = env.ledger().timestamp();
            let len = Self::index_len(&env, DataKey::SubscriberMandateCount(subscriber.clone()));
            let ids = Self::index_page(&env, len, 0, MAX_PAGE, |i| {
                DataKey::SubscriberMandate(subscriber.clone(), i)
            });

            let mut total: i128 = 0;
            for id in ids.iter() {
                let Some(m) = Self::read_mandate_opt(&env, id) else {
                    continue;
                };
                if m.token != token
                    || !super::lifecycle::active_at(&m, now)
                    || !super::lifecycle::ledger_active(&m, env.ledger().sequence())
                    || m.period == 0
                {
                    continue;
                }
                // Integer math only, truncated downwards: a subscriber who plans
                // against this figure is never told they have more committed than
                // they do.
                let contribution = m
                    .amount
                    .checked_mul(i128::from(period_secs))
                    .ok_or(Error::AmountOverflow)?
                    / i128::from(m.period);
                total = total
                    .checked_add(contribution)
                    .ok_or(Error::AmountOverflow)?;
            }
            Ok(total)
        }

        /// How many mandates `subscriber` has opened, in any state.
        pub fn subscriber_mandate_count(env: Env, subscriber: Address) -> u32 {
            Self::index_len(&env, DataKey::SubscriberMandateCount(subscriber))
        }

        /// Ids of the mandates `subscriber` opened, oldest first, starting at
        /// position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
        pub fn subscriber_mandates(
            env: Env,
            subscriber: Address,
            start: u32,
            limit: u32,
        ) -> Vec<u64> {
            let len = Self::index_len(&env, DataKey::SubscriberMandateCount(subscriber.clone()));
            Self::index_page(&env, len, start, limit, |i| {
                DataKey::SubscriberMandate(subscriber.clone(), i)
            })
        }

        /// Summaries of the mandates `subscriber` opened, oldest first, starting at
        /// position `start`. Returns at most `min(limit, MAX_PAGE)` summaries.
        /// Each summary contains the key fields a wallet needs to display a
        /// subscription without fetching the full mandate.
        pub fn subscriber_mandate_summaries(
            env: Env,
            subscriber: Address,
            start: u32,
            limit: u32,
        ) -> Vec<MandateSummary> {
            let len = Self::index_len(&env, DataKey::SubscriberMandateCount(subscriber.clone()));
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            let now = env.ledger().timestamp();
            let ledger = env.ledger().sequence();
            let mut out = Vec::new(&env);
            let storage = env.storage().persistent();
            for i in start..end {
                let slot_key = DataKey::SubscriberMandate(subscriber.clone(), i);
                if let Some(mandate_id) = storage.get::<_, u64>(&slot_key) {
                    if let Some(mandate) = Self::read_mandate_opt(&env, mandate_id) {
                        out.push_back(MandateSummary {
                            id: mandate.id,
                            merchant: mandate.merchant.clone(),
                            plan_id: mandate.plan_id,
                            amount: mandate.amount,
                            period: mandate.period,
                            status: mandate.status,
                            next_charge: mandate.next_charge,
                            next_charge_ledger: super::views::next_charge_ledger(
                                mandate.next_charge,
                                now,
                                ledger,
                            ),
                            charges_made: mandate.charges_made,
                            max_charges: mandate.max_charges,
                            token: mandate.token.clone(),
                        });
                    }
                }
            }
            out
        }

        /// How many mandates have been opened against `merchant`'s plans.
        pub fn merchant_mandate_count(env: Env, merchant: Address) -> u32 {
            Self::index_len(&env, DataKey::MerchantMandateCount(merchant))
        }

        /// Ids of the mandates opened against `merchant`'s plans, oldest first,
        /// starting at position `start`. Returns at most `min(limit, MAX_PAGE)`.
        pub fn merchant_mandates(env: Env, merchant: Address, start: u32, limit: u32) -> Vec<u64> {
            let len = Self::index_len(&env, DataKey::MerchantMandateCount(merchant.clone()));
            Self::index_page(&env, len, start, limit, |i| {
                DataKey::MerchantMandate(merchant.clone(), i)
            })
        }

        /// Number of mandates ever opened against plan `plan_id` (from #134).
        pub fn plan_mandate_count(env: Env, plan_id: u64) -> u32 {
            Self::index_len(&env, DataKey::PlanMandateCount(plan_id))
        }

        /// Ids of the mandates opened against plan `plan_id`, oldest first,
        /// starting at position `start`. Returns at most `min(limit, MAX_PAGE)`.
        pub fn plan_mandates(env: Env, plan_id: u64, start: u32, limit: u32) -> Vec<u64> {
            let len = Self::index_len(&env, DataKey::PlanMandateCount(plan_id));
            Self::index_page(&env, len, start, limit, |i| {
                DataKey::PlanMandate(plan_id, i)
            })
        }

        /// Number of currently-open mandates against `plan_id`; the count the
        /// plan's `max_subscribers` cap is checked against (from #158).
        pub fn plan_subscriber_count(env: Env, plan_id: u64) -> u32 {
            Self::plan_open_count(&env, plan_id)
        }

        /// Committed revenue per period for `plan_id` and `token`, normalized to
        /// the plan's billing period. This is the sum of active mandates'
        /// per-period amounts settled in `token`. Returns 0 if no active
        /// mandates use the token or the plan does not exist.
        pub fn plan_committed_revenue(env: Env, plan_id: u64, token: Address) -> i128 {
            Self::read_committed_revenue(&env, plan_id, &token)
        }

        /// Committed amount per period for `plan_id` in `token`, normalized to
        /// that plan's billing period. Alias of `plan_committed_revenue`;
        /// returns 0 when there are no active mandates in that token.
        pub fn plan_committed_per_period(env: Env, plan_id: u64, token: Address) -> i128 {
            Self::read_committed_revenue(&env, plan_id, &token)
        }

        /// Raise or lower a mandate's `max_charges` (0 = unlimited). Only the
        /// subscriber may change it, and not below the charges already made or
        /// the mandate's frozen minimum commitment.
        /// Reaching the new cap completes the mandate and releases its seat.
        /// (From #158.)
        pub fn set_max_charges(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            max_charges: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if mandate.status != MandateStatus::Active && mandate.status != MandateStatus::Paused {
                return Err(Error::MandateNotActive);
            }
            if max_charges != 0 && max_charges < mandate.charges_made {
                return Err(Error::InvalidMaxCharges);
            }
            if max_charges != 0 && max_charges < mandate.minimum_commitment {
                return Err(Error::MinimumCommitmentNotMet);
            }

            mandate.max_charges = max_charges;

            let completed = max_charges != 0 && mandate.charges_made >= max_charges;
            if completed {
                mandate.status = MandateStatus::Completed;
                // The finished mandate releases its seat on the plan.
                Self::plan_open_dec(&env, mandate.plan_id);
            }

            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            MaxChargesChanged {
                mandate_id,
                subscriber,
                max_charges,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            if completed {
                MandateCompleted {
                    mandate_id,
                    subscriber: mandate.subscriber,
                    charges_made: mandate.charges_made,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }

            Self::recompute_committed_revenue(&env, mandate.plan_id);
            Ok(())
        }

        /// Set, change or clear the rolling-window spending limit of a mandate
        /// (#480).
        ///
        /// `amount` is the most this one mandate may settle inside any window
        /// of `window_ledgers` ledgers. A charge that would cross the ceiling
        /// is refused with [`Error::SpendLimitExceeded`] before anything moves,
        /// so the limit only ever protects the subscriber: it can never raise
        /// what a charge costs or pay the merchant more. The mandate's lifetime
        /// cap (`max_total`) and the vault's per-token limit still apply on top
        /// of it.
        ///
        /// Windows are fixed-length and measured in ledgers. The first settled
        /// charge opens a window; once `window_ledgers` ledgers have passed
        /// since it opened, the next settled charge opens a fresh one. Setting
        /// a new limit restarts the window, so a new ceiling is judged on usage
        /// from that point on.
        ///
        /// `amount == 0` clears the limit and its window tracker entirely.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`SpendLimitChanged`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not its subscriber,
        /// [`Error::MandateNotActive`] if it is cancelled or completed, or
        /// [`Error::InvalidWindow`] if `amount` is negative or `amount > 0`
        /// with `window_ledgers == 0`.
        pub fn set_spend_limit(
            env: Env,
            subscriber: Address,
            mandate_id: u64,
            amount: i128,
            window_ledgers: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if matches!(
                mandate.status,
                MandateStatus::Cancelled | MandateStatus::Completed
            ) {
                return Err(Error::MandateNotActive);
            }
            if amount < 0 || (amount > 0 && window_ledgers == 0) {
                return Err(Error::InvalidWindow);
            }

            let limit_key = DataKey::MandateSpendLimit(mandate_id);
            let window_key = DataKey::MandateSpendWindow(mandate_id);
            let p = env.storage().persistent();
            let stored_window = if amount == 0 { 0 } else { window_ledgers };
            if amount == 0 {
                // Disabled: drop both entries so an unlimited settlement stays
                // a single miss on an absent key.
                p.remove(&limit_key);
                p.remove(&window_key);
            } else {
                p.set(
                    &limit_key,
                    &SpendLimit {
                        amount,
                        window_ledgers,
                    },
                );
                p.extend_ttl(&limit_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                // The new ceiling starts counting fresh.
                p.remove(&window_key);
            }

            SpendLimitChanged {
                mandate_id,
                subscriber,
                amount,
                window_ledgers: stored_window,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The mandate's rolling-window spending limit (#480).
        ///
        /// `amount == 0` means the mandate has no window limit.
        pub fn mandate_spend_limit(env: Env, mandate_id: u64) -> SpendLimit {
            env.storage()
                .persistent()
                .get(&DataKey::MandateSpendLimit(mandate_id))
                .unwrap_or(SpendLimit {
                    amount: 0,
                    window_ledgers: 0,
                })
        }

        /// Flag a settled charge under a mandate as disputed (#483).
        ///
        /// The disputed amount — the mandate's recurring price at the moment
        /// the dispute opens — is recorded on chain and held pending an answer.
        /// While the dispute is open the mandate cannot be charged at all, so
        /// no further money can leave the subscriber under it; the merchant
        /// either refunds part or all of the amount with
        /// [`Subscription::resolve_dispute`] or lets the resolution timeout
        /// pass, after which anyone may close the dispute with
        /// [`Subscription::finalize_dispute`].
        ///
        /// Only one dispute may be open per mandate at a time. The subscriber
        /// can still cancel the mandate while it is disputed.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`DisputeOpened`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotSubscriber`] if the caller is not its subscriber,
        /// [`Error::MandateNotActive`] if it is cancelled or completed,
        /// [`Error::NothingToDispute`] if no charge has ever settled under it,
        /// or [`Error::DisputeAlreadyOpen`] if a dispute is already open.
        pub fn dispute_charge(env: Env, subscriber: Address, mandate_id: u64) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::InvalidAddress)?;
            subscriber.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.subscriber != subscriber {
                return Err(Error::NotSubscriber);
            }
            if matches!(
                mandate.status,
                MandateStatus::Cancelled | MandateStatus::Completed
            ) {
                return Err(Error::MandateNotActive);
            }
            if mandate.charges_made == 0 {
                return Err(Error::NothingToDispute);
            }
            if Self::read_dispute(&env, mandate_id).is_some() {
                return Err(Error::DisputeAlreadyOpen);
            }

            let opened_ledger = env.ledger().sequence();
            let dispute = Dispute {
                amount: mandate.amount,
                opened_at: env.ledger().timestamp(),
                opened_ledger,
                resolve_by_ledger: opened_ledger
                    .saturating_add(Self::dispute_timeout_ledgers(&env)),
            };
            Self::write_dispute(&env, mandate_id, &dispute);

            DisputeOpened {
                mandate_id,
                subscriber,
                merchant: mandate.merchant,
                amount: dispute.amount,
                opened_at: dispute.opened_at,
                resolve_by_ledger: dispute.resolve_by_ledger,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Answer a dispute: close it and optionally refund the subscriber
        /// (#483).
        ///
        /// The merchant returns `refund_amount` — at most the disputed amount —
        /// from its own wallet straight to the subscriber, exactly as
        /// [`Subscription::refund`] does, and the refund counts against the
        /// same collected-revenue ceiling. `refund_amount == 0` records that the
        /// merchant stands by the charge; either way the dispute closes and the
        /// mandate may be charged again.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`Refunded`] and [`MandateUpdated`] when `refund_amount > 0`,
        /// then [`DisputeResolved`].
        ///
        /// # Errors
        /// Returns [`Error::MandateNotFound`] if the mandate does not exist,
        /// [`Error::NotMerchant`] if the caller is not its merchant,
        /// [`Error::NoOpenDispute`] if no dispute is open,
        /// [`Error::InvalidAmount`] if `refund_amount` is negative or above the
        /// disputed amount, [`Error::RefundExceedsReceived`] if the refund is
        /// above what the merchant collected, or
        /// [`Error::UnexpectedTransferAmount`] if the token does not deliver
        /// exactly `refund_amount`.
        pub fn resolve_dispute(
            env: Env,
            merchant: Address,
            mandate_id: u64,
            refund_amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.merchant != merchant {
                return Err(Error::NotMerchant);
            }
            let dispute = Self::read_dispute(&env, mandate_id).ok_or(Error::NoOpenDispute)?;
            if refund_amount < 0 || refund_amount > dispute.amount {
                return Err(Error::InvalidAmount);
            }

            let mut refunded = 0;
            if refund_amount > 0 {
                let remaining = super::charge::merchant_received(&mandate)?
                    - Self::read_partial_shortfall(&env, mandate_id)
                    - mandate.refunded;
                if refund_amount > remaining {
                    return Err(Error::RefundExceedsReceived);
                }

                let token_client = token::TokenClient::new(&env, &mandate.token);
                let received_before = token_client.balance(&mandate.subscriber);
                token_client.transfer(&merchant, &mandate.subscriber, &refund_amount);
                let received = token_client
                    .balance(&mandate.subscriber)
                    .checked_sub(received_before)
                    .ok_or(Error::UnexpectedTransferAmount)?;
                if received != refund_amount {
                    return Err(Error::UnexpectedTransferAmount);
                }

                mandate.refunded += refund_amount;
                Self::write_mandate(&env, &mandate);

                MandateUpdated {
                    mandate_id,
                    mandate: mandate.clone(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);

                Refunded {
                    mandate_id,
                    subscriber: mandate.subscriber.clone(),
                    merchant: merchant.clone(),
                    amount: refund_amount,
                    refunded_total: mandate.refunded,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
                refunded = refund_amount;
            }

            env.storage()
                .persistent()
                .remove(&DataKey::MandateDispute(mandate_id));

            DisputeResolved {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                outcome: DisputeOutcome::Resolved,
                refunded,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Close a dispute the merchant never answered, once its resolution
        /// timeout has passed (#483).
        ///
        /// Permissionless: the timeout, not the caller, is what closes the
        /// dispute. The mandate is cancelled so no further charge can settle
        /// under it — the merchant's only lever after a timeout is the money it
        /// already holds. A timeout cannot move the merchant's funds, so
        /// `refunded` on the event is always 0; the subscriber keeps the option
        /// of a normal [`Subscription::refund`] afterwards.
        ///
        /// A mandate whose subscriber cancelled it during the dispute still
        /// closes the same way; it is already terminal and is not touched.
        ///
        /// # Auth
        /// None. The timeout is the authorization.
        ///
        /// # Events
        /// Emits [`DisputeResolved`] with [`DisputeOutcome::TimedOut`], and
        /// [`MandateUpdated`] if the mandate was still open and is cancelled.
        ///
        /// # Errors
        /// Returns [`Error::NoOpenDispute`] if no dispute is open, or
        /// [`Error::DisputeNotExpired`] if the timeout has not passed yet.
        pub fn finalize_dispute(env: Env, mandate_id: u64) -> Result<(), Error> {
            let dispute = Self::read_dispute(&env, mandate_id).ok_or(Error::NoOpenDispute)?;
            if env.ledger().sequence() < dispute.resolve_by_ledger {
                return Err(Error::DisputeNotExpired);
            }

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            env.storage()
                .persistent()
                .remove(&DataKey::MandateDispute(mandate_id));

            let open = !matches!(
                mandate.status,
                MandateStatus::Cancelled | MandateStatus::Completed
            );
            if open {
                if mandate.status == MandateStatus::PastDue {
                    env.storage()
                        .persistent()
                        .remove(&DataKey::PastDueSince(mandate_id));
                }
                mandate.status = MandateStatus::Cancelled;
                Self::close_merchant_slot(&env, &mandate);
                Self::plan_open_dec(&env, mandate.plan_id);
                Self::write_mandate(&env, &mandate);

                MandateUpdated {
                    mandate_id,
                    mandate: mandate.clone(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }

            DisputeResolved {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                outcome: DisputeOutcome::TimedOut,
                refunded: 0,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            if open {
                Self::recompute_committed_revenue(&env, mandate.plan_id);
            }
            Ok(())
        }

        /// Change how long a dispute waits for the merchant before it can be
        /// finalized (#483).
        ///
        /// The timeout is counted in ledgers and applies to disputes opened
        /// after the change; an open dispute keeps the ledger it was given when
        /// it opened. `0` and values above `MAX_DISPUTE_TIMEOUT_LEDGERS` are
        /// refused.
        ///
        /// # Role
        /// **admin** (#424).
        ///
        /// # Auth
        /// Requires authorization from `admin`.
        ///
        /// # Events
        /// Emits [`DisputeTimeoutChanged`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` does not hold the role, or
        /// [`Error::InvalidDisputeTimeout`] if `ledger_count` is 0 or above
        /// `MAX_DISPUTE_TIMEOUT_LEDGERS`.
        pub fn set_dispute_timeout(
            env: Env,
            admin: Address,
            ledger_count: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::InvalidAddress)?;
            Self::require_admin(&env, &admin)?;
            if ledger_count == 0 || ledger_count > MAX_DISPUTE_TIMEOUT_LEDGERS {
                return Err(Error::InvalidDisputeTimeout);
            }
            env.storage()
                .instance()
                .set(&DataKey::DisputeTimeout, &ledger_count);
            Self::bump_instance(&env);

            DisputeTimeoutChanged {
                admin,
                ledger_count,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The ledger count a dispute waits for the merchant (#483).
        ///
        /// [`DEFAULT_DISPUTE_TIMEOUT_LEDGERS`] until the admin sets another.
        pub fn dispute_timeout(env: Env) -> u32 {
            Self::dispute_timeout_ledgers(&env)
        }

        /// The mandate's open dispute (#483), or `None` when none is open.
        pub fn mandate_dispute(env: Env, mandate_id: u64) -> Option<Dispute> {
            Self::read_dispute(&env, mandate_id)
        }

        /// Replace this contract's wasm with code at `new_wasm_hash`. Only the
        /// admin may upgrade; persistent state is untouched. (From #158.)
        ///
        /// Records the upgrade in the contract's upgrade history, which can be
        /// queried via `upgrade_history` for transparency.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn upgrade_wasm(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
            let admin: Address = Self::cfg_address(&env, DataKey::Admin)?;
            admin.require_auth();
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::apply_upgrade_wasm(&env, admin, new_wasm_hash)
        }

        /// Record an upgrade in the contract's upgrade history.
        fn record_upgrade(env: &Env, wasm_hash: BytesN<32>) {
            let version = String::from_str(env, env!("CARGO_PKG_VERSION"));
            let ledger = env.ledger().sequence();
            let record = UpgradeRecord {
                version,
                ledger,
                wasm_hash,
            };
            let key = DataKey::UpgradeHistory;
            let mut history: soroban_sdk::Vec<UpgradeRecord> = env
                .storage()
                .persistent()
                .get(&key)
                .unwrap_or_else(|| soroban_sdk::Vec::new(env));
            history.push_back(record);
            env.storage().persistent().set(&key, &history);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Get the contract's upgrade history.
        ///
        /// Returns a vector of upgrade records, oldest first. Each record
        /// contains the version, ledger sequence, and wasm hash. The initial
        /// deployment is not recorded; only explicit upgrades via `upgrade_wasm`
        /// appear here.
        pub fn upgrade_history(env: Env) -> soroban_sdk::Vec<UpgradeRecord> {
            env.storage()
                .persistent()
                .get(&DataKey::UpgradeHistory)
                .unwrap_or_else(|| soroban_sdk::Vec::new(&env))
        }

        /// The id the next opened mandate will get (skipping any tombstoned or
        /// already-occupied ids). Mandates are numbered from 1.
        pub fn next_mandate_id(env: Env) -> Result<u64, Error> {
            let mut candidate: u64 =
                load_instance_or_err(&env, &DataKey::NextMandateId, Error::NotInitialized)?;
            while Self::is_tombstoned(&env, candidate) || Self::has_mandate(&env, candidate) {
                candidate = candidate.checked_add(1).ok_or(Error::AmountOverflow)?;
            }
            Ok(candidate)
        }

        /// Whether `mandate_id` has been deleted and permanently tombstoned
        /// (#368).
        pub fn is_mandate_tombstoned(env: Env, mandate_id: u64) -> bool {
            Self::is_tombstoned(&env, mandate_id)
        }

        /// Protocol fee in basis points a mandate opened now would get. Includes
        /// a scheduled change from its `effective_at` ledger on (#426).
        pub fn fee_bps(env: Env) -> Result<u32, Error> {
            if let Some(pending) = Self::pending_fee(env.clone()) {
                if Self::fee_is_effective(&env, &pending) {
                    return Ok(pending.fee_bps);
                }
            }
            load_instance_or_err(&env, &DataKey::FeeBps, Error::NotInitialized)
        }

        /// Configure the admin multisig signer set and execution threshold
        /// (#478).
        ///
        /// Bootstrap-only: before signers are configured, the current admin may
        /// call this once to turn on M-of-N approvals. After that, changing the
        /// signer set or threshold must go through the multisig itself, using
        /// [`AdminOperation::SetAdminSigners`], so a compromised single key
        /// cannot disable the multisig.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Events
        /// Emits [`AdminSignersSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::MultisigRequired`] if signers are already configured,
        /// [`Error::InvalidAdminSigners`] if `signers` is empty, larger than
        /// `MAX_ADMIN_SIGNERS`, or has duplicates, or
        /// [`Error::InvalidAdminThreshold`] if `threshold` is zero or exceeds
        /// the number of signers.
        pub fn configure_admin_signers(
            env: Env,
            signers: Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let admin: Address = Self::cfg_address(&env, DataKey::Admin)?;
            admin.require_auth();
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::validate_admin_signers(&env, &signers, threshold)?;
            Self::store_admin_signers(&env, &signers, threshold);

            AdminSignersSet {
                admin,
                signers,
                threshold,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Signer addresses that may propose and approve admin operations
        /// (#478). Empty while the multisig is not configured.
        pub fn admin_signers(env: Env) -> Vec<Address> {
            env.storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| Vec::new(&env))
        }

        /// Number of distinct approvals required by the admin multisig (#478).
        /// Zero while the multisig is not configured.
        pub fn admin_threshold(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        /// Propose a critical admin operation (#478).
        ///
        /// `proposer` must be one of the configured signers. Their signature
        /// counts as the first approval. When the threshold is met immediately
        /// (for example threshold 1), the operation executes in this call;
        /// otherwise it is stored as pending until enough distinct signers
        /// approve it with [`approve_admin_op`](Self::approve_admin_op).
        ///
        /// # Auth
        /// Requires authorization from `proposer`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when the threshold is met in this
        /// call, or [`AdminOperationProposed`] when it stays pending.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `proposer` is not a signer, or
        /// [`Error::AdminOpIdOverflow`] if the operation id counter overflows.
        pub fn propose_admin_op(
            env: Env,
            proposer: Address,
            operation: AdminOperation,
        ) -> Result<u64, Error> {
            proposer.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &proposer)?;

            let op_id = Self::read_next_admin_op_id(&env)?;
            let next_id = op_id.checked_add(1).ok_or(Error::AdminOpIdOverflow)?;
            env.storage()
                .instance()
                .set(&DataKey::NextAdminOpId, &next_id);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            let threshold = Self::read_admin_threshold(&env);
            if threshold <= 1 {
                Self::execute_admin_operation(&env, &proposer, operation)?;
                AdminOperationExecuted {
                    executor: proposer,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                let mut approvals = Vec::new(&env);
                approvals.push_back(proposer.clone());
                let pending = PendingOperation {
                    id: op_id,
                    proposer: proposer.clone(),
                    operation: operation.clone(),
                    approvals,
                };
                Self::write_pending_admin_op(&env, &pending);
                AdminOperationProposed {
                    proposer,
                    op_id,
                    operation,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(op_id)
        }

        /// Approve a pending admin operation (#478).
        ///
        /// Each configured signer may approve once. When the distinct approval
        /// count reaches the configured threshold, the operation executes and
        /// the pending record is removed; otherwise the approval is stored and
        /// the operation remains pending.
        ///
        /// # Auth
        /// Requires authorization from `approver`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when this approval meets the
        /// threshold, or [`AdminOperationApproved`] otherwise.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `approver` is not a signer,
        /// [`Error::PendingAdminOpNotFound`] if no pending operation has that
        /// id, or [`Error::AdminOpAlreadyApproved`] if `approver` already
        /// approved it.
        pub fn approve_admin_op(
            env: Env,
            approver: Address,
            op_id: u64,
        ) -> Result<(), Error> {
            approver.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &approver)?;

            let key = DataKey::PendingAdminOp(op_id);
            let mut pending: PendingOperation =
                load_or_err(&env, &key, Error::PendingAdminOpNotFound)?;
            for existing in pending.approvals.iter() {
                if existing == approver {
                    return Err(Error::AdminOpAlreadyApproved);
                }
            }
            pending.approvals.push_back(approver.clone());
            let approvals_count = pending.approvals.len();

            if approvals_count >= Self::read_admin_threshold(&env) {
                env.storage().persistent().remove(&key);
                Self::execute_admin_operation(&env, &approver, pending.operation)?;
                AdminOperationExecuted {
                    executor: approver,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                env.storage().persistent().set(&key, &pending);
                env.storage()
                    .persistent()
                    .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                AdminOperationApproved {
                    approver,
                    op_id,
                    approvals: approvals_count,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(())
        }

        /// Read a pending admin operation by id (#478), or `None` if it has
        /// executed or never existed.
        pub fn pending_admin_op(env: Env, op_id: u64) -> Option<PendingOperation> {
            env.storage()
                .persistent()
                .get(&DataKey::PendingAdminOp(op_id))
        }

        /// The id the next proposed admin operation will receive (#478).
        pub fn next_admin_op_id(env: Env) -> Result<u64, Error> {
            Self::read_next_admin_op_id(&env)
        }

        /// Propose handing the admin role to `new_admin` (#238).
        ///
        /// This is step one of a two-step handover. The current admin keeps
        /// the role until `new_admin` accepts with `accept_admin`; proposing
        /// alone changes no authority, so a mistyped or hostile proposal can
        /// be replaced before anyone accepts it. A later proposal to another
        /// address overwrites the pending one.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::InvalidAddress)?;
            let current: Address = Self::admin(env.clone())?;
            current.require_auth();

            env.storage()
                .instance()
                .set(&DataKey::PendingAdmin, &new_admin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Accept a pending admin handover (#238). Step two of the handshake:
        /// only the address the current admin proposed may accept, and the
        /// role moves only when it does. The pending proposal is consumed, so
        /// a second accept by the same address fails.
        ///
        /// # Auth
        /// Requires authorization from `new_admin`.
        ///
        /// # Errors
        /// Returns [`Error::PendingAdminNotFound`] if no handover is pending,
        /// or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
        /// successor.
        pub fn accept_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::InvalidAddress)?;
            new_admin.require_auth();

            let pending: Address = env
                .storage()
                .instance()
                .get(&DataKey::PendingAdmin)
                .ok_or(Error::PendingAdminNotFound)?;
            if pending != new_admin {
                return Err(Error::NotPendingAdmin);
            }

            env.storage().instance().set(&DataKey::Admin, &new_admin);
            env.storage().instance().remove(&DataKey::PendingAdmin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Address of the contract administrator.
        pub fn admin(env: Env) -> Result<Address, Error> {
            Self::cfg_address(&env, DataKey::Admin)
        }

        /// Address of the configured plan registry contract.
        pub fn plan_registry(env: Env) -> Result<Address, Error> {
            Self::cfg_address(&env, DataKey::PlanRegistry)
        }

        /// Address of the configured vault contract.
        pub fn vault(env: Env) -> Result<Address, Error> {
            Self::cfg_address(&env, DataKey::Vault)
        }

        // ── Issue #37: Merchant discounts ────────────────────────────────────

        /// Attach a discount to an open mandate (#37).
        ///
        /// The discount lowers the charge amount for the next `discount_charges`
        /// billing periods. `discount_bps` is capped at `9_999` so the subscriber
        /// always pays at least one stroop; a larger value is rejected with
        /// [`Error::InvalidDiscount`]. Discounts never increase the price: if
        /// a future `discount_bps` would exceed the mandate's current discount,
        /// the call succeeds and the lower discount takes effect. Setting both
        /// fields to 0 clears any active discount immediately.
        ///
        /// # Auth
        /// Requires authorization from the mandate's merchant.
        pub fn attach_discount(
            env: Env,
            merchant: Address,
            mandate_id: u64,
            discount_bps: u32,
            discount_charges: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            if i128::from(discount_bps) >= BPS_DENOMINATOR {
                return Err(Error::InvalidDiscount);
            }

            let mut mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.merchant != merchant {
                return Err(Error::NotMerchant);
            }
            if !matches!(
                mandate.status,
                MandateStatus::Active | MandateStatus::Paused | MandateStatus::PastDue
            ) {
                return Err(Error::MandateNotActive);
            }

            mandate.discount_bps = discount_bps;
            mandate.discount_charges = discount_charges;
            Self::write_mandate(&env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            DiscountAttached {
                mandate_id,
                merchant,
                discount_bps,
                discount_charges,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        // ── Issue #34: Past-due lifecycle ────────────────────────────────────

        /// Mark a due mandate as past due when the subscriber's vault balance is
        /// too low to settle it (#34).
        ///
        /// Any caller may invoke this. The mandate must be due (`now >= next_charge`)
        /// and the vault must be unable to cover the charge (balance < amount).
        /// On success the mandate transitions to `PastDue` and the timestamp is
        /// recorded. A subsequent successful `charge` restores `Active`.
        /// Returns [`Error::NotYetActive`] before the mandate's `start_ledger`
        /// (#508).
        pub fn mark_past_due(env: Env, mandate_id: u64) -> Result<(), Error> {
            let mut mandate = Self::read_mandate(&env, mandate_id)?;

            // Repeating the call after the grace window has elapsed finishes
            // the lapse instead of failing, so a keeper does not need a second
            // endpoint to cancel an expired mandate (#469).
            if mandate.status == MandateStatus::PastDue {
                if Self::grace_elapsed(&env, mandate_id) {
                    return Self::cancel_past_due_mandate(&env, mandate_id);
                }
                return Err(Error::NotPastDue);
            }
            if !matches!(
                mandate.status,
                MandateStatus::Active | MandateStatus::Paused
            ) {
                return Err(Error::NotPastDue);
            }

            let now = env.ledger().timestamp();
            if !super::lifecycle::active_at(&mandate, now) {
                return Err(Error::NotPastDue);
            }
            if !super::lifecycle::ledger_active(&mandate, env.ledger().sequence()) {
                return Err(Error::NotYetActive);
            }
            if now < mandate.next_charge {
                return Err(Error::NotPastDue);
            }

            // Verify the vault cannot currently cover the charge, including
            // any still-unpaid one-time setup fee (#217).
            let vault_addr: Address = Self::cfg_address(&env, DataKey::Vault)?;
            let vault = VaultClient::new(&env, &vault_addr);
            let pending_setup_fee = Self::read_setup_fee(&env, mandate_id);
            let charge_amount = Self::effective_charge_amount(&env, &mandate)
                .checked_add(pending_setup_fee)
                .ok_or(Error::AmountOverflow)?;
            if vault.can_debit(
                &mandate.subscriber,
                &mandate.token,
                &mandate_id,
                &charge_amount,
            ) || Self::partial_would_settle(&env, &mandate, charge_amount)?
            {
                return Err(Error::NotPastDue);
            }

            mandate.status = MandateStatus::PastDue;
            Self::write_mandate(&env, &mandate);

            env.storage()
                .persistent()
                .set(&DataKey::PastDueSince(mandate_id), &now);
            env.storage().persistent().extend_ttl(
                &DataKey::PastDueSince(mandate_id),
                PERSIST_THRESHOLD,
                PERSIST_BUMP,
            );

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            MarkedPastDue {
                mandate_id,
                merchant: mandate.merchant.clone(),
                subscriber: mandate.subscriber.clone(),
                past_due_since: now,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            let grace_period_secs = Self::read_grace_period(&env, mandate_id);
            if grace_period_secs > 0 {
                GracePeriodStarted {
                    mandate_id,
                    merchant: mandate.merchant,
                    subscriber: mandate.subscriber,
                    past_due_since: now,
                    grace_period_secs,
                    expires_at: now.saturating_add(grace_period_secs),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }

            Ok(())
        }

        /// Cancel a past-due mandate after the merchant-set grace period has
        /// elapsed (#34).
        ///
        /// Any caller may invoke this. Fails if the mandate is not `PastDue` or
        /// if the grace period has not yet elapsed. The same cancellation also
        /// runs from `mark_past_due` and `flag_failed_charge` when the window has
        /// already closed (#469).
        pub fn expire_past_due(env: Env, mandate_id: u64) -> Result<(), Error> {
            let mandate = Self::read_mandate(&env, mandate_id)?;

            if mandate.status != MandateStatus::PastDue {
                return Err(Error::NotPastDue);
            }

            let Some(expires_at) = Self::grace_expires_at(&env, mandate_id) else {
                return Err(Error::NotPastDue);
            };
            if env.ledger().timestamp() < expires_at {
                return Err(Error::NotPastDue);
            }

            Self::cancel_past_due_mandate(&env, mandate_id)
        }

        // ── Issue #35: Metered billing ───────────────────────────────────────

        /// Enable metered billing for a mandate by setting its per-period ceiling
        /// and report actual usage for the current billing period (#35).
        ///
        /// Only the mandate's merchant may call this. `amount` must be at most
        /// `mandate.max_amount` when metering is enabled, or at most
        /// `mandate.amount` when it is not (which effectively enables metering).
        /// Only one report is accepted per period; a second call before the next
        /// charge fails with [`Error::UsageAlreadyReported`].
        pub fn report_usage(
            env: Env,
            merchant: Address,
            mandate_id: u64,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mandate = Self::read_mandate(&env, mandate_id)?;
            if mandate.merchant != merchant {
                return Err(Error::UsageNotForMerchant);
            }
            if !matches!(
                mandate.status,
                MandateStatus::Active | MandateStatus::Paused | MandateStatus::PastDue
            ) {
                return Err(Error::MandateNotActive);
            }

            let cap = if mandate.max_amount > 0 {
                mandate.max_amount
            } else {
                mandate.amount
            };
            if amount < 0 || amount > cap {
                return Err(Error::UsageExceedsMaxAmount);
            }

            let usage_key = DataKey::PendingUsage(mandate_id);
            if env.storage().persistent().has(&usage_key) {
                return Err(Error::UsageAlreadyReported);
            }

            env.storage().persistent().set(&usage_key, &amount);
            env.storage()
                .persistent()
                .extend_ttl(&usage_key, PERSIST_THRESHOLD, PERSIST_BUMP);

            UsageReported {
                mandate_id,
                merchant,
                amount,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Pending metered usage for `mandate_id` for the current billing
        /// period, as reported by the merchant (#35). Returns 0 when no usage
        /// has been reported yet.
        pub fn pending_usage(env: Env, mandate_id: u64) -> i128 {
            env.storage()
                .persistent()
                .get(&DataKey::PendingUsage(mandate_id))
                .unwrap_or(0)
        }
    }

    impl Subscription {
        /// Read a plan's early termination terms (#475), falling back to zero
        /// terms when an older registry does not expose the view.
        fn read_plan_early_termination(
            env: &Env,
            registry: &Address,
            plan_id: u64,
        ) -> EarlyTerminationTerms {
            match PlanRegistryClient::new(env, registry).try_plan_early_termination(&plan_id) {
                Ok(Ok(terms)) => terms,
                _ => EarlyTerminationTerms {
                    fee_amount: 0,
                    minimum_periods: 0,
                },
            }
        }

        /// Debit and announce an early termination fee when a mandate cancels
        /// before completing its minimum commitment (#475). Does nothing when
        /// the mandate has met the commitment or no fee is configured.
        fn charge_early_termination_fee(env: &Env, mandate: &Mandate) -> Result<(), Error> {
            let fee: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::MandateEarlyTerminationFee(mandate.id))
                .unwrap_or(0);
            if mandate.charges_made >= mandate.minimum_commitment || fee <= 0 {
                return Ok(());
            }

            let vault_addr: Address = Self::cfg_address(env, DataKey::Vault)?;
            if VaultClient::new(env, &vault_addr)
                .try_debit_mandate(
                    &mandate.subscriber,
                    &mandate.token,
                    &mandate.id,
                    &mandate.payout,
                    &fee,
                )
                .is_err()
            {
                return Err(Error::VaultCallFailed);
            }

            EarlyTerminationCharged {
                mandate_id: mandate.id,
                subscriber: mandate.subscriber.clone(),
                merchant: mandate.merchant.clone(),
                token: mandate.token.clone(),
                amount: fee,
                minimum_periods: mandate.minimum_commitment,
                charges_made: mandate.charges_made,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(())
        }

        /// Apply a protocol fee change after authorization or multisig
        /// approval has been established (#478).
        fn apply_set_fee_bps(
            env: &Env,
            _admin: Address,
            new_fee_bps: u32,
        ) -> Result<(), Error> {
            if new_fee_bps > MAX_FEE_BPS {
                return Err(Error::FeeTooHigh);
            }
            let old_fee_bps: u32 =
                load_instance_or_err(env, &DataKey::FeeBps, Error::NotInitialized)?;
            env.storage().instance().set(&DataKey::FeeBps, &new_fee_bps);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            FeeActivated {
                old_fee_bps,
                new_fee_bps,
                effective_at: u64::from(env.ledger().sequence()),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(())
        }

        /// Apply a protocol pause change after authorization or multisig
        /// approval has been established (#478).
        fn apply_set_protocol_paused(
            env: &Env,
            admin: Address,
            paused: bool,
        ) -> Result<(), Error> {
            let current = Self::protocol_paused(env.clone());
            if current != paused {
                env.storage()
                    .instance()
                    .set(&DataKey::ProtocolPaused, &paused);
                ProtocolPauseChanged {
                    admin,
                    paused,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        /// Apply a wasm upgrade after authorization or multisig approval has
        /// been established (#158, #478).
        fn apply_upgrade_wasm(
            env: &Env,
            admin: Address,
            new_wasm_hash: BytesN<32>,
        ) -> Result<(), Error> {
            env.deployer()
                .update_current_contract(ContractExecutable::Wasm(new_wasm_hash.clone()));
            ContractUpgraded {
                admin,
                new_wasm_hash: new_wasm_hash.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Self::record_upgrade(env, new_wasm_hash);
            Ok(())
        }

        /// Whether an admin multisig signer set is configured (#478). While
        /// it is absent, the classic single-admin path stays in force.
        fn multisig_configured(env: &Env) -> bool {
            env.storage().instance().has(&DataKey::AdminSigners)
        }

        fn read_admin_threshold(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        fn require_admin_signer(env: &Env, signer: &Address) -> Result<(), Error> {
            let signers: Vec<Address> = env
                .storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| Vec::new(env));
            for configured in signers.iter() {
                if configured == *signer {
                    return Ok(());
                }
            }
            Err(Error::NotAdminSigner)
        }

        fn validate_admin_signers(
            env: &Env,
            signers: &Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let len = signers.len();
            if len == 0 || len > MAX_ADMIN_SIGNERS {
                return Err(Error::InvalidAdminSigners);
            }
            if threshold == 0 || threshold > len {
                return Err(Error::InvalidAdminThreshold);
            }
            for i in 0..len {
                let signer = signers.get_unchecked(i);
                if signer == env.current_contract_address() {
                    return Err(Error::InvalidAddress);
                }
                for j in (i + 1)..len {
                    if signers.get_unchecked(j) == signer {
                        return Err(Error::InvalidAdminSigners);
                    }
                }
            }
            Ok(())
        }

        fn store_admin_signers(env: &Env, signers: &Vec<Address>, threshold: u32) {
            env.storage()
                .instance()
                .set(&DataKey::AdminSigners, signers);
            env.storage()
                .instance()
                .set(&DataKey::AdminThreshold, &threshold);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        }

        fn read_next_admin_op_id(env: &Env) -> Result<u64, Error> {
            Ok(env
                .storage()
                .instance()
                .get(&DataKey::NextAdminOpId)
                .unwrap_or(1u64))
        }

        fn write_pending_admin_op(env: &Env, pending: &PendingOperation) {
            let key = DataKey::PendingAdminOp(pending.id);
            env.storage().persistent().set(&key, pending);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        fn execute_admin_operation(
            env: &Env,
            executor: &Address,
            operation: AdminOperation,
        ) -> Result<(), Error> {
            match operation {
                AdminOperation::SetFeeBps(new_fee_bps) => {
                    Self::apply_set_fee_bps(env, executor.clone(), new_fee_bps)
                }
                AdminOperation::SetProtocolPaused(paused) => {
                    Self::apply_set_protocol_paused(env, executor.clone(), paused)
                }
                AdminOperation::UpgradeWasm(new_wasm_hash) => {
                    Self::apply_upgrade_wasm(env, executor.clone(), new_wasm_hash)
                }
                AdminOperation::SetAdminSigners(signers, threshold) => {
                    Self::validate_admin_signers(env, &signers, threshold)?;
                    Self::store_admin_signers(env, &signers, threshold);
                    AdminSignersSet {
                        admin: executor.clone(),
                        signers,
                        threshold,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);
                    Ok(())
                }
            }
        }

        /// Everything `upgrade` checks about the mandate and its target plan,
        /// plus the prorated debit. Shared with `quote_upgrade` so a quote can
        /// never disagree with what `upgrade` charges (#427).
        fn plan_upgrade(
            env: &Env,
            mandate: &Mandate,
            new_plan_id: u64,
        ) -> Result<(Plan, i128), Error> {
            let now = env.ledger().timestamp();
            if !super::lifecycle::active_at(mandate, now) {
                return Err(Error::MandateNotActive);
            }

            let registry: Address = Self::cfg_address(env, DataKey::PlanRegistry)?;
            let plan = Self::read_plan(env, &registry, new_plan_id)?;
            if !plan.active {
                return Err(Error::PlanInactive);
            }
            if let Some(activation) = Self::read_plan_activation_ledger(env, &registry, new_plan_id)
            {
                if env.ledger().sequence() < activation {
                    return Err(Error::PlanNotYetActive);
                }
            }
            if !Self::plan_accepts_token(&plan, &mandate.token) {
                return Err(Error::DifferentToken);
            }
            if plan.merchant != mandate.merchant {
                return Err(Error::DifferentMerchant);
            }
            if Self::plan_charges_paused(env, new_plan_id)? {
                return Err(Error::PlanChargesPaused);
            }

            let remaining_commitment = mandate
                .minimum_commitment
                .saturating_sub(mandate.charges_made);
            if mandate.max_total != 0 && remaining_commitment != 0 {
                let minimum_remaining_total = plan
                    .amount
                    .checked_mul(i128::from(remaining_commitment))
                    .and_then(|amount| mandate.total_spent.checked_add(amount))
                    .ok_or(Error::AmountOverflow)?;
                if minimum_remaining_total > mandate.max_total {
                    return Err(Error::MinimumCommitmentNotMet);
                }
            }

            // Moving to a different plan takes a seat there; refuse if that plan
            // is at its cap (#158). Same-plan "upgrades" keep their seat.
            if new_plan_id != mandate.plan_id {
                let open = Self::plan_open_count(env, new_plan_id);
                if plan.max_subscribers != 0 && open >= plan.max_subscribers {
                    return Err(Error::PlanFull);
                }
            }

            // Common math clamps the remaining period, charges only positive
            // upgrades and truncates towards zero in the subscriber's favour.
            let charged = prorated_upgrade(
                mandate.amount,
                plan.amount,
                mandate.period,
                mandate.next_charge,
                now,
            )
            .ok_or(Error::AmountOverflow)?;

            Ok((plan, charged))
        }

        /// What a charge of `amount` would debit right now on a plan that
        /// allows partial charges (#429): `amount` if the vault covers it,
        /// otherwise whatever it can cover, which may be 0.
        fn billable(vault: &VaultClient, mandate: &Mandate, amount: i128) -> Result<i128, Error> {
            match vault.try_debitable(&mandate.subscriber, &mandate.token, &mandate.id) {
                Ok(Ok(available)) => Ok(available.min(amount)),
                _ => Err(Error::VaultCallFailed),
            }
        }

        /// Whether the plan allows partial charges and the vault holds enough
        /// for one, so a charge the vault cannot fully cover still settles.
        fn partial_would_settle(env: &Env, mandate: &Mandate, amount: i128) -> Result<bool, Error> {
            if amount <= 0
                || !Self::read_plan_charge_terms(env, mandate.plan_id)?.allow_partial_charge
            {
                return Ok(false);
            }
            let vault_addr: Address = Self::cfg_address(env, DataKey::Vault)?;
            Ok(Self::billable(&VaultClient::new(env, &vault_addr), mandate, amount)? > 0)
        }

        fn read_partial_shortfall(env: &Env, mandate_id: u64) -> i128 {
            env.storage()
                .persistent()
                .get(&DataKey::PartialShortfall(mandate_id))
                .unwrap_or(0)
        }

        /// The rolling spend window a settled charge of `amount` would leave,
        /// plus whether it lands exactly on the ceiling (#480).
        ///
        /// Returns `None` when the mandate has no limit, so an unlimited
        /// settlement reads one absent key and writes no window state. A charge
        /// that would cross the ceiling is refused before the debit, so nothing
        /// moves. Windows roll on a fixed ledger boundary: once
        /// `window_ledgers` ledgers have passed since the window opened, the
        /// charge starts a fresh window.
        fn spend_after_charge(
            env: &Env,
            mandate_id: u64,
            amount: i128,
        ) -> Result<Option<(SpendWindow, SpendLimit, bool)>, Error> {
            let p = env.storage().persistent();
            let limit_key = DataKey::MandateSpendLimit(mandate_id);
            let Some(limit) = p.get::<_, SpendLimit>(&limit_key) else {
                return Ok(None);
            };
            if limit.amount <= 0 || limit.window_ledgers == 0 {
                return Ok(None);
            }

            let ledger = env.ledger().sequence();
            let previous = p.get::<_, SpendWindow>(&DataKey::MandateSpendWindow(mandate_id));
            let mut window = match previous {
                Some(window)
                    if ledger < window.start_ledger.saturating_add(limit.window_ledgers) =>
                {
                    window
                }
                _ => SpendWindow {
                    start_ledger: ledger,
                    spent: 0,
                },
            };

            let spent = window
                .spent
                .checked_add(amount)
                .ok_or(Error::AmountOverflow)?;
            if spent > limit.amount {
                return Err(Error::SpendLimitExceeded);
            }
            window.spent = spent;
            let reached = spent == limit.amount;
            Ok(Some((window, limit, reached)))
        }

        fn write_spend_window(env: &Env, mandate_id: u64, window: &SpendWindow) {
            let key = DataKey::MandateSpendWindow(mandate_id);
            let p = env.storage().persistent();
            p.set(&key, window);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// The mandate's open dispute (#483). Missing means none is open.
        fn read_dispute(env: &Env, mandate_id: u64) -> Option<Dispute> {
            env.storage()
                .persistent()
                .get(&DataKey::MandateDispute(mandate_id))
        }

        fn write_dispute(env: &Env, mandate_id: u64, dispute: &Dispute) {
            let key = DataKey::MandateDispute(mandate_id);
            let p = env.storage().persistent();
            p.set(&key, dispute);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Ledgers a dispute waits for the merchant (#483).
        fn dispute_timeout_ledgers(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::DisputeTimeout)
                .unwrap_or(DEFAULT_DISPUTE_TIMEOUT_LEDGERS)
        }

        /// Cancel the next page of a deleted plan's mandates (#428) and return
        /// how many index positions are left to scan.
        fn cancel_deleted_page(env: &Env, plan_id: u64, cursor: u32) -> u32 {
            let signed_up = Self::index_len(env, DataKey::PlanMandateCount(plan_id));
            let moved = Self::index_len(env, DataKey::PlanMovedCount(plan_id));
            let total = signed_up.saturating_add(moved);
            let end = cursor.saturating_add(MAX_PLAN_CANCEL_PAGE).min(total);
            let p = env.storage().persistent();

            for position in cursor..end {
                let slot = if position < signed_up {
                    DataKey::PlanMandate(plan_id, position)
                } else {
                    DataKey::PlanMoved(plan_id, position - signed_up)
                };
                let Some(mandate_id) = p.get::<_, u64>(&slot) else {
                    continue;
                };
                let Some(mut mandate) = Self::read_mandate_opt(env, mandate_id) else {
                    continue;
                };
                // An upgraded mandate stays in the index of the plan it left.
                if mandate.plan_id != plan_id
                    || matches!(
                        mandate.status,
                        MandateStatus::Cancelled | MandateStatus::Completed
                    )
                {
                    continue;
                }

                if mandate.status == MandateStatus::PastDue {
                    p.remove(&DataKey::PastDueSince(mandate_id));
                }
                mandate.status = MandateStatus::Cancelled;
                Self::close_merchant_slot(env, &mandate);
                Self::plan_open_dec(env, plan_id);
                Self::write_mandate(env, &mandate);

                MandateCancelled {
                    mandate_id,
                    subscriber: mandate.subscriber,
                    plan_id,
                    reason: Symbol::new(env, CANCELLED_PLAN_DELETED),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            let key = DataKey::DeletedPlanCursor(plan_id);
            p.set(&key, &end);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            total - end
        }

        fn apply_plan_snapshot(mandate: &mut Mandate) {
            mandate.amount = mandate.plan_snapshot.amount;
            mandate.period = mandate.plan_snapshot.period;
        }

        /// Whether `charge` may treat this mandate as active at `now`. A mandate
        /// paused until a date resumes by itself once that date passes; a pause
        /// without a date (`paused_until == 0`) stays in force until `set_paused`
        /// resumes it manually.
        /// Whether the plan's merchant has paused charging for it (#315).
        fn plan_charges_paused(env: &Env, plan_id: u64) -> Result<bool, Error> {
            let registry: Address = Self::cfg_address(env, DataKey::PlanRegistry)?;
            match PlanRegistryClient::new(env, &registry).try_plan_charges_paused(&plan_id) {
                Ok(Ok(paused)) => Ok(paused),
                _ => Err(Error::PlanNotFound),
            }
        }

        fn read_plan_grace_period(
            env: &Env,
            registry: &Address,
            plan_id: u64,
        ) -> Result<u64, Error> {
            match PlanRegistryClient::new(env, registry).try_plan_grace_period(&plan_id) {
                Ok(Ok(seconds)) => Ok(seconds),
                _ => Err(Error::PlanNotFound),
            }
        }

        /// Read what `charge` needs from the plan in one registry call.
        ///
        /// A registry deployed before `plan_charge_terms` existed fails that
        /// call; it is then answered from `plan_charges_paused` and `get_plan`
        /// as before, so the two contracts can be upgraded in either order.
        fn read_plan_charge_terms(env: &Env, plan_id: u64) -> Result<PlanChargeTerms, Error> {
            let registry: Address = Self::cfg_address(env, DataKey::PlanRegistry)?;
            if let Ok(Ok(terms)) =
                PlanRegistryClient::new(env, &registry).try_plan_charge_terms(&plan_id)
            {
                return Ok(terms);
            }
            let charges_paused = Self::plan_charges_paused(env, plan_id)?;
            let plan = Self::read_plan(env, &registry, plan_id)?;
            Ok(PlanChargeTerms {
                merchant: plan.merchant,
                token: plan.accepted_tokens.get_unchecked(0),
                period: plan.period,
                charges_paused,
                allow_partial_charge: plan.allow_partial_charge,
            })
        }

        /// The plan's minimum commitment in billing periods. Callers read the
        /// plan first, so the plan is known to exist: a failure here means the
        /// registry predates `plan_minimum_commitment` (#260), which is read
        /// as no commitment so the two contracts can be upgraded in either
        /// order.
        fn read_plan_minimum_commitment(env: &Env, registry: &Address, plan_id: u64) -> u32 {
            match PlanRegistryClient::new(env, registry).try_plan_minimum_commitment(&plan_id) {
                Ok(Ok(periods)) => periods,
                _ => 0,
            }
        }

        /// The plan's expiry ledger (#479), or `None` when it never expires.
        /// Callers read the plan first, so the plan is known to exist: a
        /// failure here means the registry predates `plan_expiry_ledger`,
        /// which is read as no expiry so the two contracts can be upgraded
        /// in either order.
        fn read_plan_expiry_ledger(env: &Env, registry: &Address, plan_id: u64) -> Option<u32> {
            match PlanRegistryClient::new(env, registry).try_plan_expiry_ledger(&plan_id) {
                Ok(Ok(expiry)) => expiry,
                _ => None,
            }
        }

        /// The plan's activation ledger (#216), or `None` when it has no
        /// schedule. Same upgrade-order fallback as `read_plan_expiry_ledger`.
        fn read_plan_activation_ledger(env: &Env, registry: &Address, plan_id: u64) -> Option<u32> {
            match PlanRegistryClient::new(env, registry).try_plan_activation_ledger(&plan_id) {
                Ok(Ok(activation)) => activation,
                _ => None,
            }
        }

        /// Read plan terms that were added after older registries were
        /// deployed. A registry without these getters has no stored value, so
        /// treat the setting as disabled until that registry is upgraded.
        fn read_plan_trial_period(env: &Env, registry: &Address, plan_id: u64) -> u64 {
            match PlanRegistryClient::new(env, registry).try_plan_trial_period(&plan_id) {
                Ok(Ok(trial_period_secs)) => trial_period_secs,
                _ => 0,
            }
        }

        fn read_plan_setup_fee(env: &Env, registry: &Address, plan_id: u64) -> i128 {
            match PlanRegistryClient::new(env, registry).try_plan_setup_fee(&plan_id) {
                Ok(Ok(setup_fee)) => setup_fee,
                _ => 0,
            }
        }

        /// The plan's own protocol fee override (#224), or `None` when the plan
        /// uses the subscription contract's global fee. A registry deployed
        /// before this getter existed is read as `None`, so the two contracts
        /// can be upgraded in either order.
        fn read_plan_fee_bps(env: &Env, registry: &Address, plan_id: u64) -> Option<u32> {
            match PlanRegistryClient::new(env, registry).try_plan_fee_bps(&plan_id) {
                Ok(Ok(fee_bps)) => fee_bps,
                _ => None,
            }
        }

        /// Read a plan from the registry, turning any cross-contract failure
        /// into a typed error instead of letting the client panic.
        fn read_plan(env: &Env, registry: &Address, plan_id: u64) -> Result<Plan, Error> {
            match PlanRegistryClient::new(env, registry).try_get_plan(&plan_id) {
                Ok(Ok(plan)) => Ok(plan),
                _ => Err(Error::PlanNotFound),
            }
        }

        fn plan_accepts_token(plan: &Plan, token: &Address) -> bool {
            plan.accepted_tokens
                .iter()
                .any(|accepted| accepted == *token)
        }

        /// Gate for every entry point that creates a mandate: closed by the
        /// global pause (#285) and by `pause_protocol` (#425).
        fn require_creation_open(env: &Env) -> Result<(), Error> {
            Self::require_not_protocol_paused(env)?;
            if Self::mandate_creation_paused(env.clone()) {
                return Err(Error::ProtocolPaused);
            }
            Ok(())
        }

        /// Authorize `admin` and check that it holds the admin role.
        fn require_admin(env: &Env, admin: &Address) -> Result<(), Error> {
            admin.require_auth();
            if Self::cfg_address(env, DataKey::Admin)? != *admin {
                return Err(Error::NotAdmin);
            }
            Ok(())
        }

        /// Authorize `operator` and check that it holds the operator role.
        fn require_operator(env: &Env, operator: &Address) -> Result<(), Error> {
            operator.require_auth();
            if Self::operator(env.clone()).as_ref() != Some(operator) {
                return Err(Error::NotOperator);
            }
            Ok(())
        }

        fn set_creation_paused(env: &Env, admin: Address, paused: bool) -> Result<(), Error> {
            Self::require_admin(env, &admin)?;
            if Self::mandate_creation_paused(env.clone()) != paused {
                env.storage()
                    .instance()
                    .set(&DataKey::MandateCreationPaused, &paused);
                if paused {
                    ProtocolPaused { admin, version: EVENT_SCHEMA_VERSION }.publish(env);
                } else {
                    ProtocolUnpaused { admin, version: EVENT_SCHEMA_VERSION }.publish(env);
                }
            }
            Self::bump_instance(env);
            Ok(())
        }

        fn bump_instance(env: &Env) {
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        }

        /// Whether a fee scheduled for ledger `effective_at` applies now.
        fn fee_is_effective(env: &Env, pending: &PendingFee) -> bool {
            u64::from(env.ledger().sequence()) >= pending.effective_at
        }

        /// The fee in force now. Writes a pending fee that has reached its
        /// ledger as the current one and publishes [`FeeActivated`] (#426).
        fn settle_fee(env: &Env) -> Result<u32, Error> {
            let current: u32 = load_instance_or_err(env, &DataKey::FeeBps, Error::NotInitialized)?;
            let Some(pending) = Self::pending_fee(env.clone()) else {
                return Ok(current);
            };
            if !Self::fee_is_effective(env, &pending) {
                return Ok(current);
            }
            let s = env.storage().instance();
            s.set(&DataKey::FeeBps, &pending.fee_bps);
            s.remove(&DataKey::PendingFee);
            FeeActivated {
                old_fee_bps: current,
                new_fee_bps: pending.fee_bps,
                effective_at: pending.effective_at,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(pending.fee_bps)
        }

        /// Fails with [`Error::ProtocolPaused`] while the admin's global pause
        /// is on (#285). Called first, after authorization, by every entry point
        /// that opens a mandate or moves money into the billing flow.
        fn require_not_protocol_paused(env: &Env) -> Result<(), Error> {
            if env
                .storage()
                .instance()
                .get::<_, bool>(&DataKey::ProtocolPaused)
                .unwrap_or(false)
            {
                return Err(Error::ProtocolPaused);
            }
            Ok(())
        }

        fn cfg_address(env: &Env, key: DataKey) -> Result<Address, Error> {
            load_instance_or_err(env, &key, Error::NotInitialized)
        }

        /// Read a mandate and refresh its TTL when it is close to expiry (#247).
        /// A mandate can be accessed many times without being rewritten: a
        /// keeper polling a not-yet-due charge, a failed debit, or a wallet
        /// reading its status. Those accesses must keep the entry alive. The
        /// bump is conditional, so an entry with plenty of rent left is
        /// untouched and views remain side-effect free in the common case.
        fn read_mandate(env: &Env, id: u64) -> Result<Mandate, Error> {
            Self::read_mandate_opt(env, id).ok_or(Error::MandateNotFound)
        }

        fn read_mandate_opt(env: &Env, id: u64) -> Option<Mandate> {
            let key = DataKey::Mandate(id);
            let raw: Val = env.storage().persistent().get(&key)?;
            let mandate = if let Ok(mandate) = Mandate::try_from_val(env, &raw) {
                mandate
            } else {
                let legacy = LegacyMandate::try_from_val(env, &raw)
                    .unwrap_or_else(|_| panic!("stored mandate has an unsupported schema"));
                Self::migrate_legacy_mandate(env, legacy)
            };
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(mandate)
        }

        fn migrate_legacy_mandate(env: &Env, legacy: LegacyMandate) -> Mandate {
            Mandate {
                id: legacy.id,
                subscriber: legacy.subscriber,
                plan_id: legacy.plan_id,
                merchant: legacy.merchant,
                token: legacy.token,
                amount: legacy.amount,
                period: legacy.period,
                created_at: legacy.created_at,
                next_charge: legacy.next_charge,
                last_charge: legacy.last_charge,
                charges_made: legacy.charges_made,
                max_charges: legacy.max_charges,
                fee_bps: legacy.fee_bps,
                keeper_bps: legacy.keeper_bps,
                paused_until: legacy.paused_until,
                refunded: legacy.refunded,
                seats: legacy.seats,
                max_total: legacy.max_total,
                total_spent: legacy.total_spent,
                max_pause_secs: legacy.max_pause_secs,
                payout: legacy.payout,
                referrer: legacy.referrer,
                referral_bps: legacy.referral_bps,
                status: legacy.status,
                discount_bps: 0,
                discount_charges: 0,
                max_amount: 0,
                extra_charge_cap: 0,
                extra_charge_merchant_received: 0,
                extra_charge_used: false,
                minimum_commitment: 0,
                plan_snapshot: PlanSnapshot {
                    name: String::from_str(env, ""),
                    amount: legacy.amount,
                    period: legacy.period,
                },
                start_ledger: None,
            }
        }

        fn read_grace_period(env: &Env, id: u64) -> u64 {
            env.storage()
                .persistent()
                .get(&DataKey::MandateGracePeriod(id))
                .unwrap_or(0)
        }

        fn write_grace_period(env: &Env, id: u64, grace_period_secs: u64) {
            let key = DataKey::MandateGracePeriod(id);
            env.storage().persistent().set(&key, &grace_period_secs);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Unix seconds when a past-due mandate's grace window closes, or
        /// `None` when the mandate has no grace window or is not marked past
        /// due. The window starts when `PastDue` is recorded (`PastDueSince`),
        /// not at `next_charge`, so a late detection never shortens the time
        /// the subscriber was promised.
        fn grace_expires_at(env: &Env, id: u64) -> Option<u64> {
            let grace_period_secs = Self::read_grace_period(env, id);
            if grace_period_secs == 0 {
                return None;
            }
            let past_due_since: u64 = env.storage().persistent().get(&DataKey::PastDueSince(id))?;
            Some(past_due_since.saturating_add(grace_period_secs))
        }

        /// Whether `id` is past due and its frozen grace window has closed.
        fn grace_elapsed(env: &Env, id: u64) -> bool {
            match Self::grace_expires_at(env, id) {
                Some(expires_at) => env.ledger().timestamp() >= expires_at,
                None => false,
            }
        }

        /// Cancel a past-due mandate whose grace window has elapsed, publishing
        /// the same state change and events as `expire_past_due` (#469).
        fn cancel_past_due_mandate(env: &Env, mandate_id: u64) -> Result<(), Error> {
            let mut mandate = Self::read_mandate(env, mandate_id)?;
            let past_due_since: u64 = env
                .storage()
                .persistent()
                .get(&DataKey::PastDueSince(mandate_id))
                .unwrap_or(0);

            mandate.status = MandateStatus::Cancelled;
            Self::close_merchant_slot(env, &mandate);
            Self::write_mandate(env, &mandate);
            Self::plan_open_dec(env, mandate.plan_id);

            env.storage()
                .persistent()
                .remove(&DataKey::PastDueSince(mandate_id));

            MandateUpdated {
                mandate_id,
                mandate: mandate.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            PastDueExpired {
                mandate_id,
                subscriber: mandate.subscriber.clone(),
                past_due_since,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            Cancelled {
                mandate_id,
                subscriber: mandate.subscriber,
                charges_made: mandate.charges_made,
                reason: CANCEL_REASON_NONE,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            Self::recompute_committed_revenue(env, mandate.plan_id);
            Ok(())
        }

        /// Ledger-count retry window frozen into a mandate (#343). Missing means
        /// zero, the historical behaviour where a due failure may be flagged at
        /// once.
        fn read_retry_window(env: &Env, id: u64) -> u32 {
            env.storage()
                .persistent()
                .get(&DataKey::MandateRetryWindow(id))
                .unwrap_or(0)
        }

        fn write_retry_window(env: &Env, id: u64, ledgers: u32) {
            let key = DataKey::MandateRetryWindow(id);
            env.storage().persistent().set(&key, &ledgers);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Free trial length in seconds frozen into a mandate (#217). Missing
        /// means zero: no trial.
        fn read_trial_period(env: &Env, id: u64) -> u64 {
            env.storage()
                .persistent()
                .get(&DataKey::MandateTrialPeriod(id))
                .unwrap_or(0)
        }

        fn write_trial_period(env: &Env, id: u64, trial_period_secs: u64) {
            let key = DataKey::MandateTrialPeriod(id);
            env.storage().persistent().set(&key, &trial_period_secs);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// One-time setup fee still owed by a mandate (#217). Missing means
        /// zero: none was configured or it has already been paid.
        fn read_setup_fee(env: &Env, id: u64) -> i128 {
            env.storage()
                .persistent()
                .get(&DataKey::MandateSetupFee(id))
                .unwrap_or(0)
        }

        fn write_setup_fee(env: &Env, id: u64, setup_fee: i128) {
            let key = DataKey::MandateSetupFee(id);
            env.storage().persistent().set(&key, &setup_fee);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Unix seconds at which a retry window starting at `next_charge`
        /// closes. Zero ledgers means the window closes immediately, at the due
        /// time itself.
        fn retry_ends_at(next_charge: u64, ledgers: u32) -> u64 {
            next_charge.saturating_add(u64::from(ledgers).saturating_mul(SECONDS_PER_LEDGER))
        }

        fn write_mandate(env: &Env, mandate: &Mandate) {
            let key = DataKey::Mandate(mandate.id);
            env.storage().persistent().set(&key, mandate);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        fn has_mandate(env: &Env, id: u64) -> bool {
            env.storage().persistent().has(&DataKey::Mandate(id))
        }

        /// Every check `notify_upcoming_charge` makes, without writing (#437).
        /// Returns the mandate (with its plan snapshot applied, as `charge`
        /// sees it) and the plan's notice window in ledgers.
        fn upcoming_charge_notice(env: &Env, mandate_id: u64) -> Result<(Mandate, u32), Error> {
            let mut mandate = Self::read_mandate(env, mandate_id)?;
            Self::apply_plan_snapshot(&mut mandate);

            // Judge the mandate as it will be when the charge falls due: a
            // pause scheduled to lift by then does not suppress the notice.
            if !super::lifecycle::active_at(&mandate, mandate.next_charge) {
                return Err(Error::MandateNotActive);
            }
            if mandate.max_charges != 0 && mandate.charges_made >= mandate.max_charges {
                return Err(Error::MaxChargesReached);
            }
            if mandate.max_total != 0
                && mandate.total_spent.saturating_add(mandate.amount) > mandate.max_total
            {
                return Err(Error::MaxChargesReached);
            }
            let now = env.ledger().timestamp();
            if now >= mandate.next_charge {
                return Err(Error::ChargeAlreadyDue);
            }

            let registry: Address = Self::cfg_address(env, DataKey::PlanRegistry)?;
            let client = PlanRegistryClient::new(env, &registry);
            // A registry that predates notices (#437) has none to give.
            let notice_ledgers = match client.try_pre_charge_notice_ledgers(&mandate.plan_id) {
                Ok(Ok(ledgers)) => ledgers,
                _ => 0,
            };
            if notice_ledgers == 0 {
                return Err(Error::ChargeNoticeDisabled);
            }
            let window_secs = u64::from(notice_ledgers).saturating_mul(SECONDS_PER_LEDGER);
            if now < mandate.next_charge.saturating_sub(window_secs) {
                return Err(Error::ChargeNoticeTooEarly);
            }
            if Self::plan_charges_paused(env, mandate.plan_id)? {
                return Err(Error::PlanChargesPaused);
            }
            let sent: Option<u64> = env
                .storage()
                .persistent()
                .get(&DataKey::ChargeNoticeSent(mandate_id));
            if sent == Some(mandate.next_charge) {
                return Err(Error::ChargeNoticeAlreadySent);
            }
            Ok((mandate, notice_ledgers))
        }

        /// Effective charge amount for this mandate, applying metering (#35)
        /// and discount (#37). Used by both `charge` and `mark_past_due`.
        fn effective_charge_amount(env: &Env, mandate: &Mandate) -> i128 {
            let base = if mandate.max_amount > 0 {
                // Metered mandate: use reported usage, or 0 if none reported yet.
                env.storage()
                    .persistent()
                    .get::<_, i128>(&DataKey::PendingUsage(mandate.id))
                    .unwrap_or(0)
            } else {
                mandate.amount
            };

            if mandate.discount_charges > 0 && mandate.discount_bps > 0 {
                base.saturating_sub(
                    base.saturating_mul(i128::from(mandate.discount_bps)) / BPS_DENOMINATOR,
                )
            } else {
                base
            }
        }

        fn is_tombstoned(env: &Env, id: u64) -> bool {
            env.storage()
                .persistent()
                .get::<_, bool>(&DataKey::MandateTombstone(id))
                .unwrap_or(false)
        }

        fn write_tombstone(env: &Env, id: u64) {
            let key = DataKey::MandateTombstone(id);
            let p = env.storage().persistent();
            p.set(&key, &true);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Hand `mandate` to `new_subscriber`: shared by `accept_mandate_owner`
        /// and `transfer_mandate`, which authorize both parties, check the
        /// status and clear any pending proposal first.
        ///
        /// Only the owner changes, plus the unused one-off authorization: that
        /// was the old subscriber's consent, and leaving it would let the
        /// merchant debit the new one for something they never approved.
        fn move_mandate(
            env: &Env,
            mut mandate: Mandate,
            new_subscriber: Address,
            subscriber_position: u32,
        ) -> Result<(), Error> {
            let mandate_id = mandate.id;
            let old_subscriber = mandate.subscriber.clone();
            Self::index_len(env, DataKey::SubscriberMandateCount(new_subscriber.clone()))
                .checked_add(1)
                .ok_or(Error::MandateIndexFull)?;

            Self::remove_subscriber_index(env, &old_subscriber, mandate_id, subscriber_position)?;
            Self::index_push(
                env,
                DataKey::SubscriberMandateCount(new_subscriber.clone()),
                |i| DataKey::SubscriberMandate(new_subscriber.clone(), i),
                mandate_id,
            );

            mandate.subscriber = new_subscriber.clone();
            mandate.extra_charge_cap = 0;
            Self::write_mandate(env, &mandate);

            MandateUpdated {
                mandate_id,
                mandate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            MandateTransferred {
                mandate_id,
                old_subscriber,
                new_subscriber,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(())
        }

        fn validate_subscriber_index(
            env: &Env,
            subscriber: &Address,
            position: u32,
            mandate_id: u64,
        ) -> Result<(), Error> {
            let count = Self::index_len(env, DataKey::SubscriberMandateCount(subscriber.clone()));
            let key = DataKey::SubscriberMandate(subscriber.clone(), position);
            if position >= count
                || env.storage().persistent().get::<_, u64>(&key) != Some(mandate_id)
            {
                return Err(Error::InvalidSubscriberIndex);
            }
            Ok(())
        }

        fn remove_subscriber_index(
            env: &Env,
            subscriber: &Address,
            mandate_id: u64,
            position: u32,
        ) -> Result<(), Error> {
            Self::validate_subscriber_index(env, subscriber, position, mandate_id)?;

            let count_key = DataKey::SubscriberMandateCount(subscriber.clone());
            let len = Self::index_len(env, count_key.clone());
            let last_position = len - 1;
            let last_key = DataKey::SubscriberMandate(subscriber.clone(), last_position);
            let storage = env.storage().persistent();

            if position != last_position {
                let moved_id: u64 = load_or_err(env, &last_key, Error::InvalidSubscriberIndex)?;
                if moved_id == mandate_id {
                    return Err(Error::InvalidSubscriberIndex);
                }
                let moved_key = DataKey::SubscriberMandate(subscriber.clone(), position);
                storage.set(&moved_key, &moved_id);
                storage.extend_ttl(&moved_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                // A proposal for the mandate that moved must follow it to its
                // new position, in whichever form it was stored (#445).
                if let Some(pending) = Self::read_pending_transfer(env, moved_id) {
                    if pending.packed {
                        Self::write_pending_transfer(
                            env,
                            moved_id,
                            &pending.new_subscriber,
                            position,
                        );
                    } else {
                        Self::write_pending_position(env, moved_id, position);
                    }
                }
            }

            storage.remove(&last_key);
            let new_len = len - 1;
            storage.set(&count_key, &new_len);
            storage.extend_ttl(&count_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(())
        }

        /// End a mandate's run of failed charges (#296). Removing an absent
        /// key is a no-op, so this is safe on every settled charge.
        fn clear_failed_charge(env: &Env, mandate_id: u64) {
            env.storage()
                .persistent()
                .remove(&DataKey::FirstFailedCharge(mandate_id));
        }

        /// Store a pending ownership transfer as one entry (#445).
        fn write_pending_transfer(
            env: &Env,
            mandate_id: u64,
            new_subscriber: &Address,
            subscriber_position: u32,
        ) {
            let key = DataKey::PendingMandateOwner(mandate_id);
            env.storage().persistent().set(
                &key,
                &PendingMandateTransfer {
                    new_subscriber: new_subscriber.clone(),
                    subscriber_position,
                },
            );
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// The pending ownership transfer for `mandate_id`, in either stored
        /// form (#445): one `PendingMandateTransfer` entry, or the two-entry
        /// form written before it (the address under `PendingMandateOwner`,
        /// the position under `PendingSubscriberPosition`). A packed proposal
        /// costs one read; only a pre-#445 one reads the second entry.
        fn read_pending_transfer(env: &Env, mandate_id: u64) -> Option<super::PendingTransfer> {
            let p = env.storage().persistent();
            let raw: Val = p.get(&DataKey::PendingMandateOwner(mandate_id))?;
            if let Ok(packed) = PendingMandateTransfer::try_from_val(env, &raw) {
                return Some(super::PendingTransfer {
                    new_subscriber: packed.new_subscriber,
                    subscriber_position: Some(packed.subscriber_position),
                    packed: true,
                });
            }
            let new_subscriber = Address::try_from_val(env, &raw).ok()?;
            Some(super::PendingTransfer {
                new_subscriber,
                subscriber_position: p.get(&DataKey::PendingSubscriberPosition(mandate_id)),
                packed: false,
            })
        }

        fn write_pending_position(env: &Env, mandate_id: u64, position: u32) {
            let key = DataKey::PendingSubscriberPosition(mandate_id);
            env.storage().persistent().set(&key, &position);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Remove a pending transfer. A packed one is a single entry; a pre-#445
        /// one also has its position entry. Pass `packed = false` when the form
        /// is unknown, to remove both.
        fn remove_pending_transfer(env: &Env, mandate_id: u64, packed: bool) {
            env.storage()
                .persistent()
                .remove(&DataKey::PendingMandateOwner(mandate_id));
            if !packed {
                env.storage()
                    .persistent()
                    .remove(&DataKey::PendingSubscriberPosition(mandate_id));
            }
        }

        /// Count of currently-open mandates against a plan, checked each sign-up
        /// against the plan's `max_subscribers` (0 = unlimited). (From #158.)
        fn plan_open_count(env: &Env, plan_id: u64) -> u32 {
            env.storage()
                .persistent()
                .get(&DataKey::PlanSubscriberCount(plan_id))
                .unwrap_or(0)
        }

        fn plan_open_inc(env: &Env, plan_id: u64) {
            let key = DataKey::PlanSubscriberCount(plan_id);
            let count = Self::plan_open_count(env, plan_id).saturating_add(1);
            let p = env.storage().persistent();
            p.set(&key, &count);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        fn plan_open_dec(env: &Env, plan_id: u64) {
            let key = DataKey::PlanSubscriberCount(plan_id);
            let count = Self::plan_open_count(env, plan_id).saturating_sub(1);
            let p = env.storage().persistent();
            p.set(&key, &count);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Read the stored committed revenue per period for a plan.
        fn read_committed_revenue(env: &Env, plan_id: u64, token: &Address) -> i128 {
            env.storage()
                .persistent()
                .get(&DataKey::PlanCommittedRevenue(plan_id, token.clone()))
                .unwrap_or(0)
        }

        /// Write the committed revenue per period for a plan and emit a change event
        /// if the value actually changed.
        fn write_committed_revenue(
            env: &Env,
            plan_id: u64,
            merchant: &Address,
            token: &Address,
            period: u64,
            new_committed: i128,
        ) {
            let old_committed = Self::read_committed_revenue(env, plan_id, token);
            if old_committed == new_committed {
                return;
            }

            let key = DataKey::PlanCommittedRevenue(plan_id, token.clone());
            let p = env.storage().persistent();
            p.set(&key, &new_committed);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            CommittedRevenueChanged {
                plan_id,
                merchant: merchant.clone(),
                token: token.clone(),
                new_committed,
                period,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
        }

        /// Recalculate the committed revenue for a plan by summing all active mandates'
        /// per-period amounts and update storage, emitting an event if changed.
        fn recompute_committed_revenue(env: &Env, plan_id: u64) {
            let registry: Address = match Self::cfg_address(env, DataKey::PlanRegistry) {
                Ok(r) => r,
                Err(_) => return,
            };
            let plan_registry = PlanRegistryClient::new(env, &registry);
            let Ok(Ok(plan)) = plan_registry.try_get_plan(&plan_id) else {
                // The revenue cache is advisory; never fail the state change
                // that triggered the recomputation because a plan read failed.
                return;
            };
            for token in plan.accepted_tokens.iter() {
                Self::recompute_committed_revenue_with(
                    env,
                    plan_id,
                    &plan.merchant,
                    &token,
                    plan.period,
                );
            }
        }

        /// [`Self::recompute_committed_revenue`] for a caller that already
        /// holds the plan's merchant, token and period, so it does not read
        /// the plan from the registry a second time.
        fn recompute_committed_revenue_with(
            env: &Env,
            plan_id: u64,
            merchant: &Address,
            token: &Address,
            period: u64,
        ) {
            let len = Self::index_len(env, DataKey::PlanMandateCount(plan_id));
            let now = env.ledger().timestamp();
            let mut total: i128 = 0;
            for i in 0..len.min(MAX_PAGE) {
                let slot_key = DataKey::PlanMandate(plan_id, i);
                let Some(mandate_id) = env.storage().persistent().get::<_, u64>(&slot_key) else {
                    continue;
                };
                let Some(mandate) = Self::read_mandate_opt(env, mandate_id) else {
                    continue;
                };
                if mandate.token != *token
                    || !super::lifecycle::active_at(&mandate, now)
                    || !super::lifecycle::ledger_active(&mandate, env.ledger().sequence())
                    || mandate.period == 0
                {
                    continue;
                }
                // Normalize to the plan's period. Equal periods need no
                // multiplication: doing it anyway overflows for an amount near
                // i128::MAX and silently reports zero committed revenue.
                let contribution = if mandate.period == period {
                    mandate.amount
                } else {
                    mandate
                        .amount
                        .checked_mul(i128::from(period))
                        .ok_or(Error::AmountOverflow)
                        .unwrap_or(0)
                        / i128::from(mandate.period)
                };
                total = total.checked_add(contribution).unwrap_or(total);
            }

            Self::write_committed_revenue(env, plan_id, merchant, token, period, total);
        }

        fn index_len(env: &Env, count_key: DataKey) -> u32 {
            env.storage().persistent().get(&count_key).unwrap_or(0)
        }

        /// Append `id` to an index stored as one entry per position.
        ///
        /// Each subscribe writes two small entries rather than rewriting a list
        /// that keeps growing. With a single list, anyone could open throwaway
        /// mandates against a merchant's plan until the list outgrew Soroban's
        /// entry size limit, after which every new subscription to that merchant
        /// would fail.
        fn index_push(
            env: &Env,
            count_key: DataKey,
            slot: impl Fn(u32) -> DataKey,
            id: u64,
        ) -> u32 {
            let len = Self::index_len(env, count_key.clone());
            let slot_key = slot(len);
            let p = env.storage().persistent();
            p.set(&slot_key, &id);
            p.extend_ttl(&slot_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            p.set(&count_key, &len.saturating_add(1));
            p.extend_ttl(&count_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            len
        }

        /// The word of `merchant`'s closed-position bitmask (#444) that covers
        /// `position`, and the bit for it within that word.
        fn closed_slot_bit(merchant: &Address, position: u32) -> (DataKey, u64) {
            (
                DataKey::MerchantClosedSlots(merchant.clone(), position / CLOSED_SLOT_WORD_BITS),
                1u64 << (position % CLOSED_SLOT_WORD_BITS),
            )
        }

        /// Mark a cancelled mandate's position in its merchant's index closed
        /// (#444), so `due_mandates` and `extend_merchant_mandates_ttl` skip it
        /// without reading its slot or the mandate. The slot itself is left as
        /// written: it still holds the bare id, so `merchant_mandates` and any
        /// older code read it unchanged.
        ///
        /// A mandate opened before #444 has no recorded position and is left
        /// alone: it is still read, and still never reported due. The slot is
        /// checked to list this mandate before its bit is set, so a wrong
        /// position can never hide a live mandate.
        fn close_merchant_slot(env: &Env, mandate: &Mandate) {
            let p = env.storage().persistent();
            let position_key = DataKey::MandateMerchantSlot(mandate.id);
            let Some(position) = p.get::<_, u32>(&position_key) else {
                return;
            };
            p.remove(&position_key);
            let listed = p.get::<_, u64>(&DataKey::MerchantMandate(
                mandate.merchant.clone(),
                position,
            ));
            if listed != Some(mandate.id) {
                return;
            }
            let (word_key, bit) = Self::closed_slot_bit(&mandate.merchant, position);
            let word: u64 = p.get(&word_key).unwrap_or(0);
            p.set(&word_key, &(word | bit));
            p.extend_ttl(&word_key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Whether `position` in `merchant`'s index is marked closed, reading
        /// each bitmask word at most once per scan: `cache` holds the word
        /// index and value last read.
        fn slot_is_closed(
            env: &Env,
            merchant: &Address,
            position: u32,
            cache: &mut Option<(u32, u64)>,
        ) -> bool {
            let word = position / CLOSED_SLOT_WORD_BITS;
            let mask = match *cache {
                Some((cached, mask)) if cached == word => mask,
                _ => {
                    let (word_key, _) = Self::closed_slot_bit(merchant, position);
                    let mask = env.storage().persistent().get(&word_key).unwrap_or(0);
                    *cache = Some((word, mask));
                    mask
                }
            };
            mask & (1u64 << (position % CLOSED_SLOT_WORD_BITS)) != 0
        }

        fn index_page(
            env: &Env,
            len: u32,
            start: u32,
            limit: u32,
            slot: impl Fn(u32) -> DataKey,
        ) -> Vec<u64> {
            let mut out = Vec::new(env);
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            for i in start..end {
                if let Some(id) = env.storage().persistent().get::<_, u64>(&slot(i)) {
                    out.push_back(id);
                }
            }
            out
        }
    }
}

/// Positions covered by one `MerchantClosedSlots` bitmask word (#444).
const CLOSED_SLOT_WORD_BITS: u32 = 64;

/// A pending ownership transfer as read from storage, in either form (#445).
/// Internal only: never stored, never returned.
struct PendingTransfer {
    new_subscriber: Address,
    /// `None` only for a pre-#445 proposal whose position entry is missing.
    subscriber_position: Option<u32>,
    /// Whether it was stored as one `PendingMandateTransfer` entry.
    packed: bool,
}

pub use contract::{Subscription, SubscriptionClient};
