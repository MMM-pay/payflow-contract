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
    PlanMetadata(u64),
    PlanTrialPeriod(u64),
    PlanSetupFee(u64),
    PlanLatestVersion(u64),
    PlanVersionCore(u64, u32),
    PlanVersionMeta(u64, u32),
}
