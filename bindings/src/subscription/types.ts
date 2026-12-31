import {Address} from '@stellar/stellar-sdk';

    /**
 * Errors returned by the subscription contract.
 */
export const Error = {
  /**
   * The contract has already been initialized.
   */
  301 : { message: "AlreadyInitialized" },
  /**
   * The contract has not been initialized with required configuration.
   */
  302 : { message: "NotInitialized" },
  /**
   * The requested mandate ID does not exist in storage.
   */
  303 : { message: "MandateNotFound" },
  /**
   * The caller is not the subscriber who opened the mandate.
   */
  304 : { message: "NotSubscriber" },
  /**
   * The mandate is not active (paused, cancelled, or completed).
   */
  305 : { message: "MandateNotActive" },
  /**
   * The current ledger timestamp is earlier than the mandate's next charge time.
   */
  306 : { message: "NotDue" },
  /**
   * The plan is inactive and does not accept subscriptions or upgrades.
   */
  307 : { message: "PlanInactive" },
  /**
   * The requested protocol fee in basis points exceeds `MAX_FEE_BPS`.
   */
  308 : { message: "FeeTooHigh" },
  /**
   * The mandate has reached its maximum charge count.
   */
  309 : { message: "MaxChargesReached" },
  /**
   * The maximum charge count parameter is invalid.
   */
  310 : { message: "InvalidMaxCharges" },
  /**
   * The caller is not the merchant of the mandate.
   */
  311 : { message: "NotMerchant" },
  /**
   * Fee or tip math would overflow `i128` at this amount.
   */
  312 : { message: "AmountOverflow" },
  /**
   * `pause_until` was given a date that has already passed. Pausing must
   * move billing forwards, never backwards.
   */
  313 : { message: "InvalidUntil" },
  /**
   * A refund larger than what the merchant has collected for this mandate.
   */
  314 : { message: "RefundExceedsReceived" },
  /**
   * A refund amount that is zero or negative.
   */
  315 : { message: "InvalidAmount" },
  /**
   * The plan a mandate is being moved to is denominated in another token.
   * A mandate's token is frozen when it is opened, so an upgrade can never
   * change which asset the subscriber pays in.
   */
  316 : { message: "DifferentToken" },
  /**
   * The plan a mandate is being moved to belongs to another merchant.
   * Moving between merchants is a cancel and a new subscription, not an
   * upgrade: the mandate's merchant decides who is paid and who may
   * refund.
   */
  317 : { message: "DifferentMerchant" },
  /**
   * The estimated end timestamp for a mandate's remaining schedule overflows `u64`.
   */
  318 : { message: "ScheduleOverflow" },
  /**
   * The seat count is zero, or exceeds the plan's `max_seats`.
   */
  319 : { message: "InvalidSeats" },
  /**
   * The seat count was supplied for a plan that is not seat-based, or was
   * omitted for one that is.
   */
  320 : { message: "SeatsNotApplicable" },
  /**
   * `price * seats` overflows `i128`.
   */
  321 : { message: "SeatsOverflow" },
  /**
   * A total-spend cap that is negative.
   */
  322 : { message: "InvalidMaxTotal" },
  /**
   * The pause has lasted longer than the maximum pause length frozen into
   * the mandate, so it can be expired.
   */
  323 : { message: "PauseNotExpired" },
  /**
   * The pause has exceeded its maximum length and must be expired with
   * `expire_pause`, not resumed or extended.
   */
  324 : { message: "PauseExpired" },
  /**
   * `subscribe_batch` was given more subscribers than
   * `MAX_SUBSCRIBE_BATCH` (#473).
   */
  325 : { message: "BatchTooLarge" },
  /**
   * `subscribe_batch` was given no subscribers (#473).
   */
  326 : { message: "EmptyBatch" },
  /**
   * `subscribe_at` was given a `start` before the current ledger timestamp
   * or more than `MAX_START_OFFSET` (one year) after it, or a `start_ledger`
   * earlier than the current ledger sequence (#508).
   */
  327 : { message: "InvalidStart" },
  /**
   * A cancellation reason outside the documented `CANCEL_REASON_*` code
   * set was supplied. The set is closed so an indexer can map every
   * `Cancelled` event it will ever see without a catch-all branch.
   */
  328 : { message: "InvalidCancelReason" },
  /**
   * The caller gave a position in `subscriber_mandates` that does not hold
   * this mandate, so the transfer cannot update the old index in place.
   */
  329 : { message: "InvalidSubscriberIndex" },
  /**
   * `accept_mandate_owner` was called for a mandate with no pending
   * transfer, or after the transfer was already accepted.
   */
  330 : { message: "NoPendingTransfer" },
  /**
   * The address accepting the transfer is not the one the current
   * subscriber proposed in `propose_mandate_owner`.
   */
  331 : { message: "NotProposedOwner" },
  /**
   * A transfer was proposed to the mandate's current subscriber; a move to
   * the same address is a no-op and is rejected.
   */
  332 : { message: "SameSubscriber" },
  /**
   * The new subscriber already holds the maximum number of mandates its
   * index can track.
   */
  333 : { message: "MandateIndexFull" },
  /**
   * A new subscription was rejected because the plan is at its
   * `max_subscribers` seat cap.
   */
  334 : { message: "PlanFull" },
  /**
   * `flag_failed_charge` was called for a due mandate whose charge would
   * succeed right now: the subscriber's vault covers it. Only a charge
   * that would really fail can be flagged (#296).
   */
  335 : { message: "ChargeWouldSucceed" },
  /**
   * The plan registry did not return a plan for the requested ID.
   */
  336 : { message: "PlanNotFound" },
  /**
   * The vault rejected a deposit or debit. The subscription call fails
   * without changing mandate state; the vault's own error code is preserved
   * in the invocation diagnostics.
   */
  337 : { message: "VaultCallFailed" },
  /**
   * The mandate's plan has charging paused by its merchant (#315). The
   * mandate itself is still open; retry after the merchant resumes.
   */
  338 : { message: "PlanChargesPaused" },
  /**
   * The admin has paused the protocol (#285). New subscriptions, charges
   * and plan upgrades are refused until it is resumed; reads,
   * cancellations, refunds and vault withdrawals are unaffected.
   */
  339 : { message: "ProtocolPaused" },
  /**
   * A refund transfer did not deliver exactly the recorded refund amount,
   * so the token is unsafe for exact-amount accounting (for example a
   * fee-on-transfer token). The refund is rolled back.
   */
  340 : { message: "UnexpectedTransferAmount" },
  /**
   * `accept_admin` was called with no pending admin handover, or after the
   * proposal was already accepted (#238).
   */
  341 : { message: "PendingAdminNotFound" },
  /**
   * The address accepting the admin role is not the one the current admin
   * proposed in `propose_admin` (#238).
   */
  342 : { message: "NotPendingAdmin" },
  /**
   * The requested mandate ID has been tombstoned after deletion and cannot
   * be reused (#368).
   */
  343 : { message: "MandateIdTombstoned" },
  /**
   * The requested mandate ID is already assigned to an existing mandate (#368).
   */
  344 : { message: "MandateAlreadyExists" },
  /**
   * The requested mandate ID is invalid (mandate IDs start at 1) (#368).
   */
  345 : { message: "InvalidMandateId" },
  /**
   * An active or paused mandate cannot be deleted until it is cancelled or
   * completed (#368).
   */
  346 : { message: "MandateStillActive" },
  /**
   * A configured address is the contract itself or otherwise invalid for
   * this role (#282).
   *
   * Every entry point that takes an `Address` and returns a `Result`
   * refuses the zero account and contract addresses with this, including
   * an optional `referrer` (#442).
   */
  347 : { message: "InvalidAddress" },
  /**
   * `flag_failed_charge` was called inside the plan's frozen retry window
   * (#343). The charge may still succeed, so no failure is recorded until
   * the window closes.
   */
  348 : { message: "RetryWindowActive" },
  /**
   * A `discount_bps` of `10_000` or greater would make the charge amount zero
   * or negative, which is not a valid price (#37).
   */
  349 : { message: "InvalidDiscount" },
  /**
   * A mandate is `PastDue` and its frozen grace window has elapsed without
   * a successful charge (#34, #469). `charge` and `charge_extra` refuse to
   * revive it; the lapse is finalised by `expire_past_due`, a repeated
   * `mark_past_due` or `flag_failed_charge`.
   */
  350 : { message: "MandatePastDue" },
  /**
   * `mark_past_due` was called on a mandate that is not currently due,
   * whose vault balance is sufficient to cover the charge, or on a
   * `PastDue` mandate whose grace window has not elapsed; or
   * `expire_past_due` ran before the grace window elapsed (#34, #469).
   */
  351 : { message: "NotPastDue" },
  /**
   * A mandate was submitted for `report_usage` but it does not belong to
   * the calling merchant (#35).
   */
  352 : { message: "UsageNotForMerchant" },
  /**
   * `report_usage` was called with an amount that exceeds the mandate's
   * `max_amount` ceiling set at subscription time (#35).
   */
  353 : { message: "UsageExceedsMaxAmount" },
  /**
   * `report_usage` was called more than once in the same billing period for
   * this mandate, which is not allowed (#35).
   */
  354 : { message: "UsageAlreadyReported" },
  /**
   * No subscriber-authorized one-off charge is pending.
   */
  355 : { message: "ExtraChargeNotAuthorized" },
  /**
   * A one-off charge exceeds the subscriber-authorized cap.
   */
  356 : { message: "ExtraChargeExceedsCap" },
  /**
   * The mandate's one-time extra-charge authorization has already been used.
   */
  357 : { message: "ExtraChargeAlreadyUsed" },
  /**
   * Cancellation, an upgrade, or a mandate cap would prevent the mandate
   * from completing its frozen minimum number of billing periods.
   */
  358 : { message: "MinimumCommitmentNotMet" },
  /**
   * The subscriber's unreserved vault balance cannot cover one period's
   * charge for a new mandate.
   */
  359 : { message: "InsufficientBalance" },
  /**
   * The selected token is not accepted by the requested plan.
   */
  360 : { message: "TokenNotAccepted" },
  /**
   * The mandate's plan has no pre-charge notice window configured, so
   * there is no `ChargeUpcoming` to emit (#437).
   */
  361 : { message: "ChargeNoticeDisabled" },
  /**
   * The charge is further away than the plan's pre-charge notice window
   * (#437); try again once the window opens.
   */
  362 : { message: "ChargeNoticeTooEarly" },
  /**
   * The charge is already due, so it is no longer upcoming (#437).
   */
  363 : { message: "ChargeAlreadyDue" },
  /**
   * A `ChargeUpcoming` notice was already emitted for this billing cycle
   * (#437).
   */
  364 : { message: "ChargeNoticeAlreadySent" },
  /**
   * `cancel_deleted_plan_page` was called for a plan its merchant has not
   * deleted (#428).
   */
  365 : { message: "PlanNotDeleted" },
  /**
   * The `admin` argument is not the contract admin (#424).
   */
  366 : { message: "NotAdmin" },
  /**
   * The `operator` argument is not the configured operator, or none is
   * configured (#424).
   */
  367 : { message: "NotOperator" },
  /**
   * A batch is empty or above the batch limit, or the requested batch limit
   * is 0 or above `MAX_CHARGE_BATCH` (#424).
   */
  368 : { message: "InvalidBatchSize" },
  /**
   * A fee change was scheduled sooner than the minimum delay allows (#426).
   */
  369 : { message: "FeeDelayTooShort" },
  /**
   * `activate_fee` was called with no fee change pending (#426).
   */
  370 : { message: "NoPendingFee" },
  /**
   * The pending fee change has not reached its `effective_at` ledger (#426).
   */
  371 : { message: "FeeNotEffective" },
  /**
   * `charge` was attempted before the mandate's activation ledger (#508).
   */
  372 : { message: "NotYetActive" },
  /**
   * A new subscription was rejected because the plan's expiry ledger has
   * been reached (#479). Mandates opened before the expiry are unaffected
   * and keep charging.
   */
  373 : { message: "PlanExpired" },
  /**
   * `subscribe_batch` was given the same subscriber more than once (#473).
   */
  374 : { message: "DuplicateSubscriber" },
  /**
   * A new subscription or upgrade was rejected because the plan's
   * activation ledger has not been reached yet (#216).
   */
  375 : { message: "PlanNotYetActive" },
  /**
   * A charge would push the mandate past the ceiling of its rolling spend
   * window (#480). Nothing settles; retry once the window rolls over.
   */
  376 : { message: "SpendLimitExceeded" },
  /**
   * `set_spend_limit` was given a negative ceiling, or a non-zero ceiling
   * with a zero ledger window (#480).
   */
  377 : { message: "InvalidWindow" },
  /**
   * The mandate has an open dispute (#483), so it cannot be charged until
   * the merchant resolves it or its resolution timeout passes.
   */
  378 : { message: "MandateDisputed" },
  /**
   * The dispute entry point was called for a mandate with no open dispute
   * (#483).
   */
  379 : { message: "NoOpenDispute" },
  /**
   * `dispute_charge` was called for a mandate that already has an open
   * dispute (#483). One dispute at a time keeps the escrow record exact.
   */
  380 : { message: "DisputeAlreadyOpen" },
  /**
   * `finalize_dispute` was called before the dispute's resolution timeout
   * passed (#483); the merchant still has time to answer.
   */
  381 : { message: "DisputeNotExpired" },
  /**
   * `set_dispute_timeout` was given 0 or more than
   * `MAX_DISPUTE_TIMEOUT_LEDGERS` ledgers (#483).
   */
  382 : { message: "InvalidDisputeTimeout" },
  /**
   * `dispute_charge` was called for a mandate that has never settled a
   * charge, so there is nothing to dispute (#483).
   */
  383 : { message: "NothingToDispute" }
}

