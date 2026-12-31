//! Canonical typed storage key namespace for the subscription contract.
//!
//! The variant order and payload types are intentionally unchanged: Soroban
//! serializes these keys into ledger storage, so reordering or renaming them
//! would make existing entries inaccessible after a contract upgrade.

use soroban_sdk::{contracttype, Address};

/// Storage keys used by the subscription contract.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Admin address authorized to change configuration.
    Admin,
    /// Address of the plan registry contract.
    PlanRegistry,
    /// Address of the vault contract.
    Vault,
    /// Current protocol fee rate in basis points.
    FeeBps,
    /// Recipient address for protocol fees.
    FeeTo,
    /// Counter for generating sequential mandate IDs.
    NextMandateId,
    /// Mandate stored by its unique mandate ID.
    Mandate(u64),
    /// Number of mandates a subscriber has opened.
    SubscriberMandateCount(Address),
    /// The mandate at this subscriber's current index position (0-based).
    SubscriberMandate(Address, u32),
    /// Proposed new owner for a mandate awaiting acceptance.
    PendingMandateOwner(u64),
    /// Subscriber index position captured with the pending ownership proposal.
    PendingSubscriberPosition(u64),
    /// Number of mandates opened against a merchant's plans.
    MerchantMandateCount(Address),
    /// The n-th mandate opened against a merchant's plans (0-based).
    MerchantMandate(Address, u32),
    /// Number of mandates opened against a plan.
    PlanMandateCount(u64),
    /// The n-th mandate opened against a plan (0-based).
    PlanMandate(u64, u32),
    /// Count of simultaneously-open mandates against a plan, checked against
    /// the plan's `max_subscribers` seat cap.
    PlanSubscriberCount(u64),
    /// Committed revenue per period for a plan in one token (sum of active
    /// mandates' per-period amounts settled in that token).
    PlanCommittedRevenue(u64, Address),
    /// Ledger timestamp at which the mandate's current run of failed charges
    /// was first flagged by `flag_failed_charge` (#296). Cleared by the next
    /// successful `charge`, so the following failure notifies again.
    FirstFailedCharge(u64),
    /// Grace window in seconds frozen into a mandate at sign-up (#312).
    /// Missing means zero.
    MandateGracePeriod(u64),
    /// Ordered list of contract upgrades: (version, ledger, `wasm_hash`).
    /// Append-only; the initial deployment is not recorded.
    UpgradeHistory,
    /// Protocol-wide pause switch set by the admin (#285). While `true`, new
    /// subscriptions, charges and plan upgrades are refused; reads,
    /// cancellations, refunds and vault withdrawals keep working. Missing
    /// means `false`.
    ProtocolPaused,
    /// Proposed successor admin awaiting their acceptance (#238). Missing
    /// means no handover is pending.
    PendingAdmin,
    /// Tombstone marker for mandate IDs that have been deleted (#368). Once
    /// set, this ID can never be assigned to a new mandate.
    MandateTombstone(u64),
    /// Ledger-count retry window frozen into a mandate at sign-up (#343).
    /// Missing means `None`: no extended window before a failure may be
    /// flagged. Appended last so the keys above keep their serialized
    /// variant indices.
    MandateRetryWindow(u64),
    /// Unix seconds when a mandate was first flagged as past due (#34).
    /// Present only while the mandate is in the `PastDue` state.
    PastDueSince(u64),
    /// Metered usage amount reported by the merchant for the current billing
    /// period of a mandate (#35). Absent means no usage has been reported yet.
    PendingUsage(u64),
    /// The `next_charge` timestamp a `ChargeUpcoming` notice was last
    /// emitted for (#437), so each billing cycle is announced at most once.
    ChargeNoticeSent(u64),
    /// How much less the merchant received from a mandate's partial charges
    /// than its full price would have paid (#429). Lowers the refund ceiling.
    /// Absent means no partial charge was ever settled.
    PartialShortfall(u64),
    /// Scan position of a deleted plan's mandate cancellation (#428), over the
    /// sign-up index followed by the moved-in index. Present from deletion on.
    DeletedPlanCursor(u64),
    /// Number of mandates upgraded onto a plan they were not opened on (#428).
    PlanMovedCount(u64),
    /// The n-th mandate upgraded onto a plan (0-based). May list a mandate
    /// that has since moved on, or list one twice.
    PlanMoved(u64, u32),
    /// Position of a mandate in its merchant's `MerchantMandate` index,
    /// recorded at sign-up (#444) so cancelling can mark that position closed.
    /// Removed once it is. Absent for mandates opened before #444.
    MandateMerchantSlot(u64),
    /// Bitmask of cancelled positions in a merchant's `MerchantMandate` index
    /// (#444): bit `p % 64` of word `p / 64` is set once the mandate at
    /// position `p` is cancelled, so `due_mandates` skips it without reading
    /// its slot or the mandate. A separate entry rather than a rewritten slot,
    /// so every slot keeps the bare `u64` id older code reads. Missing means
    /// no position in that word is marked.
    MerchantClosedSlots(Address, u32),
    /// Address holding the operator role (#424). Missing means none.
    Operator,
    /// Most mandates one `charge_batch` may take, set by the operator (#424).
    /// Missing means `DEFAULT_CHARGE_BATCH`.
    ChargeBatchLimit,
    /// Emergency stop for new mandates only (#425). Missing means `false`.
    MandateCreationPaused,
    /// Scheduled fee change that has not been activated yet (#426).
    PendingFee,
    /// Fewest ledgers between scheduling a fee change and it taking effect,
    /// set at deploy time (#426). Missing means `DEFAULT_MIN_FEE_DELAY`.
    MinFeeDelay,
    /// Free trial length in seconds frozen into a mandate at sign-up (#217).
    /// Missing means zero. Appended last so earlier variants keep their
    /// serialized indices.
    MandateTrialPeriod(u64),
    /// One-time setup fee frozen into a mandate at sign-up (#217), in the
    /// token's smallest unit. Missing means zero or already paid.
    MandateSetupFee(u64),
    /// Rolling-window spending limit set by the subscriber on one mandate
    /// (#480). Missing means the mandate has no limit. Appended last so the
    /// keys above keep their serialized variant indices.
    MandateSpendLimit(u64),
    /// Progress of a mandate's rolling spend window (#480): the ledger the
    /// current window opened at and how much settled inside it. Missing means
    /// nothing has settled in the current window.
    MandateSpendWindow(u64),
    /// Open dispute on a mandate (#483). Missing means no dispute is open.
    MandateDispute(u64),
    /// Ledgers a dispute waits for the merchant to answer before it can be
    /// finalized (#483). Missing means `DEFAULT_DISPUTE_TIMEOUT_LEDGERS`.
    DisputeTimeout,
    /// Configured admin multisig signers (#478). Missing means the admin is
    /// still a single signer and critical operations run directly.
    AdminSigners,
    /// Number of distinct signer approvals required by the admin multisig
    /// (#478). Missing while the multisig is not configured.
    AdminThreshold,
    /// Pending admin operation awaiting signer approvals (#478).
    PendingAdminOp(u64),
    /// Next sequential pending-admin-operation ID (#478).
    NextAdminOpId,
    /// Early termination fee frozen into a mandate at sign-up (#475), in the
    /// token's smallest unit. Missing means zero. Stored as a side key so the
    /// shared `Mandate` layout stays compatible across contract upgrades.
    MandateEarlyTerminationFee(u64),
}
