//! Data types and storage keys for the subscription contract.

use soroban_sdk::{contracttype, Address, String};

/// Values from a settled charge. `merchant_amount` matches `Charged.amount`:
/// the merchant's share after the protocol fee and keeper tip.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeResult {
    /// Amount transferred to the merchant after fee and keeper tip deductions.
    pub merchant_amount: i128,
    /// Protocol fee collected on the charge.
    pub fee: i128,
    /// Total number of charges completed under this mandate including this one.
    pub charges_made: u32,
    /// Timestamp in Unix seconds when the next charge falls due.
    pub next_charge: u64,
    /// Whether the mandate has reached its charge cap and is now completed.
    pub completed: bool,
}

/// Outcome of one mandate in a `charge_batch` call (#424).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchChargeResult {
    /// Mandate this outcome is for.
    pub mandate_id: u64,
    /// Whether the mandate was charged.
    pub charged: bool,
    /// The `Error` code that stopped the charge, or 0 if it succeeded.
    pub error_code: u32,
}

/// Why `charge_batch` skipped a due mandate, carried by `ChargeSkipped` (#229).
/// Encoded as its number. Codes are append-only: never renumber or reuse one.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SkipReason {
    /// The vault balance this mandate may spend does not cover the charge.
    InsufficientFunds = 1,
    /// The subscriber paused the mandate, or the merchant paused charging for
    /// its plan.
    Paused = 2,
    /// The charge would cross the mandate's charge or spend cap, or the
    /// subscriber's vault spend limit.
    Capped = 3,
    /// Anything else; `ChargeSkipped.error_code` has the detail.
    Other = 4,
}

/// A fee change waiting for its effective ledger (#426).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingFee {
    /// Protocol fee in basis points that will apply.
    pub fee_bps: u32,
    /// First ledger sequence at which it applies.
    pub effective_at: u64,
}

pub use payflow_shared::ContractHealth;
/// The registry's `Plan`, imported from the shared crate rather than copied.
/// A field added to or removed from the registry's plan therefore changes the
/// type this contract decodes, and the subscription build fails instead of
/// silently failing to decode `get_plan` at runtime.
pub use payflow_shared::{Plan, PlanChargeTerms};

/// Lifecycle status of a subscription mandate.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MandateStatus {
    /// Chargeable when due.
    Active,
    /// Temporarily not chargeable. Subscriber can resume.
    Paused,
    /// Terminated by the subscriber. Irreversible.
    Cancelled,
    /// Reached `max_charges` or `max_total`. Irreversible.
    Completed,
    /// Due but vault balance insufficient; pending cancellation (#34).
    /// A successful `charge` while in this state restores `Active`.
    PastDue,
}

/// Plan terms captured when a mandate is opened or upgraded. The registry's
/// mutable state (such as charging pause status) remains authoritative.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanSnapshot {
    /// Plan name at the time the subscriber agreed to its terms.
    pub name: String,
    /// Total charge per billing period.
    pub amount: i128,
    /// Billing period in seconds.
    pub period: u64,
}

