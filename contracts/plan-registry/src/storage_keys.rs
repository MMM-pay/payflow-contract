//! Canonical typed storage key namespace for the plan-registry contract.

use soroban_sdk::{contracttype, Address};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    NextPlanId,
    Plan(u64),
    PlanCore(u64),
    PlanMeta(u64),
    MerchantPlanCount(Address),
    MerchantPlan(Address, u32),
    Profile(Address),
    TokenPlanCount(Address),
    TokenPlan(Address, u32),
    PlanIndex(u64),
    PlanOwnerProposal(u64),
    MerchantOwnerProposal(Address),
    PlanChargesPaused(u64),
    PlanGracePeriod(u64),
    UpgradeHistory,
    PendingAdmin,
    SubscriptionContract,
    PlanMinimumCommitment(u64),
    PlanPreChargeNotice(u64),
    PlanExpiryLedger(u64),
    PlanExpiryNotified(u64),
    /// Ledger sequence from which a plan becomes subscribable (#216).
    /// Missing means the plan is subscribable as soon as it is active.
    PlanActivationLedger(u64),
    PlanMetadata(u64),
    PlanTrialPeriod(u64),
    PlanSetupFee(u64),
    PlanLatestVersion(u64),
    PlanVersionCore(u64, u32),
    PlanVersionMeta(u64, u32),
    /// Counter storing the next plan template ID to be allocated (#470).
    /// Missing means 1: a registry upgraded in place has no templates yet.
    NextPlanTemplateId,
    /// A plan template stored by its unique ID (#470). Written once, never
    /// updated or removed.
    PlanTemplate(u64),
    /// Tombstone of a soft-deleted plan (#218): the reason it was retired and
    /// the ledger that happened at. Missing means the plan is not
    /// soft-deleted. A side key, not a `Plan` field, so plans stored before
    /// this existed still decode.
    PlanTombstone(u64),
}