/**
 * A subscriber's dispute on a charge under one mandate (#483).
 *
 * The disputed amount is tracked on chain, the mandate cannot be charged
 * while the dispute is open, and only the merchant's `resolve_dispute` or the
 * timeout in [`Dispute::resolve_by_ledger`] closes it. Stored in a side key
 * so the shared `Mandate` layout is unchanged.
 */
export interface Dispute {
  /**
   * Disputed amount: the mandate's recurring price when the dispute was
   * opened. The exact amount a specific charge settled for is on that
   * charge's `Charged` / `ChargeReceipt` event.
   */
  amount: bigint;
  /**
   * Unix seconds when the dispute was opened.
   */
  opened_at: bigint;
  /**
   * Ledger sequence in which the dispute was opened.
   */
  opened_ledger: number;
  /**
   * Last ledger in which the merchant may still resolve the dispute. From
   * the next ledger on, anyone may call `finalize_dispute`.
   */
  resolve_by_ledger: number;
}

/**
 * A standing authorization from a subscriber to a merchant, bounded in
 * amount, frequency, total number of charges and total spend.
 */
export interface Mandate {
  /**
   * Frozen at subscribe time. A later plan edit cannot reprice this mandate.
   */
  amount: bigint;
  /**
   * Number of charges successfully executed so far.
   */
  charges_made: number;
  /**
   * Unix seconds when the mandate was opened.
   */
  created_at: bigint;
  /**
   * Discount on the mandate's `amount` in basis points, set by the merchant.
   * A `discount_bps` of `1_000` means the subscriber pays 90% of the normal
   * price. 0 means no discount is active. Discounts can only lower the price.
   */
  discount_bps: number;
  /**
   * Number of remaining charges for which the discount still applies. After
   * each charged period the counter decrements; at 0 the full `amount` is
   * restored. 0 means no discount is active.
   */
  discount_charges: number;
  /**
   * Maximum amount a one-off charge may debit. Zero means no authorization
   * is pending; a successful one-off charge consumes the authorization.
   */
  extra_charge_cap: bigint;
  /**
   * Merchant's net proceeds from the one-off charge, included in the refund
   * ceiling. Zero for mandates without a settled extra charge.
   */
  extra_charge_merchant_received: bigint;
  /**
   * Whether this mandate's single one-off authorization has been used.
   */
  extra_charge_used: boolean;
  /**
   * Protocol fee in basis points, frozen at subscribe time. An admin fee
   * change therefore cannot alter the economics of a mandate that is
   * already open — the same guarantee the plan's price already has.
   */
  fee_bps: number;
  /**
   * Unique identifier of the mandate.
   */
  id: bigint;
  /**
   * Keeper tip in basis points of the merchant share, frozen at subscribe
   * time for the same reason as `fee_bps`: a later plan cannot raise what an
   * open mandate pays whoever settles it.
   */
  keeper_bps: number;
  /**
   * Unix seconds when the most recent charge was executed, or 0 if none.
   */
  last_charge: bigint;
  /**
   * Maximum metered amount per billing period (#35). 0 means this is a
   * standard (non-metered) mandate that always charges the fixed `amount`.
   * When non-zero, the merchant reports actual usage each period via
   * `report_usage`, and the charge takes that reported amount instead.
   */
  max_amount: bigint;
  /**
   * 0 means open-ended.
   */
  max_charges: number;
  /**
   * Maximum continuous pause length in seconds, frozen at subscribe time
   * from the plan's `max_pause_secs`. 0 means unlimited. Mandates opened
   * before this field existed decode to 0 and are therefore unlimited, so
   * they are unaffected.
   */
  max_pause_secs: bigint;
  /**
   * Ceiling on everything this mandate may ever debit, frozen when the
   * subscriber opened it. 0 means open-ended. Mandates opened before this
   * field existed decode to 0 and are therefore uncapped.
   */
  max_total: bigint;
  /**
   * Merchant receiving payment under this mandate.
   */
  merchant: string;
  /**
   * Minimum number of billing periods the subscriber committed to before
   * they may cancel, frozen from the plan at sign-up. 0 means none.
   */
  minimum_commitment: number;
  /**
   * Unix seconds. Chargeable once the ledger timestamp reaches this.
   */
  next_charge: bigint;
  /**
   * Unix seconds when a scheduled pause (`pause_until`) lifts by itself.
   * 0 means no schedule: a paused mandate stays paused until `set_paused`
   * resumes it. Only meaningful while `status` is `Paused`.
   */
  paused_until: bigint;
  /**
   * Account that receives the merchant's share of each charge, frozen from
   * the plan's `payout` at sign-up. A later payout change or a plan-owner
   * transfer never redirects this open mandate's funds.
   */
  payout: string;
  /**
   * Billing period in seconds between charges.
   */
  period: bigint;
  /**
   * ID of the plan against which this mandate was opened or upgraded.
   */
  plan_id: bigint;
  /**
   * Plan terms copied at sign-up (or at the last plan upgrade).
   */
  plan_snapshot: PlanSnapshot;
  /**
   * Referral share in basis points of the merchant's share, frozen from the
   * plan at sign-up. Capped at `MAX_REFERRAL_BPS`.
   */
  referral_bps: number;
  /**
   * Optional referrer paid a share of the merchant's money on every charge.
   * `None` disables the referral for this mandate.
   */
  referrer: string | null;
  /**
   * Total amount the merchant has refunded on this mandate so far. The
   * merchant can never refund more than it has collected, so this counter
   * is the hard cap `refund` enforces.
   */
  refunded: bigint;
  /**
   * Number of seats the subscriber is paying for. `1` for non-seat plans.
   * `amount` already equals the per-seat price multiplied by this value.
   */
  seats: number;
  /**
   * First ledger sequence at which this mandate may be charged (#508).
   * `None` means the mandate was active from creation. A mandate with a
   * future activation ledger rejects `charge` with `NotYetActive` before
   * that ledger, and emits `MandateActivated` on its first settled charge.
   */
  start_ledger: number | null;
  /**
   * Current lifecycle state of the mandate.
   */
  status: MandateStatus;
  /**
   * Account of the subscriber paying for the mandate.
   */
  subscriber: string;
  /**
   * Token contract address in which payments are denominated.
   */
  token: string;
  /**
   * Total debited by settled charges so far, the figure `max_total` caps.
   */
  total_spent: bigint;
}