/// A standing authorization from a subscriber to a merchant, bounded in
/// amount, frequency, total number of charges and total spend.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    /// Unique identifier of the mandate.
    pub id: u64,
    /// Account of the subscriber paying for the mandate.
    pub subscriber: Address,
    /// ID of the plan against which this mandate was opened or upgraded.
    pub plan_id: u64,
    /// Merchant receiving payment under this mandate.
    pub merchant: Address,
    /// Token contract address in which payments are denominated.
    pub token: Address,
    /// Frozen at subscribe time. A later plan edit cannot reprice this mandate.
    pub amount: i128,
    /// Billing period in seconds between charges.
    pub period: u64,
    /// Unix seconds when the mandate was opened.
    pub created_at: u64,
    /// Unix seconds. Chargeable once the ledger timestamp reaches this.
    pub next_charge: u64,
    /// Unix seconds when the most recent charge was executed, or 0 if none.
    pub last_charge: u64,
    /// Number of charges successfully executed so far.
    pub charges_made: u32,
    /// 0 means open-ended.
    pub max_charges: u32,
    /// Protocol fee in basis points, frozen at subscribe time. An admin fee
    /// change therefore cannot alter the economics of a mandate that is
    /// already open — the same guarantee the plan's price already has.
    pub fee_bps: u32,
    /// Keeper tip in basis points of the merchant share, frozen at subscribe
    /// time for the same reason as `fee_bps`: a later plan cannot raise what an
    /// open mandate pays whoever settles it.
    pub keeper_bps: u32,
    /// Unix seconds when a scheduled pause (`pause_until`) lifts by itself.
    /// 0 means no schedule: a paused mandate stays paused until `set_paused`
    /// resumes it. Only meaningful while `status` is `Paused`.
    pub paused_until: u64,
    /// Total amount the merchant has refunded on this mandate so far. The
    /// merchant can never refund more than it has collected, so this counter
    /// is the hard cap `refund` enforces.
    pub refunded: i128,
    /// Number of seats the subscriber is paying for. `1` for non-seat plans.
    /// `amount` already equals the per-seat price multiplied by this value.
    pub seats: u32,
    /// Ceiling on everything this mandate may ever debit, frozen when the
    /// subscriber opened it. 0 means open-ended. Mandates opened before this
    /// field existed decode to 0 and are therefore uncapped.
    pub max_total: i128,
    /// Total debited by settled charges so far, the figure `max_total` caps.
    pub total_spent: i128,

    /// Maximum continuous pause length in seconds, frozen at subscribe time
    /// from the plan's `max_pause_secs`. 0 means unlimited. Mandates opened
    /// before this field existed decode to 0 and are therefore unlimited, so
    /// they are unaffected.
    pub max_pause_secs: u64,
    /// Account that receives the merchant's share of each charge, frozen from
    /// the plan's `payout` at sign-up. A later payout change or a plan-owner
    /// transfer never redirects this open mandate's funds.
    pub payout: Address,
    /// Optional referrer paid a share of the merchant's money on every charge.
    /// `None` disables the referral for this mandate.
    pub referrer: Option<Address>,
    /// Referral share in basis points of the merchant's share, frozen from the
    /// plan at sign-up. Capped at `MAX_REFERRAL_BPS`.
    pub referral_bps: u32,
    /// Current lifecycle state of the mandate.
    pub status: MandateStatus,
    /// Discount on the mandate's `amount` in basis points, set by the merchant.
    /// A `discount_bps` of `1_000` means the subscriber pays 90% of the normal
    /// price. 0 means no discount is active. Discounts can only lower the price.
    pub discount_bps: u32,
    /// Number of remaining charges for which the discount still applies. After
    /// each charged period the counter decrements; at 0 the full `amount` is
    /// restored. 0 means no discount is active.
    pub discount_charges: u32,
    /// Maximum metered amount per billing period (#35). 0 means this is a
    /// standard (non-metered) mandate that always charges the fixed `amount`.
    /// When non-zero, the merchant reports actual usage each period via
    /// `report_usage`, and the charge takes that reported amount instead.
    pub max_amount: i128,
    /// Maximum amount a one-off charge may debit. Zero means no authorization
    /// is pending; a successful one-off charge consumes the authorization.
    pub extra_charge_cap: i128,
    /// Merchant's net proceeds from the one-off charge, included in the refund
    /// ceiling. Zero for mandates without a settled extra charge.
    pub extra_charge_merchant_received: i128,
    /// Whether this mandate's single one-off authorization has been used.
    pub extra_charge_used: bool,
    /// Minimum number of billing periods the subscriber committed to before
    /// they may cancel, frozen from the plan at sign-up. 0 means none.
    pub minimum_commitment: u32,
    /// Plan terms copied at sign-up (or at the last plan upgrade).
    pub plan_snapshot: PlanSnapshot,
    /// First ledger sequence at which this mandate may be charged (#508).
    /// `None` means the mandate was active from creation. A mandate with a
    /// future activation ledger rejects `charge` with `NotYetActive` before
    /// that ledger, and emits `MandateActivated` on its first settled charge.
    pub start_ledger: Option<u32>,
}

/// Frozen billing terms and current pause state for a mandate.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateTerms {
    /// Amount charged for each scheduled billing period.
    pub amount: i128,
    /// Billing period in seconds.
    pub period: u64,
    /// Protocol fee in basis points, frozen when the mandate was opened.
    pub fee_bps: u32,
    /// Maximum number of charges (0 = unlimited).
    pub max_charges: u32,
    /// Maximum lifetime debit (0 = unlimited).
    pub max_total: i128,
    /// Maximum continuous pause length in seconds (0 = unlimited).
    pub max_pause_secs: u64,
    /// Maximum amount of a pending one-off charge (0 = none).
    pub extra_charge_cap: i128,
    /// Whether a pause currently prevents charging.
    pub paused: bool,
    /// Unix seconds when the next scheduled charge falls due.
    pub next_charge: u64,
    /// Estimated ledger sequence at which `next_charge` arrives, assuming
    /// `SECONDS_PER_LEDGER`-second ledgers (#360). This is the ledger at which
    /// `charge` would accept the next charge as due. Never earlier than the
    /// current ledger.
    pub next_charge_ledger: u32,
    /// Minimum number of billing periods to complete before subscriber
    /// cancellation. Mandates opened before this field existed decode to 0.
    pub minimum_commitment: u32,
    /// Plan terms copied at sign-up.
    pub plan_snapshot: PlanSnapshot,
}

