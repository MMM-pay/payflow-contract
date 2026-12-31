//! Events emitted by the subscription contract.
//!
//! Every event carries `version`, the schema version described in
//! `docs/event-versioning.md` (#482).

use crate::types::{AdminOperation, DisputeOutcome};
use soroban_sdk::{contractevent, Address, BytesN, Symbol};

/// Emitted when a subscriber opens a new mandate against a plan.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Subscribed {
    /// Unique identifier of the newly created mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber.
    #[topic]
    pub subscriber: Address,
    /// Account of the merchant.
    #[topic]
    pub merchant: Address,
    /// ID of the plan subscribed to.
    pub plan_id: u64,
    /// Amount charged per billing period.
    pub amount: i128,
    /// Billing period in seconds.
    pub period: u64,
    /// Unix timestamp when the first charge is due.
    pub next_charge: u64,
    /// 0 means open-ended. Carried in the event so indexers do not have to
    /// make a follow-up contract read to learn a mandate's spend cap.
    pub max_charges: u32,
    /// 0 means open-ended.
    pub max_total: i128,
    /// The fee rate frozen into this mandate, for the same reason.
    pub fee_bps: u32,
    /// The keeper tip frozen into this mandate, for the same reason.
    pub keeper_bps: u32,
    /// The referrer frozen into this mandate, if any.
    pub referrer: Option<Address>,
    /// The referral rate frozen into this mandate, in basis points of the
    /// merchant's share.
    pub referral_bps: u32,
    /// Minimum number of billing periods frozen into this mandate.
    pub minimum_commitment: u32,
    /// First ledger sequence at which the mandate may be charged (#508), or
    /// `None` when the mandate is active from creation.
    pub start_ledger: Option<u32>,
    /// Free trial length in seconds frozen from the plan (#217). `0` means no
    /// trial, so `next_charge` equals the start time.
    pub trial_period_secs: u64,
    /// One-time setup fee frozen from the plan (#217), added to the first
    /// charge. `0` means none.
    pub setup_fee: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a batch of mandates is opened in a single call by