/**
 * A fee change waiting for its effective ledger (#426).
 */
export interface PendingFee {
  /**
   * First ledger sequence at which it applies.
   */
  effective_at: bigint;
  /**
   * Protocol fee in basis points that will apply.
   */
  fee_bps: number;
}

/**
 * Why `charge_batch` skipped a due mandate, carried by `ChargeSkipped` (#229).
 * Encoded as its number. Codes are append-only: never renumber or reuse one.
 */
export enum SkipReason {
  /**
   * The vault balance this mandate may spend does not cover the charge.
   */
  InsufficientFunds = 1,
  /**
   * The subscriber paused the mandate, or the merchant paused charging for
   * its plan.
   */
  Paused = 2,
  /**
   * The charge would cross the mandate's charge or spend cap, its rolling
   * spend limit (#480), or the subscriber's vault spend limit.
   */
  Capped = 3,
  /**
   * Anything else; `ChargeSkipped.error_code` has the detail.
   */
  Other = 4
}

/**
 * Rolling-window spending limit on one mandate (#480).
 *
 * Independent of the mandate's `max_total` (a lifetime ceiling) and of the
 * vault's per-`(user, token)` limit: this one caps how much a single mandate
 * may settle inside a window of ledgers, so a metered plan with rapid repeat
 * charges cannot drain a vault in a burst. Stored in a side key so the
 * shared `Mandate` layout is unchanged.
 */
export interface SpendLimit {
  /**
   * Most the mandate may settle inside one window. `0` means no limit.
   */
  amount: bigint;
  /**
   * Window length in ledgers. `0` only when `amount` is `0`.
   */
  window_ledgers: number;
}

/**
 * Read-only preview of what `charge` would pay right now.
 *
 * Clients use this instead of recomputing the merchant/fee split, so a quote
 * can never disagree with settlement because of a different rounding rule.
 */
export interface ChargeQuote {
  /**
   * Total the subscriber would be debited: the mandate's frozen price.
   */
  amount: bigint;
  /**
   * True when `charge` would pass its status, cap and timing checks right
   * now. Vault balance is not considered, matching `is_due`.
   */
  chargeable: boolean;
  /**
   * Unix seconds at which the mandate next becomes chargeable.
   */
  due_at: bigint;
  /**
   * Protocol fee, truncated to whole stroops exactly as `charge` does.
   */
  fee: bigint;
  /**
   * The merchant's share after both the protocol fee and the keeper tip.
   */
  merchant_amount: bigint;
  /**
   * Unix seconds at which the retry window closes, computed as `due_at`
   * plus the frozen window. Equals `due_at` when there is no window, so a
   * client can always compare one deadline.
   */
  retry_at: bigint;
  /**
   * Ledger-count retry window frozen into the mandate at sign-up (#343).
   * `None` means a failed charge may be flagged as soon as it is due.
   */
  retry_window_ledgers: number | null;
}

/**
 * Values from a settled charge. `merchant_amount` matches `Charged.amount`:
 * the merchant's share after the protocol fee and keeper tip.
 */
export interface ChargeResult {
  /**
   * Total number of charges completed under this mandate including this one.
   */
  charges_made: number;
  /**
   * Whether the mandate has reached its charge cap and is now completed.
   */
  completed: boolean;
  /**
   * Protocol fee collected on the charge.
   */
  fee: bigint;
  /**
   * Amount transferred to the merchant after fee and keeper tip deductions.
   */
  merchant_amount: bigint;
  /**
   * Timestamp in Unix seconds when the next charge falls due.
   */
  next_charge: bigint;
}

