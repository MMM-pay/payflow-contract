//! Events emitted by the plan registry contract.
//!
//! Every event carries `version`, the schema version described in
//! `docs/event-versioning.md` (#482).

use crate::types::AdminOperation;
use soroban_sdk::{contractevent, Address, BytesN, String, Symbol, Vec};

/// Emitted when a merchant publishes a new plan.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanCreated {
    /// Account that published the plan.
    #[topic]
    pub merchant: Address,
    /// Unique ID allocated for the newly published plan.
    #[topic]
    pub plan_id: u64,
    /// Token contract address this plan is denominated in.
    pub token: Address,
    /// Amount charged per billing period.
    pub amount: i128,
    /// Billing period in seconds.
    pub period: u64,
    /// Carried in the event so indexers need no follow-up contract read.
    pub name: String,
    /// Short summary of what the plan includes. May be empty.
    pub description: String,
    /// Keeper tip frozen into the plan, in basis points of the merchant share.
    pub keeper_bps: u32,
    /// Discovery category the merchant chose, empty when it chose none.
    pub category: Symbol,
    /// Link to the plan's terms, carried in the event so frontends need no
    /// follow-up contract read. At most 200 bytes; may be empty.
    pub terms_uri: String,
    /// Unix seconds after which the plan stops accepting new subscribers,
    /// 0 = forever. Carried in the event so indexers need no follow-up read.
    pub available_until: u64,
    /// Referral share in basis points of the merchant's share; 0 disables
    /// referrals for this plan.
    pub referral_bps: u32,
    /// Account that receives the merchant's share of each charge; defaults to
    /// the merchant itself.
    pub payout: Address,
    /// Seat cap frozen into the plan; 0 means unlimited. Carried in the event
    /// so indexers need no follow-up contract read.
    pub max_subscribers: u32,
    /// Ledgers after a charge falls due during which a failure may be retried
    /// before it is flagged (#343). `None` means the plan has no retry window.
    pub retry_window_ledgers: Option<u32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted once after a successful `create_plans` batch. Individual
/// [`PlanCreated`] events precede it; this event lets an indexer group the
/// plans that were created by one call.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlansCreated {
    /// Account that published the plans.
    #[topic]
    pub merchant: Address,
    /// IDs of the created plans, in request order.
    pub plan_ids: Vec<u64>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a plan's current owner proposes transferring it to a new owner.
/// The transfer takes effect only once the new owner accepts.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanOwnershipProposed {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub new_owner: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the proposed owner accepts and the plan becomes theirs. The
/// plan moves between the two merchants' plan indexes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanTransferred {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub new_owner: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant activates or deactivates a plan.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanStatusChanged {
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// ID of the plan whose status changed.
    #[topic]
    pub plan_id: u64,
    /// Whether the plan is active and accepting new subscriptions.
    pub active: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant pauses or resumes charging for one plan (#315).
/// Every mandate against the plan is affected; the plan itself stays active and
/// keeps accepting new subscribers.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanChargesPausedChanged {
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// ID of the plan whose charge status changed.
    #[topic]
    pub plan_id: u64,
    /// Whether charging is now paused (`true`) or resumed (`false`).
    pub paused: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant changes a plan's grace window (#312). Only new
/// mandates opened after the change carry the new window.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanGracePeriodSet {
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// ID of the plan whose grace window changed.
    #[topic]
    pub plan_id: u64,
    /// Grace window in seconds. `0` disables the grace view.
    pub grace_period_secs: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant points a plan at the plan that replaces it, if any.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanSuccessorSet {
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// ID of the retiring plan.
    #[topic]
    pub plan_id: u64,
    /// ID of the successor replacement plan.
    pub successor_id: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant sets or updates its self-declared profile. The
/// profile is not verified by the contract.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProfileUpdated {
    /// Merchant whose profile was updated.
    #[topic]
    pub merchant: Address,
    /// Display name of the merchant.
    pub name: String,
    /// Website or terms URL of the merchant.
    pub url: String,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant renames a plan.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanRenamed {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub name: String,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin replaces this contract's wasm. Persistent state is
/// untouched by an upgrade; the new code reads the keys the old code wrote.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractUpgraded {
    #[topic]
    pub admin: Address,
    pub new_wasm_hash: BytesN<32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant configures a plan's early termination fee and
/// minimum commitment periods (#475).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanEarlyTerminationSet {
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose early termination terms changed.
    #[topic]
    pub plan_id: u64,
    /// Fee charged when a subscriber cancels before the commitment completes.
    pub fee_amount: i128,
    /// Billing periods required before cancellation is free.
    pub minimum_periods: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin configures the admin multisig signer set and
/// threshold (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminSignersSet {
    /// Admin that configured the signer set.
    #[topic]
    pub admin: Address,
    /// Signer addresses that may propose and approve operations.
    pub signers: Vec<Address>,
    /// Number of distinct approvals required to execute an operation.
    pub threshold: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a signer proposes a critical admin operation (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationProposed {
    /// Signer that proposed the operation.
    #[topic]
    pub proposer: Address,
    /// Pending operation identifier.
    #[topic]
    pub op_id: u64,
    /// Operation awaiting approvals.
    pub operation: AdminOperation,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when another signer approves a pending admin operation, before the
/// threshold is met (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationApproved {
    /// Signer that approved the operation.
    #[topic]
    pub approver: Address,
    /// Pending operation identifier.
    #[topic]
    pub op_id: u64,
    /// Number of distinct approvals recorded so far.
    pub approvals: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a pending admin operation reaches the threshold and executes
/// (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationExecuted {
    /// Signer whose approval completed the threshold and executed it.
    #[topic]
    pub executor: Address,
    /// Executed operation identifier.
    #[topic]
    pub op_id: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}