/// Persisted mandate layout before plan snapshots were introduced.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LegacyMandate {
    pub id: u64,
    pub subscriber: Address,
    pub plan_id: u64,
    pub merchant: Address,
    pub token: Address,
    pub amount: i128,
    pub period: u64,
    pub created_at: u64,
    pub next_charge: u64,
    pub last_charge: u64,
    pub charges_made: u32,
    pub max_charges: u32,
    pub fee_bps: u32,
    pub keeper_bps: u32,
    pub paused_until: u64,
    pub refunded: i128,
    pub seats: u32,
    pub max_total: i128,
    pub total_spent: i128,
    pub max_pause_secs: u64,
    pub payout: Address,
    pub referrer: Option<Address>,
    pub referral_bps: u32,
    pub status: MandateStatus,
}

/// Read-only preview of what `charge` would pay right now.
///
/// Clients use this instead of recomputing the merchant/fee split, so a quote
/// can never disagree with settlement because of a different rounding rule.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ChargeQuote {
    /// Total the subscriber would be debited: the mandate's frozen price.
    pub amount: i128,
    /// Protocol fee, truncated to whole stroops exactly as `charge` does.
    pub fee: i128,
    /// The merchant's share after both the protocol fee and the keeper tip.
    pub merchant_amount: i128,
    /// Unix seconds at which the mandate next becomes chargeable.
    pub due_at: u64,
    /// True when `charge` would pass its status, cap and timing checks right
    /// now. Vault balance is not considered, matching `is_due`.
    pub chargeable: bool,
    /// Ledger-count retry window frozen into the mandate at sign-up (#343).
    /// `None` means a failed charge may be flagged as soon as it is due.
    pub retry_window_ledgers: Option<u32>,
    /// Unix seconds at which the retry window closes, computed as `due_at`
    /// plus the frozen window. Equals `due_at` when there is no window, so a
    /// client can always compare one deadline.
    pub retry_at: u64,
}

/// Read-only preview of an `upgrade` (#427).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ProrationQuote {
    /// What the subscriber is debited on upgrading now: the price difference
    /// for the rest of the current period. 0 for a downgrade.
    pub debit_now: i128,
    /// The new plan's price per period, before any active discount.
    pub new_period_amount: i128,
    /// Unix seconds of the next charge, the first at `new_period_amount`.
    pub effective_at: u64,
}

/// Exact settlement recipients and amounts for a prospective charge.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChargeSimulation {
    /// Subscriber whose vault balance would be debited.
    pub subscriber: Address,
    /// Token used for the charge.
    pub token: Address,
    /// Total amount debited from the subscriber.
    pub amount: i128,
    /// Address receiving the merchant's net share.
    pub payout: Address,
    /// Merchant's net share after fees, keeper tip and referral.
    pub merchant_amount: i128,
    /// Address receiving the protocol fee.
    pub fee_to: Address,
    /// Protocol fee.
    pub fee: i128,
    /// Proposed keeper address and recipient of any tip.
    pub keeper: Address,
    /// Keeper tip.
    pub tip: i128,
    /// Referral recipient, if any.
    pub referrer: Option<Address>,
    /// Referral payment (zero when there is no referrer).
    pub referral: i128,
    /// Unix seconds at which the charge is due.
    pub due_at: u64,
    /// Whether timing, status, caps and configured pauses permit charging now.
    pub chargeable: bool,
}

/// Estimated end of a capped mandate, in the units a UI needs without extra
/// math (#287). `timestamp` is Unix seconds (format it as ISO-8601 client
/// side), `ledger` the ledger sequence that time is expected to land in, and
/// `periods_remaining` how many billing periods separate now from that end.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct EstimatedEnd {
    /// Unix seconds of the final scheduled (or, once completed, actual) charge.
    pub timestamp: u64,
    /// Ledger sequence expected at `timestamp`, assuming
    /// `SECONDS_PER_LEDGER`-second ledgers. Never earlier than the current one.
    pub ledger: u32,
    /// Charges still to be made before the cap is reached.
    pub remaining_charges: u32,
    /// Whole billing periods from now until `timestamp`, rounded up. Zero once
    /// the end is in the past.
    pub periods_remaining: u64,
}