/**
 * Estimated end of a capped mandate, in the units a UI needs without extra
 * math (#287). `timestamp` is Unix seconds (format it as ISO-8601 client
 * side), `ledger` the ledger sequence that time is expected to land in, and
 * `periods_remaining` how many billing periods separate now from that end.
 */
export interface EstimatedEnd {
  /**
   * Ledger sequence expected at `timestamp`, assuming
   * `SECONDS_PER_LEDGER`-second ledgers. Never earlier than the current one.
   */
  ledger: number;
  /**
   * Whole billing periods from now until `timestamp`, rounded up. Zero once
   * the end is in the past.
   */
  periods_remaining: bigint;
  /**
   * Charges still to be made before the cap is reached.
   */
  remaining_charges: number;
  /**
   * Unix seconds of the final scheduled (or, once completed, actual) charge.
   */
  timestamp: bigint;
}

/**
 * Frozen billing terms and current pause state for a mandate.
 */
export interface MandateTerms {
  /**
   * Amount charged for each scheduled billing period.
   */
  amount: bigint;
  /**
   * Maximum amount of a pending one-off charge (0 = none).
   */
  extra_charge_cap: bigint;
  /**
   * Protocol fee in basis points, frozen when the mandate was opened.
   */
  fee_bps: number;
  /**
   * Maximum number of charges (0 = unlimited).
   */
  max_charges: number;
  /**
   * Maximum continuous pause length in seconds (0 = unlimited).
   */
  max_pause_secs: bigint;
  /**
   * Maximum lifetime debit (0 = unlimited).
   */
  max_total: bigint;
  /**
   * Minimum number of billing periods to complete before subscriber
   * cancellation. Mandates opened before this field existed decode to 0.
   */
  minimum_commitment: number;
  /**
   * Unix seconds when the next scheduled charge falls due.
   */
  next_charge: bigint;
  /**
   * Estimated ledger sequence at which `next_charge` arrives, assuming
   * `SECONDS_PER_LEDGER`-second ledgers (#360). This is the ledger at which
   * `charge` would accept the next charge as due. Never earlier than the
   * current ledger.
   */
  next_charge_ledger: number;
  /**
   * Whether a pause currently prevents charging.
   */
  paused: boolean;
  /**
   * Billing period in seconds.
   */
  period: bigint;
  /**
   * Plan terms copied at sign-up.
   */
  plan_snapshot: PlanSnapshot;
}

/**
 * Plan terms captured when a mandate is opened or upgraded. The registry's
 * mutable state (such as charging pause status) remains authoritative.
 */
export interface PlanSnapshot {
  /**
   * Total charge per billing period.
   */
  amount: bigint;
  /**
   * Plan name at the time the subscriber agreed to its terms.
   */
  name: string;
  /**
   * Billing period in seconds.
   */
  period: bigint;
}

/**
 * Lifecycle status of a subscription mandate.
 */
 export type MandateStatus =
  /**
   * Chargeable when due.
   */
  { tag: "Active"; values: void } |
  /**
   * Temporarily not chargeable. Subscriber can resume.
   */
  { tag: "Paused"; values: void } |
  /**
   * Terminated by the subscriber. Irreversible.
   */
  { tag: "Cancelled"; values: void } |
  /**
   * Reached `max_charges` or `max_total`. Irreversible.
   */
  { tag: "Completed"; values: void } |
  /**
   * Due but vault balance insufficient; pending cancellation (#34).
   * A successful `charge` while in this state restores `Active`.
   */
  { tag: "PastDue"; values: void };

/**
 * A single contract upgrade record.
 */
export interface UpgradeRecord {
  /**
   * Ledger sequence number when the upgrade was applied.
   */
  ledger: number;
  /**
   * Semantic version of the new code (from `CARGO_PKG_VERSION`).
   */
  version: string;
  /**
   * Hash of the new wasm code.
   */
  wasm_hash: Uint8Array;
}

/**
 * How a dispute was closed (#483).
 */
 export type DisputeOutcome =
  /**
   * The merchant answered with `resolve_dispute`; the mandate may be
   * charged again.
   */
  { tag: "Resolved"; values: void } |
  /**
   * The resolution timeout passed with no merchant answer. The mandate is
   * cancelled so no further charge can settle, and nothing more can leave
   * the subscriber's vault under it.
   */
  { tag: "TimedOut"; values: void };

/**
 * Summary of a mandate for list views. Contains the fields a wallet needs to
 * display a subscription without fetching the full mandate.
 */
export interface MandateSummary {
  /**
   * Amount charged per period.
   */
  amount: bigint;
  /**
   * Number of charges successfully executed so far.
   */
  charges_made: number;
  /**
   * Unique identifier of the mandate.
   */
  id: bigint;
  /**
   * Maximum number of charges (0 = unlimited).
   */
  max_charges: number;
  /**
   * Merchant receiving payment under this mandate.
   */
  merchant: string;
  /**
   * Unix seconds when the next charge falls due.
   */
  next_charge: bigint;
  /**
   * Estimated ledger sequence at which `next_charge` arrives, assuming
   * `SECONDS_PER_LEDGER`-second ledgers (#360). Never earlier than the
   * current ledger.
   */
  next_charge_ledger: number;
  /**
   * Billing period in seconds.
   */
  period: bigint;
  /**
   * Plan ID this mandate was opened against.
   */
  plan_id: bigint;
  /**
   * Current lifecycle state of the mandate.
   */
  status: MandateStatus;
  /**
   * Token contract address in which payments are denominated.
   */
  token: string;
}

/**
 * Read-only preview of an `upgrade` (#427).
 */
export interface ProrationQuote {
  /**
   * What the subscriber is debited on upgrading now: the price difference
   * for the rest of the current period. 0 for a downgrade.
   */
  debit_now: bigint;
  /**
   * Unix seconds of the next charge, the first at `new_period_amount`.
   */
  effective_at: bigint;
  /**
   * The new plan's price per period, before any active discount.
   */
  new_period_amount: bigint;
}

/**
 * Exact settlement recipients and amounts for a prospective charge.
 */
export interface ChargeSimulation {
  /**
   * Total amount debited from the subscriber.
   */
  amount: bigint;
  /**
   * Whether timing, status, caps and configured pauses permit charging now.
   */
  chargeable: boolean;
  /**
   * Unix seconds at which the charge is due.
   */
  due_at: bigint;
  /**
   * Protocol fee.
   */
  fee: bigint;
  /**
   * Address receiving the protocol fee.
   */
  fee_to: string;
  /**
   * Proposed keeper address and recipient of any tip.
   */
  keeper: string;
  /**
   * Merchant's net share after fees, keeper tip and referral.
   */
  merchant_amount: bigint;
  /**
   * Address receiving the merchant's net share.
   */
  payout: string;
  /**
   * Referral payment (zero when there is no referrer).
   */
  referral: bigint;
  /**
   * Referral recipient, if any.
   */
  referrer: string | null;
  /**
   * Subscriber whose vault balance would be debited.
   */
  subscriber: string;
  /**
   * Keeper tip.
   */
  tip: bigint;
  /**
   * Token used for the charge.
   */
  token: string;
}

/**
 * Outcome of one mandate in a `charge_batch` call (#424).
 */
export interface BatchChargeResult {
  /**
   * Whether the mandate was charged.
   */
  charged: boolean;
  /**
   * The `Error` code that stopped the charge, or 0 if it succeeded.
   */
  error_code: number;
  /**
   * Mandate this outcome is for.
   */
  mandate_id: bigint;
}

/**
 * Emitted when a mandate charge is successfully executed.
 */
