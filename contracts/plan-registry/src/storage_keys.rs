//! Canonical typed storage key namespace for the plan-registry contract.
//!
//! The variant order and payload types are intentionally unchanged: Soroban
//! serializes these keys into ledger storage, so reordering or renaming them
//! would make existing entries inaccessible after a contract upgrade.

use soroban_sdk::{contracttype, Address};

/// Storage keys used to partition instance and persistent storage for the plan registry.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Contract administrator address.
    Admin,
    /// Counter storing the next sequential plan ID to be allocated.
    NextPlanId,
    /// A published plan record stored by its unique ID.
    Plan(u64),
    /// Number of plans a merchant has published.
    MerchantPlanCount(Address),
    /// The n-th plan a merchant published (0-based).
    MerchantPlan(Address, u32),
    /// A merchant's self-declared profile.
    Profile(Address),
    /// Number of plans priced in a given token.
    TokenPlanCount(Address),
    /// The n-th plan priced in a given token (0-based).
    TokenPlan(Address, u32),
    /// Position of a plan within its merchant's `MerchantPlan` index, so an
    /// ownership transfer can remove it in constant time.
    PlanIndex(u64),
    /// Pending ownership proposal for a plan: the address the current owner
    /// proposed as the new owner, awaiting their acceptance.
    PlanOwnerProposal(u64),
    /// Whether charging is paused for a plan (#315). Missing means not paused.
    PlanChargesPaused(u64),
    /// Grace window for plans opened after the setting was changed (#312).
    /// Missing means zero.
    PlanGracePeriod(u64),
    /// Ordered list of contract upgrades: (version, ledger, `wasm_hash`).
    /// Append-only; the initial deployment is not recorded.
    UpgradeHistory,
    /// Proposed successor admin awaiting their acceptance (#238). Missing
    /// means no handover is pending.
    PendingAdmin,
    /// Subscription contract address forbidden as a plan token.
    SubscriptionContract,
    /// Minimum number of billing periods a subscriber must complete before
    /// cancellation is allowed (#260). Missing means zero.
    PlanMinimumCommitment(u64),
    /// Ledgers before a charge falls due at which a `ChargeUpcoming` notice
    /// may be emitted for mandates on the plan (#437). Missing means zero:
    /// notices are off.
    PlanPreChargeNotice(u64),
    /// Ledger sequence at which the plan stops accepting new subscribers
    /// (#479). Missing means the plan never expires. A side key, not a
    /// `Plan` field, so plans stored before this existed still decode.
    PlanExpiryLedger(u64),
    /// Whether `PlanExpired` has already been emitted for the plan's current
    /// expiry (#479). Missing means it has not; setting or clearing the
    /// expiry removes it, so a new expiry can be announced again.
    PlanExpiryNotified(u64),
    /// Hashes of the plan's off-chain name, description and image (#474).
    /// Missing means the merchant has not published any. A side key, not
    /// `Plan` fields, so plans stored before this existed still decode.
    PlanMetadata(u64),
    /// Free trial length in seconds for a plan (#217). Missing means zero:
    /// no trial.
    PlanTrialPeriod(u64),
    /// One-time setup fee for a plan (#217). Missing means zero: no fee.
    PlanSetupFee(u64),
}