/// `subscribe_many`. One event is emitted per batch, after every mandate in
/// the batch has been created, so indexers can correlate the individual
/// `Subscribed` events with the batch that produced them.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubscribedMany {
    /// Account of the subscriber who authorized the batch.
    #[topic]
    pub subscriber: Address,
    /// IDs of the mandates created, in the same order as the requested plans.
    pub mandate_ids: soroban_sdk::Vec<u64>,
    /// IDs of the plans subscribed to, in request order.
    pub plan_ids: soroban_sdk::Vec<u64>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate charge is successfully executed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Charged {
    /// ID of the charged mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber debited.
    #[topic]
    pub subscriber: Address,
    /// Account of the merchant credited.
    #[topic]
    pub merchant: Address,
    /// SEP-41 token that `amount`, `fee` and `tip` are denominated in. Without
    /// it an indexer must join on the mandate to total revenue per token, and
    /// cannot do so from events alone.
    pub token: Address,
    /// Merchant share after the protocol fee and the keeper tip.
    pub amount: i128,
    /// Protocol fee deducted.
    pub fee: i128,
    /// Paid to `keeper` out of the merchant share. The subscriber's total debit
    /// is `amount + fee + tip` exactly as it was before tips existed.
    pub tip: i128,
    /// Account that settled this charge and received the tip.
    pub keeper: Address,
    /// Total number of charges completed under this mandate.
    pub charges_made: u32,
    /// Unix timestamp when the next charge falls due.
    pub next_charge: u64,
    /// Referral share paid to `referrer` out of the merchant's share, 0 when
    /// the mandate has no referrer.
    pub referral: i128,
    /// Account paid the referral share, if any.
    pub referrer: Option<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Detailed receipt for a successful charge.
///
/// Emitted on every successful `charge` and for each mandate settled by
/// `charge_batch`, alongside [`Charged`]. The amounts add up exactly:
/// `gross_amount == protocol_fee + keeper_tip + referral + merchant_net`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeReceipt {
    /// ID of the charged mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber debited.
    #[topic]
    pub subscriber: Address,
    /// Account of the merchant credited.
    #[topic]
    pub merchant: Address,
    /// SEP-41 token the amounts are denominated in.
    pub token: Address,
    /// Total amount debited from the subscriber, including fee, tip and
    /// referral.
    pub gross_amount: i128,
    /// Protocol fee deducted from `gross_amount`.
    pub protocol_fee: i128,
    /// Tip paid to the keeper out of the merchant share.
    pub keeper_tip: i128,
    /// Referral share paid to the referrer out of the merchant share, 0 when
    /// the mandate has no referrer.
    pub referral: i128,
    /// Net amount the merchant receives: `gross_amount` minus fee, keeper tip
    /// and referral.
    pub merchant_net: i128,
    /// Subscriber's vault balance in `token` after this charge settled.
    pub vault_balance_remaining: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Merchant notification hook (#296): emitted the first time a due mandate's
/// charge fails, so off-chain dunning can react promptly.
///
/// A failed `charge` is rolled back together with any event it would emit, so
/// the failure is recorded by `flag_failed_charge`, which proves on chain that
/// the charge would fail right now. The event fires once per run of failures:
/// further flags are no-ops until a successful `charge` clears the run, after
/// which the next failure notifies again.
///
/// `merchant` is a topic so a merchant's dunning service can subscribe to its
/// own failures with a single topic filter.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeFailed {
    /// ID of the mandate whose charge failed.
    #[topic]
    pub mandate_id: u64,
    /// Merchant owed the charge; the topic a dunning service filters on.
    #[topic]
    pub merchant: Address,
    /// Subscriber whose vault could not cover the charge.
    #[topic]
    pub subscriber: Address,
    /// Plan the mandate bills against.
    pub plan_id: u64,
    /// Token the charge is denominated in.
    pub token: Address,
    /// Amount the charge needed: the mandate's frozen price.
    pub amount: i128,
    /// Unix seconds the charge fell due (`next_charge`).
    pub due_at: u64,
    /// Unix seconds the failure was flagged.
    pub failed_at: u64,
    /// Charges settled so far under this mandate.
    pub charges_made: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber cancels a mandate.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cancelled {
    /// ID of the cancelled mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber who cancelled.
    #[topic]
    pub subscriber: Address,
    /// Total number of charges completed before cancellation.
    pub charges_made: u32,
    /// Why the subscriber left, as one of the documented `CANCEL_REASON_*`
    /// codes. `0` means no reason given, which is what `cancel` and
    /// `cancel_page` emit. Carried on the wire so a merchant can compute
    /// churn without a contract read per cancellation.
    pub reason: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber cancels before a plan's minimum commitment and
/// the early termination fee is debited from their vault (#475).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EarlyTerminationCharged {
    /// ID of the cancelled mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber whose vault balance was debited.
    #[topic]
    pub subscriber: Address,
    /// Merchant that received the fee.
    #[topic]
    pub merchant: Address,
    /// Token the fee was denominated in.
    pub token: Address,
    /// Fee amount debited from the vault.
    pub amount: i128,
    /// Minimum billing periods the plan required before free cancellation.
    pub minimum_periods: u32,
    /// Charges completed before cancellation.
    pub charges_made: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the merchant ends a mandate, for example because it stopped
/// offering the service. The mandate is cancelled exactly as if the
/// subscriber had cancelled it; the event records who did it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateEnded {
    /// ID of the ended mandate.
    #[topic]
    pub mandate_id: u64,
    /// Merchant who ended the mandate.
    #[topic]
    pub merchant: Address,
    /// Subscriber whose mandate was ended.
    pub subscriber: Address,
    /// Total number of charges completed before ending.
    pub charges_made: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate is paused or resumed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PauseChanged {
    /// ID of the mandate whose pause status changed.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber.
    #[topic]
    pub subscriber: Address,
    /// Whether the mandate is now paused (`true`) or resumed (`false`).
    pub paused: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate's pause exceeds its merchant-set maximum and the
/// mandate is cancelled by `expire_pause`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PauseExpired {
    /// ID of the expired mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber.
    #[topic]
    pub subscriber: Address,
    /// Maximum pause length in seconds that was exceeded.
    pub max_pause_secs: u64,
    /// Timestamp at which the pause began.
    pub paused_at: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted once, on the first settled charge of a mandate created with a
/// future activation ledger (#508). Mandates created without one are active
/// from creation and never emit this event.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateActivated {
    /// ID of the activated mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber.
    #[topic]
    pub subscriber: Address,
    /// Ledger sequence at which the mandate was scheduled to activate.
    pub start_ledger: u32,
    /// Ledger sequence in which the activating charge settled.
    pub ledger: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate reaches its maximum allowed charges and completes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateCompleted {
    /// ID of the completed mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber.
    #[topic]
    pub subscriber: Address,
    /// Total number of charges executed.
    pub charges_made: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// A merchant refunded part of what it collected for a mandate. The event
/// links the refund to the mandate, so both sides can prove a refund from
/// chain data alone. `refunded_total` is the running total refunded on this
/// mandate, which is what the contract caps at the merchant's receipts.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    /// ID of the refunded mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who received the refund.
    #[topic]
    pub subscriber: Address,
    /// Merchant who issued the refund.
    #[topic]
    pub merchant: Address,
    /// Refund amount transferred in this operation.
    pub amount: i128,
    /// Cumulative amount refunded on this mandate so far.
    pub refunded_total: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate's ownership moves from one subscriber to another via
/// `propose_mandate_owner` / `accept_mandate_owner`, or in one call via
/// `transfer_mandate` (#471). Future charges are debited from the new
/// subscriber's vault; the mandate's history, its frozen terms and the merchant
/// index are unchanged. An unused one-off charge authorization does not carry
/// over. Preceded by a `MandateUpdated` with the full mandate.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateTransferred {
    /// ID of the transferred mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber the mandate moved away from.
    #[topic]
    pub old_subscriber: Address,
    /// Subscriber the mandate moved to.
    pub new_subscriber: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber moves a mandate onto a different plan.
///
/// `charged` is the prorated difference collected for the part of the
/// current period that was still ahead; it is zero for a downgrade, which
/// takes effect at the next charge and never refunds anything. The event
/// carries the old and the new terms so an indexer can show the change
/// without a follow-up contract read.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Upgraded {
    /// ID of the upgraded mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who upgraded.
    #[topic]
    pub subscriber: Address,
    /// Merchant receiving payment under the mandate.
    #[topic]
    pub merchant: Address,
    /// Previous plan ID.
    pub old_plan_id: u64,
    /// New plan ID.
    pub new_plan_id: u64,
    /// The price the mandate paid per period before the upgrade.
    pub old_amount: i128,
    /// The price the mandate pays per period from the upgrade on.
    pub new_amount: i128,
    /// Difference collected now, prorated and rounded down. Zero for a
    /// downgrade.
    pub charged: i128,
    /// The new plan's period, in seconds.
    pub period: u64,
    /// When the next charge falls due. The upgrade does not move it.
    pub next_charge: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber upgrades a mandate onto another plan via
/// `upgrade_mandate` (or `upgrade`).
///
/// `credit` is the prorated credit collected for the unused part of the
/// current billing period and applied to the new plan. It is zero for a
/// downgrade or when the prorated share truncates to zero. `credit_amount`
/// carries the same value for consumers that name the field in full.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateUpgraded {
    /// ID of the upgraded mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who upgraded.
    #[topic]
    pub subscriber: Address,
    /// Merchant receiving payment under the mandate.
    #[topic]
    pub merchant: Address,
    /// Previous plan ID.
    pub old_plan_id: u64,
    /// New plan ID.
    pub new_plan_id: u64,
    /// The price the mandate paid per period before the upgrade.
    pub old_amount: i128,
    /// The price the mandate pays per period from the upgrade on.
    pub new_amount: i128,
    /// Prorated credit collected now and applied to the new plan.
    pub credit: i128,
    /// Same value as `credit`, named in full.
    pub credit_amount: i128,
    /// The new plan's period, in seconds.
    pub period: u64,
    /// When the next charge falls due. The upgrade does not move it.
    pub next_charge: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber changes the charge cap of their own open
/// mandate. The mandate keeps its id and history; only the limit moves.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaxChargesChanged {
    #[topic]
    pub mandate_id: u64,
    #[topic]
    pub subscriber: Address,
    /// New cap. 0 means the mandate is now open-ended.
    pub max_charges: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber sets, changes or revokes the one-off charge cap.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExtraChargeCapChanged {
    /// ID of the mandate whose one-off authorization changed.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who authorized the one-off charge.
    #[topic]
    pub subscriber: Address,
    /// Maximum amount authorized, or 0 when revoked.
    pub cap: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate's one-time additional charge settles successfully.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExtraCharged {
    /// ID of the charged mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber debited.
    #[topic]
    pub subscriber: Address,
    /// Account of the merchant credited.
    #[topic]
    pub merchant: Address,
    /// Token used for the one-off charge.
    pub token: Address,
    /// Total additional amount debited from the subscriber.
    pub amount: i128,
    /// Merchant's net share after fees, keeper tip and referral.
    pub merchant_amount: i128,
    /// Protocol fee deducted.
    pub fee: i128,
    /// Keeper tip paid out of the merchant's share.
    pub tip: i128,
    /// Keeper who settled the one-off charge.
    pub keeper: Address,
    /// Referral share paid out of the merchant's share.
    pub referral: i128,
    /// Account paid the referral share, if any.
    pub referrer: Option<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin schedules a protocol fee change (#426). A later
/// `FeePending` replaces an earlier one that has not taken effect.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeePending {
    /// Admin account that scheduled the change.
    #[topic]
    pub admin: Address,
    /// Protocol fee in basis points in force until `effective_at`.
    pub old_fee_bps: u32,
    /// Protocol fee in basis points from `effective_at` on.
    pub new_fee_bps: u32,
    /// First ledger sequence at which the new fee applies.
    pub effective_at: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a scheduled protocol fee is written as the current fee (#426),
/// by the first new mandate, `activate_fee` or `set_fee_bps` call at or after
/// `effective_at`. Existing mandates keep the fee they were opened with.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeeActivated {
    /// Previous protocol fee in basis points.
    pub old_fee_bps: u32,
    /// New protocol fee in basis points.
    pub new_fee_bps: u32,
    /// Ledger sequence from which the new fee applies.
    pub effective_at: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin stops new mandates from being created (#425).
/// Existing mandates are unaffected.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolPaused {
    /// Admin account that paused mandate creation.
    #[topic]
    pub admin: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin allows new mandates again (#425).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolUnpaused {
    /// Admin account that resumed mandate creation.
    #[topic]
    pub admin: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin sets, replaces or removes the operator (#424).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperatorChanged {
    /// Admin account that made the change.
    #[topic]
    pub admin: Address,
    /// New operator, or `None` when the role was removed.
    pub operator: Option<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the operator changes the `charge_batch` limit (#424).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeBatchLimitChanged {
    /// Operator that changed the limit.
    #[topic]
    pub operator: Address,
    /// Most mandates one `charge_batch` may now take.
    pub limit: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin pauses or resumes the protocol (#285). Only emitted
/// when the switch actually changes, so an indexer can treat every event as a
/// transition.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolPauseChanged {
    /// Admin account that flipped the switch.
    #[topic]
    pub admin: Address,
    /// `true` when the protocol is now paused, `false` when it resumed.
    pub paused: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted after every state change to a mandate, carrying a complete snapshot
/// of the mandate so indexers do not have to reconstruct state or risk drift
/// from missed intermediate events.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateUpdated {
    /// Id of the updated mandate.
    #[topic]
    pub mandate_id: u64,
    /// Complete snapshot of the mandate after update.
    pub mandate: crate::types::Mandate,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber changes the seat count on their mandate.
///
/// The new seat count takes effect from the next charge; no money moves at the
/// time this event is emitted.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SeatsChanged {
    /// ID of the mandate whose seat count changed.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who made the change.
    #[topic]
    pub subscriber: Address,
    /// Seat count before the change.
    pub old_seats: u32,
    /// Seat count after the change, effective from the next charge.
    pub new_seats: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin replaces this contract's wasm. Persistent state is
/// untouched by an upgrade; the new code reads the keys the old code wrote.
/// Named `ContractUpgraded` because `Upgraded` is already taken by the
/// mandate-plan upgrade event above.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractUpgraded {
    #[topic]
    pub admin: Address,
    pub new_wasm_hash: BytesN<32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a plan's committed revenue per period changes. This allows
/// dashboards to track MRR/ARR on-chain without scanning all mandates.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CommittedRevenueChanged {
    /// ID of the plan whose committed revenue changed.
    #[topic]
    pub plan_id: u64,
    /// Merchant owning the plan.
    #[topic]
    pub merchant: Address,
    /// Token the plan is denominated in.
    pub token: Address,
    // The previous value is the last new_committed for this plan, or zero
    // before the first event; do not duplicate it in every event.
    /// New committed amount per period.
    pub new_committed: i128,
    /// Billing period in seconds.
    pub period: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted ahead of a recurring charge, at most once per billing cycle, when
/// the mandate's plan has a pre-charge notice window (#437). The subscription
/// contract cannot run on a timer, so a keeper or indexer triggers it with
/// `notify_upcoming_charge` once the window opens; the backend listens for it
/// to warn the subscriber before the debit.
///
/// Topics mirror [`ChargeFailed`] so one filter on `merchant` or `subscriber`
/// catches both the warning and a later failure.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeUpcoming {
    /// ID of the mandate about to be charged.
    #[topic]
    pub mandate_id: u64,
    /// Merchant that will be paid.
    #[topic]
    pub merchant: Address,
    /// Subscriber who will be debited; the topic a notification service
    /// filters on.
    #[topic]
    pub subscriber: Address,
    /// Plan the mandate bills against.
    pub plan_id: u64,
    /// Token the charge is denominated in.
    pub token: Address,
    /// Amount `charge` would debit if settled now: the frozen price with any
    /// active discount applied, or the usage reported so far for a metered
    /// mandate.
    pub amount: i128,
    /// Unix seconds the charge falls due (`next_charge`).
    pub due_at: u64,
    /// The plan's notice window, in ledgers, when the notice was emitted.
    pub notice_ledgers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber deletes a cancelled or completed mandate,
/// removing its record from storage and permanently tombstoning its ID (#368).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateDeleted {
    /// ID of the deleted and tombstoned mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account of the subscriber who deleted the mandate.
    #[topic]
    pub subscriber: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant attaches a discount to a mandate (#37).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DiscountAttached {
    /// ID of the mandate receiving the discount.
    #[topic]
    pub mandate_id: u64,
    /// Merchant who attached the discount.
    #[topic]
    pub merchant: Address,
    /// Discount in basis points of the mandate's amount (e.g. 1000 = 10% off).
    pub discount_bps: u32,
    /// Number of charges for which the discount applies.
    pub discount_charges: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate transitions into the `PastDue` state (#34).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarkedPastDue {
    /// ID of the mandate that is past due.
    #[topic]
    pub mandate_id: u64,
    /// Merchant owed the missed charge.
    #[topic]
    pub merchant: Address,
    /// Subscriber whose vault balance was insufficient.
    #[topic]
    pub subscriber: Address,
    /// Unix seconds when the mandate was marked past due.
    pub past_due_since: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a mandate enters its grace period after a failed charge (#469).
///
/// The grace period starts when `mark_past_due` moves a due, unpaid mandate to
/// `PastDue` and the mandate has a non-zero frozen grace window. A successful
/// `charge` before `expires_at` restores `Active`; otherwise the mandate is
/// cancelled once the window closes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GracePeriodStarted {
    /// ID of the mandate in its grace period.
    #[topic]
    pub mandate_id: u64,
    /// Merchant owed the missed charge.
    #[topic]
    pub merchant: Address,
    /// Subscriber who can still top up and settle the charge.
    #[topic]
    pub subscriber: Address,
    /// Unix seconds when the mandate was marked past due.
    pub past_due_since: u64,
    /// Frozen grace window in seconds. Zero never emits this event.
    pub grace_period_secs: u64,
    /// Unix seconds when the grace period ends and cancellation is allowed.
    pub expires_at: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a past-due mandate is cancelled after the grace period (#34).
///
/// Published by `expire_past_due`, and also by `mark_past_due` or
/// `flag_failed_charge` when the frozen grace window has already elapsed
/// (#469). It is followed by `Cancelled`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PastDueExpired {
    /// ID of the cancelled mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber whose mandate was cancelled.
    #[topic]
    pub subscriber: Address,
    /// Unix seconds when the mandate was first marked past due.
    pub past_due_since: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a merchant reports metered usage for a mandate (#35).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UsageReported {
    /// ID of the mandate for which usage was reported.
    #[topic]
    pub mandate_id: u64,
    /// Merchant reporting the usage.
    #[topic]
    pub merchant: Address,
    /// Amount of usage reported for the current billing period.
    pub amount: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a referral share is paid out to a referrer on a successful charge (#364).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReferralPaid {
    /// ID of the charged mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account receiving the referral reward.
    #[topic]
    pub referrer: Address,
    /// SEP-41 token the reward was paid in.
    pub token: Address,
    /// Amount paid to the referrer out of the merchant share.
    pub amount: i128,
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
    pub signers: soroban_sdk::Vec<Address>,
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

/// Emitted with `Charged` when a charge settles for less than the full price
/// because the vault could not cover it and the plan allows that (#429).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PartialCharge {
    /// ID of the charged mandate.
    #[topic]
    pub mandate_id: u64,
    /// Account that was billed.
    #[topic]
    pub subscriber: Address,
    /// Merchant of the mandate.
    #[topic]
    pub merchant: Address,
    /// Token the charge was settled in.
    pub token: Address,
    /// Full amount that was due for the cycle.
    pub amount_due: i128,
    /// Amount actually debited from the subscriber, fee and tips included.
    pub amount_billed: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted for each mandate cancelled without its subscriber asking, because
/// its plan is gone (#428).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateCancelled {
    /// ID of the cancelled mandate.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber of the mandate.
    #[topic]
    pub subscriber: Address,
    /// Plan the mandate was on.
    #[topic]
    pub plan_id: u64,
    /// Why it was cancelled. Always `plan_deleted` today.
    pub reason: Symbol,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber sets, changes or clears the rolling spending
/// limit of a mandate (#480).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendLimitChanged {
    /// ID of the mandate whose limit changed.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who set the limit.
    #[topic]
    pub subscriber: Address,
    /// New ceiling per window, or `0` when the limit was cleared.
    pub amount: i128,
    /// New window length in ledgers, or `0` when the limit was cleared.
    pub window_ledgers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a settled charge brings a mandate's rolling-window spend to
/// its ceiling (#480).
///
/// A charge that would go past the ceiling is rejected with
/// `SpendLimitExceeded`, and the rejection rolls back the `SpendLimitReached`
/// it would have published, so this event marks the charge that landed exactly
/// on the limit. The next charge is refused until the window rolls over.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendLimitReached {
    /// ID of the mandate that reached its window ceiling.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber of the mandate.
    #[topic]
    pub subscriber: Address,
    /// The window ceiling.
    pub amount: i128,
    /// Total settled inside the window, equal to `amount`.
    pub spent: i128,
    /// Ledger sequence at which the current window opened.
    pub window_start_ledger: u32,
    /// Window length in ledgers.
    pub window_ledgers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber flags a charge under a mandate as disputed
/// (#483). While the dispute is open the mandate cannot be charged.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeOpened {
    /// ID of the mandate under dispute.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who opened the dispute.
    #[topic]
    pub subscriber: Address,
    /// Merchant that has to answer it.
    #[topic]
    pub merchant: Address,
    /// Disputed amount, recorded as held pending resolution.
    pub amount: i128,
    /// Unix seconds the dispute was opened.
    pub opened_at: u64,
    /// Last ledger in which the merchant may resolve it.
    pub resolve_by_ledger: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a dispute is closed, by the merchant or by its timeout (#483).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeResolved {
    /// ID of the mandate whose dispute closed.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber of the mandate.
    #[topic]
    pub subscriber: Address,
    /// How the dispute closed.
    pub outcome: DisputeOutcome,
    /// Amount the merchant refunded. `0` when it refunded nothing or the
    /// dispute timed out; a timeout cannot move the merchant's funds.
    pub refunded: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin changes the dispute resolution timeout (#483).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeTimeoutChanged {
    /// Admin that made the change.
    #[topic]
    pub admin: Address,
    /// New timeout in ledgers.
    pub ledger_count: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Structured notification (#486): emitted when a settled charge leaves its
/// mandate with no further charge possible, so the mandate expires.
///
/// A capped mandate reaches this on the charge that meets its `max_charges` or
/// its `max_total`; [`MandateCompleted`] records the same settlement, and both
/// ride in the same transaction. An off-chain system that renews subscribers or
/// keeps a dunning list can act on this one event instead of recomputing every
/// mandate's remaining schedule. Open-ended mandates never emit it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateExpiring {
    /// ID of the mandate that expires.
    #[topic]
    pub mandate_id: u64,
    /// Subscriber who will not be charged again under this mandate.
    #[topic]
    pub subscriber: Address,
    /// Merchant that stops receiving charges under this mandate.
    #[topic]
    pub merchant: Address,
    /// Plan the mandate billed against.
    pub plan_id: u64,
    /// Token the mandate billed in.
    pub token: Address,
    /// Charges settled under the mandate, including this final one.
    pub charges_made: u32,
    /// Unix seconds of the final settled charge.
    pub last_charge: u64,
    /// `true` when the mandate ended at its charge cap, `false` when it ended
    /// at its spend cap.
    pub max_charges_reached: bool,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}