export interface ChargedEvent {
  name: "Charged";
  data: {
    /**
     * ID of the charged mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber debited.
     */
    subscriber: string;
    /**
     * Account of the merchant credited.
     */
    merchant: string;
    /**
     * SEP-41 token that `amount`, `fee` and `tip` are denominated in. Without
     * it an indexer must join on the mandate to total revenue per token, and
     * cannot do so from events alone.
     */
    token?: string;
    /**
     * Merchant share after the protocol fee and the keeper tip.
     */
    amount?: bigint;
    /**
     * Protocol fee deducted.
     */
    fee?: bigint;
    /**
     * Paid to `keeper` out of the merchant share. The subscriber's total debit
     * is `amount + fee + tip` exactly as it was before tips existed.
     */
    tip?: bigint;
    /**
     * Account that settled this charge and received the tip.
     */
    keeper?: string;
    /**
     * Total number of charges completed under this mandate.
     */
    charges_made?: number;
    /**
     * Unix timestamp when the next charge falls due.
     */
    next_charge?: bigint;
    /**
     * Referral share paid to `referrer` out of the merchant's share, 0 when
     * the mandate has no referrer.
     */
    referral?: bigint;
    /**
     * Account paid the referral share, if any.
     */
    referrer?: string | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * A merchant refunded part of what it collected for a mandate. The event
 * links the refund to the mandate, so both sides can prove a refund from
 * chain data alone. `refunded_total` is the running total refunded on this
 * mandate, which is what the contract caps at the merchant's receipts.
 */
export interface RefundedEvent {
  name: "Refunded";
  data: {
    /**
     * ID of the refunded mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber who received the refund.
     */
    subscriber: string;
    /**
     * Merchant who issued the refund.
     */
    merchant: string;
    /**
     * Refund amount transferred in this operation.
     */
    amount?: bigint;
    /**
     * Cumulative amount refunded on this mandate so far.
     */
    refunded_total?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber moves a mandate onto a different plan.
 *
 * `charged` is the prorated difference collected for the part of the
 * current period that was still ahead; it is zero for a downgrade, which
 * takes effect at the next charge and never refunds anything. The event
 * carries the old and the new terms so an indexer can show the change
 * without a follow-up contract read.
 */
export interface UpgradedEvent {
  name: "Upgraded";
  data: {
    /**
     * ID of the upgraded mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber who upgraded.
     */
    subscriber: string;
    /**
     * Merchant receiving payment under the mandate.
     */
    merchant: string;
    /**
     * Previous plan ID.
     */
    old_plan_id?: bigint;
    /**
     * New plan ID.
     */
    new_plan_id?: bigint;
    /**
     * The price the mandate paid per period before the upgrade.
     */
    old_amount?: bigint;
    /**
     * The price the mandate pays per period from the upgrade on.
     */
    new_amount?: bigint;
    /**
     * Difference collected now, prorated and rounded down. Zero for a
     * downgrade.
     */
    charged?: bigint;
    /**
     * The new plan's period, in seconds.
     */
    period?: bigint;
    /**
     * When the next charge falls due. The upgrade does not move it.
     */
    next_charge?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber cancels a mandate.
 */
export interface CancelledEvent {
  name: "Cancelled";
  data: {
    /**
     * ID of the cancelled mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber who cancelled.
     */
    subscriber: string;
    /**
     * Total number of charges completed before cancellation.
     */
    charges_made?: number;
    /**
     * Why the subscriber left, as one of the documented `CANCEL_REASON_*`
     * codes. `0` means no reason given, which is what `cancel` and
     * `cancel_page` emit. Carried on the wire so a merchant can compute
     * churn without a contract read per cancellation.
     */
    reason?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin schedules a protocol fee change (#426). A later
 * `FeePending` replaces an earlier one that has not taken effect.
 */
export interface FeePendingEvent {
  name: "FeePending";
  data: {
    /**
     * Admin account that scheduled the change.
     */
    admin: string;
    /**
     * Protocol fee in basis points in force until `effective_at`.
     */
    old_fee_bps?: number;
    /**
     * Protocol fee in basis points from `effective_at` on.
     */
    new_fee_bps?: number;
    /**
     * First ledger sequence at which the new fee applies.
     */
    effective_at?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber opens a new mandate against a plan.
 */
export interface SubscribedEvent {
  name: "Subscribed";
  data: {
    /**
     * Unique identifier of the newly created mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber.
     */
    subscriber: string;
    /**
     * Account of the merchant.
     */
    merchant: string;
    /**
     * ID of the plan subscribed to.
     */
    plan_id?: bigint;
    /**
     * Amount charged per billing period.
     */
    amount?: bigint;
    /**
     * Billing period in seconds.
     */
    period?: bigint;
    /**
     * Unix timestamp when the first charge is due.
     */
    next_charge?: bigint;
    /**
     * 0 means open-ended. Carried in the event so indexers do not have to
     * make a follow-up contract read to learn a mandate's spend cap.
     */
    max_charges?: number;
    /**
     * 0 means open-ended.
     */
    max_total?: bigint;
    /**
     * The fee rate frozen into this mandate, for the same reason.
     */
    fee_bps?: number;
    /**
     * The keeper tip frozen into this mandate, for the same reason.
     */
    keeper_bps?: number;
    /**
     * The referrer frozen into this mandate, if any.
     */
    referrer?: string | null;
    /**
     * The referral rate frozen into this mandate, in basis points of the
     * merchant's share.
     */
    referral_bps?: number;
    /**
     * Minimum number of billing periods frozen into this mandate.
     */
    minimum_commitment?: number;
    /**
     * First ledger sequence at which the mandate may be charged (#508), or
     * `None` when the mandate is active from creation.
     */
    start_ledger?: number | null;
    /**
     * Free trial length in seconds frozen from the plan (#217). `0` means no
     * trial, so `next_charge` equals the start time.
     */
    trial_period_secs?: bigint;
    /**
     * One-time setup fee frozen from the plan (#217), added to the first
     * charge. `0` means none.
     */
    setup_fee?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Merchant notification hook (#296): emitted the first time a due mandate's
 * charge fails, so off-chain dunning can react promptly.
 *
 * A failed `charge` is rolled back together with any event it would emit, so
 * the failure is recorded by `flag_failed_charge`, which proves on chain that
 * the charge would fail right now. The event fires once per run of failures:
 * further flags are no-ops until a successful `charge` clears the run, after
 * which the next failure notifies again.
 *
 * `merchant` is a topic so a merchant's dunning service can subscribe to its
 * own failures with a single topic filter.
 */
export interface ChargeFailedEvent {
  name: "ChargeFailed";
  data: {
    /**
     * ID of the mandate whose charge failed.
     */
    mandate_id: bigint;
    /**
     * Merchant owed the charge; the topic a dunning service filters on.
     */
    merchant: string;
    /**
     * Subscriber whose vault could not cover the charge.
     */
    subscriber: string;
    /**
     * Plan the mandate bills against.
     */
    plan_id?: bigint;
    /**
     * Token the charge is denominated in.
     */
    token?: string;
    /**
     * Amount the charge needed: the mandate's frozen price.
     */
    amount?: bigint;
    /**
     * Unix seconds the charge fell due (`next_charge`).
     */
    due_at?: bigint;
    /**
     * Unix seconds the failure was flagged.
     */
    failed_at?: bigint;
    /**
     * Charges settled so far under this mandate.
     */
    charges_made?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate's one-time additional charge settles successfully.
 */
export interface ExtraChargedEvent {
  name: "ExtraCharged";
  data: {
    /**
     * ID of the charged mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber debited.
     */
    subscriber: string;
    /**
     * Account of the merchant credited.
     */
    merchant: string;
    /**
     * Token used for the one-off charge.
     */
    token?: string;
    /**
     * Total additional amount debited from the subscriber.
     */
    amount?: bigint;
    /**
     * Merchant's net share after fees, keeper tip and referral.
     */
    merchant_amount?: bigint;
    /**
     * Protocol fee deducted.
     */
    fee?: bigint;
    /**
     * Keeper tip paid out of the merchant's share.
     */
    tip?: bigint;
    /**
     * Keeper who settled the one-off charge.
     */
    keeper?: string;
    /**
     * Referral share paid out of the merchant's share.
     */
    referral?: bigint;
    /**
     * Account paid the referral share, if any.
     */
    referrer?: string | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a scheduled protocol fee is written as the current fee (#426),
 * by the first new mandate, `activate_fee` or `set_fee_bps` call at or after
 * `effective_at`. Existing mandates keep the fee they were opened with.
 */
export interface FeeActivatedEvent {
  name: "FeeActivated";
  data: {
    /**
     * Previous protocol fee in basis points.
     */
    old_fee_bps?: number;
    /**
     * New protocol fee in basis points.
     */
    new_fee_bps?: number;
    /**
     * Ledger sequence from which the new fee applies.
     */
    effective_at?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the merchant ends a mandate, for example because it stopped
 * offering the service. The mandate is cancelled exactly as if the
 * subscriber had cancelled it; the event records who did it.
 */
export interface MandateEndedEvent {
  name: "MandateEnded";
  data: {
    /**
     * ID of the ended mandate.
     */
    mandate_id: bigint;
    /**
     * Merchant who ended the mandate.
     */
    merchant: string;
    /**
     * Subscriber whose mandate was ended.
     */
    subscriber?: string;
    /**
     * Total number of charges completed before ending.
     */
    charges_made?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate is paused or resumed.
 */
export interface PauseChangedEvent {
  name: "PauseChanged";
  data: {
    /**
     * ID of the mandate whose pause status changed.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber.
     */
    subscriber: string;
    /**
     * Whether the mandate is now paused (`true`) or resumed (`false`).
     */
    paused?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a referral share is paid out to a referrer on a successful charge (#364).
 */
export interface ReferralPaidEvent {
  name: "ReferralPaid";
  data: {
    /**
     * ID of the charged mandate.
     */
    mandate_id: bigint;
    /**
     * Account receiving the referral reward.
     */
    referrer: string;
    /**
     * SEP-41 token the reward was paid in.
     */
    token?: string;
    /**
     * Amount paid to the referrer out of the merchant share.
     */
    amount?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber changes the seat count on their mandate.
 *
 * The new seat count takes effect from the next charge; no money moves at the
 * time this event is emitted.
 */
export interface SeatsChangedEvent {
  name: "SeatsChanged";
  data: {
    /**
     * ID of the mandate whose seat count changed.
     */
    mandate_id: bigint;
    /**
     * Subscriber who made the change.
     */
    subscriber: string;
    /**
     * Seat count before the change.
     */
    old_seats?: number;
    /**
     * Seat count after the change, effective from the next charge.
     */
    new_seats?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Detailed receipt for a successful charge.
 *
 * Emitted on every successful `charge` and for each mandate settled by
 * `charge_batch`, alongside [`Charged`]. The amounts add up exactly:
 * `gross_amount == protocol_fee + keeper_tip + referral + merchant_net`.
 */
export interface ChargeReceiptEvent {
  name: "ChargeReceipt";
  data: {
    /**
     * ID of the charged mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber debited.
     */
    subscriber: string;
    /**
     * Account of the merchant credited.
     */
    merchant: string;
    /**
     * SEP-41 token the amounts are denominated in.
     */
    token?: string;
    /**
     * Total amount debited from the subscriber, including fee, tip and
     * referral.
     */
    gross_amount?: bigint;
    /**
     * Protocol fee deducted from `gross_amount`.
     */
    protocol_fee?: bigint;
    /**
     * Tip paid to the keeper out of the merchant share.
     */
    keeper_tip?: bigint;
    /**
     * Referral share paid to the referrer out of the merchant share, 0 when
     * the mandate has no referrer.
     */
    referral?: bigint;
    /**
     * Net amount the merchant receives: `gross_amount` minus fee, keeper tip
     * and referral.
     */
    merchant_net?: bigint;
    /**
     * Subscriber's vault balance in `token` after this charge settled.
     */
    vault_balance_remaining?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted by `charge_batch` for each due mandate it could not settle (#229),
 * so a dashboard can tell why revenue did not arrive.
 *
 * A failed `charge` returns an error, which rolls back every event it would
 * emit, so only the batch, which carries on past a failure, can report one. A
 * mandate that is not due, has ended or does not exist is not reported.
 *
 * Topics mirror [`ChargeFailed`], so one filter on `merchant` or
 * `subscriber` catches both.
 */
export interface ChargeSkippedEvent {
  name: "ChargeSkipped";
  data: {
    /**
     * ID of the due mandate that was not charged.
     */
    mandate_id: bigint;
    /**
     * Merchant owed the charge.
     */
    merchant: string;
    /**
     * Subscriber who would have been debited.
     */
    subscriber: string;
    /**
     * Plan the mandate bills against.
     */
    plan_id?: bigint;
    /**
     * Token the charge is denominated in.
     */
    token?: string;
    /**
     * Amount the charge would have debited, with any discount or reported
     * usage applied.
     */
    amount?: bigint;
    /**
     * Unix seconds the charge fell due (`next_charge`).
     */
    due_at?: bigint;
    /**
     * Why the charge was skipped.
     */
    reason?: SkipReason;
    /**
     * The `Error` code `charge_batch` returns for this mandate.
     */
    error_code?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber flags a charge under a mandate as disputed
 * (#483). While the dispute is open the mandate cannot be charged.
 */
export interface DisputeOpenedEvent {
  name: "DisputeOpened";
  data: {
    /**
     * ID of the mandate under dispute.
     */
    mandate_id: bigint;
    /**
     * Subscriber who opened the dispute.
     */
    subscriber: string;
    /**
     * Merchant that has to answer it.
     */
    merchant: string;
    /**
     * Disputed amount, recorded as held pending resolution.
     */
    amount?: bigint;
    /**
     * Unix seconds the dispute was opened.
     */
    opened_at?: bigint;
    /**
     * Last ledger in which the merchant may resolve it.
     */
    resolve_by_ledger?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate transitions into the `PastDue` state (#34).
 */
export interface MarkedPastDueEvent {
  name: "MarkedPastDue";
  data: {
    /**
     * ID of the mandate that is past due.
     */
    mandate_id: bigint;
    /**
     * Merchant owed the missed charge.
     */
    merchant: string;
    /**
     * Subscriber whose vault balance was insufficient.
     */
    subscriber: string;
    /**
     * Unix seconds when the mandate was marked past due.
     */
    past_due_since?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted with `Charged` when a charge settles for less than the full price
 * because the vault could not cover it and the plan allows that (#429).
 */
export interface PartialChargeEvent {
  name: "PartialCharge";
  data: {
    /**
     * ID of the charged mandate.
     */
    mandate_id: bigint;
    /**
     * Account that was billed.
     */
    subscriber: string;
    /**
     * Merchant of the mandate.
     */
    merchant: string;
    /**
     * Token the charge was settled in.
     */
    token?: string;
    /**
     * Full amount that was due for the cycle.
     */
    amount_due?: bigint;
    /**
     * Amount actually debited from the subscriber, fee and tips included.
     */
    amount_billed?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant reports metered usage for a mandate (#35).
 */
export interface UsageReportedEvent {
  name: "UsageReported";
  data: {
    /**
     * ID of the mandate for which usage was reported.
     */
    mandate_id: bigint;
    /**
     * Merchant reporting the usage.
     */
    merchant: string;
    /**
     * Amount of usage reported for the current billing period.
     */
    amount?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted ahead of a recurring charge, at most once per billing cycle, when
 * the mandate's plan has a pre-charge notice window (#437). The subscription
 * contract cannot run on a timer, so a keeper or indexer triggers it with
 * `notify_upcoming_charge` once the window opens; the backend listens for it
 * to warn the subscriber before the debit.
 *
 * Topics mirror [`ChargeFailed`] so one filter on `merchant` or `subscriber`
 * catches both the warning and a later failure.
 */
export interface ChargeUpcomingEvent {
  name: "ChargeUpcoming";
  data: {
    /**
     * ID of the mandate about to be charged.
     */
    mandate_id: bigint;
    /**
     * Merchant that will be paid.
     */
    merchant: string;
    /**
     * Subscriber who will be debited; the topic a notification service
     * filters on.
     */
    subscriber: string;
    /**
     * Plan the mandate bills against.
     */
    plan_id?: bigint;
    /**
     * Token the charge is denominated in.
     */
    token?: string;
    /**
     * Amount `charge` would debit if settled now: the frozen price with any
     * active discount applied, or the usage reported so far for a metered
     * mandate.
     */
    amount?: bigint;
    /**
     * Unix seconds the charge falls due (`next_charge`).
     */
    due_at?: bigint;
    /**
     * The plan's notice window, in ledgers, when the notice was emitted.
     */
    notice_ledgers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber deletes a cancelled or completed mandate,
 * removing its record from storage and permanently tombstoning its ID (#368).
 */
export interface MandateDeletedEvent {
  name: "MandateDeleted";
  data: {
    /**
     * ID of the deleted and tombstoned mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber who deleted the mandate.
     */
    subscriber: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted after every state change to a mandate, carrying a complete snapshot
 * of the mandate so indexers do not have to reconstruct state or risk drift
 * from missed intermediate events.
 */
export interface MandateUpdatedEvent {
  name: "MandateUpdated";
  data: {
    /**
     * Id of the updated mandate.
     */
    mandate_id: bigint;
    /**
     * Complete snapshot of the mandate after update.
     */
    mandate?: Mandate;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a past-due mandate is cancelled after the grace period (#34).
 *
 * Published by `expire_past_due`, and also by `mark_past_due` or
 * `flag_failed_charge` when the frozen grace window has already elapsed
 * (#469). It is followed by `Cancelled`.
 */
export interface PastDueExpiredEvent {
  name: "PastDueExpired";
  data: {
    /**
     * ID of the cancelled mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber whose mandate was cancelled.
     */
    subscriber: string;
    /**
     * Unix seconds when the mandate was first marked past due.
     */
    past_due_since?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin stops new mandates from being created (#425).
 * Existing mandates are unaffected.
 */
export interface ProtocolPausedEvent {
  name: "ProtocolPaused";
  data: {
    /**
     * Admin account that paused mandate creation.
     */
    admin: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a dispute is closed, by the merchant or by its timeout (#483).
 */
export interface DisputeResolvedEvent {
  name: "DisputeResolved";
  data: {
    /**
     * ID of the mandate whose dispute closed.
     */
    mandate_id: bigint;
    /**
     * Subscriber of the mandate.
     */
    subscriber: string;
    /**
     * How the dispute closed.
     */
    outcome?: DisputeOutcome;
    /**
     * Amount the merchant refunded. `0` when it refunded nothing or the
     * dispute timed out; a timeout cannot move the merchant's funds.
     */
    refunded?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Structured notification (#486): emitted when a settled charge leaves its
 * mandate with no further charge possible, so the mandate expires.
 *
 * A capped mandate reaches this on the charge that meets its `max_charges` or
 * its `max_total`; [`MandateCompleted`] records the same settlement, and both
 * ride in the same transaction. An off-chain system that renews subscribers or
 * keeps a dunning list can act on this one event instead of recomputing every
 * mandate's remaining schedule. Open-ended mandates never emit it.
 */
export interface MandateExpiringEvent {
  name: "MandateExpiring";
  data: {
    /**
     * ID of the mandate that expires.
     */
    mandate_id: bigint;
    /**
     * Subscriber who will not be charged again under this mandate.
     */
    subscriber: string;
    /**
     * Merchant that stops receiving charges under this mandate.
     */
    merchant: string;
    /**
     * Plan the mandate billed against.
     */
    plan_id?: bigint;
    /**
     * Token the mandate billed in.
     */
    token?: string;
    /**
     * Charges settled under the mandate, including this final one.
     */
    charges_made?: number;
    /**
     * Unix seconds of the final settled charge.
     */
    last_charge?: bigint;
    /**
     * `true` when the mandate ended at its charge cap, `false` when it ended
     * at its spend cap.
     */
    max_charges_reached?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber upgrades a mandate onto another plan via
 * `upgrade_mandate` (or `upgrade`).
 *
 * `credit` is the prorated credit collected for the unused part of the
 * current billing period and applied to the new plan. It is zero for a
 * downgrade or when the prorated share truncates to zero. `credit_amount`
 * carries the same value for consumers that name the field in full.
 */
export interface MandateUpgradedEvent {
  name: "MandateUpgraded";
  data: {
    /**
     * ID of the upgraded mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber who upgraded.
     */
    subscriber: string;
    /**
     * Merchant receiving payment under the mandate.
     */
    merchant: string;
    /**
     * Previous plan ID.
     */
    old_plan_id?: bigint;
    /**
     * New plan ID.
     */
    new_plan_id?: bigint;
    /**
     * The price the mandate paid per period before the upgrade.
     */
    old_amount?: bigint;
    /**
     * The price the mandate pays per period from the upgrade on.
     */
    new_amount?: bigint;
    /**
     * Prorated credit collected now and applied to the new plan.
     */
    credit?: bigint;
    /**
     * Same value as `credit`, named in full.
     */
    credit_amount?: bigint;
    /**
     * The new plan's period, in seconds.
     */
    period?: bigint;
    /**
     * When the next charge falls due. The upgrade does not move it.
     */
    next_charge?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin sets, replaces or removes the operator (#424).
 */
export interface OperatorChangedEvent {
  name: "OperatorChanged";
  data: {
    /**
     * Admin account that made the change.
     */
    admin: string;
    /**
     * New operator, or `None` when the role was removed.
     */
    operator?: string | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin replaces this contract's wasm. Persistent state is
 * untouched by an upgrade; the new code reads the keys the old code wrote.
 * Named `ContractUpgraded` because `Upgraded` is already taken by the
 * mandate-plan upgrade event above.
 */
export interface ContractUpgradedEvent {
  name: "ContractUpgraded";
  data: {
    admin: string;
    new_wasm_hash?: Uint8Array;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant attaches a discount to a mandate (#37).
 */
export interface DiscountAttachedEvent {
  name: "DiscountAttached";
  data: {
    /**
     * ID of the mandate receiving the discount.
     */
    mandate_id: bigint;
    /**
     * Merchant who attached the discount.
     */
    merchant: string;
    /**
     * Discount in basis points of the mandate's amount (e.g. 1000 = 10% off).
     */
    discount_bps?: number;
    /**
     * Number of charges for which the discount applies.
     */
    discount_charges?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted once, on the first settled charge of a mandate created with a
 * future activation ledger (#508). Mandates created without one are active
 * from creation and never emit this event.
 */
export interface MandateActivatedEvent {
  name: "MandateActivated";
  data: {
    /**
     * ID of the activated mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber.
     */
    subscriber: string;
    /**
     * Ledger sequence at which the mandate was scheduled to activate.
     */
    start_ledger?: number;
    /**
     * Ledger sequence in which the activating charge settled.
     */
    ledger?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted for each mandate cancelled without its subscriber asking, because
 * its plan is gone (#428).
 */
export interface MandateCancelledEvent {
  name: "MandateCancelled";
  data: {
    /**
     * ID of the cancelled mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber of the mandate.
     */
    subscriber: string;
    /**
     * Plan the mandate was on.
     */
    plan_id: bigint;
    /**
     * Why it was cancelled. Always `plan_deleted` today.
     */
    reason?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate reaches its maximum allowed charges and completes.
 */
export interface MandateCompletedEvent {
  name: "MandateCompleted";
  data: {
    /**
     * ID of the completed mandate.
     */
    mandate_id: bigint;
    /**
     * Account of the subscriber.
     */
    subscriber: string;
    /**
     * Total number of charges executed.
     */
    charges_made?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin allows new mandates again (#425).
 */
export interface ProtocolUnpausedEvent {
  name: "ProtocolUnpaused";
  data: {
    /**
     * Admin account that resumed mandate creation.
     */
    admin: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber changes the charge cap of their own open
 * mandate. The mandate keeps its id and history; only the limit moves.
 */
export interface MaxChargesChangedEvent {
  name: "MaxChargesChanged";
  data: {
    mandate_id: bigint;
    subscriber: string;
    /**
     * New cap. 0 means the mandate is now open-ended.
     */
    max_charges?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber sets, changes or clears the rolling spending
 * limit of a mandate (#480).
 */
export interface SpendLimitChangedEvent {
  name: "SpendLimitChanged";
  data: {
    /**
     * ID of the mandate whose limit changed.
     */
    mandate_id: bigint;
    /**
     * Subscriber who set the limit.
     */
    subscriber: string;
    /**
     * New ceiling per window, or `0` when the limit was cleared.
     */
    amount?: bigint;
    /**
     * New window length in ledgers, or `0` when the limit was cleared.
     */
    window_ledgers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a settled charge brings a mandate's rolling-window spend to
 * its ceiling (#480).
 *
 * A charge that would go past the ceiling is rejected with
 * `SpendLimitExceeded`, and the rejection rolls back the `SpendLimitReached`
 * it would have published, so this event marks the charge that landed exactly
 * on the limit. The next charge is refused until the window rolls over.
 */
export interface SpendLimitReachedEvent {
  name: "SpendLimitReached";
  data: {
    /**
     * ID of the mandate that reached its window ceiling.
     */
    mandate_id: bigint;
    /**
     * Subscriber of the mandate.
     */
    subscriber: string;
    /**
     * The window ceiling.
     */
    amount?: bigint;
    /**
     * Total settled inside the window, equal to `amount`.
     */
    spent?: bigint;
    /**
     * Ledger sequence at which the current window opened.
     */
    window_start_ledger?: number;
    /**
     * Window length in ledgers.
     */
    window_ledgers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate enters its grace period after a failed charge (#469).
 *
 * The grace period starts when `mark_past_due` moves a due, unpaid mandate to
 * `PastDue` and the mandate has a non-zero frozen grace window. A successful
 * `charge` before `expires_at` restores `Active`; otherwise the mandate is
 * cancelled once the window closes.
 */
export interface GracePeriodStartedEvent {
  name: "GracePeriodStarted";
  data: {
    /**
     * ID of the mandate in its grace period.
     */
    mandate_id: bigint;
    /**
     * Merchant owed the missed charge.
     */
    merchant: string;
    /**
     * Subscriber who can still top up and settle the charge.
     */
    subscriber: string;
    /**
     * Unix seconds when the mandate was marked past due.
     */
    past_due_since?: bigint;
    /**
     * Frozen grace window in seconds. Zero never emits this event.
     */
    grace_period_secs?: bigint;
    /**
     * Unix seconds when the grace period ends and cancellation is allowed.
     */
    expires_at?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a mandate's ownership moves from one subscriber to another via
 * `propose_mandate_owner` / `accept_mandate_owner`, or in one call via
 * `transfer_mandate` (#471). Future charges are debited from the new
 * subscriber's vault; the mandate's history, its frozen terms and the merchant
 * index are unchanged. An unused one-off charge authorization does not carry
 * over. Preceded by a `MandateUpdated` with the full mandate.
 */
export interface MandateTransferredEvent {
  name: "MandateTransferred";
  data: {
    /**
     * ID of the transferred mandate.
     */
    mandate_id: bigint;
    /**
     * Subscriber the mandate moved away from.
     */
    old_subscriber: string;
    /**
     * Subscriber the mandate moved to.
     */
    new_subscriber?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin pauses or resumes the protocol (#285). Only emitted
 * when the switch actually changes, so an indexer can treat every event as a
 * transition.
 */
export interface ProtocolPauseChangedEvent {
  name: "ProtocolPauseChanged";
  data: {
    /**
     * Admin account that flipped the switch.
     */
    admin: string;
    /**
     * `true` when the protocol is now paused, `false` when it resumed.
     */
    paused?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin changes the dispute resolution timeout (#483).
 */
export interface DisputeTimeoutChangedEvent {
  name: "DisputeTimeoutChanged";
  data: {
    /**
     * Admin that made the change.
     */
    admin: string;
    /**
     * New timeout in ledgers.
     */
    ledger_count?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber sets, changes or revokes the one-off charge cap.
 */
export interface ExtraChargeCapChangedEvent {
  name: "ExtraChargeCapChanged";
  data: {
    /**
     * ID of the mandate whose one-off authorization changed.
     */
    mandate_id: bigint;
    /**
     * Subscriber who authorized the one-off charge.
     */
    subscriber: string;
    /**
     * Maximum amount authorized, or 0 when revoked.
     */
    cap?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the operator changes the `charge_batch` limit (#424).
 */
export interface ChargeBatchLimitChangedEvent {
  name: "ChargeBatchLimitChanged";
  data: {
    /**
     * Operator that changed the limit.
     */
    operator: string;
    /**
     * Most mandates one `charge_batch` may now take.
     */
    limit?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a plan's committed revenue per period changes. This allows
 * dashboards to track MRR/ARR on-chain without scanning all mandates.
 */
export interface CommittedRevenueChangedEvent {
  name: "CommittedRevenueChanged";
  data: {
    /**
     * ID of the plan whose committed revenue changed.
     */
    plan_id: bigint;
    /**
     * Merchant owning the plan.
     */
    merchant: string;
    /**
     * Token the plan is denominated in.
     */
    token?: string;
    /**
     * New committed amount per period.
     */
    new_committed?: bigint;
    /**
     * Billing period in seconds.
     */
    period?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * A Payflow operation whose ledger-storage rent can be estimated (#487).
 *
 * Each variant names the entries a successful call creates and then keeps
 * alive for [`PERSIST_BUMP`] ledgers (90 days). See [`estimate_storage_cost`].
 */
 export type StorageOperation =
  /**
   * Publishing a plan through `plan-registry`: the `Plan` entry and the
   * merchant and token index entries written with it.
   */
  { tag: "Plan"; values: void } |
  /**
   * Opening a vault balance for one token: the `Balance` entry and the
   * per-token cap and limit entries beside it.
   */
  { tag: "Vault"; values: void } |
  /**
   * Opening a mandate through `subscription`: the `Mandate` entry, its
   * subscriber, merchant and plan index slots, the seat counter and the
   * merchant-slot position entry.
   */
  { tag: "Mandate"; values: void };

/**
 * Read-only deployment identity and wiring information.
 */
export interface ContractHealth {
  /**
   * Linked plan registry contract, if this contract knows one.
   */
  registry: string | null;
  /**
   * Linked subscription contract, if this contract knows one.
   */
  subscription: string | null;
  /**
   * Linked token contract, if the deployment has a single global token.
   */
  token: string | null;
  /**
   * Linked vault contract, if this contract knows one.
   */
  vault: string | null;
  /**
   * Contract semantic version.
   */
  version: string;
}
    export type ContractEvent = ChargedEvent | RefundedEvent | UpgradedEvent | CancelledEvent | FeePendingEvent | SubscribedEvent | ChargeFailedEvent | ExtraChargedEvent | FeeActivatedEvent | MandateEndedEvent | PauseChangedEvent | ReferralPaidEvent | SeatsChangedEvent | ChargeReceiptEvent | ChargeSkippedEvent | DisputeOpenedEvent | MarkedPastDueEvent | PartialChargeEvent | UsageReportedEvent | ChargeUpcomingEvent | MandateDeletedEvent | MandateUpdatedEvent | PastDueExpiredEvent | ProtocolPausedEvent | DisputeResolvedEvent | MandateExpiringEvent | MandateUpgradedEvent | OperatorChangedEvent | ContractUpgradedEvent | DiscountAttachedEvent | MandateActivatedEvent | MandateCancelledEvent | MandateCompletedEvent | ProtocolUnpausedEvent | MaxChargesChangedEvent | SpendLimitChangedEvent | SpendLimitReachedEvent | GracePeriodStartedEvent | MandateTransferredEvent | ProtocolPauseChangedEvent | DisputeTimeoutChangedEvent | ExtraChargeCapChangedEvent | ChargeBatchLimitChangedEvent | CommittedRevenueChangedEvent;
    