/// Summary of a mandate for list views. Contains the fields a wallet needs to
/// display a subscription without fetching the full mandate.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateSummary {
    /// Unique identifier of the mandate.
    pub id: u64,
    /// Merchant receiving payment under this mandate.
    pub merchant: Address,
    /// Plan ID this mandate was opened against.
    pub plan_id: u64,
    /// Amount charged per period.
    pub amount: i128,
    /// Billing period in seconds.
    pub period: u64,
    /// Current lifecycle state of the mandate.
    pub status: MandateStatus,
    /// Unix seconds when the next charge falls due.
    pub next_charge: u64,
    /// Estimated ledger sequence at which `next_charge` arrives, assuming
    /// `SECONDS_PER_LEDGER`-second ledgers (#360). Never earlier than the
    /// current ledger.
    pub next_charge_ledger: u32,
    /// Number of charges successfully executed so far.
    pub charges_made: u32,
    /// Maximum number of charges (0 = unlimited).
    pub max_charges: u32,
    /// Token contract address in which payments are denominated.
    pub token: Address,
}

/// A single contract upgrade record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UpgradeRecord {
    /// Semantic version of the new code (from `CARGO_PKG_VERSION`).
    pub version: String,
    /// Ledger sequence number when the upgrade was applied.
    pub ledger: u32,
    /// Hash of the new wasm code.
    pub wasm_hash: soroban_sdk::BytesN<32>,
}

/// A mandate's run of consecutive failed charges (#436), as counted by
/// `flag_failed_charge`. Drives the plan's automatic downgrade.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FailureStreak {
    /// Failed charges counted in the current run.
    pub count: u32,
    /// Unix seconds of the most recent counted failure.
    pub last_counted_at: u64,
}

// Keep the historical types::DataKey path available to existing consumers.
pub use crate::storage_keys::DataKey;

/// A pending mandate ownership transfer (#445): the proposed subscriber and
/// the current subscriber's index position, which `accept_mandate_owner`
/// needs to move the mandate between subscriber indexes.
///
/// Both halves are always written, read and removed together, so they are
/// stored as one entry under `DataKey::PendingMandateOwner` instead of two
/// (`PendingMandateOwner` holding the address and `PendingSubscriberPosition`
/// the position). A proposal stored before #445 keeps the two-entry form and
/// is still read; see `docs/storage-layout.md`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingMandateTransfer {
    /// The proposed new subscriber.
    pub new_subscriber: Address,
    /// The mandate's position in the current subscriber's index.
    pub subscriber_position: u32,
}

/// Rolling-window spending limit on one mandate (#480).
///
/// Independent of the mandate's `max_total` (a lifetime ceiling) and of the
/// vault's per-`(user, token)` limit: this one caps how much a single mandate
/// may settle inside a window of ledgers, so a metered plan with rapid repeat
/// charges cannot drain a vault in a burst. Stored in a side key so the
/// shared `Mandate` layout is unchanged.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendLimit {
    /// Most the mandate may settle inside one window. `0` means no limit.
    pub amount: i128,
    /// Window length in ledgers. `0` only when `amount` is `0`.
    pub window_ledgers: u32,
}

/// Progress of one mandate's rolling spend window (#480).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendWindow {
    /// Ledger sequence at which the current window opened.
    pub start_ledger: u32,
    /// Amount settled inside the current window so far.
    pub spent: i128,
}

/// How a dispute was closed (#483).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DisputeOutcome {
    /// The merchant answered with `resolve_dispute`; the mandate may be
    /// charged again.
    Resolved,
    /// The resolution timeout passed with no merchant answer. The mandate is
    /// cancelled so no further charge can settle, and nothing more can leave
    /// the subscriber's vault under it.
    TimedOut,
}

/// A subscriber's dispute on a charge under one mandate (#483).
///
/// The disputed amount is tracked on chain, the mandate cannot be charged
/// while the dispute is open, and only the merchant's `resolve_dispute` or the
/// timeout in [`Dispute::resolve_by_ledger`] closes it. Stored in a side key
/// so the shared `Mandate` layout is unchanged.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Dispute {
    /// Disputed amount: the mandate's recurring price when the dispute was
    /// opened. The exact amount a specific charge settled for is on that
    /// charge's `Charged` / `ChargeReceipt` event.
    pub amount: i128,
    /// Unix seconds when the dispute was opened.
    pub opened_at: u64,
    /// Ledger sequence in which the dispute was opened.
    pub opened_ledger: u32,
    /// Last ledger in which the merchant may still resolve the dispute. From
    /// the next ledger on, anyone may call `finalize_dispute`.
    pub resolve_by_ledger: u32,
}
