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
    /// SEP-41 token contract addresses accepted by the plan.
    pub accepted_tokens: Vec<Address>,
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
    /// Free trial length in seconds (#217). `0` means no trial.
    pub trial_period_secs: u64,
    /// One-time setup fee added to the first charge (#217). `0` means none.
    pub setup_fee: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a new version of an existing plan is created.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanVersionCreated {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    #[topic]
    pub version: u32,
    pub amount: i128,
    pub period: u64,
    pub name: String,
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

/// Emitted when a merchant proposes transferring their entire catalogue to a
/// new owner (#219). The transfer takes effect only once the new owner
/// accepts with `accept_merchant_owner`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantOwnershipProposed {
    /// Merchant proposing the transfer.
    #[topic]
    pub merchant: Address,
    /// Proposed new owner of all of `merchant`'s plans.
    #[topic]
    pub new_owner: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a plan is transferred as part of a catalogue ownership
/// handover (#219).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantPlanTransferred {
    /// Merchant whose plan is being transferred.
    #[topic]
    pub merchant: Address,
    /// Plan being transferred.
    #[topic]
    pub plan_id: u64,
    /// New owner of the plan.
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

/// Emitted when a merchant sets or replaces a plan's category tags (#434),
/// including when a batch-created plan is published with tags. An empty
/// `categories` means the tags were cleared.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanCategoriesSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose tags changed.
    #[topic]
    pub plan_id: u64,
    /// The plan's complete new tag list.
    pub categories: Vec<String>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant sets or replaces a plan's discovery tags through
/// `set_plan_tags`. The tags are the same list stored as `categories`, so
/// `list_plans` can filter on them.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanTagsSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose tags changed.
    #[topic]
    pub plan_id: u64,
    /// The plan's complete new tag list.
    pub tags: Vec<String>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant changes how many ledgers before a charge falls due
/// subscribers on the plan may be notified (#437). 0 turns notices off.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanPreChargeNoticeSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose notice window changed.
    #[topic]
    pub plan_id: u64,
    /// New notice window in ledgers (about 5 seconds each).
    pub pre_charge_notice_ledgers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a plan's minimum commitment is changed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanMinimumCommitmentSet {
    #[topic]
    pub merchant: Address,
    #[topic]
    pub plan_id: u64,
    pub minimum_periods: u32,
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

/// Emitted when a merchant allows or forbids partial charges on a plan (#429).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanPartialChargeSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose setting changed.
    #[topic]
    pub plan_id: u64,
    /// Whether a charge may settle for less than the full price.
    pub allow_partial_charge: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant permanently deletes a plan (#428). The subscription
/// contract emits one `MandateCancelled` per mandate this cancels.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanDeleted {
    /// Merchant that owned the plan.
    #[topic]
    pub merchant: Address,
    /// Plan that was deleted. The ID is never reused.
    #[topic]
    pub plan_id: u64,
    /// Mandate index positions not yet scanned for cancellation; 0 means every
    /// mandate on the plan is cancelled.
    pub remaining: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant schedules, moves or clears the ledger at which a
/// plan becomes subscribable (#216). `None` means the plan is subscribable
/// whenever it is active.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanActivationSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose activation ledger changed.
    #[topic]
    pub plan_id: u64,
    /// Ledger sequence from which the plan accepts new subscribers, or
    /// `None` when the schedule was cleared.
    pub activation_ledger: Option<u32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant sets, moves or clears a plan's expiry ledger
/// (#479). `None` means the plan no longer expires.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanExpirySet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose expiry changed.
    #[topic]
    pub plan_id: u64,
    /// Ledger sequence at which the plan stops accepting new subscribers,
    /// or `None` when the expiry was cleared.
    pub expiry_ledger: Option<u32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted once, on the first successful `get_plan` at or after a plan's
/// expiry ledger (#479), so indexers learn the plan has expired even though
/// no transaction marks the moment itself. A subscribe attempt against the
/// expired plan is rejected and rolled back, so it cannot carry this event;
/// the next successful read emits it. Mandates opened before the expiry are
/// unaffected and keep charging.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanExpired {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan that has expired.
    #[topic]
    pub plan_id: u64,
    /// Ledger sequence at which the plan stopped accepting new subscribers.
    pub expiry_ledger: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant publishes or replaces a plan's metadata hashes
/// (#474), carrying the complete new set so an indexer needs no follow-up
/// read. A `None` hash means that piece of metadata is not published.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanMetadataUpdated {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose metadata changed.
    #[topic]
    pub plan_id: u64,
    /// SHA-256 of the plan's display name, if published.
    pub name_hash: Option<BytesN<32>>,
    /// SHA-256 of the plan's description, if published.
    pub description_hash: Option<BytesN<32>>,
    /// SHA-256 of the plan's image, if published.
    pub image_hash: Option<BytesN<32>>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant changes a plan's free trial length (#217). Only
/// mandates opened after the change get the new trial.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanTrialPeriodSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose trial length changed.
    #[topic]
    pub plan_id: u64,
    /// New free trial length in seconds. `0` disables the trial.
    pub trial_period_secs: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant changes a plan's one-time setup fee (#217). Only
/// mandates opened after the change get the new fee.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanSetupFeeSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose setup fee changed.
    #[topic]
    pub plan_id: u64,
    /// New one-time setup fee in the token's smallest unit. `0` disables it.
    pub setup_fee: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant soft-deletes a plan (#218): the plan stops taking
/// new subscribers and cannot be reactivated, while its record stays readable
/// for existing mandates and history. Existing mandates keep charging.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanSoftDeleted {
    /// Merchant that owned the plan.
    #[topic]
    pub merchant: Address,
    /// Plan that was soft-deleted.
    #[topic]
    pub plan_id: u64,
    /// Merchant-supplied reason for retiring the plan.
    pub reason: String,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant sets, changes or clears a plan's protocol fee
/// override (#224). The override applies only to mandates opened after the
/// change; open mandates keep the fee frozen at their sign-up. `None` means
/// the plan uses the subscription contract's global fee again.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanFeeBpsSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose fee override changed.
    #[topic]
    pub plan_id: u64,
    /// New override in basis points, at most `MAX_FEE_BPS`, or `None` when the
    /// override was cleared.
    pub fee_bps: Option<u32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant sets, changes or removes a plan's seat cap (#214).
/// Only sign-ups after the change are checked against the new cap; mandates
/// that are already open are never closed by it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanMaxSubscribersSet {
    /// Merchant that owns the plan.
    #[topic]
    pub merchant: Address,
    /// Plan whose seat cap changed.
    #[topic]
    pub plan_id: u64,
    /// Most mandates that may be open at once. `0` means unlimited.
    pub max_subscribers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a plan template is created (#470), including the monthly,
/// quarterly and annual templates every new deployment starts with. Templates
/// are immutable, so this is the only event a template ever has.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanTemplateCreated {
    /// Admin that created the template.
    #[topic]
    pub admin: Address,
    /// ID assigned to the template.
    #[topic]
    pub template_id: u64,
    /// Display name given to plans created from the template.
    pub name: String,
    /// Short summary given to plans created from the template.
    pub description: String,
    /// Billing period in seconds.
    pub period: u64,
    /// Keeper tip in basis points of the merchant share.
    pub keeper_bps: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}
