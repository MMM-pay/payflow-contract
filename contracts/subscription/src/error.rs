//! Error types returned by the subscription contract.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

/// Errors returned by the subscription contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The contract has already been initialized.
    AlreadyInitialized = 301,
    /// The contract has not been initialized with required configuration.
    NotInitialized = 302,
    /// The requested mandate ID does not exist in storage.
    MandateNotFound = 303,
    /// The caller is not the subscriber who opened the mandate.
    NotSubscriber = 304,
    /// The mandate is not active (paused, cancelled, or completed).
    MandateNotActive = 305,
    /// The current ledger timestamp is earlier than the mandate's next charge time.
    NotDue = 306,
    /// The plan is inactive and does not accept subscriptions or upgrades.
    PlanInactive = 307,
    /// The requested protocol fee in basis points exceeds `MAX_FEE_BPS`.
    FeeTooHigh = 308,
    /// The mandate has reached its maximum charge count.
    MaxChargesReached = 309,
    /// The maximum charge count parameter is invalid.
    InvalidMaxCharges = 310,
    /// The caller is not the merchant of the mandate.
    NotMerchant = 311,
    /// Fee or tip math would overflow `i128` at this amount.
    AmountOverflow = 312,
    /// `pause_until` was given a date that has already passed. Pausing must
    /// move billing forwards, never backwards.
    InvalidUntil = 313,
    /// A refund larger than what the merchant has collected for this mandate.
    RefundExceedsReceived = 314,
    /// A refund amount that is zero or negative.
    InvalidAmount = 315,
    /// The plan a mandate is being moved to is denominated in another token.
    /// A mandate's token is frozen when it is opened, so an upgrade can never
    /// change which asset the subscriber pays in.
    DifferentToken = 316,
    /// The plan a mandate is being moved to belongs to another merchant.
    /// Moving between merchants is a cancel and a new subscription, not an
    /// upgrade: the mandate's merchant decides who is paid and who may
    /// refund.
    DifferentMerchant = 317,
    /// The estimated end timestamp for a mandate's remaining schedule overflows `u64`.
    ScheduleOverflow = 318,
    /// The seat count is zero, or exceeds the plan's `max_seats`.
    InvalidSeats = 319,
    /// The seat count was supplied for a plan that is not seat-based, or was
    /// omitted for one that is.
    SeatsNotApplicable = 320,
    /// `price * seats` overflows `i128`.
    SeatsOverflow = 321,
    /// A total-spend cap that is negative.
    InvalidMaxTotal = 322,
    /// The pause has lasted longer than the maximum pause length frozen into
    /// the mandate, so it can be expired.
    PauseNotExpired = 323,
    /// The pause has exceeded its maximum length and must be expired with
    /// `expire_pause`, not resumed or extended.
    PauseExpired = 324,
    /// `subscribe_batch` was given more subscribers than
    /// `MAX_SUBSCRIBE_BATCH` (#473).
    BatchTooLarge = 325,
    /// `subscribe_batch` was given no subscribers (#473).
    EmptyBatch = 326,
    /// `subscribe_at` was given a `start` before the current ledger timestamp
    /// or more than `MAX_START_OFFSET` (one year) after it, or a `start_ledger`
    /// earlier than the current ledger sequence (#508).
    InvalidStart = 327,
    /// A cancellation reason outside the documented `CANCEL_REASON_*` code
    /// set was supplied. The set is closed so an indexer can map every
    /// `Cancelled` event it will ever see without a catch-all branch.
    InvalidCancelReason = 328,
    /// The caller gave a position in `subscriber_mandates` that does not hold
    /// this mandate, so the transfer cannot update the old index in place.
    InvalidSubscriberIndex = 329,
    /// `accept_mandate_owner` was called for a mandate with no pending
    /// transfer, or after the transfer was already accepted.
    NoPendingTransfer = 330,
    /// The address accepting the transfer is not the one the current
    /// subscriber proposed in `propose_mandate_owner`.
    NotProposedOwner = 331,
    /// A transfer was proposed to the mandate's current subscriber; a move to
    /// the same address is a no-op and is rejected.
    SameSubscriber = 332,
    /// The new subscriber already holds the maximum number of mandates its
    /// index can track.
    MandateIndexFull = 333,
    /// A new subscription was rejected because the plan is at its
    /// `max_subscribers` seat cap.
    PlanFull = 334,
    /// `flag_failed_charge` was called for a due mandate whose charge would
    /// succeed right now: the subscriber's vault covers it. Only a charge
    /// that would really fail can be flagged (#296).
    ChargeWouldSucceed = 335,
    /// The plan registry did not return a plan for the requested ID.
    PlanNotFound = 336,
    /// The vault rejected a deposit or debit. The subscription call fails
    /// without changing mandate state; the vault's own error code is preserved
    /// in the invocation diagnostics.
    VaultCallFailed = 337,
    /// The mandate's plan has charging paused by its merchant (#315). The
    /// mandate itself is still open; retry after the merchant resumes.
    PlanChargesPaused = 338,
    /// The admin has paused the protocol (#285). New subscriptions, charges
    /// and plan upgrades are refused until it is resumed; reads,
    /// cancellations, refunds and vault withdrawals are unaffected.
    ProtocolPaused = 339,
    /// A refund transfer did not deliver exactly the recorded refund amount,
    /// so the token is unsafe for exact-amount accounting (for example a
    /// fee-on-transfer token). The refund is rolled back.
    UnexpectedTransferAmount = 340,
    /// `accept_admin` was called with no pending admin handover, or after the
    /// proposal was already accepted (#238).
    PendingAdminNotFound = 341,
    /// The address accepting the admin role is not the one the current admin
    /// proposed in `propose_admin` (#238).
    NotPendingAdmin = 342,
    /// The requested mandate ID has been tombstoned after deletion and cannot
    /// be reused (#368).
    MandateIdTombstoned = 343,
    /// The requested mandate ID is already assigned to an existing mandate (#368).
    MandateAlreadyExists = 344,
    /// The requested mandate ID is invalid (mandate IDs start at 1) (#368).
    InvalidMandateId = 345,
    /// An active or paused mandate cannot be deleted until it is cancelled or
    /// completed (#368).
    MandateStillActive = 346,
    /// A configured address is the contract itself or otherwise invalid for
    /// this role (#282).
    ///
    /// Every entry point that takes an `Address` and returns a `Result`
    /// refuses the zero account and contract addresses with this, including
    /// an optional `referrer` (#442).
    InvalidAddress = 347,
    /// `flag_failed_charge` was called inside the plan's frozen retry window
    /// (#343). The charge may still succeed, so no failure is recorded until
    /// the window closes.
    RetryWindowActive = 348,
    /// A `discount_bps` of `10_000` or greater would make the charge amount zero
    /// or negative, which is not a valid price (#37).
    InvalidDiscount = 349,
    /// A mandate is `PastDue` and its frozen grace window has elapsed without
    /// a successful charge (#34, #469). `charge` and `charge_extra` refuse to
    /// revive it; the lapse is finalised by `expire_past_due`, a repeated
    /// `mark_past_due` or `flag_failed_charge`.
    MandatePastDue = 350,
    /// `mark_past_due` was called on a mandate that is not currently due,
    /// whose vault balance is sufficient to cover the charge, or on a
    /// `PastDue` mandate whose grace window has not elapsed; or
    /// `expire_past_due` ran before the grace window elapsed (#34, #469).
    NotPastDue = 351,
    /// A mandate was submitted for `report_usage` but it does not belong to
    /// the calling merchant (#35).
    UsageNotForMerchant = 352,
    /// `report_usage` was called with an amount that exceeds the mandate's
    /// `max_amount` ceiling set at subscription time (#35).
    UsageExceedsMaxAmount = 353,
    /// `report_usage` was called more than once in the same billing period for
    /// this mandate, which is not allowed (#35).
    UsageAlreadyReported = 354,
    /// No subscriber-authorized one-off charge is pending.
    ExtraChargeNotAuthorized = 355,
    /// A one-off charge exceeds the subscriber-authorized cap.
    ExtraChargeExceedsCap = 356,
    /// The mandate's one-time extra-charge authorization has already been used.
    ExtraChargeAlreadyUsed = 357,
    /// Cancellation, an upgrade, or a mandate cap would prevent the mandate
    /// from completing its frozen minimum number of billing periods.
    MinimumCommitmentNotMet = 358,
    /// The subscriber's unreserved vault balance cannot cover one period's
    /// charge for a new mandate.
    InsufficientBalance = 359,
    /// The selected token is not accepted by the requested plan.
    TokenNotAccepted = 360,
    /// The mandate's plan has no pre-charge notice window configured, so
    /// there is no `ChargeUpcoming` to emit (#437).
    ChargeNoticeDisabled = 361,
    /// The charge is further away than the plan's pre-charge notice window
    /// (#437); try again once the window opens.
    ChargeNoticeTooEarly = 362,
    /// The charge is already due, so it is no longer upcoming (#437).
    ChargeAlreadyDue = 363,
    /// A `ChargeUpcoming` notice was already emitted for this billing cycle
    /// (#437).
    ChargeNoticeAlreadySent = 364,
    /// `cancel_deleted_plan_page` was called for a plan its merchant has not
    /// deleted (#428).
    PlanNotDeleted = 365,
    /// The `admin` argument is not the contract admin (#424).
    NotAdmin = 366,
    /// The `operator` argument is not the configured operator, or none is
    /// configured (#424).
    NotOperator = 367,
    /// A batch is empty or above the batch limit, or the requested batch limit
    /// is 0 or above `MAX_CHARGE_BATCH` (#424).
    InvalidBatchSize = 368,
    /// A fee change was scheduled sooner than the minimum delay allows (#426).
    FeeDelayTooShort = 369,
    /// `activate_fee` was called with no fee change pending (#426).
    NoPendingFee = 370,
    /// The pending fee change has not reached its `effective_at` ledger (#426).
    FeeNotEffective = 371,
    /// `charge` was attempted before the mandate's activation ledger (#508).
    NotYetActive = 372,
    /// A new subscription was rejected because the plan's expiry ledger has
    /// been reached (#479). Mandates opened before the expiry are unaffected
    /// and keep charging.
    PlanExpired = 373,
    /// `subscribe_batch` was given the same subscriber more than once (#473).
    DuplicateSubscriber = 374,
    /// A new subscription or upgrade was rejected because the plan's
    /// activation ledger has not been reached yet (#216).
    PlanNotYetActive = 375,
    /// A charge would push the mandate past the ceiling of its rolling spend
    /// window (#480). Nothing settles; retry once the window rolls over.
    SpendLimitExceeded = 376,
    /// `set_spend_limit` was given a negative ceiling, or a non-zero ceiling
    /// with a zero ledger window (#480).
    InvalidWindow = 377,
    /// The mandate has an open dispute (#483), so it cannot be charged until
    /// the merchant resolves it or its resolution timeout passes.
    MandateDisputed = 378,
    /// The dispute entry point was called for a mandate with no open dispute
    /// (#483).
    NoOpenDispute = 379,
    /// `dispute_charge` was called for a mandate that already has an open
    /// dispute (#483). One dispute at a time keeps the escrow record exact.
    DisputeAlreadyOpen = 380,
    /// `finalize_dispute` was called before the dispute's resolution timeout
    /// passed (#483); the merchant still has time to answer.
    DisputeNotExpired = 381,
    /// `set_dispute_timeout` was given 0 or more than
    /// `MAX_DISPUTE_TIMEOUT_LEDGERS` ledgers (#483).
    InvalidDisputeTimeout = 382,
    /// `dispute_charge` was called for a mandate that has never settled a
    /// charge, so there is nothing to dispute (#483).
    NothingToDispute = 383,
    /// A critical admin operation was called directly while an admin multisig
    /// is configured (#478). Propose and approve it instead.
    MultisigRequired = 384,
    /// A multisig operation was proposed before any admin signers were
    /// configured (#478).
    MultisigNotConfigured = 385,
    /// The caller is not in the configured admin signer set (#478).
    NotAdminSigner = 386,
    /// The admin multisig threshold is zero or larger than the signer set
    /// (#478).
    InvalidAdminThreshold = 387,
    /// The admin signer set is empty, too large, or contains duplicates
    /// (#478).
    InvalidAdminSigners = 388,
    /// No pending admin operation exists for the given ID (#478).
    PendingAdminOpNotFound = 389,
    /// This signer has already approved the pending admin operation (#478).
    AdminOpAlreadyApproved = 390,
    /// The pending admin operation ID counter would overflow `u64` (#478).
    AdminOpIdOverflow = 391,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
