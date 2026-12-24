import {Error, ChargeResult, ContractHealth, Mandate, PendingFee, BatchChargeResult, ChargeQuote, MandateTerms, ProrationQuote, ChargeSimulation, UpgradeRecord, EstimatedEnd, MandateSummary, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * Address of the contract administrator.
   */
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Address of the configured vault contract.
   */
  vault(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Terminate a mandate permanently. Only the subscriber may do this, and
   * it is allowed once the mandate's minimum commitment has been met.
   *
   * This is [`Subscription::cancel_with_reason`] with
   * [`CANCEL_REASON_NONE`]: the mandate is cancelled exactly as before and
   * the [`Cancelled`] event reports reason `0`.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Cancelled`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not the subscriber,
   * [`Error::MandateNotActive`] if the mandate is already cancelled or completed,
   * or [`Error::MinimumCommitmentNotMet`] if its committed periods have not elapsed.
   */
  cancel(args: { subscriber: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Execute a due charge.
   *
   * Open to any caller: the mandate itself is the authorization, so the
   * merchant, a keeper bot, or the subscriber may all settle it. `keeper`
   * must authorize this call, because the plan's tip is paid to it; that is
   * the only signature required, and it grants no power over the mandate.
   * Competing keepers are what keeps billing alive without trusting one
   * operator to stay online.
   *
   * The tip is paid out of the merchant's share (see the plan's
   * `keeper_bps`), so the subscriber is debited exactly `mandate.amount`
   * whether or not a tip is paid, and the protocol fee is unaffected.
   *
   * `next_charge` advances to `now + period` rather than
   * `next_charge + period`. A keeper outage therefore delays billing instead
   * of accumulating a backlog that could drain a vault in one burst. The
   * tradeoff is slow forward drift, which favours the subscriber.
   *
   * See [ADR 0005](../../docs/adr/0005-permissionless-charge.md) for a
   * detailed explanation of why permissionless charging is safe and
   * keeper operational guidance.
   *
   * # Auth
   * Requi
   */
  charge(args: { keeper: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<ChargeResult, Error>>>;
  /**
   * Read-only deployment identity and linked contract addresses.
   */
  health(options?: MethodOptions): Promise<AssembledTransaction<Result<ContractHealth, Error>>>;
  /**
   * True when `charge` would succeed on timing and status grounds. Does not
   * check vault balance; a funded-ness check is the caller's job.
   */
  is_due(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * Refund part of what this mandate paid the merchant.
   *
   * The merchant returns money from its own wallet, straight to the
   * subscriber's wallet, and the contract records the refund on the
   * mandate and emits `Refunded`, so the dispute trail lives on chain
   * instead of in ad-hoc transfers nobody can attribute. It deliberately
   * does not touch the vault: crediting internal balances without moving
   * tokens would break the vault's invariant that internal balances sum to
   * its holdings.
   *
   * Total refunds are capped at what the merchant actually collected for
   * this mandate (price minus the frozen fee and tip, per settled charge),
   * so a merchant can never "refund" more than it ever received. The cap
   * holds regardless of mandate status, which is why a cancelled mandate
   * remains refundable.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Refunded`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotMerchant`] if the caller is not the merchant,
   * [`Error::InvalidAmou
   */
  refund(args: { merchant: string | Address; mandate_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Protocol fee in basis points a mandate opened now would get. Includes
   * a scheduled change from its `effective_at` ledger on (#426).
   */
  fee_bps(options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Move a mandate onto a different plan.
   *
   * Moving to a more expensive plan collects the price difference for the
   * part of the current period that is still ahead, prorated and rounded
   * in the subscriber's favour. Moving to a cheaper plan takes effect at
   * the next charge and never refunds anything: the subscriber has
   * already paid for the period they are in.
   *
   * The rules that keep this safe:
   *
   * - Only the subscriber may call it, and only for their own mandate.
   * - The new plan must be active, denominated in the same token (a
   * mandate's token is frozen when it is opened) and belong to the same
   * merchant (the mandate's merchant decides who is paid and who may
   * refund).
   * - The amount charged now is the price difference multiplied by the
   * fraction of the current period that is left, truncated towards zero.
   * The subscriber therefore never pays more than the exact difference,
   * and never less than zero.
   * - The billing date does not move: the next charge still falls due at
   * `next_charge`, and carries the new plan's price from then on.
   *
   * See [
   */
  upgrade(args: { subscriber: string | Address; mandate_id: bigint; new_plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * This contract's name and version, as `name\@semver`, for example
   * `payflow-subscription\@1.0.0`. Both parts come from Cargo at compile
   * time (#423). [`ContractHealth::version`] stays the bare semver.
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * The address holding the operator role, if any (#424).
   */
  operator(options?: MethodOptions): Promise<AssembledTransaction<string | null>>;
  /**
   * Change the seat count on an active mandate.
   *
   * Seat-based plans price by the number of users on a team. This function
   * lets the subscriber grow or shrink the seat count; the new count takes
   * effect from the next charge so no proration is needed. Only the
   * subscriber may call it, the mandate must be active (not cancelled or
   * completed), and `seats` must be at least 1.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`SeatsChanged`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not the subscriber,
   * [`Error::MandateNotActive`] if the mandate is cancelled or completed, or
   * [`Error::InvalidSeats`] if `seats` is zero.
   */
  set_seats(args: { subscriber: string | Address; mandate_id: bigint; seats: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Open a mandate against a published plan.
   *
   * The plan's terms and the subscriber's selected token are copied into
   * the mandate here and never re-read, so a merchant cannot change the
   * price or settlement token of a subscription after the fact.
   * The first charge is due immediately: this is `subscribe_at(..., now)`.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Subscribed`].
   *
   * # Errors
   * Returns [`Error::InvalidMaxTotal`] if `max_total < 0`,
   * [`Error::MinimumCommitmentNotMet`] if `max_charges` or `max_total`
   * would let this mandate end before its plan's commitment,
   * Returns [`Error::TokenNotAccepted`] if `token` is not accepted by the
   * plan, [`Error::InvalidMaxTotal`] if `max_total < 0`,
   * [`Error::PlanInactive`] if the target plan is inactive, or
   * [`Error::NotInitialized`] if configuration keys are missing.
   */
  subscribe(args: { subscriber: string | Address; plan_id: bigint; token: string | Address; max_charges: number; max_total: bigint; referrer: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Pause or resume billing without losing the mandate's history.
   *
   * An open-ended pause: a mandate paused this way stays paused until it is
   * resumed here. `pause_until` is the alternative for a pause that should
   * lift by itself.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`PauseChanged`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not the subscriber, or
   * [`Error::MandateNotActive`] if the mandate cannot be transitioned (e.g. cancelled/completed).
   */
  set_paused(args: { subscriber: string | Address; mandate_id: bigint; paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Permanently cancel every cancellable mandate in one page of the
   * subscriber's index. The scan is capped at `MAX_PAGE`; reading index
   * slots directly avoids touching the separate count entry, keeping a
   * full page within the 100-entry transaction limit.
   *
   * Mandates already cancelled or completed are skipped, so calling it
   * twice is harmless. Open mandates whose minimum commitment has not
   * been met are also skipped. Returns how many this call cancelled. Each
   * [`Cancelled`] event reports reason [`CANCEL_REASON_NONE`]: a
   * subscriber who clears out everything is not explaining one by one.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits one [`Cancelled`] per mandate it cancels.
   */
  cancel_page(args: { subscriber: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * End a mandate from the merchant's side, for example when the service is
   * discontinued. Deactivating a plan only stops new subscriptions; this is
   * how a merchant stops billing the ones already open. Like `cancel`, it
   * is permanent, and it can only ever reduce what the subscriber pays.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`MandateEnded`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotMerchant`] if the caller is not the merchant, or
   * [`Error::MandateNotActive`] if the mandate is already cancelled or completed.
   */
  end_mandate(args: { merchant: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Look up a mandate by its unique ID.
   */
  get_mandate(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Mandate, Error>>>;
  /**
   * Pause billing until a given date, without needing a transaction from
   * the subscriber afterwards.
   *
   * The mandate is paused like `set_paused` does, but it carries a
   * schedule: once the ledger clock reaches `until`, `charge` and `is_due`
   * treat it as Active again on their own. The resume is therefore free —
   * no keeper window is missed because the subscriber forgot to resume,
   * which is what loses merchants their returning customers.
   *
   * `next_charge` is pushed to at least `until`, so billing continues from
   * the end of the pause rather than from a date that has already passed.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`PauseChanged`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not the subscriber,
   * [`Error::MandateNotActive`] if the mandate is cancelled or completed, or
   * [`Error::InvalidUntil`] if `until` is earlier than or equal to current timestamp.
   */
  pause_until(args: { subscriber: string | Address; mandate_id: bigint; until: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The scheduled fee change that has not been activated, if any (#426).
   */
  pending_fee(options?: MethodOptions): Promise<AssembledTransaction<PendingFee | null>>;
  /**
   * Schedule a protocol fee change (#426).
   *
   * `new_bps` applies from ledger sequence `effective_at`, which must be
   * at least `min_fee_delay` ledgers away. Until then new mandates still
   * get the old fee. Every open mandate keeps the fee it was created
   * with, so a change never reprices an existing subscriber. Scheduling
   * again replaces a change that has not taken effect.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`FeePending`], preceded by [`FeeActivated`] if an earlier
   * change had taken effect but was not yet activated.
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role,
   * [`Error::FeeTooHigh`] if `new_bps > MAX_FEE_BPS`, or
   * [`Error::FeeDelayTooShort`] if `effective_at` is too soon.
   */
  set_fee_bps(args: { admin: string | Address; new_bps: number; effective_at: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Accept a pending admin handover (#238). Step two of the handshake:
   * only the address the current admin proposed may accept, and the
   * role moves only when it does. The pending proposal is consumed, so
   * a second accept by the same address fails.
   *
   * # Auth
   * Requires authorization from `new_admin`.
   *
   * # Errors
   * Returns [`Error::PendingAdminNotFound`] if no handover is pending,
   * or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
   * successor.
   */
  accept_admin(args: { new_admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Write a scheduled fee that has reached its ledger as the current fee
   * and return it (#426).
   *
   * Optional: the fee applies from `effective_at` either way, and the
   * next new mandate activates it too. Calling this publishes
   * [`FeeActivated`] without waiting for one.
   *
   * # Auth
   * None. Anyone may call it; the admin already chose the outcome.
   *
   * # Events
   * Emits [`FeeActivated`].
   *
   * # Errors
   * Returns [`Error::NoPendingFee`] if nothing is scheduled, or
   * [`Error::FeeNotEffective`] before `effective_at`.
   */
  activate_fee(options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Charge several mandates in one transaction (#424).
   *
   * Each mandate is settled exactly as by `charge`, with `operator` as
   * the keeper that receives any tip. One that cannot be charged is
   * skipped with its error code in the result, and the rest still
   * settle. Results are in the order of `mandate_ids`.
   *
   * # Role
   * **operator** (#424).
   *
   * # Auth
   * Requires authorization from `operator`.
   *
   * # Events
   * As `charge`, for each mandate charged, and [`ChargeSkipped`] for
   * each due mandate that could not be (#229).
   *
   * # Errors
   * Returns [`Error::NotOperator`] if `operator` does not hold the role,
   * [`Error::ProtocolPaused`] while `set_protocol_paused` is on, or
   * [`Error::InvalidBatchSize`] if `mandate_ids` is empty or longer than
   * `charge_batch_limit`.
   */
  charge_batch(args: { operator: string | Address; mandate_ids: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<BatchChargeResult>, Error>>>;
  /**
   * Settle the subscriber's single pre-authorized additional charge.
   *
   * The amount must be positive and no greater than the subscriber's
   * current cap. Settlement is permissionless once authorized, like a
   * recurring charge. It may happen before the next recurring due date;
   * the authorization is consumed only if the vault debit succeeds.
   * The extra charge counts toward the mandate's charge and spend caps,
   * but leaves its recurring schedule unchanged.
   *
   * # Auth
   * Requires authorization from `keeper`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`ExtraCharged`]. If this charge reaches
   * a mandate cap, also emits [`MandateCompleted`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::MandateNotActive`] if it is not chargeable,
   * [`Error::ExtraChargeNotAuthorized`] if no authorization is pending,
   * [`Error::ExtraChargeExceedsCap`] if the amount exceeds its cap,
   * [`Error::MaxChargesReached`] if a mandate cap would be exceeded,
   * [`Error::ExtraChargeAlreadyUsed`] if the authorization was consumed,
   * [`Error::Inva
   */
  charge_extra(args: { keeper: string | Address; mandate_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<ChargeResult, Error>>>;
  /**
   * Ids of due mandates opened against `merchant`'s plans, in index
   * order. A keeper settling one merchant otherwise has to read every
   * mandate the merchant has ever had and test each one itself.
   *
   * Reads at most one page of index slots and their mandate entries,
   * plus at most two words of the merchant's closed-position bitmask:
   * a cancelled mandate opened after #444 is skipped without reading
   * its slot or its record. It cannot afford a plan-registry read per
   * candidate, so it reports the mandates whose own schedule is due;
   * `is_due` and `charge` add the plan-pause check and are the final
   * authority before settlement (#315).
   */
  due_mandates(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Read-only preview of what `charge` would pay right now.
   *
   * `amount` is the subscriber's total debit, `fee` the protocol share
   * and `merchant_amount` the merchant's net share after both the fee
   * and the keeper tip. `due_at` is the mandate's next charge
   * timestamp, and `chargeable` mirrors `is_due`: active status, cap
   * not reached, and the ledger time has reached `due_at`. Like
   * `is_due`, it does not check the vault balance. Quoting reads
   * storage but never writes it.
   *
   * The split comes from the same private helper `charge` uses, so a
   * client can display the exact integers settlement will move rather
   * than reimplementing the rounding.
   *
   * `retry_window_ledgers` and `retry_at` expose the plan's retry window
   * frozen into this mandate (#343). While `now < retry_at`, a failed
   * charge cannot be marked failed and may still be retried.
   */
  quote_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<ChargeQuote, Error>>>;
  /**
   * Enable metered billing for a mandate by setting its per-period ceiling
   * and report actual usage for the current billing period (#35).
   *
   * Only the mandate's merchant may call this. `amount` must be at most
   * `mandate.max_amount` when metering is enabled, or at most
   * `mandate.amount` when it is not (which effectively enables metering).
   * Only one report is accepted per period; a second call before the next
   * charge fails with [`Error::UsageAlreadyReported`].
   */
  report_usage(args: { merchant: string | Address; mandate_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Give `operator` the operator role, replacing any current one (#424).
   *
   * The operator can call `charge_batch` and `set_charge_batch_limit`,
   * and nothing reserved for the admin.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`OperatorChanged`].
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role.
   */
  set_operator(args: { admin: string | Address; operator: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Open a mandate whose first charge falls due at `start` rather than
   * now, so a subscriber can set up billing ahead of time.
   *
   * `start` must be the current ledger timestamp or later, and no more
   * than `MAX_START_OFFSET` (one year) after it: a mandate may be
   * scheduled in advance, but neither backdated nor locked away in the
   * distant future. Everything else is identical to `subscribe` — the
   * plan's terms are copied into the mandate and never re-read — and
   * `Subscribed` carries `start` as `next_charge`, so indexers learn when
   * billing begins from the event alone.
   *
   * `start_ledger` optionally schedules mandate activation at a ledger
   * sequence (#508): before that ledger, `charge`, `charge_batch` and
   * `charge_extra` fail with [`Error::NotYetActive`] even when the
   * mandate is otherwise due. `None` leaves the mandate active from
   * creation. The mandate emits [`MandateActivated`] on its first
   * settled charge when a `start_ledger` was set.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Subscribed`].
   *
   * # Errors
   * Returns [`Error::InvalidStart`] if `start` is before the current
   * ledger timestamp or more than `MAX_START_OFFSET` after it, or if
   * `start_ledger` is before the current ledger sequence,
   * [`Error::InvalidMaxTotal`] if `max_total < 0`,
   * [`Error::MinimumCommitmentNotMet`] if `max_charges` or `max_total`
   * would let this mandate end before its plan's commitment, [`Error::PlanInactive`]
   * [`Error::TokenNotAccepted`] i
   */
  subscribe_at(args: { subscriber: string | Address; plan_id: bigint; token: string | Address; max_charges: number; max_total: bigint; start: bigint; start_ledger: number | null; referrer: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Replace this contract's wasm with code at `new_wasm_hash`. Only the
   * admin may upgrade; persistent state is untouched. (From #158.)
   *
   * Records the upgrade in the contract's upgrade history, which can be
   * queried via `upgrade_history` for transparency.
   *
   * # Role
   * **admin** (#424).
   */
  upgrade_wasm(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Estimate when the mandate's final capped charge is scheduled.
   *
   * The estimate follows the current schedule, including any drift from
   * late charges. Returns `None` for an open-ended mandate and its actual
   * final charge time once the cap has been reached.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist, or
   * [`Error::ScheduleOverflow`] if the remaining schedule overflows `u64`.
   */
  estimated_end(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint | null, Error>>>;
  /**
   * Read the mandate's price, billing period, fees, caps, pause state
   * and next scheduled charge in one call.
   *
   * `paused` is true only while a mandate-level pause currently blocks
   * charging; an expired scheduled pause is reported as resumed. It does
   * not include plan-level or protocol-wide pauses.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist.
   */
  mandate_terms(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<MandateTerms, Error>>>;
  /**
   * Mark a due mandate as past due when the subscriber's vault balance is
   * too low to settle it (#34).
   *
   * Any caller may invoke this. The mandate must be due (`now >= next_charge`)
   * and the vault must be unable to cover the charge (balance < amount).
   * On success the mandate transitions to `PastDue` and the timestamp is
   * recorded. A subsequent successful `charge` restores `Active`.
   */
  mark_past_due(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Fewest ledgers between scheduling a fee change and it taking effect
   * (#426).
   */
  min_fee_delay(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Pending metered usage for `mandate_id` for the current billing
   * period, as reported by the merchant (#35). Returns 0 when no usage
   * has been reported yet.
   */
  pending_usage(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Ids of the mandates opened against plan `plan_id`, oldest first,
   * starting at position `start`. Returns at most `min(limit, MAX_PAGE)`.
   */
  plan_mandates(args: { plan_id: bigint; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Address of the configured plan registry contract.
   */
  plan_registry(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Propose handing the admin role to `new_admin` (#238).
   *
   * This is step one of a two-step handover. The current admin keeps
   * the role until `new_admin` accepts with `accept_admin`; proposing
   * alone changes no authority, so a mistyped or hostile proposal can
   * be replaced before anyone accepts it. A later proposal to another
   * address overwrites the pending one.
   *
   * # Auth
   * Requires authorization from the current admin.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured.
   *
   * # Role
   * **admin** (#424).
   */
  propose_admin(args: { new_admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Read-only preview of what `upgrade` to `new_plan_id` would charge
   * right now (#427).
   *
   * Runs the same checks and the same proration as `upgrade`, so an
   * upgrade that would be refused is refused here with the same error.
   * Like `quote_charge`, it does not check the vault balance.
   * `debit_now` shrinks as the period runs out, so quote again shortly
   * before upgrading.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns the same errors as [`upgrade`](Self::upgrade), except
   * [`Error::NotSubscriber`] and [`Error::VaultCallFailed`].
   */
  quote_upgrade(args: { mandate_id: bigint; new_plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<ProrationQuote, Error>>>;
  /**
   * Permanently delete a cancelled or completed mandate and record its ID
   * in the tombstone set so it can never be recycled (#368).
   *
   * Removes the mandate record and its auxiliary per-mandate keys from
   * storage while marking `mandate_id` as tombstoned in persistent
   * storage. Only terminal mandates (`Cancelled` or `Completed`) may be
   * deleted; open mandates must be cancelled or completed first.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateDeleted`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not the subscriber, or
   * [`Error::MandateStillActive`] if the mandate is still active or paused.
   */
  delete_mandate(args: { subscriber: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Stop new mandates from being created (#425).
   *
   * While on, `subscribe`, `subscribe_with_id`, `subscribe_at` and
   * `subscribe_with_deposit` fail with [`Error::ProtocolPaused`].
   * Existing mandates are unaffected: they can still be charged,
   * upgraded and cancelled. To halt charges as well, use
   * `set_protocol_paused`; the two switches are independent.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`ProtocolPaused`], unless already paused.
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role.
   */
  pause_protocol(args: { admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Attach a discount to an open mandate (#37).
   *
   * The discount lowers the charge amount for the next `discount_charges`
   * billing periods. `discount_bps` is capped at `9_999` so the subscriber
   * always pays at least one stroop; a larger value is rejected with
   * [`Error::InvalidDiscount`]. Discounts never increase the price: if
   * a future `discount_bps` would exceed the mandate's current discount,
   * the call succeeds and the lower discount takes effect. Setting both
   * fields to 0 clears any active discount immediately.
   *
   * # Auth
   * Requires authorization from the mandate's merchant.
   */
  attach_discount(args: { merchant: string | Address; mandate_id: bigint; discount_bps: number; discount_charges: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Cancel a past-due mandate after the merchant-set grace period has
   * elapsed (#34).
   *
   * Any caller may invoke this. Fails if the mandate is not `PastDue` or
   * if the grace period has not yet elapsed.
   */
  expire_past_due(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The id the next opened mandate will get (skipping any tombstoned or
   * already-occupied ids). Mandates are numbered from 1.
   */
  next_mandate_id(options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Whether the admin has paused the protocol (#285).
   */
  protocol_paused(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Remove the operator (#424). A no-op without an event if none is set.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`OperatorChanged`] with `operator: None`.
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role.
   */
  remove_operator(args: { admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Raise or lower a mandate's `max_charges` (0 = unlimited). Only the
   * subscriber may change it, and not below the charges already made or
   * the mandate's frozen minimum commitment.
   * Reaching the new cap completes the mandate and releases its seat.
   * (From #158.)
   */
  set_max_charges(args: { subscriber: string | Address; mandate_id: bigint; max_charges: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Preview the exact recipients and amounts the next `charge` would
   * transfer, without requiring authorization or changing state.
   *
   * `chargeable` covers protocol and plan pauses, timing, mandate status
   * and spend caps. Like [`quote_charge`](Self::quote_charge), it does
   * not check authorization or vault funds. `keeper` is the proposed
   * charge caller and receives the tip if one is due.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::PlanNotFound`] if the registry cannot provide its pause
   * state,
   * [`Error::NotInitialized`] if configuration is missing, or
   * [`Error::AmountOverflow`] if the split calculation overflows.
   */
  simulate_charge(args: { keeper: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<ChargeSimulation, Error>>>;
  /**
   * Get the contract's upgrade history.
   *
   * Returns a vector of upgrade records, oldest first. Each record
   * contains the version, ledger sequence, and wasm hash. The initial
   * deployment is not recorded; only explicit upgrades via `upgrade_wasm`
   * appear here.
   */
  upgrade_history(options?: MethodOptions): Promise<AssembledTransaction<Array<UpgradeRecord>>>;
  /**
   * Allow new mandates again after `pause_protocol` (#425). Does not
   * lift `set_protocol_paused`.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`ProtocolUnpaused`], unless already unpaused.
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role.
   */
  unpause_protocol(args: { admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * One-time setup fee still owed by this mandate (#217); `0` means
   * none is configured or it has already been paid.
   */
  mandate_setup_fee(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Ids of the mandates opened against `merchant`'s plans, oldest first,
   * starting at position `start`. Returns at most `min(limit, MAX_PAGE)`.
   */
  merchant_mandates(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Open a mandate against a published plan with an explicitly requested
   * `mandate_id` (#368).
   *
   * Behaves like [`Subscription::subscribe`], except the caller chooses
   * the mandate ID instead of using `NextMandateId`. Rejects `0`
   * ([`Error::InvalidMandateId`]), any tombstoned ID from a previously
   * deleted mandate ([`Error::MandateIdTombstoned`]), and any ID
   * currently held by an existing mandate
   * ([`Error::MandateAlreadyExists`]).
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Subscribed`].
   *
   * # Errors
   * Returns [`Error::InvalidMandateId`] if `mandate_id == 0`,
   * [`Error::MandateIdTombstoned`] if `mandate_id` has been tombstoned,
   * [`Error::MandateAlreadyExists`] if `mandate_id` already exists,
   * [`Error::TokenNotAccepted`] if `token` is not accepted by the plan,
   * [`Error::InvalidMaxTotal`] if `max_total < 0`,
   * [`Error::PlanInactive`] if the target plan is inactive, or
   * [`Error::NotInitialized`] if configuration keys are missing.
   */
  subscribe_with_id(args: { subscriber: string | Address; plan_id: bigint; token: string | Address; mandate_id: bigint; max_charges: number; max_total: bigint; referrer: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Terminate a mandate permanently and record why.
   *
   * Behave exactly like [`Subscription::cancel`] — same authorization,
   * same state change, same events — and additionally report the
   * subscriber's reason in the [`Cancelled`] event, so a merchant can
   * measure churn from chain data alone instead of asking its users.
   *
   * The reason cannot change what the call does: the mandate is
   * cancelled either way, so a code can never keep a mandate alive, move
   * money, or make a charge cost more. The set is closed:
   *
   * | Code | Constant | Meaning |
   * |---|---|---|
   * | 0 | [`CANCEL_REASON_NONE`] | No reason given; what `cancel` emits |
   * | 1 | [`CANCEL_REASON_TOO_EXPENSIVE`] | Too expensive |
   * | 2 | [`CANCEL_REASON_NOT_USING`] | No longer using the service |
   * | 3 | [`CANCEL_REASON_MISSING_FEATURE`] | Missing a needed feature |
   * | 4 | [`CANCEL_REASON_SERVICE_QUALITY`] | Unhappy with the service |
   * | 5 | [`CANCEL_REASON_OTHER`] | Something else |
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Cancelled`],
   */
  cancel_with_reason(args: { subscriber: string | Address; mandate_id: bigint; reason: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Most mandates one `charge_batch` may take (#424).
   */
  charge_batch_limit(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Record that a due charge fails, and notify the merchant the first
   * time it does (#296).
   *
   * A failed `charge` is rolled back together with any event it would
   * emit, so a keeper whose charge fails calls this instead. It proves
   * the failure on chain before recording anything: the mandate must be
   * due exactly as `charge` requires, and the vault must be unable to
   * cover the charge right now (balance, this mandate's reserve and the
   * subscriber's spend limit all considered). A flag can therefore
   * never be raised against a mandate that would have paid.
   *
   * The first flag in a run of failures stores the timestamp and emits
   * [`ChargeFailed`] with the merchant as a topic, so off-chain dunning
   * can react promptly. Further flags return `false` and emit nothing,
   * so retries cannot spam the merchant. The next successful `charge`
   * ends the run; the failure after that notifies again.
   *
   * Permissionless, like `charge`: it moves no money and only records
   * a fact anyone can check.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits [`ChargeFailed`] on the first flag of
   */
  flag_failed_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * Whether `mandate_id` is inside the grace window it was opened with
   * (#312), so a wallet can warn the subscriber before the mandate
   * lapses.
   *
   * The window starts when the charge falls due (`next_charge`), not
   * when a keeper gets around to flagging the failure, and lasts for the
   * mandate's frozen grace window. A mandate with a zero window is never
   * in grace. Indefinitely paused, cancelled and completed mandates are
   * not in grace either; a scheduled pause that has run its course is
   * treated as active, matching `charge`.
   *
   * The window is inclusive of its start and exclusive of its end: at
   * exactly `next_charge + grace_period_secs` the grace period has
   * elapsed. This is a pure read: no storage writes and no events.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist.
   */
  is_in_grace_period(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * Number of mandates ever opened against plan `plan_id` (from #134).
   */
  plan_mandate_count(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * When the mandate's current run of failed charges was first flagged
   * by `flag_failed_charge`, or `None` if its last charge attempt has
   * not been flagged as failed (#296).
   */
  first_failed_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<bigint | null>>;
  /**
   * Pause or resume the whole protocol during an incident (#285).
   * Admin only.
   *
   * While paused, `subscribe`, `subscribe_with_id`, `subscribe_at`,
   * `subscribe_with_deposit`, `charge` and `upgrade` fail with
   * [`Error::ProtocolPaused`] before touching any state. Everything that
   * lets a subscriber or merchant get out keeps working: every view,
   * `cancel`, `cancel_page`, `end_mandate`, `delete_mandate`,
   * per-mandate pausing, `refund`, and the vault's withdrawals (the vault
   * is a separate contract and never reads this switch). A mandate that
   * falls due during the pause is not lost: its `next_charge` is
   * unchanged, so it is chargeable as soon as the protocol resumes.
   *
   * Setting the switch to its current value is a no-op and emits no
   * event; otherwise [`ProtocolPauseChanged`] is published.
   *
   * # Role
   * **admin** (#424).
   */
  set_protocol_paused(args: { paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Ids of the mandates `subscriber` opened, oldest first, starting at
   * position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
   */
  subscriber_mandates(args: { subscriber: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Accept a pending mandate ownership transfer. Future charges are debited
   * from the new subscriber's vault balance; the merchant index and all
   * frozen mandate terms remain unchanged.
   */
  accept_mandate_owner(args: { new_subscriber: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Cancel the mandates of a plan the registry is deleting (#428).
   *
   * Called by the plan registry's `delete_plan`. Scans up to
   * [`MAX_PLAN_CANCEL_PAGE`] mandates and returns how many are still to
   * be scanned; `cancel_deleted_plan_page` does the rest. Minimum
   * commitments do not apply: they bind the subscriber, not the
   * merchant. Works while the protocol is paused, like `cancel`.
   *
   * # Auth
   * Requires authorization from the plan registry contract.
   *
   * # Events
   * Emits [`MandateCancelled`] per cancelled mandate, and
   * [`CommittedRevenueChanged`] per token whose revenue drops to 0.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no registry is configured.
   */
  cancel_plan_mandates(args: { plan_id: bigint; merchant: string | Address; tokens: Array<string | Address>; period: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Total committed spend of `subscriber` in `token` per `period_secs`,
   * normalising mandates with different billing periods to the period the
   * caller asks about. Monthly and weekly mandates therefore add up to one
   * figure the subscriber can fund their vault against.
   *
   * Only mandates that `charge` would treat as active are counted:
   * cancelled, completed, indefinitely paused and not-yet-due-scheduled
   * mandates contribute nothing. At most `MAX_PAGE` mandates (the first
   * page of the subscriber's index) are read, so the call stays well
   * inside the ledger's 100-entry footprint limit.
   */
  committed_per_period(args: { subscriber: string | Address; token: string | Address; period_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * [`estimated_end`](Self::estimated_end) expressed as a timestamp,
   * an expected ledger sequence and a period count (#287), so UIs need
   * no extra math. Returns `None` for an open-ended mandate.
   *
   * The ledger figure assumes [`SECONDS_PER_LEDGER`]-second ledgers and
   * saturates at `u32::MAX`; it is a hint, not a guarantee.
   *
   * # Errors
   * Same as [`estimated_end`](Self::estimated_end).
   */
  estimated_end_detail(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<EstimatedEnd | null, Error>>>;
  /**
   * Grace window in seconds frozen into `mandate_id` when it was opened
   * (#312). `0` means the plan had no grace window at sign-up.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist.
   */
  mandate_grace_period(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Free trial length in seconds frozen into this mandate at sign-up
   * (#217); `0` means no trial.
   */
  mandate_trial_period(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Set or revoke a one-time authorization for an additional charge.
   *
   * The cap is consumed by one successful `charge_extra`; a failed
   * settlement leaves it available. Setting the cap to 0 revokes it.
   * The extra charge counts toward `max_charges` and `max_total`, but
   * does not advance the recurring `next_charge`.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`ExtraChargeCapChanged`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not its subscriber,
   * [`Error::MandateNotActive`] if it is cancelled or completed,
   * [`Error::InvalidAmount`] if `cap` is negative, or
   * [`Error::ExtraChargeAlreadyUsed`] if a new non-zero cap is set after
   * the authorization has been consumed.
   */
  set_extra_charge_cap(args: { subscriber: string | Address; mandate_id: bigint; cap: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Whether `mandate_id` has been deleted and permanently tombstoned
   * (#368).
   */
  is_mandate_tombstoned(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Number of currently-open mandates against `plan_id`; the count the
   * plan's `max_subscribers` cap is checked against (from #158).
   */
  plan_subscriber_count(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Propose moving a mandate to `new_subscriber`. The current subscriber
   * supplies the position from `subscriber_mandates`; this lets transfers
   * update old indexes in constant time, including mandates created before
   * reverse-position metadata existed.
   */
  propose_mandate_owner(args: { subscriber: string | Address; mandate_id: bigint; new_subscriber: string | Address; subscriber_position: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * How many mandates have been opened against `merchant`'s plans.
   */
  merchant_mandate_count(args: { merchant: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Announce a mandate's next charge before it falls due (#437).
   *
   * A contract cannot wake itself up, so a keeper or indexer calls this
   * once the plan's pre-charge notice window has opened, that is at or
   * after `next_charge - pre_charge_notice_ledgers * SECONDS_PER_LEDGER`
   * and before `next_charge`. It emits [`ChargeUpcoming`] for the
   * backend to notify the subscriber and returns the due timestamp.
   * Each billing cycle is announced once: after a notice, further calls
   * fail until `charge` moves `next_charge` on.
   *
   * Permissionless, like `charge`: it moves no money and only reports
   * what anyone can read. A mandate that would not be charged at its
   * due time (cancelled, completed, paused past it, at a cap, or on a
   * plan whose charges are paused) is not announced.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits [`ChargeUpcoming`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::MandateNotActive`] if it will not be active when the
   * charge falls due, [`Error::MaxChargesReached`] if it reached a cap,
   * [`Error::ChargeAl
   */
  notify_upcoming_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Committed revenue per period for `plan_id` and `token`, normalized to
   * the plan's billing period. This is the sum of active mandates'
   * per-period amounts settled in `token`. Returns 0 if no active
   * mandates use the token or the plan does not exist.
   */
  plan_committed_revenue(args: { plan_id: bigint; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Set how many mandates one `charge_batch` may take (#424).
   *
   * # Role
   * **operator** (#424).
   *
   * # Auth
   * Requires authorization from `operator`.
   *
   * # Events
   * Emits [`ChargeBatchLimitChanged`].
   *
   * # Errors
   * Returns [`Error::NotOperator`] if `operator` does not hold the role,
   * or [`Error::InvalidBatchSize`] if `limit` is 0 or above
   * `MAX_CHARGE_BATCH`.
   */
  set_charge_batch_limit(args: { operator: string | Address; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Fund the vault and open a mandate in one transaction, so a new
   * subscriber signs once instead of signing a deposit and then a
   * subscribe — the gap between the two is where sign-ups were lost.
   *
   * The subscriber's one `require_auth` at the top is the only signature
   * needed: the nested `vault.deposit` (and the token transfer it makes)
   * run as sub-invocations of this same authorization, and the mandate
   * is then created through the normal `subscribe_at` path (start =
   * now), so it carries the full, current mandate terms.
   *
   * Atomic by construction: if the deposit fails the whole invocation
   * aborts and no mandate is created; if mandate creation then fails,
   * the deposit is rolled back with it.
   *
   * (Merged from #134, extended with `max_total` for parity with the
   * current `subscribe`, which #134 predated.)
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Errors
   * As `subscribe`, plus any error the vault's `deposit` can return.
   */
  subscribe_with_deposit(args: { subscriber: string | Address; plan_id: bigint; token: string | Address; max_charges: number; max_total: bigint; deposit: bigint; referrer: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Whether `pause_protocol` is in force (#425). `protocol_paused`
   * reports the separate full pause.
   */
  mandate_creation_paused(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Cancel the next page of mandates on an already deleted plan (#428)
   * and return how many are still to be scanned. Call it until it
   * returns 0 when `delete_plan` could not cover them all.
   *
   * Permissionless: it only finishes what the merchant authorized by
   * deleting the plan, and moves no money.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits [`MandateCancelled`] per cancelled mandate.
   *
   * # Errors
   * Returns [`Error::PlanNotDeleted`] if the plan was not deleted.
   */
  cancel_deleted_plan_page(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * How many mandates `subscriber` has opened, in any state.
   */
  subscriber_mandate_count(args: { subscriber: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Committed amount per period for `plan_id` in `token`, normalized to
   * that plan's billing period. Alias of `plan_committed_revenue`;
   * returns 0 when there are no active mandates in that token.
   */
  plan_committed_per_period(args: { plan_id: bigint; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Whether [`Subscription::notify_upcoming_charge`] would emit a
   * notice for `mandate_id` right now (#437). Reads only, so a keeper
   * can scan mandates without simulating each call.
   */
  can_notify_upcoming_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Minimum committed billing periods frozen into `mandate_id` when it
   * was opened. Existing mandates from before this setting default to 0.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist.
   */
  mandate_minimum_commitment(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Extend the storage TTL of a page of `merchant`'s open mandates in
   * one call (#284), instead of one transaction per mandate.
   *
   * Walks positions `start .. start + min(limit, MAX_PAGE)` of the
   * merchant index and, for every mandate that is still `Active` or
   * `Paused`, bumps the mandate entry and its index slot to the
   * standard persistent TTL. The index count is bumped too, so the
   * index stays readable. Cancelled and completed mandates are skipped:
   * they can no longer be charged, so keeping them alive only costs rent.
   *
   * Permissionless: extending a TTL changes no contract state that any
   * read can observe, and Soroban lets anyone extend any entry anyway.
   * Works while the protocol is paused, so a long incident cannot let
   * mandates expire. Returns the number of mandates extended.
   *
   * Cost: one call reads at most 1 count + 50 slots + 50 mandates
   * (101 entries, the transaction footprint limit) and writes none, so a
   * keeper covering N open mandates needs `ceil(N / 50)` transactions
   * instead of N.
   */
  extend_merchant_mandates_ttl(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Summaries of the mandates `subscriber` opened, oldest first, starting at
   * position `start`. Returns at most `min(limit, MAX_PAGE)` summaries.
   * Each summary contains the key fields a wallet needs to display a
   * subscription without fetching the full mandate.
   */
  subscriber_mandate_summaries(args: { subscriber: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<MandateSummary>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec([
        "AAAABAAAAC1FcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdC4AAAAAAAAAAAAABUVycm9yAAAAAAAASAAAACpUaGUgY29udHJhY3QgaGFzIGFscmVhZHkgYmVlbiBpbml0aWFsaXplZC4AAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAA" +
        "AS0AAABCVGhlIGNvbnRyYWN0IGhhcyBub3QgYmVlbiBpbml0aWFsaXplZCB3aXRoIHJlcXVpcmVkIGNvbmZpZ3VyYXRpb24uAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAS4AAAAzVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGRvZXMgbm90IGV4aXN0IGluIHN0b3Jh" +
        "Z2UuAAAAAA9NYW5kYXRlTm90Rm91bmQAAAABLwAAADhUaGUgY2FsbGVyIGlzIG5vdCB0aGUgc3Vic2NyaWJlciB3aG8gb3BlbmVkIHRoZSBtYW5kYXRlLgAAAA1Ob3RTdWJzY3JpYmVyAAAAAAABMAAAADxUaGUgbWFuZGF0ZSBpcyBub3QgYWN0aXZlIChwYXVzZWQs" +
        "IGNhbmNlbGxlZCwgb3IgY29tcGxldGVkKS4AAAAQTWFuZGF0ZU5vdEFjdGl2ZQAAATEAAABMVGhlIGN1cnJlbnQgbGVkZ2VyIHRpbWVzdGFtcCBpcyBlYXJsaWVyIHRoYW4gdGhlIG1hbmRhdGUncyBuZXh0IGNoYXJnZSB0aW1lLgAAAAZOb3REdWUAAAAAATIAAABD" +
        "VGhlIHBsYW4gaXMgaW5hY3RpdmUgYW5kIGRvZXMgbm90IGFjY2VwdCBzdWJzY3JpcHRpb25zIG9yIHVwZ3JhZGVzLgAAAAAMUGxhbkluYWN0aXZlAAABMwAAAEFUaGUgcmVxdWVzdGVkIHByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMgZXhjZWVkcyBgTUFYX0ZF" +
        "RV9CUFNgLgAAAAAAAApGZWVUb29IaWdoAAAAAAE0AAAAMVRoZSBtYW5kYXRlIGhhcyByZWFjaGVkIGl0cyBtYXhpbXVtIGNoYXJnZSBjb3VudC4AAAAAAAARTWF4Q2hhcmdlc1JlYWNoZWQAAAAAAAE1AAAALlRoZSBtYXhpbXVtIGNoYXJnZSBjb3VudCBwYXJhbWV0" +
        "ZXIgaXMgaW52YWxpZC4AAAAAABFJbnZhbGlkTWF4Q2hhcmdlcwAAAAAAATYAAAAuVGhlIGNhbGxlciBpcyBub3QgdGhlIG1lcmNoYW50IG9mIHRoZSBtYW5kYXRlLgAAAAAAC05vdE1lcmNoYW50AAAAATcAAAA1RmVlIG9yIHRpcCBtYXRoIHdvdWxkIG92ZXJmbG93" +
        "IGBpMTI4YCBhdCB0aGlzIGFtb3VudC4AAAAAAAAOQW1vdW50T3ZlcmZsb3cAAAAAATgAAABsYHBhdXNlX3VudGlsYCB3YXMgZ2l2ZW4gYSBkYXRlIHRoYXQgaGFzIGFscmVhZHkgcGFzc2VkLiBQYXVzaW5nIG11c3QKbW92ZSBiaWxsaW5nIGZvcndhcmRzLCBuZXZl" +
        "ciBiYWNrd2FyZHMuAAAADEludmFsaWRVbnRpbAAAATkAAABGQSByZWZ1bmQgbGFyZ2VyIHRoYW4gd2hhdCB0aGUgbWVyY2hhbnQgaGFzIGNvbGxlY3RlZCBmb3IgdGhpcyBtYW5kYXRlLgAAAAAAFVJlZnVuZEV4Y2VlZHNSZWNlaXZlZAAAAAAAAToAAAApQSByZWZ1" +
        "bmQgYW1vdW50IHRoYXQgaXMgemVybyBvciBuZWdhdGl2ZS4AAAAAAAANSW52YWxpZEFtb3VudAAAAAAAATsAAAC3VGhlIHBsYW4gYSBtYW5kYXRlIGlzIGJlaW5nIG1vdmVkIHRvIGlzIGRlbm9taW5hdGVkIGluIGFub3RoZXIgdG9rZW4uCkEgbWFuZGF0ZSdzIHRv" +
        "a2VuIGlzIGZyb3plbiB3aGVuIGl0IGlzIG9wZW5lZCwgc28gYW4gdXBncmFkZSBjYW4gbmV2ZXIKY2hhbmdlIHdoaWNoIGFzc2V0IHRoZSBzdWJzY3JpYmVyIHBheXMgaW4uAAAAAA5EaWZmZXJlbnRUb2tlbgAAAAABPAAAAM1UaGUgcGxhbiBhIG1hbmRhdGUgaXMg" +
        "YmVpbmcgbW92ZWQgdG8gYmVsb25ncyB0byBhbm90aGVyIG1lcmNoYW50LgpNb3ZpbmcgYmV0d2VlbiBtZXJjaGFudHMgaXMgYSBjYW5jZWwgYW5kIGEgbmV3IHN1YnNjcmlwdGlvbiwgbm90IGFuCnVwZ3JhZGU6IHRoZSBtYW5kYXRlJ3MgbWVyY2hhbnQgZGVjaWRl" +
        "cyB3aG8gaXMgcGFpZCBhbmQgd2hvIG1heQpyZWZ1bmQuAAAAAAAAEURpZmZlcmVudE1lcmNoYW50AAAAAAABPQAAAE9UaGUgZXN0aW1hdGVkIGVuZCB0aW1lc3RhbXAgZm9yIGEgbWFuZGF0ZSdzIHJlbWFpbmluZyBzY2hlZHVsZSBvdmVyZmxvd3MgYHU2NGAuAAAA" +
        "ABBTY2hlZHVsZU92ZXJmbG93AAABPgAAADpUaGUgc2VhdCBjb3VudCBpcyB6ZXJvLCBvciBleGNlZWRzIHRoZSBwbGFuJ3MgYG1heF9zZWF0c2AuAAAAAAAMSW52YWxpZFNlYXRzAAABPwAAAF5UaGUgc2VhdCBjb3VudCB3YXMgc3VwcGxpZWQgZm9yIGEgcGxhbiB0" +
        "aGF0IGlzIG5vdCBzZWF0LWJhc2VkLCBvciB3YXMKb21pdHRlZCBmb3Igb25lIHRoYXQgaXMuAAAAAAASU2VhdHNOb3RBcHBsaWNhYmxlAAAAAAFAAAAAIWBwcmljZSAqIHNlYXRzYCBvdmVyZmxvd3MgYGkxMjhgLgAAAAAAAA1TZWF0c092ZXJmbG93AAAAAAABQQAA" +
        "ACNBIHRvdGFsLXNwZW5kIGNhcCB0aGF0IGlzIG5lZ2F0aXZlLgAAAAAPSW52YWxpZE1heFRvdGFsAAAAAUIAAABoVGhlIHBhdXNlIGhhcyBsYXN0ZWQgbG9uZ2VyIHRoYW4gdGhlIG1heGltdW0gcGF1c2UgbGVuZ3RoIGZyb3plbiBpbnRvCnRoZSBtYW5kYXRlLCBz" +
        "byBpdCBjYW4gYmUgZXhwaXJlZC4AAAAPUGF1c2VOb3RFeHBpcmVkAAAAAUMAAABrVGhlIHBhdXNlIGhhcyBleGNlZWRlZCBpdHMgbWF4aW11bSBsZW5ndGggYW5kIG11c3QgYmUgZXhwaXJlZCB3aXRoCmBleHBpcmVfcGF1c2VgLCBub3QgcmVzdW1lZCBvciBleHRl" +
        "bmRlZC4AAAAADFBhdXNlRXhwaXJlZAAAAUQAAABBQSBiYXRjaCBzdWJzY3JpcHRpb24gd2FzIGdpdmVuIG1vcmUgcGxhbnMgdGhhbiBgTUFYX0JBVENIX1BMQU5TYC4AAAAAAAANQmF0Y2hUb29MYXJnZQAAAAAAAUUAAAAoQSBiYXRjaCBzdWJzY3JpcHRpb24gd2Fz" +
        "IGdpdmVuIG5vIHBsYW5zLgAAAApFbXB0eUJhdGNoAAAAAAFGAAAAwGBzdWJzY3JpYmVfYXRgIHdhcyBnaXZlbiBhIGBzdGFydGAgYmVmb3JlIHRoZSBjdXJyZW50IGxlZGdlciB0aW1lc3RhbXAKb3IgbW9yZSB0aGFuIGBNQVhfU1RBUlRfT0ZGU0VUYCAob25lIHll" +
        "YXIpIGFmdGVyIGl0LCBvciBhIGBzdGFydF9sZWRnZXJgCmVhcmxpZXIgdGhhbiB0aGUgY3VycmVudCBsZWRnZXIgc2VxdWVuY2UgKCM1MDgpLgAAAAxJbnZhbGlkU3RhcnQAAAFHAAAAwkEgY2FuY2VsbGF0aW9uIHJlYXNvbiBvdXRzaWRlIHRoZSBkb2N1bWVudGVk" +
        "IGBDQU5DRUxfUkVBU09OXypgIGNvZGUKc2V0IHdhcyBzdXBwbGllZC4gVGhlIHNldCBpcyBjbG9zZWQgc28gYW4gaW5kZXhlciBjYW4gbWFwIGV2ZXJ5CmBDYW5jZWxsZWRgIGV2ZW50IGl0IHdpbGwgZXZlciBzZWUgd2l0aG91dCBhIGNhdGNoLWFsbCBicmFuY2gu" +
        "AAAAAAATSW52YWxpZENhbmNlbFJlYXNvbgAAAAFIAAAAilRoZSBjYWxsZXIgZ2F2ZSBhIHBvc2l0aW9uIGluIGBzdWJzY3JpYmVyX21hbmRhdGVzYCB0aGF0IGRvZXMgbm90IGhvbGQKdGhpcyBtYW5kYXRlLCBzbyB0aGUgdHJhbnNmZXIgY2Fubm90IHVwZGF0ZSB0" +
        "aGUgb2xkIGluZGV4IGluIHBsYWNlLgAAAAAAFkludmFsaWRTdWJzY3JpYmVySW5kZXgAAAAAAUkAAAB1YGFjY2VwdF9tYW5kYXRlX293bmVyYCB3YXMgY2FsbGVkIGZvciBhIG1hbmRhdGUgd2l0aCBubyBwZW5kaW5nCnRyYW5zZmVyLCBvciBhZnRlciB0aGUgdHJh" +
        "bnNmZXIgd2FzIGFscmVhZHkgYWNjZXB0ZWQuAAAAAAAAEU5vUGVuZGluZ1RyYW5zZmVyAAAAAAABSgAAAG1UaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIHRyYW5zZmVyIGlzIG5vdCB0aGUgb25lIHRoZSBjdXJyZW50CnN1YnNjcmliZXIgcHJvcG9zZWQgaW4gYHBy" +
        "b3Bvc2VfbWFuZGF0ZV9vd25lcmAuAAAAAAAAEE5vdFByb3Bvc2VkT3duZXIAAAFLAAAAc0EgdHJhbnNmZXIgd2FzIHByb3Bvc2VkIHRvIHRoZSBtYW5kYXRlJ3MgY3VycmVudCBzdWJzY3JpYmVyOyBhIG1vdmUgdG8KdGhlIHNhbWUgYWRkcmVzcyBpcyBhIG5vLW9w" +
        "IGFuZCBpcyByZWplY3RlZC4AAAAADlNhbWVTdWJzY3JpYmVyAAAAAAFMAAAAVFRoZSBuZXcgc3Vic2NyaWJlciBhbHJlYWR5IGhvbGRzIHRoZSBtYXhpbXVtIG51bWJlciBvZiBtYW5kYXRlcyBpdHMKaW5kZXggY2FuIHRyYWNrLgAAABBNYW5kYXRlSW5kZXhGdWxs" +
        "AAABTQAAAFZBIG5ldyBzdWJzY3JpcHRpb24gd2FzIHJlamVjdGVkIGJlY2F1c2UgdGhlIHBsYW4gaXMgYXQgaXRzCmBtYXhfc3Vic2NyaWJlcnNgIHNlYXQgY2FwLgAAAAAACFBsYW5GdWxsAAABTgAAALVgZmxhZ19mYWlsZWRfY2hhcmdlYCB3YXMgY2FsbGVkIGZv" +
        "ciBhIGR1ZSBtYW5kYXRlIHdob3NlIGNoYXJnZSB3b3VsZApzdWNjZWVkIHJpZ2h0IG5vdzogdGhlIHN1YnNjcmliZXIncyB2YXVsdCBjb3ZlcnMgaXQuIE9ubHkgYSBjaGFyZ2UKdGhhdCB3b3VsZCByZWFsbHkgZmFpbCBjYW4gYmUgZmxhZ2dlZCAoIzI5NikuAAAA" +
        "AAAAEkNoYXJnZVdvdWxkU3VjY2VlZAAAAAABTwAAAD1UaGUgcGxhbiByZWdpc3RyeSBkaWQgbm90IHJldHVybiBhIHBsYW4gZm9yIHRoZSByZXF1ZXN0ZWQgSUQuAAAAAAAADFBsYW5Ob3RGb3VuZAAAAVAAAACpVGhlIHZhdWx0IHJlamVjdGVkIGEgZGVwb3NpdCBv" +
        "ciBkZWJpdC4gVGhlIHN1YnNjcmlwdGlvbiBjYWxsIGZhaWxzCndpdGhvdXQgY2hhbmdpbmcgbWFuZGF0ZSBzdGF0ZTsgdGhlIHZhdWx0J3Mgb3duIGVycm9yIGNvZGUgaXMgcHJlc2VydmVkCmluIHRoZSBpbnZvY2F0aW9uIGRpYWdub3N0aWNzLgAAAAAAAA9WYXVs" +
        "dENhbGxGYWlsZWQAAAABUQAAAIJUaGUgbWFuZGF0ZSdzIHBsYW4gaGFzIGNoYXJnaW5nIHBhdXNlZCBieSBpdHMgbWVyY2hhbnQgKCMzMTUpLiBUaGUKbWFuZGF0ZSBpdHNlbGYgaXMgc3RpbGwgb3BlbjsgcmV0cnkgYWZ0ZXIgdGhlIG1lcmNoYW50IHJlc3VtZXMu" +
        "AAAAAAARUGxhbkNoYXJnZXNQYXVzZWQAAAAAAAFSAAAAu1RoZSBhZG1pbiBoYXMgcGF1c2VkIHRoZSBwcm90b2NvbCAoIzI4NSkuIE5ldyBzdWJzY3JpcHRpb25zLCBjaGFyZ2VzCmFuZCBwbGFuIHVwZ3JhZGVzIGFyZSByZWZ1c2VkIHVudGlsIGl0IGlzIHJlc3Vt" +
        "ZWQ7IHJlYWRzLApjYW5jZWxsYXRpb25zLCByZWZ1bmRzIGFuZCB2YXVsdCB3aXRoZHJhd2FscyBhcmUgdW5hZmZlY3RlZC4AAAAADlByb3RvY29sUGF1c2VkAAAAAAFTAAAAukEgcmVmdW5kIHRyYW5zZmVyIGRpZCBub3QgZGVsaXZlciBleGFjdGx5IHRoZSByZWNv" +
        "cmRlZCByZWZ1bmQgYW1vdW50LApzbyB0aGUgdG9rZW4gaXMgdW5zYWZlIGZvciBleGFjdC1hbW91bnQgYWNjb3VudGluZyAoZm9yIGV4YW1wbGUgYQpmZWUtb24tdHJhbnNmZXIgdG9rZW4pLiBUaGUgcmVmdW5kIGlzIHJvbGxlZCBiYWNrLgAAAAAAGFVuZXhwZWN0" +
        "ZWRUcmFuc2ZlckFtb3VudAAAAVQAAABsYGFjY2VwdF9hZG1pbmAgd2FzIGNhbGxlZCB3aXRoIG5vIHBlbmRpbmcgYWRtaW4gaGFuZG92ZXIsIG9yIGFmdGVyIHRoZQpwcm9wb3NhbCB3YXMgYWxyZWFkeSBhY2NlcHRlZCAoIzIzOCkuAAAAFFBlbmRpbmdBZG1pbk5v" +
        "dEZvdW5kAAABVQAAAGlUaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIGFkbWluIHJvbGUgaXMgbm90IHRoZSBvbmUgdGhlIGN1cnJlbnQgYWRtaW4KcHJvcG9zZWQgaW4gYHByb3Bvc2VfYWRtaW5gICgjMjM4KS4AAAAAAAAPTm90UGVuZGluZ0FkbWluAAAAAVYAAABY" +
        "VGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGhhcyBiZWVuIHRvbWJzdG9uZWQgYWZ0ZXIgZGVsZXRpb24gYW5kIGNhbm5vdApiZSByZXVzZWQgKCMzNjgpLgAAABNNYW5kYXRlSWRUb21ic3RvbmVkAAAAAVcAAABLVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGlzIGFs" +
        "cmVhZHkgYXNzaWduZWQgdG8gYW4gZXhpc3RpbmcgbWFuZGF0ZSAoIzM2OCkuAAAAABRNYW5kYXRlQWxyZWFkeUV4aXN0cwAAAVgAAABEVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGlzIGludmFsaWQgKG1hbmRhdGUgSURzIHN0YXJ0IGF0IDEpICgjMzY4KS4AAAAQ" +
        "SW52YWxpZE1hbmRhdGVJZAAAAVkAAABYQW4gYWN0aXZlIG9yIHBhdXNlZCBtYW5kYXRlIGNhbm5vdCBiZSBkZWxldGVkIHVudGlsIGl0IGlzIGNhbmNlbGxlZCBvcgpjb21wbGV0ZWQgKCMzNjgpLgAAABJNYW5kYXRlU3RpbGxBY3RpdmUAAAAAAVoAAAD8QSBjb25m" +
        "aWd1cmVkIGFkZHJlc3MgaXMgdGhlIGNvbnRyYWN0IGl0c2VsZiBvciBvdGhlcndpc2UgaW52YWxpZCBmb3IKdGhpcyByb2xlICgjMjgyKS4KCkV2ZXJ5IGVudHJ5IHBvaW50IHRoYXQgdGFrZXMgYW4gYEFkZHJlc3NgIGFuZCByZXR1cm5zIGEgYFJlc3VsdGAKcmVm" +
        "dXNlcyB0aGUgemVybyBhY2NvdW50IGFuZCBjb250cmFjdCBhZGRyZXNzZXMgd2l0aCB0aGlzLCBpbmNsdWRpbmcKYW4gb3B0aW9uYWwgYHJlZmVycmVyYCAoIzQ0MikuAAAADkludmFsaWRBZGRyZXNzAAAAAAFbAAAAnmBmbGFnX2ZhaWxlZF9jaGFyZ2VgIHdhcyBj" +
        "YWxsZWQgaW5zaWRlIHRoZSBwbGFuJ3MgZnJvemVuIHJldHJ5IHdpbmRvdwooIzM0MykuIFRoZSBjaGFyZ2UgbWF5IHN0aWxsIHN1Y2NlZWQsIHNvIG5vIGZhaWx1cmUgaXMgcmVjb3JkZWQgdW50aWwKdGhlIHdpbmRvdyBjbG9zZXMuAAAAAAARUmV0cnlXaW5kb3dB" +
        "Y3RpdmUAAAAAAAFcAAAAeEEgYGRpc2NvdW50X2Jwc2Agb2YgYDEwXzAwMGAgb3IgZ3JlYXRlciB3b3VsZCBtYWtlIHRoZSBjaGFyZ2UgYW1vdW50IHplcm8Kb3IgbmVnYXRpdmUsIHdoaWNoIGlzIG5vdCBhIHZhbGlkIHByaWNlICgjMzcpLgAAAA9JbnZhbGlkRGlz" +
        "Y291bnQAAAABXQAAAI1BIG1hbmRhdGUgaGFzIGVudGVyZWQgdGhlIGBQYXN0RHVlYCBsaWZlY3ljbGUgc3RhdGU6IGl0IGhhcyBtaXNzZWQgYQpjaGFyZ2UgYW5kIHRoZSBzdWJzY3JpYmVyJ3MgdmF1bHQgYmFsYW5jZSBpcyB0b28gbG93IHRvIHNldHRsZSBpdCAo" +
        "IzM0KS4AAAAAAAAOTWFuZGF0ZVBhc3REdWUAAAAAAV4AAACCYG1hcmtfcGFzdF9kdWVgIHdhcyBjYWxsZWQgb24gYSBtYW5kYXRlIHRoYXQgaXMgbm90IGN1cnJlbnRseSBkdWUsIG9yCndob3NlIHZhdWx0IGJhbGFuY2UgaXMgc3VmZmljaWVudCB0byBjb3ZlciB0" +
        "aGUgY2hhcmdlICgjMzQpLgAAAAAACk5vdFBhc3REdWUAAAAAAV8AAABgQSBtYW5kYXRlIHdhcyBzdWJtaXR0ZWQgZm9yIGByZXBvcnRfdXNhZ2VgIGJ1dCBpdCBkb2VzIG5vdCBiZWxvbmcgdG8KdGhlIGNhbGxpbmcgbWVyY2hhbnQgKCMzNSkuAAAAE1VzYWdlTm90" +
        "Rm9yTWVyY2hhbnQAAAABYAAAAHhgcmVwb3J0X3VzYWdlYCB3YXMgY2FsbGVkIHdpdGggYW4gYW1vdW50IHRoYXQgZXhjZWVkcyB0aGUgbWFuZGF0ZSdzCmBtYXhfYW1vdW50YCBjZWlsaW5nIHNldCBhdCBzdWJzY3JpcHRpb24gdGltZSAoIzM1KS4AAAAVVXNhZ2VF" +
        "eGNlZWRzTWF4QW1vdW50AAAAAAABYQAAAHFgcmVwb3J0X3VzYWdlYCB3YXMgY2FsbGVkIG1vcmUgdGhhbiBvbmNlIGluIHRoZSBzYW1lIGJpbGxpbmcgcGVyaW9kIGZvcgp0aGlzIG1hbmRhdGUsIHdoaWNoIGlzIG5vdCBhbGxvd2VkICgjMzUpLgAAAAAAABRVc2Fn" +
        "ZUFscmVhZHlSZXBvcnRlZAAAAWIAAAAzTm8gc3Vic2NyaWJlci1hdXRob3JpemVkIG9uZS1vZmYgY2hhcmdlIGlzIHBlbmRpbmcuAAAAABhFeHRyYUNoYXJnZU5vdEF1dGhvcml6ZWQAAAFjAAAAN0Egb25lLW9mZiBjaGFyZ2UgZXhjZWVkcyB0aGUgc3Vic2NyaWJl" +
        "ci1hdXRob3JpemVkIGNhcC4AAAAAFUV4dHJhQ2hhcmdlRXhjZWVkc0NhcAAAAAAAAWQAAABIVGhlIG1hbmRhdGUncyBvbmUtdGltZSBleHRyYS1jaGFyZ2UgYXV0aG9yaXphdGlvbiBoYXMgYWxyZWFkeSBiZWVuIHVzZWQuAAAAFkV4dHJhQ2hhcmdlQWxyZWFkeVVz" +
        "ZWQAAAAAAWUAAACCQ2FuY2VsbGF0aW9uLCBhbiB1cGdyYWRlLCBvciBhIG1hbmRhdGUgY2FwIHdvdWxkIHByZXZlbnQgdGhlIG1hbmRhdGUKZnJvbSBjb21wbGV0aW5nIGl0cyBmcm96ZW4gbWluaW11bSBudW1iZXIgb2YgYmlsbGluZyBwZXJpb2RzLgAAAAAAF01p" +
        "bmltdW1Db21taXRtZW50Tm90TWV0AAAAAWYAAABdVGhlIHN1YnNjcmliZXIncyB1bnJlc2VydmVkIHZhdWx0IGJhbGFuY2UgY2Fubm90IGNvdmVyIG9uZSBwZXJpb2QncwpjaGFyZ2UgZm9yIGEgbmV3IG1hbmRhdGUuAAAAAAAAE0luc3VmZmljaWVudEJhbGFuY2UA" +
        "AAABZwAAADlUaGUgc2VsZWN0ZWQgdG9rZW4gaXMgbm90IGFjY2VwdGVkIGJ5IHRoZSByZXF1ZXN0ZWQgcGxhbi4AAAAAAAAQVG9rZW5Ob3RBY2NlcHRlZAAAAWgAAABuVGhlIG1hbmRhdGUncyBwbGFuIGhhcyBubyBwcmUtY2hhcmdlIG5vdGljZSB3aW5kb3cgY29u" +
        "ZmlndXJlZCwgc28KdGhlcmUgaXMgbm8gYENoYXJnZVVwY29taW5nYCB0byBlbWl0ICgjNDM3KS4AAAAAABRDaGFyZ2VOb3RpY2VEaXNhYmxlZAAAAWkAAABsVGhlIGNoYXJnZSBpcyBmdXJ0aGVyIGF3YXkgdGhhbiB0aGUgcGxhbidzIHByZS1jaGFyZ2Ugbm90aWNl" +
        "IHdpbmRvdwooIzQzNyk7IHRyeSBhZ2FpbiBvbmNlIHRoZSB3aW5kb3cgb3BlbnMuAAAAFENoYXJnZU5vdGljZVRvb0Vhcmx5AAABagAAAD5UaGUgY2hhcmdlIGlzIGFscmVhZHkgZHVlLCBzbyBpdCBpcyBubyBsb25nZXIgdXBjb21pbmcgKCM0MzcpLgAAAAAAEENo" +
        "YXJnZUFscmVhZHlEdWUAAAFrAAAATEEgYENoYXJnZVVwY29taW5nYCBub3RpY2Ugd2FzIGFscmVhZHkgZW1pdHRlZCBmb3IgdGhpcyBiaWxsaW5nIGN5Y2xlCigjNDM3KS4AAAAXQ2hhcmdlTm90aWNlQWxyZWFkeVNlbnQAAAABbAAAAFVgY2FuY2VsX2RlbGV0ZWRf" +
        "cGxhbl9wYWdlYCB3YXMgY2FsbGVkIGZvciBhIHBsYW4gaXRzIG1lcmNoYW50IGhhcyBub3QKZGVsZXRlZCAoIzQyOCkuAAAAAAAADlBsYW5Ob3REZWxldGVkAAAAAAFtAAAANlRoZSBgYWRtaW5gIGFyZ3VtZW50IGlzIG5vdCB0aGUgY29udHJhY3QgYWRtaW4gKCM0" +
        "MjQpLgAAAAAACE5vdEFkbWluAAABbgAAAFVUaGUgYG9wZXJhdG9yYCBhcmd1bWVudCBpcyBub3QgdGhlIGNvbmZpZ3VyZWQgb3BlcmF0b3IsIG9yIG5vbmUgaXMKY29uZmlndXJlZCAoIzQyNCkuAAAAAAAAC05vdE9wZXJhdG9yAAAAAW8AAABwQSBiYXRjaCBpcyBl" +
        "bXB0eSBvciBhYm92ZSB0aGUgYmF0Y2ggbGltaXQsIG9yIHRoZSByZXF1ZXN0ZWQgYmF0Y2ggbGltaXQKaXMgMCBvciBhYm92ZSBgTUFYX0NIQVJHRV9CQVRDSGAgKCM0MjQpLgAAABBJbnZhbGlkQmF0Y2hTaXplAAABcAAAAEdBIGZlZSBjaGFuZ2Ugd2FzIHNjaGVk" +
        "dWxlZCBzb29uZXIgdGhhbiB0aGUgbWluaW11bSBkZWxheSBhbGxvd3MgKCM0MjYpLgAAAAAQRmVlRGVsYXlUb29TaG9ydAAAAXEAAAA8YGFjdGl2YXRlX2ZlZWAgd2FzIGNhbGxlZCB3aXRoIG5vIGZlZSBjaGFuZ2UgcGVuZGluZyAoIzQyNikuAAAADE5vUGVuZGlu" +
        "Z0ZlZQAAAXIAAABIVGhlIHBlbmRpbmcgZmVlIGNoYW5nZSBoYXMgbm90IHJlYWNoZWQgaXRzIGBlZmZlY3RpdmVfYXRgIGxlZGdlciAoIzQyNikuAAAAD0ZlZU5vdEVmZmVjdGl2ZQAAAAFzAAAARWBjaGFyZ2VgIHdhcyBhdHRlbXB0ZWQgYmVmb3JlIHRoZSBtYW5k" +
        "YXRlJ3MgYWN0aXZhdGlvbiBsZWRnZXIgKCM1MDgpLgAAAAAAAAxOb3RZZXRBY3RpdmUAAAF0",
        "AAAAAQAAAIBBIHN0YW5kaW5nIGF1dGhvcml6YXRpb24gZnJvbSBhIHN1YnNjcmliZXIgdG8gYSBtZXJjaGFudCwgYm91bmRlZCBpbgphbW91bnQsIGZyZXF1ZW5jeSwgdG90YWwgbnVtYmVyIG9mIGNoYXJnZXMgYW5kIHRvdGFsIHNwZW5kLgAAAAAAAAAHTWFuZGF0" +
        "ZQAAAAAhAAAASEZyb3plbiBhdCBzdWJzY3JpYmUgdGltZS4gQSBsYXRlciBwbGFuIGVkaXQgY2Fubm90IHJlcHJpY2UgdGhpcyBtYW5kYXRlLgAAAAZhbW91bnQAAAAAAAsAAAAvTnVtYmVyIG9mIGNoYXJnZXMgc3VjY2Vzc2Z1bGx5IGV4ZWN1dGVkIHNvIGZhci4A" +
        "AAAADGNoYXJnZXNfbWFkZQAAAAQAAAApVW5peCBzZWNvbmRzIHdoZW4gdGhlIG1hbmRhdGUgd2FzIG9wZW5lZC4AAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAANpEaXNjb3VudCBvbiB0aGUgbWFuZGF0ZSdzIGBhbW91bnRgIGluIGJhc2lzIHBvaW50cywgc2V0IGJ5" +
        "IHRoZSBtZXJjaGFudC4KQSBgZGlzY291bnRfYnBzYCBvZiBgMV8wMDBgIG1lYW5zIHRoZSBzdWJzY3JpYmVyIHBheXMgOTAlIG9mIHRoZSBub3JtYWwKcHJpY2UuIDAgbWVhbnMgbm8gZGlzY291bnQgaXMgYWN0aXZlLiBEaXNjb3VudHMgY2FuIG9ubHkgbG93ZXIg" +
        "dGhlIHByaWNlLgAAAAAADGRpc2NvdW50X2JwcwAAAAQAAAC2TnVtYmVyIG9mIHJlbWFpbmluZyBjaGFyZ2VzIGZvciB3aGljaCB0aGUgZGlzY291bnQgc3RpbGwgYXBwbGllcy4gQWZ0ZXIKZWFjaCBjaGFyZ2VkIHBlcmlvZCB0aGUgY291bnRlciBkZWNyZW1lbnRz" +
        "OyBhdCAwIHRoZSBmdWxsIGBhbW91bnRgIGlzCnJlc3RvcmVkLiAwIG1lYW5zIG5vIGRpc2NvdW50IGlzIGFjdGl2ZS4AAAAAABBkaXNjb3VudF9jaGFyZ2VzAAAABAAAAIpNYXhpbXVtIGFtb3VudCBhIG9uZS1vZmYgY2hhcmdlIG1heSBkZWJpdC4gWmVybyBtZWFu" +
        "cyBubyBhdXRob3JpemF0aW9uCmlzIHBlbmRpbmc7IGEgc3VjY2Vzc2Z1bCBvbmUtb2ZmIGNoYXJnZSBjb25zdW1lcyB0aGUgYXV0aG9yaXphdGlvbi4AAAAAABBleHRyYV9jaGFyZ2VfY2FwAAAACwAAAIJNZXJjaGFudCdzIG5ldCBwcm9jZWVkcyBmcm9tIHRoZSBv" +
        "bmUtb2ZmIGNoYXJnZSwgaW5jbHVkZWQgaW4gdGhlIHJlZnVuZApjZWlsaW5nLiBaZXJvIGZvciBtYW5kYXRlcyB3aXRob3V0IGEgc2V0dGxlZCBleHRyYSBjaGFyZ2UuAAAAAAAeZXh0cmFfY2hhcmdlX21lcmNoYW50X3JlY2VpdmVkAAAAAAALAAAAQldoZXRoZXIg" +
        "dGhpcyBtYW5kYXRlJ3Mgc2luZ2xlIG9uZS1vZmYgYXV0aG9yaXphdGlvbiBoYXMgYmVlbiB1c2VkLgAAAAAAEWV4dHJhX2NoYXJnZV91c2VkAAAAAAAAAQAAAMdQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzLCBmcm96ZW4gYXQgc3Vic2NyaWJlIHRpbWUuIEFu" +
        "IGFkbWluIGZlZQpjaGFuZ2UgdGhlcmVmb3JlIGNhbm5vdCBhbHRlciB0aGUgZWNvbm9taWNzIG9mIGEgbWFuZGF0ZSB0aGF0IGlzCmFscmVhZHkgb3BlbiDigJQgdGhlIHNhbWUgZ3VhcmFudGVlIHRoZSBwbGFuJ3MgcHJpY2UgYWxyZWFkeSBoYXMuAAAAAAdmZWVf" +
        "YnBzAAAAAAQAAAAhVW5pcXVlIGlkZW50aWZpZXIgb2YgdGhlIG1hbmRhdGUuAAAAAAAAAmlkAAAAAAAGAAAAtEtlZXBlciB0aXAgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtZXJjaGFudCBzaGFyZSwgZnJvemVuIGF0IHN1YnNjcmliZQp0aW1lIGZvciB0aGUgc2Ft" +
        "ZSByZWFzb24gYXMgYGZlZV9icHNgOiBhIGxhdGVyIHBsYW4gY2Fubm90IHJhaXNlIHdoYXQgYW4Kb3BlbiBtYW5kYXRlIHBheXMgd2hvZXZlciBzZXR0bGVzIGl0LgAAAAprZWVwZXJfYnBzAAAAAAAEAAAARFVuaXggc2Vjb25kcyB3aGVuIHRoZSBtb3N0IHJlY2Vu" +
        "dCBjaGFyZ2Ugd2FzIGV4ZWN1dGVkLCBvciAwIGlmIG5vbmUuAAAAC2xhc3RfY2hhcmdlAAAAAAYAAAENTWF4aW11bSBtZXRlcmVkIGFtb3VudCBwZXIgYmlsbGluZyBwZXJpb2QgKCMzNSkuIDAgbWVhbnMgdGhpcyBpcyBhCnN0YW5kYXJkIChub24tbWV0ZXJlZCkg" +
        "bWFuZGF0ZSB0aGF0IGFsd2F5cyBjaGFyZ2VzIHRoZSBmaXhlZCBgYW1vdW50YC4KV2hlbiBub24temVybywgdGhlIG1lcmNoYW50IHJlcG9ydHMgYWN0dWFsIHVzYWdlIGVhY2ggcGVyaW9kIHZpYQpgcmVwb3J0X3VzYWdlYCwgYW5kIHRoZSBjaGFyZ2UgdGFrZXMg" +
        "dGhhdCByZXBvcnRlZCBhbW91bnQgaW5zdGVhZC4AAAAAAAAKbWF4X2Ftb3VudAAAAAAACwAAABMwIG1lYW5zIG9wZW4tZW5kZWQuAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAA5E1heGltdW0gY29udGludW91cyBwYXVzZSBsZW5ndGggaW4gc2Vjb25kcywgZnJvemVu" +
        "IGF0IHN1YnNjcmliZSB0aW1lCmZyb20gdGhlIHBsYW4ncyBgbWF4X3BhdXNlX3NlY3NgLiAwIG1lYW5zIHVubGltaXRlZC4gTWFuZGF0ZXMgb3BlbmVkCmJlZm9yZSB0aGlzIGZpZWxkIGV4aXN0ZWQgZGVjb2RlIHRvIDAgYW5kIGFyZSB0aGVyZWZvcmUgdW5saW1p" +
        "dGVkLCBzbwp0aGV5IGFyZSB1bmFmZmVjdGVkLgAAAA5tYXhfcGF1c2Vfc2VjcwAAAAAABgAAAL5DZWlsaW5nIG9uIGV2ZXJ5dGhpbmcgdGhpcyBtYW5kYXRlIG1heSBldmVyIGRlYml0LCBmcm96ZW4gd2hlbiB0aGUKc3Vic2NyaWJlciBvcGVuZWQgaXQuIDAgbWVh" +
        "bnMgb3Blbi1lbmRlZC4gTWFuZGF0ZXMgb3BlbmVkIGJlZm9yZSB0aGlzCmZpZWxkIGV4aXN0ZWQgZGVjb2RlIHRvIDAgYW5kIGFyZSB0aGVyZWZvcmUgdW5jYXBwZWQuAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAC5NZXJjaGFudCByZWNlaXZpbmcgcGF5bWVudCB1" +
        "bmRlciB0aGlzIG1hbmRhdGUuAAAAAAAIbWVyY2hhbnQAAAATAAAAhE1pbmltdW0gbnVtYmVyIG9mIGJpbGxpbmcgcGVyaW9kcyB0aGUgc3Vic2NyaWJlciBjb21taXR0ZWQgdG8gYmVmb3JlCnRoZXkgbWF5IGNhbmNlbCwgZnJvemVuIGZyb20gdGhlIHBsYW4gYXQg" +
        "c2lnbi11cC4gMCBtZWFucyBub25lLgAAABJtaW5pbXVtX2NvbW1pdG1lbnQAAAAAAAQAAABAVW5peCBzZWNvbmRzLiBDaGFyZ2VhYmxlIG9uY2UgdGhlIGxlZGdlciB0aW1lc3RhbXAgcmVhY2hlcyB0aGlzLgAAAAtuZXh0X2NoYXJnZQAAAAAGAAAAwlVuaXggc2Vj" +
        "b25kcyB3aGVuIGEgc2NoZWR1bGVkIHBhdXNlIChgcGF1c2VfdW50aWxgKSBsaWZ0cyBieSBpdHNlbGYuCjAgbWVhbnMgbm8gc2NoZWR1bGU6IGEgcGF1c2VkIG1hbmRhdGUgc3RheXMgcGF1c2VkIHVudGlsIGBzZXRfcGF1c2VkYApyZXN1bWVzIGl0LiBPbmx5IG1l" +
        "YW5pbmdmdWwgd2hpbGUgYHN0YXR1c2AgaXMgYFBhdXNlZGAuAAAAAAAMcGF1c2VkX3VudGlsAAAABgAAAMBBY2NvdW50IHRoYXQgcmVjZWl2ZXMgdGhlIG1lcmNoYW50J3Mgc2hhcmUgb2YgZWFjaCBjaGFyZ2UsIGZyb3plbiBmcm9tCnRoZSBwbGFuJ3MgYHBheW91" +
        "dGAgYXQgc2lnbi11cC4gQSBsYXRlciBwYXlvdXQgY2hhbmdlIG9yIGEgcGxhbi1vd25lcgp0cmFuc2ZlciBuZXZlciByZWRpcmVjdHMgdGhpcyBvcGVuIG1hbmRhdGUncyBmdW5kcy4AAAAGcGF5b3V0AAAAAAATAAAAKkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMg" +
        "YmV0d2VlbiBjaGFyZ2VzLgAAAAAABnBlcmlvZAAAAAAABgAAAEFJRCBvZiB0aGUgcGxhbiBhZ2FpbnN0IHdoaWNoIHRoaXMgbWFuZGF0ZSB3YXMgb3BlbmVkIG9yIHVwZ3JhZGVkLgAAAAAAAAdwbGFuX2lkAAAAAAYAAAA7UGxhbiB0ZXJtcyBjb3BpZWQgYXQgc2ln" +
        "bi11cCAob3IgYXQgdGhlIGxhc3QgcGxhbiB1cGdyYWRlKS4AAAAADXBsYW5fc25hcHNob3QAAAAAAAfQAAAADFBsYW5TbmFwc2hvdAAAAHZSZWZlcnJhbCBzaGFyZSBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIG1lcmNoYW50J3Mgc2hhcmUsIGZyb3plbiBmcm9tIHRo" +
        "ZQpwbGFuIGF0IHNpZ24tdXAuIENhcHBlZCBhdCBgTUFYX1JFRkVSUkFMX0JQU2AuAAAAAAAMcmVmZXJyYWxfYnBzAAAABAAAAHZPcHRpb25hbCByZWZlcnJlciBwYWlkIGEgc2hhcmUgb2YgdGhlIG1lcmNoYW50J3MgbW9uZXkgb24gZXZlcnkgY2hhcmdlLgpgTm9u" +
        "ZWAgZGlzYWJsZXMgdGhlIHJlZmVycmFsIGZvciB0aGlzIG1hbmRhdGUuAAAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAAKtUb3RhbCBhbW91bnQgdGhlIG1lcmNoYW50IGhhcyByZWZ1bmRlZCBvbiB0aGlzIG1hbmRhdGUgc28gZmFyLiBUaGUKbWVyY2hhbnQgY2FuIG5l" +
        "dmVyIHJlZnVuZCBtb3JlIHRoYW4gaXQgaGFzIGNvbGxlY3RlZCwgc28gdGhpcyBjb3VudGVyCmlzIHRoZSBoYXJkIGNhcCBgcmVmdW5kYCBlbmZvcmNlcy4AAAAACHJlZnVuZGVkAAAACwAAAIpOdW1iZXIgb2Ygc2VhdHMgdGhlIHN1YnNjcmliZXIgaXMgcGF5aW5n" +
        "IGZvci4gYDFgIGZvciBub24tc2VhdCBwbGFucy4KYGFtb3VudGAgYWxyZWFkeSBlcXVhbHMgdGhlIHBlci1zZWF0IHByaWNlIG11bHRpcGxpZWQgYnkgdGhpcyB2YWx1ZS4AAAAAAAVzZWF0cwAAAAAAAAQAAAESRmlyc3QgbGVkZ2VyIHNlcXVlbmNlIGF0IHdoaWNo" +
        "IHRoaXMgbWFuZGF0ZSBtYXkgYmUgY2hhcmdlZCAoIzUwOCkuCmBOb25lYCBtZWFucyB0aGUgbWFuZGF0ZSB3YXMgYWN0aXZlIGZyb20gY3JlYXRpb24uIEEgbWFuZGF0ZSB3aXRoIGEKZnV0dXJlIGFjdGl2YXRpb24gbGVkZ2VyIHJlamVjdHMgYGNoYXJnZWAgd2l0" +
        "aCBgTm90WWV0QWN0aXZlYCBiZWZvcmUKdGhhdCBsZWRnZXIsIGFuZCBlbWl0cyBgTWFuZGF0ZUFjdGl2YXRlZGAgb24gaXRzIGZpcnN0IHNldHRsZWQgY2hhcmdlLgAAAAAADHN0YXJ0X2xlZGdlcgAAA+gAAAAEAAAAJ0N1cnJlbnQgbGlmZWN5Y2xlIHN0YXRlIG9m" +
        "IHRoZSBtYW5kYXRlLgAAAAAGc3RhdHVzAAAAAAfQAAAADU1hbmRhdGVTdGF0dXMAAAAAAAAxQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBwYXlpbmcgZm9yIHRoZSBtYW5kYXRlLgAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAOVRva2VuIGNvbnRyYWN0IGFkZHJl" +
        "c3MgaW4gd2hpY2ggcGF5bWVudHMgYXJlIGRlbm9taW5hdGVkLgAAAAAAAAV0b2tlbgAAAAAAABMAAABFVG90YWwgZGViaXRlZCBieSBzZXR0bGVkIGNoYXJnZXMgc28gZmFyLCB0aGUgZmlndXJlIGBtYXhfdG90YWxgIGNhcHMuAAAAAAAAC3RvdGFsX3NwZW50AAAA" +
        "AAs=",
        "AAAAAQAAADVBIGZlZSBjaGFuZ2Ugd2FpdGluZyBmb3IgaXRzIGVmZmVjdGl2ZSBsZWRnZXIgKCM0MjYpLgAAAAAAAAAAAAAKUGVuZGluZ0ZlZQAAAAAAAgAAACpGaXJzdCBsZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggaXQgYXBwbGllcy4AAAAAAAxlZmZlY3RpdmVf" +
        "YXQAAAAGAAAALVByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMgdGhhdCB3aWxsIGFwcGx5LgAAAAAAAAdmZWVfYnBzAAAAAAQ=",
        "AAAAAQAAAMxSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGBjaGFyZ2VgIHdvdWxkIHBheSByaWdodCBub3cuCgpDbGllbnRzIHVzZSB0aGlzIGluc3RlYWQgb2YgcmVjb21wdXRpbmcgdGhlIG1lcmNoYW50L2ZlZSBzcGxpdCwgc28gYSBxdW90ZQpjYW4gbmV2ZXIg" +
        "ZGlzYWdyZWUgd2l0aCBzZXR0bGVtZW50IGJlY2F1c2Ugb2YgYSBkaWZmZXJlbnQgcm91bmRpbmcgcnVsZS4AAAAAAAAAC0NoYXJnZVF1b3RlAAAAAAcAAABCVG90YWwgdGhlIHN1YnNjcmliZXIgd291bGQgYmUgZGViaXRlZDogdGhlIG1hbmRhdGUncyBmcm96ZW4g" +
        "cHJpY2UuAAAAAAAGYW1vdW50AAAAAAALAAAAflRydWUgd2hlbiBgY2hhcmdlYCB3b3VsZCBwYXNzIGl0cyBzdGF0dXMsIGNhcCBhbmQgdGltaW5nIGNoZWNrcyByaWdodApub3cuIFZhdWx0IGJhbGFuY2UgaXMgbm90IGNvbnNpZGVyZWQsIG1hdGNoaW5nIGBpc19k" +
        "dWVgLgAAAAAACmNoYXJnZWFibGUAAAAAAAEAAAA6VW5peCBzZWNvbmRzIGF0IHdoaWNoIHRoZSBtYW5kYXRlIG5leHQgYmVjb21lcyBjaGFyZ2VhYmxlLgAAAAAABmR1ZV9hdAAAAAAABgAAAEJQcm90b2NvbCBmZWUsIHRydW5jYXRlZCB0byB3aG9sZSBzdHJvb3Bz" +
        "IGV4YWN0bHkgYXMgYGNoYXJnZWAgZG9lcy4AAAAAAANmZWUAAAAACwAAAERUaGUgbWVyY2hhbnQncyBzaGFyZSBhZnRlciBib3RoIHRoZSBwcm90b2NvbCBmZWUgYW5kIHRoZSBrZWVwZXIgdGlwLgAAAA9tZXJjaGFudF9hbW91bnQAAAAACwAAALFVbml4IHNlY29u" +
        "ZHMgYXQgd2hpY2ggdGhlIHJldHJ5IHdpbmRvdyBjbG9zZXMsIGNvbXB1dGVkIGFzIGBkdWVfYXRgCnBsdXMgdGhlIGZyb3plbiB3aW5kb3cuIEVxdWFscyBgZHVlX2F0YCB3aGVuIHRoZXJlIGlzIG5vIHdpbmRvdywgc28gYQpjbGllbnQgY2FuIGFsd2F5cyBjb21w" +
        "YXJlIG9uZSBkZWFkbGluZS4AAAAAAAAIcmV0cnlfYXQAAAAGAAAAhkxlZGdlci1jb3VudCByZXRyeSB3aW5kb3cgZnJvemVuIGludG8gdGhlIG1hbmRhdGUgYXQgc2lnbi11cCAoIzM0MykuCmBOb25lYCBtZWFucyBhIGZhaWxlZCBjaGFyZ2UgbWF5IGJlIGZsYWdn" +
        "ZWQgYXMgc29vbiBhcyBpdCBpcyBkdWUuAAAAAAAUcmV0cnlfd2luZG93X2xlZGdlcnMAAAPoAAAABA==",
        "AAAAAQAAAIVWYWx1ZXMgZnJvbSBhIHNldHRsZWQgY2hhcmdlLiBgbWVyY2hhbnRfYW1vdW50YCBtYXRjaGVzIGBDaGFyZ2VkLmFtb3VudGA6CnRoZSBtZXJjaGFudCdzIHNoYXJlIGFmdGVyIHRoZSBwcm90b2NvbCBmZWUgYW5kIGtlZXBlciB0aXAuAAAAAAAAAAAA" +
        "AAxDaGFyZ2VSZXN1bHQAAAAFAAAASFRvdGFsIG51bWJlciBvZiBjaGFyZ2VzIGNvbXBsZXRlZCB1bmRlciB0aGlzIG1hbmRhdGUgaW5jbHVkaW5nIHRoaXMgb25lLgAAAAxjaGFyZ2VzX21hZGUAAAAEAAAARFdoZXRoZXIgdGhlIG1hbmRhdGUgaGFzIHJlYWNoZWQg" +
        "aXRzIGNoYXJnZSBjYXAgYW5kIGlzIG5vdyBjb21wbGV0ZWQuAAAACWNvbXBsZXRlZAAAAAAAAAEAAAAlUHJvdG9jb2wgZmVlIGNvbGxlY3RlZCBvbiB0aGUgY2hhcmdlLgAAAAAAAANmZWUAAAAACwAAAEdBbW91bnQgdHJhbnNmZXJyZWQgdG8gdGhlIG1lcmNoYW50" +
        "IGFmdGVyIGZlZSBhbmQga2VlcGVyIHRpcCBkZWR1Y3Rpb25zLgAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAA5VGltZXN0YW1wIGluIFVuaXggc2Vjb25kcyB3aGVuIHRoZSBuZXh0IGNoYXJnZSBmYWxscyBkdWUuAAAAAAAAC25leHRfY2hhcmdlAAAAAAY=",
        "AAAAAQAAASJFc3RpbWF0ZWQgZW5kIG9mIGEgY2FwcGVkIG1hbmRhdGUsIGluIHRoZSB1bml0cyBhIFVJIG5lZWRzIHdpdGhvdXQgZXh0cmEKbWF0aCAoIzI4NykuIGB0aW1lc3RhbXBgIGlzIFVuaXggc2Vjb25kcyAoZm9ybWF0IGl0IGFzIElTTy04NjAxIGNsaWVu" +
        "dApzaWRlKSwgYGxlZGdlcmAgdGhlIGxlZGdlciBzZXF1ZW5jZSB0aGF0IHRpbWUgaXMgZXhwZWN0ZWQgdG8gbGFuZCBpbiwgYW5kCmBwZXJpb2RzX3JlbWFpbmluZ2AgaG93IG1hbnkgYmlsbGluZyBwZXJpb2RzIHNlcGFyYXRlIG5vdyBmcm9tIHRoYXQgZW5kLgAA" +
        "AAAAAAAAAAxFc3RpbWF0ZWRFbmQAAAAEAAAAekxlZGdlciBzZXF1ZW5jZSBleHBlY3RlZCBhdCBgdGltZXN0YW1wYCwgYXNzdW1pbmcKYFNFQ09ORFNfUEVSX0xFREdFUmAtc2Vjb25kIGxlZGdlcnMuIE5ldmVyIGVhcmxpZXIgdGhhbiB0aGUgY3VycmVudCBvbmUu" +
        "AAAAAAAGbGVkZ2VyAAAAAAAEAAAAX1dob2xlIGJpbGxpbmcgcGVyaW9kcyBmcm9tIG5vdyB1bnRpbCBgdGltZXN0YW1wYCwgcm91bmRlZCB1cC4gWmVybyBvbmNlCnRoZSBlbmQgaXMgaW4gdGhlIHBhc3QuAAAAABFwZXJpb2RzX3JlbWFpbmluZwAAAAAAAAYAAAAz" +
        "Q2hhcmdlcyBzdGlsbCB0byBiZSBtYWRlIGJlZm9yZSB0aGUgY2FwIGlzIHJlYWNoZWQuAAAAABFyZW1haW5pbmdfY2hhcmdlcwAAAAAAAAQAAABIVW5peCBzZWNvbmRzIG9mIHRoZSBmaW5hbCBzY2hlZHVsZWQgKG9yLCBvbmNlIGNvbXBsZXRlZCwgYWN0dWFsKSBj" +
        "aGFyZ2UuAAAACXRpbWVzdGFtcAAAAAAAAAY=",
        "AAAAAQAAADtGcm96ZW4gYmlsbGluZyB0ZXJtcyBhbmQgY3VycmVudCBwYXVzZSBzdGF0ZSBmb3IgYSBtYW5kYXRlLgAAAAAAAAAADE1hbmRhdGVUZXJtcwAAAAsAAAAxQW1vdW50IGNoYXJnZWQgZm9yIGVhY2ggc2NoZWR1bGVkIGJpbGxpbmcgcGVyaW9kLgAAAAAA" +
        "AAZhbW91bnQAAAAAAAsAAAA2TWF4aW11bSBhbW91bnQgb2YgYSBwZW5kaW5nIG9uZS1vZmYgY2hhcmdlICgwID0gbm9uZSkuAAAAAAAQZXh0cmFfY2hhcmdlX2NhcAAAAAsAAABBUHJvdG9jb2wgZmVlIGluIGJhc2lzIHBvaW50cywgZnJvemVuIHdoZW4gdGhlIG1h" +
        "bmRhdGUgd2FzIG9wZW5lZC4AAAAAAAAHZmVlX2JwcwAAAAAEAAAAKk1heGltdW0gbnVtYmVyIG9mIGNoYXJnZXMgKDAgPSB1bmxpbWl0ZWQpLgAAAAAAC21heF9jaGFyZ2VzAAAAAAQAAAA7TWF4aW11bSBjb250aW51b3VzIHBhdXNlIGxlbmd0aCBpbiBzZWNvbmRz" +
        "ICgwID0gdW5saW1pdGVkKS4AAAAADm1heF9wYXVzZV9zZWNzAAAAAAAGAAAAJ01heGltdW0gbGlmZXRpbWUgZGViaXQgKDAgPSB1bmxpbWl0ZWQpLgAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAIRNaW5pbXVtIG51bWJlciBvZiBiaWxsaW5nIHBlcmlvZHMgdG8gY29t" +
        "cGxldGUgYmVmb3JlIHN1YnNjcmliZXIKY2FuY2VsbGF0aW9uLiBNYW5kYXRlcyBvcGVuZWQgYmVmb3JlIHRoaXMgZmllbGQgZXhpc3RlZCBkZWNvZGUgdG8gMC4AAAASbWluaW11bV9jb21taXRtZW50AAAAAAAEAAAANlVuaXggc2Vjb25kcyB3aGVuIHRoZSBuZXh0" +
        "IHNjaGVkdWxlZCBjaGFyZ2UgZmFsbHMgZHVlLgAAAAAAC25leHRfY2hhcmdlAAAAAAYAAAAsV2hldGhlciBhIHBhdXNlIGN1cnJlbnRseSBwcmV2ZW50cyBjaGFyZ2luZy4AAAAGcGF1c2VkAAAAAAABAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAG" +
        "cGVyaW9kAAAAAAAGAAAAHVBsYW4gdGVybXMgY29waWVkIGF0IHNpZ24tdXAuAAAAAAAADXBsYW5fc25hcHNob3QAAAAAAAfQAAAADFBsYW5TbmFwc2hvdA==",
        "AAAAAQAAAI1QbGFuIHRlcm1zIGNhcHR1cmVkIHdoZW4gYSBtYW5kYXRlIGlzIG9wZW5lZCBvciB1cGdyYWRlZC4gVGhlIHJlZ2lzdHJ5J3MKbXV0YWJsZSBzdGF0ZSAoc3VjaCBhcyBjaGFyZ2luZyBwYXVzZSBzdGF0dXMpIHJlbWFpbnMgYXV0aG9yaXRhdGl2ZS4A" +
        "AAAAAAAAAAAADFBsYW5TbmFwc2hvdAAAAAMAAAAgVG90YWwgY2hhcmdlIHBlciBiaWxsaW5nIHBlcmlvZC4AAAAGYW1vdW50AAAAAAALAAAAOVBsYW4gbmFtZSBhdCB0aGUgdGltZSB0aGUgc3Vic2NyaWJlciBhZ3JlZWQgdG8gaXRzIHRlcm1zLgAAAAAAAARuYW1l" +
        "AAAAEAAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABg==",
        "AAAAAgAAACtMaWZlY3ljbGUgc3RhdHVzIG9mIGEgc3Vic2NyaXB0aW9uIG1hbmRhdGUuAAAAAAAAAAANTWFuZGF0ZVN0YXR1cwAAAAAAAAUAAAAAAAAAFENoYXJnZWFibGUgd2hlbiBkdWUuAAAABkFjdGl2ZQAAAAAAAAAAADJUZW1wb3JhcmlseSBub3QgY2hhcmdl" +
        "YWJsZS4gU3Vic2NyaWJlciBjYW4gcmVzdW1lLgAAAAAABlBhdXNlZAAAAAAAAAAAACtUZXJtaW5hdGVkIGJ5IHRoZSBzdWJzY3JpYmVyLiBJcnJldmVyc2libGUuAAAAAAlDYW5jZWxsZWQAAAAAAAAAAAAAM1JlYWNoZWQgYG1heF9jaGFyZ2VzYCBvciBgbWF4X3Rv" +
        "dGFsYC4gSXJyZXZlcnNpYmxlLgAAAAAJQ29tcGxldGVkAAAAAAAAAAAAAHxEdWUgYnV0IHZhdWx0IGJhbGFuY2UgaW5zdWZmaWNpZW50OyBwZW5kaW5nIGNhbmNlbGxhdGlvbiAoIzM0KS4KQSBzdWNjZXNzZnVsIGBjaGFyZ2VgIHdoaWxlIGluIHRoaXMgc3RhdGUg" +
        "cmVzdG9yZXMgYEFjdGl2ZWAuAAAAB1Bhc3REdWUA",
        "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNl" +
        "bWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUgbmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==",
        "AAAAAQAAAIRTdW1tYXJ5IG9mIGEgbWFuZGF0ZSBmb3IgbGlzdCB2aWV3cy4gQ29udGFpbnMgdGhlIGZpZWxkcyBhIHdhbGxldCBuZWVkcyB0bwpkaXNwbGF5IGEgc3Vic2NyaXB0aW9uIHdpdGhvdXQgZmV0Y2hpbmcgdGhlIGZ1bGwgbWFuZGF0ZS4AAAAAAAAADk1h" +
        "bmRhdGVTdW1tYXJ5AAAAAAAKAAAAGkFtb3VudCBjaGFyZ2VkIHBlciBwZXJpb2QuAAAAAAAGYW1vdW50AAAAAAALAAAAL051bWJlciBvZiBjaGFyZ2VzIHN1Y2Nlc3NmdWxseSBleGVjdXRlZCBzbyBmYXIuAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAIVVuaXF1ZSBp" +
        "ZGVudGlmaWVyIG9mIHRoZSBtYW5kYXRlLgAAAAAAAAJpZAAAAAAABgAAACpNYXhpbXVtIG51bWJlciBvZiBjaGFyZ2VzICgwID0gdW5saW1pdGVkKS4AAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAALk1lcmNoYW50IHJlY2VpdmluZyBwYXltZW50IHVuZGVyIHRoaXMg" +
        "bWFuZGF0ZS4AAAAAAAhtZXJjaGFudAAAABMAAAAsVW5peCBzZWNvbmRzIHdoZW4gdGhlIG5leHQgY2hhcmdlIGZhbGxzIGR1ZS4AAAALbmV4dF9jaGFyZ2UAAAAABgAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABgAAAChQbGFu" +
        "IElEIHRoaXMgbWFuZGF0ZSB3YXMgb3BlbmVkIGFnYWluc3QuAAAAB3BsYW5faWQAAAAABgAAACdDdXJyZW50IGxpZmVjeWNsZSBzdGF0ZSBvZiB0aGUgbWFuZGF0ZS4AAAAABnN0YXR1cwAAAAAH0AAAAA1NYW5kYXRlU3RhdHVzAAAAAAAAOVRva2VuIGNvbnRyYWN0" +
        "IGFkZHJlc3MgaW4gd2hpY2ggcGF5bWVudHMgYXJlIGRlbm9taW5hdGVkLgAAAAAAAAV0b2tlbgAAAAAAABM=",
        "AAAAAQAAAClSZWFkLW9ubHkgcHJldmlldyBvZiBhbiBgdXBncmFkZWAgKCM0MjcpLgAAAAAAAAAAAAAOUHJvcmF0aW9uUXVvdGUAAAAAAAMAAAB8V2hhdCB0aGUgc3Vic2NyaWJlciBpcyBkZWJpdGVkIG9uIHVwZ3JhZGluZyBub3c6IHRoZSBwcmljZSBkaWZmZXJl" +
        "bmNlCmZvciB0aGUgcmVzdCBvZiB0aGUgY3VycmVudCBwZXJpb2QuIDAgZm9yIGEgZG93bmdyYWRlLgAAAAlkZWJpdF9ub3cAAAAAAAALAAAAQlVuaXggc2Vjb25kcyBvZiB0aGUgbmV4dCBjaGFyZ2UsIHRoZSBmaXJzdCBhdCBgbmV3X3BlcmlvZF9hbW91bnRgLgAA" +
        "AAAADGVmZmVjdGl2ZV9hdAAAAAYAAAA8VGhlIG5ldyBwbGFuJ3MgcHJpY2UgcGVyIHBlcmlvZCwgYmVmb3JlIGFueSBhY3RpdmUgZGlzY291bnQuAAAAEW5ld19wZXJpb2RfYW1vdW50AAAAAAAACw==",
        "AAAAAQAAAEFFeGFjdCBzZXR0bGVtZW50IHJlY2lwaWVudHMgYW5kIGFtb3VudHMgZm9yIGEgcHJvc3BlY3RpdmUgY2hhcmdlLgAAAAAAAAAAAAAQQ2hhcmdlU2ltdWxhdGlvbgAAAA0AAAApVG90YWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2NyaWJlci4A" +
        "AAAAAAAGYW1vdW50AAAAAAALAAAAR1doZXRoZXIgdGltaW5nLCBzdGF0dXMsIGNhcHMgYW5kIGNvbmZpZ3VyZWQgcGF1c2VzIHBlcm1pdCBjaGFyZ2luZyBub3cuAAAAAApjaGFyZ2VhYmxlAAAAAAABAAAAKFVuaXggc2Vjb25kcyBhdCB3aGljaCB0aGUgY2hhcmdl" +
        "IGlzIGR1ZS4AAAAGZHVlX2F0AAAAAAAGAAAADVByb3RvY29sIGZlZS4AAAAAAAADZmVlAAAAAAsAAAAjQWRkcmVzcyByZWNlaXZpbmcgdGhlIHByb3RvY29sIGZlZS4AAAAABmZlZV90bwAAAAAAEwAAADFQcm9wb3NlZCBrZWVwZXIgYWRkcmVzcyBhbmQgcmVjaXBp" +
        "ZW50IG9mIGFueSB0aXAuAAAAAAAABmtlZXBlcgAAAAAAEwAAADlNZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBmZWVzLCBrZWVwZXIgdGlwIGFuZCByZWZlcnJhbC4AAAAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAArQWRkcmVzcyByZWNlaXZpbmcgdGhlIG1l" +
        "cmNoYW50J3MgbmV0IHNoYXJlLgAAAAAGcGF5b3V0AAAAAAATAAAAMlJlZmVycmFsIHBheW1lbnQgKHplcm8gd2hlbiB0aGVyZSBpcyBubyByZWZlcnJlcikuAAAAAAAIcmVmZXJyYWwAAAALAAAAG1JlZmVycmFsIHJlY2lwaWVudCwgaWYgYW55LgAAAAAIcmVmZXJy" +
        "ZXIAAAPoAAAAEwAAADBTdWJzY3JpYmVyIHdob3NlIHZhdWx0IGJhbGFuY2Ugd291bGQgYmUgZGViaXRlZC4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAtLZWVwZXIgdGlwLgAAAAADdGlwAAAAAAsAAAAaVG9rZW4gdXNlZCBmb3IgdGhlIGNoYXJnZS4AAAAAAAV0b2tl" +
        "bgAAAAAAABM=",
        "AAAAAQAAADdPdXRjb21lIG9mIG9uZSBtYW5kYXRlIGluIGEgYGNoYXJnZV9iYXRjaGAgY2FsbCAoIzQyNCkuAAAAAAAAAAARQmF0Y2hDaGFyZ2VSZXN1bHQAAAAAAAADAAAAIFdoZXRoZXIgdGhlIG1hbmRhdGUgd2FzIGNoYXJnZWQuAAAAB2NoYXJnZWQAAAAAAQAA" +
        "AD9UaGUgYEVycm9yYCBjb2RlIHRoYXQgc3RvcHBlZCB0aGUgY2hhcmdlLCBvciAwIGlmIGl0IHN1Y2NlZWRlZC4AAAAACmVycm9yX2NvZGUAAAAAAAQAAAAcTWFuZGF0ZSB0aGlzIG91dGNvbWUgaXMgZm9yLgAAAAptYW5kYXRlX2lkAAAAAAAG",
        "AAAABQAAADdFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIGNoYXJnZSBpcyBzdWNjZXNzZnVsbHkgZXhlY3V0ZWQuAAAAAAAAAAAHQ2hhcmdlZAAAAAABAAAAB2NoYXJnZWQAAAAADAAAABpJRCBvZiB0aGUgY2hhcmdlZCBtYW5kYXRlLgAAAAAACm1hbmRhdGVfaWQAAAAA" +
        "AAYAAAABAAAAIkFjY291bnQgb2YgdGhlIHN1YnNjcmliZXIgZGViaXRlZC4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAACFBY2NvdW50IG9mIHRoZSBtZXJjaGFudCBjcmVkaXRlZC4AAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAK5TRVAtNDEgdG9rZW4gdGhh" +
        "dCBgYW1vdW50YCwgYGZlZWAgYW5kIGB0aXBgIGFyZSBkZW5vbWluYXRlZCBpbi4gV2l0aG91dAppdCBhbiBpbmRleGVyIG11c3Qgam9pbiBvbiB0aGUgbWFuZGF0ZSB0byB0b3RhbCByZXZlbnVlIHBlciB0b2tlbiwgYW5kCmNhbm5vdCBkbyBzbyBmcm9tIGV2ZW50" +
        "cyBhbG9uZS4AAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAOU1lcmNoYW50IHNoYXJlIGFmdGVyIHRoZSBwcm90b2NvbCBmZWUgYW5kIHRoZSBrZWVwZXIgdGlwLgAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAFlByb3RvY29sIGZlZSBkZWR1Y3RlZC4AAAAAAANmZWUA" +
        "AAAACwAAAAAAAACHUGFpZCB0byBga2VlcGVyYCBvdXQgb2YgdGhlIG1lcmNoYW50IHNoYXJlLiBUaGUgc3Vic2NyaWJlcidzIHRvdGFsIGRlYml0CmlzIGBhbW91bnQgKyBmZWUgKyB0aXBgIGV4YWN0bHkgYXMgaXQgd2FzIGJlZm9yZSB0aXBzIGV4aXN0ZWQuAAAA" +
        "AAN0aXAAAAAACwAAAAAAAAA2QWNjb3VudCB0aGF0IHNldHRsZWQgdGhpcyBjaGFyZ2UgYW5kIHJlY2VpdmVkIHRoZSB0aXAuAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAADVUb3RhbCBudW1iZXIgb2YgY2hhcmdlcyBjb21wbGV0ZWQgdW5kZXIgdGhpcyBtYW5kYXRl" +
        "LgAAAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAAAAAAC5Vbml4IHRpbWVzdGFtcCB3aGVuIHRoZSBuZXh0IGNoYXJnZSBmYWxscyBkdWUuAAAAAAALbmV4dF9jaGFyZ2UAAAAABgAAAAAAAABiUmVmZXJyYWwgc2hhcmUgcGFpZCB0byBgcmVmZXJyZXJgIG91dCBvZiB0" +
        "aGUgbWVyY2hhbnQncyBzaGFyZSwgMCB3aGVuCnRoZSBtYW5kYXRlIGhhcyBubyByZWZlcnJlci4AAAAAAAhyZWZlcnJhbAAAAAsAAAAAAAAAKEFjY291bnQgcGFpZCB0aGUgcmVmZXJyYWwgc2hhcmUsIGlmIGFueS4AAAAIcmVmZXJyZXIAAAPoAAAAEwAAAAAAAAAC",
        "AAAABQAAARtBIG1lcmNoYW50IHJlZnVuZGVkIHBhcnQgb2Ygd2hhdCBpdCBjb2xsZWN0ZWQgZm9yIGEgbWFuZGF0ZS4gVGhlIGV2ZW50CmxpbmtzIHRoZSByZWZ1bmQgdG8gdGhlIG1hbmRhdGUsIHNvIGJvdGggc2lkZXMgY2FuIHByb3ZlIGEgcmVmdW5kIGZyb20K" +
        "Y2hhaW4gZGF0YSBhbG9uZS4gYHJlZnVuZGVkX3RvdGFsYCBpcyB0aGUgcnVubmluZyB0b3RhbCByZWZ1bmRlZCBvbiB0aGlzCm1hbmRhdGUsIHdoaWNoIGlzIHdoYXQgdGhlIGNvbnRyYWN0IGNhcHMgYXQgdGhlIG1lcmNoYW50J3MgcmVjZWlwdHMuAAAAAAAAAAAI" +
        "UmVmdW5kZWQAAAABAAAACHJlZnVuZGVkAAAABQAAABtJRCBvZiB0aGUgcmVmdW5kZWQgbWFuZGF0ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAI1N1YnNjcmliZXIgd2hvIHJlY2VpdmVkIHRoZSByZWZ1bmQuAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAA" +
        "AB9NZXJjaGFudCB3aG8gaXNzdWVkIHRoZSByZWZ1bmQuAAAAAAhtZXJjaGFudAAAABMAAAABAAAALFJlZnVuZCBhbW91bnQgdHJhbnNmZXJyZWQgaW4gdGhpcyBvcGVyYXRpb24uAAAABmFtb3VudAAAAAAACwAAAAAAAAAyQ3VtdWxhdGl2ZSBhbW91bnQgcmVmdW5k" +
        "ZWQgb24gdGhpcyBtYW5kYXRlIHNvIGZhci4AAAAAAA5yZWZ1bmRlZF90b3RhbAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAXhFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIG1vdmVzIGEgbWFuZGF0ZSBvbnRvIGEgZGlmZmVyZW50IHBsYW4uCgpgY2hhcmdlZGAgaXMgdGhlIHByb3JhdGVkIGRpZmZlcmVuY2UgY29sbGVjdGVkIGZvciB0aGUgcGFydCBvZiB0aGUKY3VycmVudCBw" +
        "ZXJpb2QgdGhhdCB3YXMgc3RpbGwgYWhlYWQ7IGl0IGlzIHplcm8gZm9yIGEgZG93bmdyYWRlLCB3aGljaAp0YWtlcyBlZmZlY3QgYXQgdGhlIG5leHQgY2hhcmdlIGFuZCBuZXZlciByZWZ1bmRzIGFueXRoaW5nLiBUaGUgZXZlbnQKY2FycmllcyB0aGUgb2xkIGFu" +
        "ZCB0aGUgbmV3IHRlcm1zIHNvIGFuIGluZGV4ZXIgY2FuIHNob3cgdGhlIGNoYW5nZQp3aXRob3V0IGEgZm9sbG93LXVwIGNvbnRyYWN0IHJlYWQuAAAAAAAAAAhVcGdyYWRlZAAAAAEAAAAIdXBncmFkZWQAAAAKAAAAG0lEIG9mIHRoZSB1cGdyYWRlZCBtYW5kYXRl" +
        "LgAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAYU3Vic2NyaWJlciB3aG8gdXBncmFkZWQuAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAALU1lcmNoYW50IHJlY2VpdmluZyBwYXltZW50IHVuZGVyIHRoZSBtYW5kYXRlLgAAAAAAAAhtZXJjaGFudAAAABMAAAAB" +
        "AAAAEVByZXZpb3VzIHBsYW4gSUQuAAAAAAAAC29sZF9wbGFuX2lkAAAAAAYAAAAAAAAADE5ldyBwbGFuIElELgAAAAtuZXdfcGxhbl9pZAAAAAAGAAAAAAAAADlUaGUgcHJpY2UgdGhlIG1hbmRhdGUgcGFpZCBwZXIgcGVyaW9kIGJlZm9yZSB0aGUgdXBncmFkZS4A" +
        "AAAAAAAKb2xkX2Ftb3VudAAAAAAACwAAAAAAAAA6VGhlIHByaWNlIHRoZSBtYW5kYXRlIHBheXMgcGVyIHBlcmlvZCBmcm9tIHRoZSB1cGdyYWRlIG9uLgAAAAAACm5ld19hbW91bnQAAAAAAAsAAAAAAAAASkRpZmZlcmVuY2UgY29sbGVjdGVkIG5vdywgcHJvcmF0" +
        "ZWQgYW5kIHJvdW5kZWQgZG93bi4gWmVybyBmb3IgYQpkb3duZ3JhZGUuAAAAAAAHY2hhcmdlZAAAAAALAAAAAAAAACJUaGUgbmV3IHBsYW4ncyBwZXJpb2QsIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAAD1XaGVuIHRoZSBuZXh0IGNoYXJnZSBm" +
        "YWxscyBkdWUuIFRoZSB1cGdyYWRlIGRvZXMgbm90IG1vdmUgaXQuAAAAAAAAC25leHRfY2hhcmdlAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAACxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNhbmNlbHMgYSBtYW5kYXRlLgAAAAAAAAAJQ2FuY2VsbGVkAAAAAAAAAQAAAAljYW5jZWxsZWQAAAAAAAAEAAAAHElEIG9mIHRoZSBjYW5jZWxsZWQgbWFuZGF0ZS4AAAAKbWFuZGF0ZV9pZAAAAAAABgAA" +
        "AAEAAAAoQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciB3aG8gY2FuY2VsbGVkLgAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAADZUb3RhbCBudW1iZXIgb2YgY2hhcmdlcyBjb21wbGV0ZWQgYmVmb3JlIGNhbmNlbGxhdGlvbi4AAAAAAAxjaGFyZ2VzX21hZGUAAAAE" +
        "AAAAAAAAAPJXaHkgdGhlIHN1YnNjcmliZXIgbGVmdCwgYXMgb25lIG9mIHRoZSBkb2N1bWVudGVkIGBDQU5DRUxfUkVBU09OXypgCmNvZGVzLiBgMGAgbWVhbnMgbm8gcmVhc29uIGdpdmVuLCB3aGljaCBpcyB3aGF0IGBjYW5jZWxgIGFuZApgY2FuY2VsX3BhZ2Vg" +
        "IGVtaXQuIENhcnJpZWQgb24gdGhlIHdpcmUgc28gYSBtZXJjaGFudCBjYW4gY29tcHV0ZQpjaHVybiB3aXRob3V0IGEgY29udHJhY3QgcmVhZCBwZXIgY2FuY2VsbGF0aW9uLgAAAAAABnJlYXNvbgAAAAAABAAAAAAAAAAC",
        "AAAABQAAAIZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNjaGVkdWxlcyBhIHByb3RvY29sIGZlZSBjaGFuZ2UgKCM0MjYpLiBBIGxhdGVyCmBGZWVQZW5kaW5nYCByZXBsYWNlcyBhbiBlYXJsaWVyIG9uZSB0aGF0IGhhcyBub3QgdGFrZW4gZWZmZWN0LgAAAAAAAAAA" +
        "AApGZWVQZW5kaW5nAAAAAAABAAAAC2ZlZV9wZW5kaW5nAAAAAAQAAAAoQWRtaW4gYWNjb3VudCB0aGF0IHNjaGVkdWxlZCB0aGUgY2hhbmdlLgAAAAVhZG1pbgAAAAAAABMAAAABAAAAO1Byb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMgaW4gZm9yY2UgdW50aWwg" +
        "YGVmZmVjdGl2ZV9hdGAuAAAAAAtvbGRfZmVlX2JwcwAAAAAEAAAAAAAAADRQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzIGZyb20gYGVmZmVjdGl2ZV9hdGAgb24uAAAAC25ld19mZWVfYnBzAAAAAAQAAAAAAAAAM0ZpcnN0IGxlZGdlciBzZXF1ZW5jZSBhdCB3" +
        "aGljaCB0aGUgbmV3IGZlZSBhcHBsaWVzLgAAAAAMZWZmZWN0aXZlX2F0AAAABgAAAAAAAAAC",
        "AAAABQAAAD1FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIG9wZW5zIGEgbmV3IG1hbmRhdGUgYWdhaW5zdCBhIHBsYW4uAAAAAAAAAAAAAApTdWJzY3JpYmVkAAAAAAABAAAACnN1YnNjcmliZWQAAAAAAA8AAAAvVW5pcXVlIGlkZW50aWZpZXIgb2YgdGhlIG5ld2x5" +
        "IGNyZWF0ZWQgbWFuZGF0ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAGkFjY291bnQgb2YgdGhlIHN1YnNjcmliZXIuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAYQWNjb3VudCBvZiB0aGUgbWVyY2hhbnQuAAAACG1lcmNoYW50AAAAEwAAAAEAAAAd" +
        "SUQgb2YgdGhlIHBsYW4gc3Vic2NyaWJlZCB0by4AAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAACJBbW91bnQgY2hhcmdlZCBwZXIgYmlsbGluZyBwZXJpb2QuAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBl" +
        "cmlvZAAAAAAABgAAAAAAAAAsVW5peCB0aW1lc3RhbXAgd2hlbiB0aGUgZmlyc3QgY2hhcmdlIGlzIGR1ZS4AAAALbmV4dF9jaGFyZ2UAAAAABgAAAAAAAACCMCBtZWFucyBvcGVuLWVuZGVkLiBDYXJyaWVkIGluIHRoZSBldmVudCBzbyBpbmRleGVycyBkbyBub3Qg" +
        "aGF2ZSB0bwptYWtlIGEgZm9sbG93LXVwIGNvbnRyYWN0IHJlYWQgdG8gbGVhcm4gYSBtYW5kYXRlJ3Mgc3BlbmQgY2FwLgAAAAAAC21heF9jaGFyZ2VzAAAAAAQAAAAAAAAAEzAgbWVhbnMgb3Blbi1lbmRlZC4AAAAACW1heF90b3RhbAAAAAAAAAsAAAAAAAAAO1Ro" +
        "ZSBmZWUgcmF0ZSBmcm96ZW4gaW50byB0aGlzIG1hbmRhdGUsIGZvciB0aGUgc2FtZSByZWFzb24uAAAAAAdmZWVfYnBzAAAAAAQAAAAAAAAAPVRoZSBrZWVwZXIgdGlwIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSwgZm9yIHRoZSBzYW1lIHJlYXNvbi4AAAAAAAAK" +
        "a2VlcGVyX2JwcwAAAAAABAAAAAAAAAAuVGhlIHJlZmVycmVyIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSwgaWYgYW55LgAAAAAACHJlZmVycmVyAAAD6AAAABMAAAAAAAAAVFRoZSByZWZlcnJhbCByYXRlIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSwgaW4gYmFz" +
        "aXMgcG9pbnRzIG9mIHRoZQptZXJjaGFudCdzIHNoYXJlLgAAAAxyZWZlcnJhbF9icHMAAAAEAAAAAAAAADtNaW5pbXVtIG51bWJlciBvZiBiaWxsaW5nIHBlcmlvZHMgZnJvemVuIGludG8gdGhpcyBtYW5kYXRlLgAAAAASbWluaW11bV9jb21taXRtZW50AAAAAAAE" +
        "AAAAAAAAAHVGaXJzdCBsZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggdGhlIG1hbmRhdGUgbWF5IGJlIGNoYXJnZWQgKCM1MDgpLCBvcgpgTm9uZWAgd2hlbiB0aGUgbWFuZGF0ZSBpcyBhY3RpdmUgZnJvbSBjcmVhdGlvbi4AAAAAAAAMc3RhcnRfbGVkZ2VyAAAD6AAA" +
        "AAQAAAAAAAAAAg==",
        "AAAABQAAAkpNZXJjaGFudCBub3RpZmljYXRpb24gaG9vayAoIzI5Nik6IGVtaXR0ZWQgdGhlIGZpcnN0IHRpbWUgYSBkdWUgbWFuZGF0ZSdzCmNoYXJnZSBmYWlscywgc28gb2ZmLWNoYWluIGR1bm5pbmcgY2FuIHJlYWN0IHByb21wdGx5LgoKQSBmYWlsZWQgYGNo" +
        "YXJnZWAgaXMgcm9sbGVkIGJhY2sgdG9nZXRoZXIgd2l0aCBhbnkgZXZlbnQgaXQgd291bGQgZW1pdCwgc28KdGhlIGZhaWx1cmUgaXMgcmVjb3JkZWQgYnkgYGZsYWdfZmFpbGVkX2NoYXJnZWAsIHdoaWNoIHByb3ZlcyBvbiBjaGFpbiB0aGF0CnRoZSBjaGFyZ2Ug" +
        "d291bGQgZmFpbCByaWdodCBub3cuIFRoZSBldmVudCBmaXJlcyBvbmNlIHBlciBydW4gb2YgZmFpbHVyZXM6CmZ1cnRoZXIgZmxhZ3MgYXJlIG5vLW9wcyB1bnRpbCBhIHN1Y2Nlc3NmdWwgYGNoYXJnZWAgY2xlYXJzIHRoZSBydW4sIGFmdGVyCndoaWNoIHRoZSBu" +
        "ZXh0IGZhaWx1cmUgbm90aWZpZXMgYWdhaW4uCgpgbWVyY2hhbnRgIGlzIGEgdG9waWMgc28gYSBtZXJjaGFudCdzIGR1bm5pbmcgc2VydmljZSBjYW4gc3Vic2NyaWJlIHRvIGl0cwpvd24gZmFpbHVyZXMgd2l0aCBhIHNpbmdsZSB0b3BpYyBmaWx0ZXIuAAAAAAAA" +
        "AAAADENoYXJnZUZhaWxlZAAAAAEAAAANY2hhcmdlX2ZhaWxlZAAAAAAAAAkAAAAmSUQgb2YgdGhlIG1hbmRhdGUgd2hvc2UgY2hhcmdlIGZhaWxlZC4AAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAEFNZXJjaGFudCBvd2VkIHRoZSBjaGFyZ2U7IHRoZSB0b3Bp" +
        "YyBhIGR1bm5pbmcgc2VydmljZSBmaWx0ZXJzIG9uLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAMlN1YnNjcmliZXIgd2hvc2UgdmF1bHQgY291bGQgbm90IGNvdmVyIHRoZSBjaGFyZ2UuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAfUGxhbiB0aGUgbWFu" +
        "ZGF0ZSBiaWxscyBhZ2FpbnN0LgAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAACNUb2tlbiB0aGUgY2hhcmdlIGlzIGRlbm9taW5hdGVkIGluLgAAAAAFdG9rZW4AAAAAAAATAAAAAAAAADVBbW91bnQgdGhlIGNoYXJnZSBuZWVkZWQ6IHRoZSBtYW5kYXRlJ3MgZnJvemVu" +
        "IHByaWNlLgAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMVVuaXggc2Vjb25kcyB0aGUgY2hhcmdlIGZlbGwgZHVlIChgbmV4dF9jaGFyZ2VgKS4AAAAAAAAGZHVlX2F0AAAAAAAGAAAAAAAAACVVbml4IHNlY29uZHMgdGhlIGZhaWx1cmUgd2FzIGZsYWdnZWQuAAAA" +
        "AAAACWZhaWxlZF9hdAAAAAAAAAYAAAAAAAAAKkNoYXJnZXMgc2V0dGxlZCBzbyBmYXIgdW5kZXIgdGhpcyBtYW5kYXRlLgAAAAAADGNoYXJnZXNfbWFkZQAAAAQAAAAAAAAAAg==",
        "AAAABQAAAElFbWl0dGVkIHdoZW4gYSBtYW5kYXRlJ3Mgb25lLXRpbWUgYWRkaXRpb25hbCBjaGFyZ2Ugc2V0dGxlcyBzdWNjZXNzZnVsbHkuAAAAAAAAAAAAAAxFeHRyYUNoYXJnZWQAAAABAAAADWV4dHJhX2NoYXJnZWQAAAAAAAALAAAAGklEIG9mIHRoZSBjaGFy" +
        "Z2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAiQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBkZWJpdGVkLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAIUFjY291bnQgb2YgdGhlIG1lcmNoYW50IGNyZWRpdGVkLgAAAAAAAAhtZXJj" +
        "aGFudAAAABMAAAABAAAAIlRva2VuIHVzZWQgZm9yIHRoZSBvbmUtb2ZmIGNoYXJnZS4AAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAANFRvdGFsIGFkZGl0aW9uYWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2NyaWJlci4AAAAGYW1vdW50AAAAAAALAAAAAAAA" +
        "ADlNZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBmZWVzLCBrZWVwZXIgdGlwIGFuZCByZWZlcnJhbC4AAAAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAAAAAAAFlByb3RvY29sIGZlZSBkZWR1Y3RlZC4AAAAAAANmZWUAAAAACwAAAAAAAAAsS2VlcGVyIHRpcCBw" +
        "YWlkIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZS4AAAADdGlwAAAAAAsAAAAAAAAAJktlZXBlciB3aG8gc2V0dGxlZCB0aGUgb25lLW9mZiBjaGFyZ2UuAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAADBSZWZlcnJhbCBzaGFyZSBwYWlkIG91dCBvZiB0aGUgbWVy" +
        "Y2hhbnQncyBzaGFyZS4AAAAIcmVmZXJyYWwAAAALAAAAAAAAAChBY2NvdW50IHBhaWQgdGhlIHJlZmVycmFsIHNoYXJlLCBpZiBhbnkuAAAACHJlZmVycmVyAAAD6AAAABMAAAAAAAAAAg==",
        "AAAABQAAANxFbWl0dGVkIHdoZW4gYSBzY2hlZHVsZWQgcHJvdG9jb2wgZmVlIGlzIHdyaXR0ZW4gYXMgdGhlIGN1cnJlbnQgZmVlICgjNDI2KSwKYnkgdGhlIGZpcnN0IG5ldyBtYW5kYXRlLCBgYWN0aXZhdGVfZmVlYCBvciBgc2V0X2ZlZV9icHNgIGNhbGwgYXQg" +
        "b3IgYWZ0ZXIKYGVmZmVjdGl2ZV9hdGAuIEV4aXN0aW5nIG1hbmRhdGVzIGtlZXAgdGhlIGZlZSB0aGV5IHdlcmUgb3BlbmVkIHdpdGguAAAAAAAAAAxGZWVBY3RpdmF0ZWQAAAABAAAADWZlZV9hY3RpdmF0ZWQAAAAAAAADAAAAJlByZXZpb3VzIHByb3RvY29sIGZl" +
        "ZSBpbiBiYXNpcyBwb2ludHMuAAAAAAALb2xkX2ZlZV9icHMAAAAABAAAAAAAAAAhTmV3IHByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMuAAAAAAAAC25ld19mZWVfYnBzAAAAAAQAAAAAAAAAL0xlZGdlciBzZXF1ZW5jZSBmcm9tIHdoaWNoIHRoZSBuZXcgZmVl" +
        "IGFwcGxpZXMuAAAAAAxlZmZlY3RpdmVfYXQAAAAGAAAAAAAAAAI=",
        "AAAABQAAAMRFbWl0dGVkIHdoZW4gdGhlIG1lcmNoYW50IGVuZHMgYSBtYW5kYXRlLCBmb3IgZXhhbXBsZSBiZWNhdXNlIGl0IHN0b3BwZWQKb2ZmZXJpbmcgdGhlIHNlcnZpY2UuIFRoZSBtYW5kYXRlIGlzIGNhbmNlbGxlZCBleGFjdGx5IGFzIGlmIHRoZQpzdWJz" +
        "Y3JpYmVyIGhhZCBjYW5jZWxsZWQgaXQ7IHRoZSBldmVudCByZWNvcmRzIHdobyBkaWQgaXQuAAAAAAAAAAxNYW5kYXRlRW5kZWQAAAABAAAADW1hbmRhdGVfZW5kZWQAAAAAAAAEAAAAGElEIG9mIHRoZSBlbmRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAG" +
        "AAAAAQAAAB9NZXJjaGFudCB3aG8gZW5kZWQgdGhlIG1hbmRhdGUuAAAAAAhtZXJjaGFudAAAABMAAAABAAAAI1N1YnNjcmliZXIgd2hvc2UgbWFuZGF0ZSB3YXMgZW5kZWQuAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAADBUb3RhbCBudW1iZXIgb2YgY2hhcmdl" +
        "cyBjb21wbGV0ZWQgYmVmb3JlIGVuZGluZy4AAAAMY2hhcmdlc19tYWRlAAAABAAAAAAAAAAC",
        "AAAABQAAACxFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIGlzIHBhdXNlZCBvciByZXN1bWVkLgAAAAAAAAAMUGF1c2VDaGFuZ2VkAAAAAQAAAA1wYXVzZV9jaGFuZ2VkAAAAAAAAAwAAAC1JRCBvZiB0aGUgbWFuZGF0ZSB3aG9zZSBwYXVzZSBzdGF0dXMgY2hhbmdlZC4A" +
        "AAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAaQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlci4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAAEBXaGV0aGVyIHRoZSBtYW5kYXRlIGlzIG5vdyBwYXVzZWQgKGB0cnVlYCkgb3IgcmVzdW1lZCAoYGZhbHNlYCku" +
        "AAAABnBhdXNlZAAAAAAAAQAAAAAAAAAC",
        "AAAABQAAAFZFbWl0dGVkIHdoZW4gYSByZWZlcnJhbCBzaGFyZSBpcyBwYWlkIG91dCB0byBhIHJlZmVycmVyIG9uIGEgc3VjY2Vzc2Z1bCBjaGFyZ2UgKCMzNjQpLgAAAAAAAAAAAAxSZWZlcnJhbFBhaWQAAAABAAAADXJlZmVycmFsX3BhaWQAAAAAAAAEAAAAGklE" +
        "IG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAmQWNjb3VudCByZWNlaXZpbmcgdGhlIHJlZmVycmFsIHJld2FyZC4AAAAAAAhyZWZlcnJlcgAAABMAAAABAAAAJFNFUC00MSB0b2tlbiB0aGUgcmV3YXJkIHdhcyBwYWlk" +
        "IGluLgAAAAV0b2tlbgAAAAAAABMAAAAAAAAANkFtb3VudCBwYWlkIHRvIHRoZSByZWZlcnJlciBvdXQgb2YgdGhlIG1lcmNoYW50IHNoYXJlLgAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAKtFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNoYW5nZXMgdGhlIHNlYXQgY291bnQgb24gdGhlaXIgbWFuZGF0ZS4KClRoZSBuZXcgc2VhdCBjb3VudCB0YWtlcyBlZmZlY3QgZnJvbSB0aGUgbmV4dCBjaGFyZ2U7IG5vIG1vbmV5IG1vdmVzIGF0IHRo" +
        "ZQp0aW1lIHRoaXMgZXZlbnQgaXMgZW1pdHRlZC4AAAAAAAAAAAxTZWF0c0NoYW5nZWQAAAABAAAADXNlYXRzX2NoYW5nZWQAAAAAAAAEAAAAK0lEIG9mIHRoZSBtYW5kYXRlIHdob3NlIHNlYXQgY291bnQgY2hhbmdlZC4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAB" +
        "AAAAH1N1YnNjcmliZXIgd2hvIG1hZGUgdGhlIGNoYW5nZS4AAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAHVNlYXQgY291bnQgYmVmb3JlIHRoZSBjaGFuZ2UuAAAAAAAACW9sZF9zZWF0cwAAAAAAAAQAAAAAAAAAPFNlYXQgY291bnQgYWZ0ZXIgdGhlIGNoYW5n" +
        "ZSwgZWZmZWN0aXZlIGZyb20gdGhlIG5leHQgY2hhcmdlLgAAAAluZXdfc2VhdHMAAAAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAPlEZXRhaWxlZCByZWNlaXB0IGZvciBhIHN1Y2Nlc3NmdWwgY2hhcmdlLgoKRW1pdHRlZCBvbiBldmVyeSBzdWNjZXNzZnVsIGBjaGFyZ2VgIGFuZCBmb3IgZWFjaCBtYW5kYXRlIHNldHRsZWQgYnkKYGNoYXJnZV9iYXRjaGAsIGFsb25nc2lkZSBbYENo" +
        "YXJnZWRgXS4gVGhlIGFtb3VudHMgYWRkIHVwIGV4YWN0bHk6CmBncm9zc19hbW91bnQgPT0gcHJvdG9jb2xfZmVlICsga2VlcGVyX3RpcCArIHJlZmVycmFsICsgbWVyY2hhbnRfbmV0YC4AAAAAAAAAAAAADUNoYXJnZVJlY2VpcHQAAAAAAAABAAAADmNoYXJnZV9y" +
        "ZWNlaXB0AAAAAAAKAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAiQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBkZWJpdGVkLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAIUFjY291bnQgb2YgdGhl" +
        "IG1lcmNoYW50IGNyZWRpdGVkLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAALFNFUC00MSB0b2tlbiB0aGUgYW1vdW50cyBhcmUgZGVub21pbmF0ZWQgaW4uAAAABXRva2VuAAAAAAAAEwAAAAAAAABKVG90YWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2Ny" +
        "aWJlciwgaW5jbHVkaW5nIGZlZSwgdGlwIGFuZApyZWZlcnJhbC4AAAAAAAxncm9zc19hbW91bnQAAAALAAAAAAAAACpQcm90b2NvbCBmZWUgZGVkdWN0ZWQgZnJvbSBgZ3Jvc3NfYW1vdW50YC4AAAAAAAxwcm90b2NvbF9mZWUAAAALAAAAAAAAADFUaXAgcGFpZCB0" +
        "byB0aGUga2VlcGVyIG91dCBvZiB0aGUgbWVyY2hhbnQgc2hhcmUuAAAAAAAACmtlZXBlcl90aXAAAAAAAAsAAAAAAAAAYlJlZmVycmFsIHNoYXJlIHBhaWQgdG8gdGhlIHJlZmVycmVyIG91dCBvZiB0aGUgbWVyY2hhbnQgc2hhcmUsIDAgd2hlbgp0aGUgbWFuZGF0" +
        "ZSBoYXMgbm8gcmVmZXJyZXIuAAAAAAAIcmVmZXJyYWwAAAALAAAAAAAAAFROZXQgYW1vdW50IHRoZSBtZXJjaGFudCByZWNlaXZlczogYGdyb3NzX2Ftb3VudGAgbWludXMgZmVlLCBrZWVwZXIgdGlwCmFuZCByZWZlcnJhbC4AAAAMbWVyY2hhbnRfbmV0AAAACwAA" +
        "AAAAAABAU3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2UgaW4gYHRva2VuYCBhZnRlciB0aGlzIGNoYXJnZSBzZXR0bGVkLgAAABd2YXVsdF9iYWxhbmNlX3JlbWFpbmluZwAAAAALAAAAAAAAAAI=",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIHRyYW5zaXRpb25zIGludG8gdGhlIGBQYXN0RHVlYCBzdGF0ZSAoIzM0KS4AAAAAAAAAAAANTWFya2VkUGFzdER1ZQAAAAAAAAEAAAAPbWFya2VkX3Bhc3RfZHVlAAAAAAQAAAAjSUQgb2YgdGhlIG1hbmRhdGUg" +
        "dGhhdCBpcyBwYXN0IGR1ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAIE1lcmNoYW50IG93ZWQgdGhlIG1pc3NlZCBjaGFyZ2UuAAAACG1lcmNoYW50AAAAEwAAAAEAAAAwU3Vic2NyaWJlciB3aG9zZSB2YXVsdCBiYWxhbmNlIHdhcyBpbnN1ZmZpY2llbnQu" +
        "AAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAMlVuaXggc2Vjb25kcyB3aGVuIHRoZSBtYW5kYXRlIHdhcyBtYXJrZWQgcGFzdCBkdWUuAAAAAAAOcGFzdF9kdWVfc2luY2UAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAI9FbWl0dGVkIHdpdGggYENoYXJnZWRgIHdoZW4gYSBjaGFyZ2Ugc2V0dGxlcyBmb3IgbGVzcyB0aGFuIHRoZSBmdWxsIHByaWNlCmJlY2F1c2UgdGhlIHZhdWx0IGNvdWxkIG5vdCBjb3ZlciBpdCBhbmQgdGhlIHBsYW4gYWxsb3dzIHRoYXQgKCM0Mjkp" +
        "LgAAAAAAAAAADVBhcnRpYWxDaGFyZ2UAAAAAAAABAAAADnBhcnRpYWxfY2hhcmdlAAAAAAAGAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAYQWNjb3VudCB0aGF0IHdhcyBiaWxsZWQuAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAABAAAAGE1lcmNoYW50IG9mIHRoZSBtYW5kYXRlLgAAAAhtZXJjaGFudAAAABMAAAABAAAAIFRva2VuIHRoZSBjaGFyZ2Ugd2FzIHNldHRsZWQgaW4uAAAABXRva2VuAAAAAAAAEwAAAAAAAAAnRnVsbCBhbW91bnQgdGhhdCB3YXMgZHVlIGZvciB0" +
        "aGUgY3ljbGUuAAAAAAphbW91bnRfZHVlAAAAAAALAAAAAAAAAENBbW91bnQgYWN0dWFsbHkgZGViaXRlZCBmcm9tIHRoZSBzdWJzY3JpYmVyLCBmZWUgYW5kIHRpcHMgaW5jbHVkZWQuAAAAAA1hbW91bnRfYmlsbGVkAAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCByZXBvcnRzIG1ldGVyZWQgdXNhZ2UgZm9yIGEgbWFuZGF0ZSAoIzM1KS4AAAAAAAAAAAANVXNhZ2VSZXBvcnRlZAAAAAAAAAEAAAAOdXNhZ2VfcmVwb3J0ZWQAAAAAAAMAAAAvSUQgb2YgdGhlIG1hbmRhdGUg" +
        "Zm9yIHdoaWNoIHVzYWdlIHdhcyByZXBvcnRlZC4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAHU1lcmNoYW50IHJlcG9ydGluZyB0aGUgdXNhZ2UuAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAA4QW1vdW50IG9mIHVzYWdlIHJlcG9ydGVkIGZvciB0aGUgY3Vy" +
        "cmVudCBiaWxsaW5nIHBlcmlvZC4AAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAcpFbWl0dGVkIGFoZWFkIG9mIGEgcmVjdXJyaW5nIGNoYXJnZSwgYXQgbW9zdCBvbmNlIHBlciBiaWxsaW5nIGN5Y2xlLCB3aGVuCnRoZSBtYW5kYXRlJ3MgcGxhbiBoYXMgYSBwcmUtY2hhcmdlIG5vdGljZSB3aW5kb3cgKCM0MzcpLiBUaGUgc3Vic2Ny" +
        "aXB0aW9uCmNvbnRyYWN0IGNhbm5vdCBydW4gb24gYSB0aW1lciwgc28gYSBrZWVwZXIgb3IgaW5kZXhlciB0cmlnZ2VycyBpdCB3aXRoCmBub3RpZnlfdXBjb21pbmdfY2hhcmdlYCBvbmNlIHRoZSB3aW5kb3cgb3BlbnM7IHRoZSBiYWNrZW5kIGxpc3RlbnMgZm9y" +
        "IGl0CnRvIHdhcm4gdGhlIHN1YnNjcmliZXIgYmVmb3JlIHRoZSBkZWJpdC4KClRvcGljcyBtaXJyb3IgW2BDaGFyZ2VGYWlsZWRgXSBzbyBvbmUgZmlsdGVyIG9uIGBtZXJjaGFudGAgb3IgYHN1YnNjcmliZXJgCmNhdGNoZXMgYm90aCB0aGUgd2FybmluZyBhbmQg" +
        "YSBsYXRlciBmYWlsdXJlLgAAAAAAAAAAAA5DaGFyZ2VVcGNvbWluZwAAAAAAAQAAAA9jaGFyZ2VfdXBjb21pbmcAAAAACAAAACZJRCBvZiB0aGUgbWFuZGF0ZSBhYm91dCB0byBiZSBjaGFyZ2VkLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAG01lcmNoYW50" +
        "IHRoYXQgd2lsbCBiZSBwYWlkLgAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAExTdWJzY3JpYmVyIHdobyB3aWxsIGJlIGRlYml0ZWQ7IHRoZSB0b3BpYyBhIG5vdGlmaWNhdGlvbiBzZXJ2aWNlCmZpbHRlcnMgb24uAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAH1Bs" +
        "YW4gdGhlIG1hbmRhdGUgYmlsbHMgYWdhaW5zdC4AAAAAB3BsYW5faWQAAAAABgAAAAAAAAAjVG9rZW4gdGhlIGNoYXJnZSBpcyBkZW5vbWluYXRlZCBpbi4AAAAABXRva2VuAAAAAAAAEwAAAAAAAACSQW1vdW50IGBjaGFyZ2VgIHdvdWxkIGRlYml0IGlmIHNldHRs" +
        "ZWQgbm93OiB0aGUgZnJvemVuIHByaWNlIHdpdGggYW55CmFjdGl2ZSBkaXNjb3VudCBhcHBsaWVkLCBvciB0aGUgdXNhZ2UgcmVwb3J0ZWQgc28gZmFyIGZvciBhIG1ldGVyZWQKbWFuZGF0ZS4AAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMlVuaXggc2Vjb25kcyB0" +
        "aGUgY2hhcmdlIGZhbGxzIGR1ZSAoYG5leHRfY2hhcmdlYCkuAAAAAAAGZHVlX2F0AAAAAAAGAAAAAAAAAEJUaGUgcGxhbidzIG5vdGljZSB3aW5kb3csIGluIGxlZGdlcnMsIHdoZW4gdGhlIG5vdGljZSB3YXMgZW1pdHRlZC4AAAAAAA5ub3RpY2VfbGVkZ2VycwAA" +
        "AAAABAAAAAAAAAAC",
        "AAAABQAAAI9FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlbGV0ZXMgYSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIG1hbmRhdGUsCnJlbW92aW5nIGl0cyByZWNvcmQgZnJvbSBzdG9yYWdlIGFuZCBwZXJtYW5lbnRseSB0b21ic3RvbmluZyBpdHMgSUQgKCMzNjgp" +
        "LgAAAAAAAAAADk1hbmRhdGVEZWxldGVkAAAAAAABAAAAD21hbmRhdGVfZGVsZXRlZAAAAAACAAAAKUlEIG9mIHRoZSBkZWxldGVkIGFuZCB0b21ic3RvbmVkIG1hbmRhdGUuAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAMkFjY291bnQgb2YgdGhlIHN1YnNj" +
        "cmliZXIgd2hvIGRlbGV0ZWQgdGhlIG1hbmRhdGUuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAC",
        "AAAABQAAALZFbWl0dGVkIGFmdGVyIGV2ZXJ5IHN0YXRlIGNoYW5nZSB0byBhIG1hbmRhdGUsIGNhcnJ5aW5nIGEgY29tcGxldGUgc25hcHNob3QKb2YgdGhlIG1hbmRhdGUgc28gaW5kZXhlcnMgZG8gbm90IGhhdmUgdG8gcmVjb25zdHJ1Y3Qgc3RhdGUgb3Igcmlz" +
        "ayBkcmlmdApmcm9tIG1pc3NlZCBpbnRlcm1lZGlhdGUgZXZlbnRzLgAAAAAAAAAAAA5NYW5kYXRlVXBkYXRlZAAAAAAAAQAAAA9tYW5kYXRlX3VwZGF0ZWQAAAAAAgAAABpJZCBvZiB0aGUgdXBkYXRlZCBtYW5kYXRlLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAB" +
        "AAAALkNvbXBsZXRlIHNuYXBzaG90IG9mIHRoZSBtYW5kYXRlIGFmdGVyIHVwZGF0ZS4AAAAAAAdtYW5kYXRlAAAAB9AAAAAHTWFuZGF0ZQAAAAAAAAAAAg==",
        "AAAABQAAAEpFbWl0dGVkIHdoZW4gYSBwYXN0LWR1ZSBtYW5kYXRlIGlzIGNhbmNlbGxlZCBhZnRlciB0aGUgZ3JhY2UgcGVyaW9kICgjMzQpLgAAAAAAAAAAAA5QYXN0RHVlRXhwaXJlZAAAAAAAAQAAABBwYXN0X2R1ZV9leHBpcmVkAAAAAwAAABxJRCBvZiB0aGUg" +
        "Y2FuY2VsbGVkIG1hbmRhdGUuAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAJ1N1YnNjcmliZXIgd2hvc2UgbWFuZGF0ZSB3YXMgY2FuY2VsbGVkLgAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA4VW5peCBzZWNvbmRzIHdoZW4gdGhlIG1hbmRhdGUgd2FzIGZp" +
        "cnN0IG1hcmtlZCBwYXN0IGR1ZS4AAAAOcGFzdF9kdWVfc2luY2UAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAGZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHN0b3BzIG5ldyBtYW5kYXRlcyBmcm9tIGJlaW5nIGNyZWF0ZWQgKCM0MjUpLgpFeGlzdGluZyBtYW5kYXRlcyBhcmUgdW5hZmZlY3RlZC4AAAAAAAAAAAAOUHJvdG9jb2xQYXVzZWQAAAAAAAEAAAAPcHJvdG9j" +
        "b2xfcGF1c2VkAAAAAAEAAAArQWRtaW4gYWNjb3VudCB0aGF0IHBhdXNlZCBtYW5kYXRlIGNyZWF0aW9uLgAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAAI=",
        "AAAABQAAAEVFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNldHMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIG9wZXJhdG9yICgjNDI0KS4AAAAAAAAAAAAAD09wZXJhdG9yQ2hhbmdlZAAAAAABAAAAEG9wZXJhdG9yX2NoYW5nZWQAAAACAAAAI0FkbWluIGFjY291bnQg" +
        "dGhhdCBtYWRlIHRoZSBjaGFuZ2UuAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAMk5ldyBvcGVyYXRvciwgb3IgYE5vbmVgIHdoZW4gdGhlIHJvbGUgd2FzIHJlbW92ZWQuAAAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAAAAAAC",
        "AAAABQAAAPhFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdy" +
        "b3RlLgpOYW1lZCBgQ29udHJhY3RVcGdyYWRlZGAgYmVjYXVzZSBgVXBncmFkZWRgIGlzIGFscmVhZHkgdGFrZW4gYnkgdGhlCm1hbmRhdGUtcGxhbiB1cGdyYWRlIGV2ZW50IGFib3ZlLgAAAAAAAAAQQ29udHJhY3RVcGdyYWRlZAAAAAEAAAARY29udHJhY3RfdXBn" +
        "cmFkZWQAAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAAAAAAAg==",
        "AAAABQAAAD9FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBhdHRhY2hlcyBhIGRpc2NvdW50IHRvIGEgbWFuZGF0ZSAoIzM3KS4AAAAAAAAAABBEaXNjb3VudEF0dGFjaGVkAAAAAQAAABFkaXNjb3VudF9hdHRhY2hlZAAAAAAAAAQAAAApSUQgb2YgdGhlIG1hbmRhdGUg" +
        "cmVjZWl2aW5nIHRoZSBkaXNjb3VudC4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAjTWVyY2hhbnQgd2hvIGF0dGFjaGVkIHRoZSBkaXNjb3VudC4AAAAACG1lcmNoYW50AAAAEwAAAAEAAABHRGlzY291bnQgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtYW5k" +
        "YXRlJ3MgYW1vdW50IChlLmcuIDEwMDAgPSAxMCUgb2ZmKS4AAAAADGRpc2NvdW50X2JwcwAAAAQAAAAAAAAAMU51bWJlciBvZiBjaGFyZ2VzIGZvciB3aGljaCB0aGUgZGlzY291bnQgYXBwbGllcy4AAAAAAAAQZGlzY291bnRfY2hhcmdlcwAAAAQAAAAAAAAAAg==",
        "AAAABQAAALdFbWl0dGVkIG9uY2UsIG9uIHRoZSBmaXJzdCBzZXR0bGVkIGNoYXJnZSBvZiBhIG1hbmRhdGUgY3JlYXRlZCB3aXRoIGEKZnV0dXJlIGFjdGl2YXRpb24gbGVkZ2VyICgjNTA4KS4gTWFuZGF0ZXMgY3JlYXRlZCB3aXRob3V0IG9uZSBhcmUgYWN0aXZl" +
        "CmZyb20gY3JlYXRpb24gYW5kIG5ldmVyIGVtaXQgdGhpcyBldmVudC4AAAAAAAAAABBNYW5kYXRlQWN0aXZhdGVkAAAAAQAAABFtYW5kYXRlX2FjdGl2YXRlZAAAAAAAAAQAAAAcSUQgb2YgdGhlIGFjdGl2YXRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAG" +
        "AAAAAQAAABpBY2NvdW50IG9mIHRoZSBzdWJzY3JpYmVyLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAP0xlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgbWFuZGF0ZSB3YXMgc2NoZWR1bGVkIHRvIGFjdGl2YXRlLgAAAAAMc3RhcnRfbGVkZ2VyAAAABAAA" +
        "AAAAAAA3TGVkZ2VyIHNlcXVlbmNlIGluIHdoaWNoIHRoZSBhY3RpdmF0aW5nIGNoYXJnZSBzZXR0bGVkLgAAAAAGbGVkZ2VyAAAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAGJFbWl0dGVkIGZvciBlYWNoIG1hbmRhdGUgY2FuY2VsbGVkIHdpdGhvdXQgaXRzIHN1YnNjcmliZXIgYXNraW5nLCBiZWNhdXNlCml0cyBwbGFuIGlzIGdvbmUgKCM0MjgpLgAAAAAAAAAAABBNYW5kYXRlQ2FuY2VsbGVkAAAAAQAAABFtYW5kYXRlX2Nh" +
        "bmNlbGxlZAAAAAAAAAQAAAAcSUQgb2YgdGhlIGNhbmNlbGxlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpTdWJzY3JpYmVyIG9mIHRoZSBtYW5kYXRlLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAGFBsYW4gdGhlIG1hbmRhdGUgd2Fz" +
        "IG9uLgAAAAdwbGFuX2lkAAAAAAYAAAABAAAAMldoeSBpdCB3YXMgY2FuY2VsbGVkLiBBbHdheXMgYHBsYW5fZGVsZXRlZGAgdG9kYXkuAAAAAAAGcmVhc29uAAAAAAARAAAAAAAAAAI=",
        "AAAABQAAAElFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIHJlYWNoZXMgaXRzIG1heGltdW0gYWxsb3dlZCBjaGFyZ2VzIGFuZCBjb21wbGV0ZXMuAAAAAAAAAAAAABBNYW5kYXRlQ29tcGxldGVkAAAAAQAAABFtYW5kYXRlX2NvbXBsZXRlZAAAAAAAAAMAAAAcSUQgb2Yg" +
        "dGhlIGNvbXBsZXRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpBY2NvdW50IG9mIHRoZSBzdWJzY3JpYmVyLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAIVRvdGFsIG51bWJlciBvZiBjaGFyZ2VzIGV4ZWN1dGVkLgAAAAAAAAxjaGFy" +
        "Z2VzX21hZGUAAAAEAAAAAAAAAAI=",
        "AAAABQAAADhFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGFsbG93cyBuZXcgbWFuZGF0ZXMgYWdhaW4gKCM0MjUpLgAAAAAAAAAQUHJvdG9jb2xVbnBhdXNlZAAAAAEAAAARcHJvdG9jb2xfdW5wYXVzZWQAAAAAAAABAAAALEFkbWluIGFjY291bnQgdGhhdCByZXN1bWVk" +
        "IG1hbmRhdGUgY3JlYXRpb24uAAAABWFkbWluAAAAAAAAEwAAAAEAAAAC",
        "AAAABQAAAIdFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNoYW5nZXMgdGhlIGNoYXJnZSBjYXAgb2YgdGhlaXIgb3duIG9wZW4KbWFuZGF0ZS4gVGhlIG1hbmRhdGUga2VlcHMgaXRzIGlkIGFuZCBoaXN0b3J5OyBvbmx5IHRoZSBsaW1pdCBtb3Zlcy4AAAAAAAAA" +
        "ABFNYXhDaGFyZ2VzQ2hhbmdlZAAAAAAAAAEAAAATbWF4X2NoYXJnZXNfY2hhbmdlZAAAAAADAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAvTmV3IGNhcC4gMCBtZWFucyB0aGUgbWFuZGF0ZSBpcyBub3cg" +
        "b3Blbi1lbmRlZC4AAAAAC21heF9jaGFyZ2VzAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAPhFbWl0dGVkIHdoZW4gYSBtYW5kYXRlJ3Mgb3duZXJzaGlwIG1vdmVzIGZyb20gb25lIHN1YnNjcmliZXIgdG8gYW5vdGhlciB2aWEKYHByb3Bvc2VfbWFuZGF0ZV9vd25lcmAgLyBgYWNjZXB0X21hbmRhdGVfb3duZXJgLiBGdXR1cmUgY2hhcmdlcyBh" +
        "cmUgZGViaXRlZApmcm9tIHRoZSBuZXcgc3Vic2NyaWJlcidzIHZhdWx0OyBhbGwgZnJvemVuIG1hbmRhdGUgdGVybXMgYW5kIHRoZSBtZXJjaGFudAppbmRleCBhcmUgdW5jaGFuZ2VkLgAAAAAAAAASTWFuZGF0ZVRyYW5zZmVycmVkAAAAAAABAAAAE21hbmRhdGVf" +
        "dHJhbnNmZXJyZWQAAAAAAwAAAB5JRCBvZiB0aGUgdHJhbnNmZXJyZWQgbWFuZGF0ZS4AAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAACdTdWJzY3JpYmVyIHRoZSBtYW5kYXRlIG1vdmVkIGF3YXkgZnJvbS4AAAAADm9sZF9zdWJzY3JpYmVyAAAAAAATAAAAAQAA" +
        "ACBTdWJzY3JpYmVyIHRoZSBtYW5kYXRlIG1vdmVkIHRvLgAAAA5uZXdfc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAKFFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHBhdXNlcyBvciByZXN1bWVzIHRoZSBwcm90b2NvbCAoIzI4NSkuIE9ubHkgZW1pdHRlZAp3aGVuIHRoZSBzd2l0Y2ggYWN0dWFsbHkgY2hhbmdlcywgc28gYW4gaW5kZXhlciBjYW4gdHJlYXQgZXZlcnkgZXZl" +
        "bnQgYXMgYQp0cmFuc2l0aW9uLgAAAAAAAAAAAAAUUHJvdG9jb2xQYXVzZUNoYW5nZWQAAAABAAAAFnByb3RvY29sX3BhdXNlX2NoYW5nZWQAAAAAAAIAAAAmQWRtaW4gYWNjb3VudCB0aGF0IGZsaXBwZWQgdGhlIHN3aXRjaC4AAAAAAAVhZG1pbgAAAAAAABMAAAAB" +
        "AAAAQGB0cnVlYCB3aGVuIHRoZSBwcm90b2NvbCBpcyBub3cgcGF1c2VkLCBgZmFsc2VgIHdoZW4gaXQgcmVzdW1lZC4AAAAGcGF1c2VkAAAAAAABAAAAAAAAAAI=",
        "AAAABQAAAEpFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmV2b2tlcyB0aGUgb25lLW9mZiBjaGFyZ2UgY2FwLgAAAAAAAAAAABVFeHRyYUNoYXJnZUNhcENoYW5nZWQAAAAAAAABAAAAGGV4dHJhX2NoYXJnZV9jYXBfY2hhbmdlZAAA" +
        "AAMAAAA2SUQgb2YgdGhlIG1hbmRhdGUgd2hvc2Ugb25lLW9mZiBhdXRob3JpemF0aW9uIGNoYW5nZWQuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAtU3Vic2NyaWJlciB3aG8gYXV0aG9yaXplZCB0aGUgb25lLW9mZiBjaGFyZ2UuAAAAAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAABAAAALU1heGltdW0gYW1vdW50IGF1dGhvcml6ZWQsIG9yIDAgd2hlbiByZXZva2VkLgAAAAAAAANjYXAAAAAACwAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIG9wZXJhdG9yIGNoYW5nZXMgdGhlIGBjaGFyZ2VfYmF0Y2hgIGxpbWl0ICgjNDI0KS4AAAAAAAAAAAAXQ2hhcmdlQmF0Y2hMaW1pdENoYW5nZWQAAAAAAQAAABpjaGFyZ2VfYmF0Y2hfbGltaXRfY2hhbmdlZAAAAAAAAgAA" +
        "ACBPcGVyYXRvciB0aGF0IGNoYW5nZWQgdGhlIGxpbWl0LgAAAAhvcGVyYXRvcgAAABMAAAABAAAALk1vc3QgbWFuZGF0ZXMgb25lIGBjaGFyZ2VfYmF0Y2hgIG1heSBub3cgdGFrZS4AAAAAAAVsaW1pdAAAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAItFbWl0dGVkIHdoZW4gYSBwbGFuJ3MgY29tbWl0dGVkIHJldmVudWUgcGVyIHBlcmlvZCBjaGFuZ2VzLiBUaGlzIGFsbG93cwpkYXNoYm9hcmRzIHRvIHRyYWNrIE1SUi9BUlIgb24tY2hhaW4gd2l0aG91dCBzY2FubmluZyBhbGwgbWFuZGF0ZXMuAAAA" +
        "AAAAAAAXQ29tbWl0dGVkUmV2ZW51ZUNoYW5nZWQAAAAAAQAAABljb21taXR0ZWRfcmV2ZW51ZV9jaGFuZ2VkAAAAAAAABQAAAC9JRCBvZiB0aGUgcGxhbiB3aG9zZSBjb21taXR0ZWQgcmV2ZW51ZSBjaGFuZ2VkLgAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAABlNZXJj" +
        "aGFudCBvd25pbmcgdGhlIHBsYW4uAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAhVG9rZW4gdGhlIHBsYW4gaXMgZGVub21pbmF0ZWQgaW4uAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAgTmV3IGNvbW1pdHRlZCBhbW91bnQgcGVyIHBlcmlvZC4AAAANbmV3X2Nv" +
        "bW1pdHRlZAAAAAAAAAsAAAAAAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAAAI=",
        "AAAAAAAAACZBZGRyZXNzIG9mIHRoZSBjb250cmFjdCBhZG1pbmlzdHJhdG9yLgAAAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAClBZGRyZXNzIG9mIHRoZSBjb25maWd1cmVkIHZhdWx0IGNvbnRyYWN0LgAAAAAAAAV2YXVsdAAAAAAAAAAAAAABAAAD6QAAABMAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAr5UZXJtaW5hdGUgYSBtYW5kYXRlIHBlcm1hbmVudGx5LiBPbmx5IHRoZSBzdWJzY3JpYmVyIG1heSBkbyB0aGlzLCBhbmQKaXQgaXMgYWxsb3dlZCBvbmNlIHRoZSBtYW5kYXRlJ3MgbWluaW11bSBjb21taXRtZW50IGhhcyBiZWVuIG1ldC4KClRoaXMg" +
        "aXMgW2BTdWJzY3JpcHRpb246OmNhbmNlbF93aXRoX3JlYXNvbmBdIHdpdGgKW2BDQU5DRUxfUkVBU09OX05PTkVgXTogdGhlIG1hbmRhdGUgaXMgY2FuY2VsbGVkIGV4YWN0bHkgYXMgYmVmb3JlIGFuZAp0aGUgW2BDYW5jZWxsZWRgXSBldmVudCByZXBvcnRzIHJl" +
        "YXNvbiBgMGAuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BDYW5jZWxsZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5v" +
        "dEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsCltgRXJyb3I6Ok5vdFN1YnNjcmliZXJgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgc3Vic2NyaWJlciwKW2BFcnJvcjo6TWFuZGF0ZU5vdEFjdGl2ZWBdIGlmIHRoZSBtYW5kYXRlIGlzIGFs" +
        "cmVhZHkgY2FuY2VsbGVkIG9yIGNvbXBsZXRlZCwKb3IgW2BFcnJvcjo6TWluaW11bUNvbW1pdG1lbnROb3RNZXRgXSBpZiBpdHMgY29tbWl0dGVkIHBlcmlvZHMgaGF2ZSBub3QgZWxhcHNlZC4AAAAAAAZjYW5jZWwAAAAAAAIAAAAAAAAACnN1YnNjcmliZXIAAAAA" +
        "ABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABFeGVjdXRlIGEgZHVlIGNoYXJnZS4KCk9wZW4gdG8gYW55IGNhbGxlcjogdGhlIG1hbmRhdGUgaXRzZWxmIGlzIHRoZSBhdXRob3JpemF0aW9uLCBzbyB0aGUKbWVyY2hhbnQsIGEga2VlcGVyIGJvdCwgb3IgdGhlIHN1YnNjcmliZXIgbWF5IGFsbCBz" +
        "ZXR0bGUgaXQuIGBrZWVwZXJgCm11c3QgYXV0aG9yaXplIHRoaXMgY2FsbCwgYmVjYXVzZSB0aGUgcGxhbidzIHRpcCBpcyBwYWlkIHRvIGl0OyB0aGF0IGlzCnRoZSBvbmx5IHNpZ25hdHVyZSByZXF1aXJlZCwgYW5kIGl0IGdyYW50cyBubyBwb3dlciBvdmVyIHRo" +
        "ZSBtYW5kYXRlLgpDb21wZXRpbmcga2VlcGVycyBhcmUgd2hhdCBrZWVwcyBiaWxsaW5nIGFsaXZlIHdpdGhvdXQgdHJ1c3Rpbmcgb25lCm9wZXJhdG9yIHRvIHN0YXkgb25saW5lLgoKVGhlIHRpcCBpcyBwYWlkIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZSAo" +
        "c2VlIHRoZSBwbGFuJ3MKYGtlZXBlcl9icHNgKSwgc28gdGhlIHN1YnNjcmliZXIgaXMgZGViaXRlZCBleGFjdGx5IGBtYW5kYXRlLmFtb3VudGAKd2hldGhlciBvciBub3QgYSB0aXAgaXMgcGFpZCwgYW5kIHRoZSBwcm90b2NvbCBmZWUgaXMgdW5hZmZlY3RlZC4K" +
        "CmBuZXh0X2NoYXJnZWAgYWR2YW5jZXMgdG8gYG5vdyArIHBlcmlvZGAgcmF0aGVyIHRoYW4KYG5leHRfY2hhcmdlICsgcGVyaW9kYC4gQSBrZWVwZXIgb3V0YWdlIHRoZXJlZm9yZSBkZWxheXMgYmlsbGluZyBpbnN0ZWFkCm9mIGFjY3VtdWxhdGluZyBhIGJhY2ts" +
        "b2cgdGhhdCBjb3VsZCBkcmFpbiBhIHZhdWx0IGluIG9uZSBidXJzdC4gVGhlCnRyYWRlb2ZmIGlzIHNsb3cgZm9yd2FyZCBkcmlmdCwgd2hpY2ggZmF2b3VycyB0aGUgc3Vic2NyaWJlci4KClNlZSBbQURSIDAwMDVdKC4uLy4uL2RvY3MvYWRyLzAwMDUtcGVybWlz" +
        "c2lvbmxlc3MtY2hhcmdlLm1kKSBmb3IgYQpkZXRhaWxlZCBleHBsYW5hdGlvbiBvZiB3aHkgcGVybWlzc2lvbmxlc3MgY2hhcmdpbmcgaXMgc2FmZSBhbmQKa2VlcGVyIG9wZXJhdGlvbmFsIGd1aWRhbmNlLgoKIyBBdXRoClJlcXVpAAAABmNoYXJnZQAAAAAAAgAA" +
        "AAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAfQAAAADENoYXJnZVJlc3VsdAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADxSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgbGlua2VkIGNvbnRyYWN0IGFkZHJlc3Nlcy4AAAAGaGVhbHRoAAAAAAAAAAAAAQAAA+kAAAfQAAAADkNvbnRyYWN0SGVhbHRoAAAAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAJhUcnVlIHdoZW4gYGNoYXJnZWAgd291bGQgc3VjY2VlZCBvbiB0aW1pbmcsIHN0YXR1cyBhbmQgYWN0aXZhdGlvbgpsZWRnZXIgZ3JvdW5kcy4gRG9lcyBub3QgY2hlY2sgdmF1bHQgYmFsYW5jZTsgYSBmdW5kZWQtbmVzcyBjaGVjawppcyB0aGUgY2Fs" +
        "bGVyJ3Mgam9iLgAAAAZpc19kdWUAAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABSZWZ1bmQgcGFydCBvZiB3aGF0IHRoaXMgbWFuZGF0ZSBwYWlkIHRoZSBtZXJjaGFudC4KClRoZSBtZXJjaGFudCByZXR1cm5zIG1vbmV5IGZyb20gaXRzIG93biB3YWxsZXQsIHN0cmFpZ2h0IHRvIHRoZQpzdWJzY3JpYmVyJ3Mgd2FsbGV0LCBhbmQg" +
        "dGhlIGNvbnRyYWN0IHJlY29yZHMgdGhlIHJlZnVuZCBvbiB0aGUKbWFuZGF0ZSBhbmQgZW1pdHMgYFJlZnVuZGVkYCwgc28gdGhlIGRpc3B1dGUgdHJhaWwgbGl2ZXMgb24gY2hhaW4KaW5zdGVhZCBvZiBpbiBhZC1ob2MgdHJhbnNmZXJzIG5vYm9keSBjYW4gYXR0" +
        "cmlidXRlLiBJdCBkZWxpYmVyYXRlbHkKZG9lcyBub3QgdG91Y2ggdGhlIHZhdWx0OiBjcmVkaXRpbmcgaW50ZXJuYWwgYmFsYW5jZXMgd2l0aG91dCBtb3ZpbmcKdG9rZW5zIHdvdWxkIGJyZWFrIHRoZSB2YXVsdCdzIGludmFyaWFudCB0aGF0IGludGVybmFsIGJh" +
        "bGFuY2VzIHN1bSB0bwppdHMgaG9sZGluZ3MuCgpUb3RhbCByZWZ1bmRzIGFyZSBjYXBwZWQgYXQgd2hhdCB0aGUgbWVyY2hhbnQgYWN0dWFsbHkgY29sbGVjdGVkIGZvcgp0aGlzIG1hbmRhdGUgKHByaWNlIG1pbnVzIHRoZSBmcm96ZW4gZmVlIGFuZCB0aXAsIHBl" +
        "ciBzZXR0bGVkIGNoYXJnZSksCnNvIGEgbWVyY2hhbnQgY2FuIG5ldmVyICJyZWZ1bmQiIG1vcmUgdGhhbiBpdCBldmVyIHJlY2VpdmVkLiBUaGUgY2FwCmhvbGRzIHJlZ2FyZGxlc3Mgb2YgbWFuZGF0ZSBzdGF0dXMsIHdoaWNoIGlzIHdoeSBhIGNhbmNlbGxlZCBt" +
        "YW5kYXRlCnJlbWFpbnMgcmVmdW5kYWJsZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG1lcmNoYW50YC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BSZWZ1bmRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVy" +
        "cm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90TWVyY2hhbnRgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgbWVyY2hhbnQsCltgRXJyb3I6OkludmFsaWRBbW91AAAABnJlZnVuZAAAAAAAAwAA" +
        "AAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAIJQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzIGEgbWFuZGF0ZSBvcGVuZWQgbm93IHdvdWxkIGdldC4gSW5jbHVkZXMKYSBzY2hlZHVsZWQgY2hhbmdlIGZyb20gaXRzIGBlZmZlY3RpdmVfYXRgIGxlZGdlciBvbiAoIzQyNikuAAAAAAAHZmVlX2Jw" +
        "cwAAAAAAAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABNb3ZlIGEgbWFuZGF0ZSBvbnRvIGEgZGlmZmVyZW50IHBsYW4uCgpNb3ZpbmcgdG8gYSBtb3JlIGV4cGVuc2l2ZSBwbGFuIGNvbGxlY3RzIHRoZSBwcmljZSBkaWZmZXJlbmNlIGZvciB0aGUKcGFydCBvZiB0aGUgY3VycmVudCBwZXJpb2QgdGhhdCBp" +
        "cyBzdGlsbCBhaGVhZCwgcHJvcmF0ZWQgYW5kIHJvdW5kZWQKaW4gdGhlIHN1YnNjcmliZXIncyBmYXZvdXIuIE1vdmluZyB0byBhIGNoZWFwZXIgcGxhbiB0YWtlcyBlZmZlY3QgYXQKdGhlIG5leHQgY2hhcmdlIGFuZCBuZXZlciByZWZ1bmRzIGFueXRoaW5nOiB0" +
        "aGUgc3Vic2NyaWJlciBoYXMKYWxyZWFkeSBwYWlkIGZvciB0aGUgcGVyaW9kIHRoZXkgYXJlIGluLgoKVGhlIHJ1bGVzIHRoYXQga2VlcCB0aGlzIHNhZmU6CgotIE9ubHkgdGhlIHN1YnNjcmliZXIgbWF5IGNhbGwgaXQsIGFuZCBvbmx5IGZvciB0aGVpciBvd24g" +
        "bWFuZGF0ZS4KLSBUaGUgbmV3IHBsYW4gbXVzdCBiZSBhY3RpdmUsIGRlbm9taW5hdGVkIGluIHRoZSBzYW1lIHRva2VuIChhCm1hbmRhdGUncyB0b2tlbiBpcyBmcm96ZW4gd2hlbiBpdCBpcyBvcGVuZWQpIGFuZCBiZWxvbmcgdG8gdGhlIHNhbWUKbWVyY2hhbnQg" +
        "KHRoZSBtYW5kYXRlJ3MgbWVyY2hhbnQgZGVjaWRlcyB3aG8gaXMgcGFpZCBhbmQgd2hvIG1heQpyZWZ1bmQpLgotIFRoZSBhbW91bnQgY2hhcmdlZCBub3cgaXMgdGhlIHByaWNlIGRpZmZlcmVuY2UgbXVsdGlwbGllZCBieSB0aGUKZnJhY3Rpb24gb2YgdGhlIGN1" +
        "cnJlbnQgcGVyaW9kIHRoYXQgaXMgbGVmdCwgdHJ1bmNhdGVkIHRvd2FyZHMgemVyby4KVGhlIHN1YnNjcmliZXIgdGhlcmVmb3JlIG5ldmVyIHBheXMgbW9yZSB0aGFuIHRoZSBleGFjdCBkaWZmZXJlbmNlLAphbmQgbmV2ZXIgbGVzcyB0aGFuIHplcm8uCi0gVGhl" +
        "IGJpbGxpbmcgZGF0ZSBkb2VzIG5vdCBtb3ZlOiB0aGUgbmV4dCBjaGFyZ2Ugc3RpbGwgZmFsbHMgZHVlIGF0CmBuZXh0X2NoYXJnZWAsIGFuZCBjYXJyaWVzIHRoZSBuZXcgcGxhbidzIHByaWNlIGZyb20gdGhlbiBvbi4KClNlZSBbAAAAB3VwZ3JhZGUAAAAAAwAA" +
        "AAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAALbmV3X3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAMNUaGlzIGNvbnRyYWN0J3MgbmFtZSBhbmQgdmVyc2lvbiwgYXMgYG5hbWVAc2VtdmVyYCwgZm9yIGV4YW1wbGUKYHBheWZsb3ctc3Vic2NyaXB0aW9uQDEuMC4wYC4gQm90aCBwYXJ0cyBjb21lIGZyb20gQ2FyZ28gYXQgY29tcGlsZQp0aW1lICgjNDIz" +
        "KS4gW2BDb250cmFjdEhlYWx0aDo6dmVyc2lvbmBdIHN0YXlzIHRoZSBiYXJlIHNlbXZlci4AAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAQ",
        "AAAAAAAAADVUaGUgYWRkcmVzcyBob2xkaW5nIHRoZSBvcGVyYXRvciByb2xlLCBpZiBhbnkgKCM0MjQpLgAAAAAAAAhvcGVyYXRvcgAAAAAAAAABAAAD6AAAABM=",
        "AAAAAAAAAtVDaGFuZ2UgdGhlIHNlYXQgY291bnQgb24gYW4gYWN0aXZlIG1hbmRhdGUuCgpTZWF0LWJhc2VkIHBsYW5zIHByaWNlIGJ5IHRoZSBudW1iZXIgb2YgdXNlcnMgb24gYSB0ZWFtLiBUaGlzIGZ1bmN0aW9uCmxldHMgdGhlIHN1YnNjcmliZXIgZ3JvdyBv" +
        "ciBzaHJpbmsgdGhlIHNlYXQgY291bnQ7IHRoZSBuZXcgY291bnQgdGFrZXMKZWZmZWN0IGZyb20gdGhlIG5leHQgY2hhcmdlIHNvIG5vIHByb3JhdGlvbiBpcyBuZWVkZWQuIE9ubHkgdGhlCnN1YnNjcmliZXIgbWF5IGNhbGwgaXQsIHRoZSBtYW5kYXRlIG11c3Qg" +
        "YmUgYWN0aXZlIChub3QgY2FuY2VsbGVkIG9yCmNvbXBsZXRlZCksIGFuZCBgc2VhdHNgIG11c3QgYmUgYXQgbGVhc3QgMS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBk" +
        "YXRlZGBdIGFuZCBbYFNlYXRzQ2hhbmdlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90U3Vic2NyaWJlcmBdIGlmIHRoZSBjYWxsZXIgaXMgbm90" +
        "IHRoZSBzdWJzY3JpYmVyLApbYEVycm9yOjpNYW5kYXRlTm90QWN0aXZlYF0gaWYgdGhlIG1hbmRhdGUgaXMgY2FuY2VsbGVkIG9yIGNvbXBsZXRlZCwgb3IKW2BFcnJvcjo6SW52YWxpZFNlYXRzYF0gaWYgYHNlYXRzYCBpcyB6ZXJvLgAAAAAAAAlzZXRfc2VhdHMA" +
        "AAAAAAADAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAVzZWF0cwAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA05PcGVuIGEgbWFuZGF0ZSBhZ2FpbnN0IGEgcHVibGlzaGVkIHBsYW4uCgpUaGUgcGxhbidzIHRlcm1zIGFuZCB0aGUgc3Vic2NyaWJlcidzIHNlbGVjdGVkIHRva2VuIGFyZSBjb3BpZWQgaW50bwp0aGUgbWFuZGF0ZSBoZXJlIGFuZCBuZXZlciByZS1y" +
        "ZWFkLCBzbyBhIG1lcmNoYW50IGNhbm5vdCBjaGFuZ2UgdGhlCnByaWNlIG9yIHNldHRsZW1lbnQgdG9rZW4gb2YgYSBzdWJzY3JpcHRpb24gYWZ0ZXIgdGhlIGZhY3QuClRoZSBmaXJzdCBjaGFyZ2UgaXMgZHVlIGltbWVkaWF0ZWx5OiB0aGlzIGlzIGBzdWJzY3Jp" +
        "YmVfYXQoLi4uLCBub3cpYC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYFN1YnNjcmliZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6" +
        "SW52YWxpZE1heFRvdGFsYF0gaWYgYG1heF90b3RhbCA8IDBgLApbYEVycm9yOjpNaW5pbXVtQ29tbWl0bWVudE5vdE1ldGBdIGlmIGBtYXhfY2hhcmdlc2Agb3IgYG1heF90b3RhbGAKd291bGQgbGV0IHRoaXMgbWFuZGF0ZSBlbmQgYmVmb3JlIGl0cyBwbGFuJ3Mg" +
        "Y29tbWl0bWVudCwKUmV0dXJucyBbYEVycm9yOjpUb2tlbk5vdEFjY2VwdGVkYF0gaWYgYHRva2VuYCBpcyBub3QgYWNjZXB0ZWQgYnkgdGhlCnBsYW4sIFtgRXJyb3I6OkludmFsaWRNYXhUb3RhbGBdIGlmIGBtYXhfdG90YWwgPCAwYCwKW2BFcnJvcjo6UGxhbklu" +
        "YWN0aXZlYF0gaWYgdGhlIHRhcmdldCBwbGFuIGlzIGluYWN0aXZlLCBvcgpbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIGNvbmZpZ3VyYXRpb24ga2V5cyBhcmUgbWlzc2luZy4AAAAAAAlzdWJzY3JpYmUAAAAAAAAGAAAAAAAAAApzdWJzY3JpYmVyAAAAAAAT" +
        "AAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALbWF4X2NoYXJnZXMAAAAABAAAAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAAAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAjNQYXVzZSBvciByZXN1bWUgYmlsbGluZyB3aXRob3V0IGxvc2luZyB0aGUgbWFuZGF0ZSdzIGhpc3RvcnkuCgpBbiBvcGVuLWVuZGVkIHBhdXNlOiBhIG1hbmRhdGUgcGF1c2VkIHRoaXMgd2F5IHN0YXlzIHBhdXNlZCB1bnRpbCBpdCBpcwpyZXN1bWVk" +
        "IGhlcmUuIGBwYXVzZV91bnRpbGAgaXMgdGhlIGFsdGVybmF0aXZlIGZvciBhIHBhdXNlIHRoYXQgc2hvdWxkCmxpZnQgYnkgaXRzZWxmLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1h" +
        "bmRhdGVVcGRhdGVkYF0gYW5kIFtgUGF1c2VDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxl" +
        "ciBpcyBub3QgdGhlIHN1YnNjcmliZXIsIG9yCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBjYW5ub3QgYmUgdHJhbnNpdGlvbmVkIChlLmcuIGNhbmNlbGxlZC9jb21wbGV0ZWQpLgAAAAAKc2V0X3BhdXNlZAAAAAAAAwAAAAAAAAAK" +
        "c3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAArBQZXJtYW5lbnRseSBjYW5jZWwgZXZlcnkgY2FuY2VsbGFibGUgbWFuZGF0ZSBpbiBvbmUgcGFnZSBvZiB0aGUKc3Vic2NyaWJlcidzIGluZGV4LiBUaGUgc2NhbiBpcyBjYXBwZWQgYXQgYE1BWF9QQUdFYDsgcmVhZGluZyBpbmRleApzbG90cyBkaXJl" +
        "Y3RseSBhdm9pZHMgdG91Y2hpbmcgdGhlIHNlcGFyYXRlIGNvdW50IGVudHJ5LCBrZWVwaW5nIGEKZnVsbCBwYWdlIHdpdGhpbiB0aGUgMTAwLWVudHJ5IHRyYW5zYWN0aW9uIGxpbWl0LgoKTWFuZGF0ZXMgYWxyZWFkeSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIGFy" +
        "ZSBza2lwcGVkLCBzbyBjYWxsaW5nIGl0CnR3aWNlIGlzIGhhcm1sZXNzLiBPcGVuIG1hbmRhdGVzIHdob3NlIG1pbmltdW0gY29tbWl0bWVudCBoYXMgbm90CmJlZW4gbWV0IGFyZSBhbHNvIHNraXBwZWQuIFJldHVybnMgaG93IG1hbnkgdGhpcyBjYWxsIGNhbmNl" +
        "bGxlZC4gRWFjaApbYENhbmNlbGxlZGBdIGV2ZW50IHJlcG9ydHMgcmVhc29uIFtgQ0FOQ0VMX1JFQVNPTl9OT05FYF06IGEKc3Vic2NyaWJlciB3aG8gY2xlYXJzIG91dCBldmVyeXRoaW5nIGlzIG5vdCBleHBsYWluaW5nIG9uZSBieSBvbmUuCgojIEF1dGgKUmVx" +
        "dWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIG9uZSBbYENhbmNlbGxlZGBdIHBlciBtYW5kYXRlIGl0IGNhbmNlbHMuAAAAC2NhbmNlbF9wYWdlAAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXN0" +
        "YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAllFbmQgYSBtYW5kYXRlIGZyb20gdGhlIG1lcmNoYW50J3Mgc2lkZSwgZm9yIGV4YW1wbGUgd2hlbiB0aGUgc2VydmljZSBpcwpkaXNjb250aW51ZWQuIERlYWN0aXZhdGluZyBhIHBsYW4gb25seSBzdG9wcyBuZXcgc3Vic2NyaXB0aW9uczsgdGhpcyBp" +
        "cwpob3cgYSBtZXJjaGFudCBzdG9wcyBiaWxsaW5nIHRoZSBvbmVzIGFscmVhZHkgb3Blbi4gTGlrZSBgY2FuY2VsYCwgaXQKaXMgcGVybWFuZW50LCBhbmQgaXQgY2FuIG9ubHkgZXZlciByZWR1Y2Ugd2hhdCB0aGUgc3Vic2NyaWJlciBwYXlzLgoKIyBBdXRoClJl" +
        "cXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYE1hbmRhdGVFbmRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFu" +
        "ZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90TWVyY2hhbnRgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgbWVyY2hhbnQsIG9yCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBpcyBhbHJlYWR5IGNhbmNlbGxlZCBvciBj" +
        "b21wbGV0ZWQuAAAAAAAAC2VuZF9tYW5kYXRlAAAAAAIAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAACNMb29rIHVwIGEgbWFuZGF0ZSBieSBpdHMgdW5pcXVlIElELgAAAAALZ2V0X21hbmRhdGUAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAH0AAAAAdNYW5kYXRlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA8lQYXVzZSBiaWxsaW5nIHVudGlsIGEgZ2l2ZW4gZGF0ZSwgd2l0aG91dCBuZWVkaW5nIGEgdHJhbnNhY3Rpb24gZnJvbQp0aGUgc3Vic2NyaWJlciBhZnRlcndhcmRzLgoKVGhlIG1hbmRhdGUgaXMgcGF1c2VkIGxpa2UgYHNldF9wYXVzZWRgIGRvZXMs" +
        "IGJ1dCBpdCBjYXJyaWVzIGEKc2NoZWR1bGU6IG9uY2UgdGhlIGxlZGdlciBjbG9jayByZWFjaGVzIGB1bnRpbGAsIGBjaGFyZ2VgIGFuZCBgaXNfZHVlYAp0cmVhdCBpdCBhcyBBY3RpdmUgYWdhaW4gb24gdGhlaXIgb3duLiBUaGUgcmVzdW1lIGlzIHRoZXJlZm9y" +
        "ZSBmcmVlIOKAlApubyBrZWVwZXIgd2luZG93IGlzIG1pc3NlZCBiZWNhdXNlIHRoZSBzdWJzY3JpYmVyIGZvcmdvdCB0byByZXN1bWUsCndoaWNoIGlzIHdoYXQgbG9zZXMgbWVyY2hhbnRzIHRoZWlyIHJldHVybmluZyBjdXN0b21lcnMuCgpgbmV4dF9jaGFyZ2Vg" +
        "IGlzIHB1c2hlZCB0byBhdCBsZWFzdCBgdW50aWxgLCBzbyBiaWxsaW5nIGNvbnRpbnVlcyBmcm9tCnRoZSBlbmQgb2YgdGhlIHBhdXNlIHJhdGhlciB0aGFuIGZyb20gYSBkYXRlIHRoYXQgaGFzIGFscmVhZHkgcGFzc2VkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhv" +
        "cml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgUGF1c2VDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMg" +
        "bm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgdGhlIHN1YnNjcmliZXIsCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBpcyBjYW5jZWxsZWQgb3IgY29tcGxldGVkLCBvcgpbYEVy" +
        "cm9yOjpJbnZhbGlkVW50aWxgXSBpZiBgdW50aWxgIGlzIGVhcmxpZXIgdGhhbiBvciBlcXVhbCB0byBjdXJyZW50IHRpbWVzdGFtcC4AAAAAAAALcGF1c2VfdW50aWwAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAA" +
        "AAAAAAAFdW50aWwAAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAERUaGUgc2NoZWR1bGVkIGZlZSBjaGFuZ2UgdGhhdCBoYXMgbm90IGJlZW4gYWN0aXZhdGVkLCBpZiBhbnkgKCM0MjYpLgAAAAtwZW5kaW5nX2ZlZQAAAAAAAAAAAQAAA+gAAAfQAAAAClBlbmRpbmdGZWUAAA==",
        "AAAAAAAAAudTY2hlZHVsZSBhIHByb3RvY29sIGZlZSBjaGFuZ2UgKCM0MjYpLgoKYG5ld19icHNgIGFwcGxpZXMgZnJvbSBsZWRnZXIgc2VxdWVuY2UgYGVmZmVjdGl2ZV9hdGAsIHdoaWNoIG11c3QgYmUKYXQgbGVhc3QgYG1pbl9mZWVfZGVsYXlgIGxlZGdlcnMg" +
        "YXdheS4gVW50aWwgdGhlbiBuZXcgbWFuZGF0ZXMgc3RpbGwKZ2V0IHRoZSBvbGQgZmVlLiBFdmVyeSBvcGVuIG1hbmRhdGUga2VlcHMgdGhlIGZlZSBpdCB3YXMgY3JlYXRlZAp3aXRoLCBzbyBhIGNoYW5nZSBuZXZlciByZXByaWNlcyBhbiBleGlzdGluZyBzdWJz" +
        "Y3JpYmVyLiBTY2hlZHVsaW5nCmFnYWluIHJlcGxhY2VzIGEgY2hhbmdlIHRoYXQgaGFzIG5vdCB0YWtlbiBlZmZlY3QuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYC4KCiMgRXZlbnRz" +
        "CkVtaXRzIFtgRmVlUGVuZGluZ2BdLCBwcmVjZWRlZCBieSBbYEZlZUFjdGl2YXRlZGBdIGlmIGFuIGVhcmxpZXIKY2hhbmdlIGhhZCB0YWtlbiBlZmZlY3QgYnV0IHdhcyBub3QgeWV0IGFjdGl2YXRlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRt" +
        "aW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUsCltgRXJyb3I6OkZlZVRvb0hpZ2hgXSBpZiBgbmV3X2JwcyA+IE1BWF9GRUVfQlBTYCwgb3IKW2BFcnJvcjo6RmVlRGVsYXlUb29TaG9ydGBdIGlmIGBlZmZlY3RpdmVfYXRgIGlzIHRvbyBzb29u" +
        "LgAAAAALc2V0X2ZlZV9icHMAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAduZXdfYnBzAAAAAAQAAAAAAAAADGVmZmVjdGl2ZV9hdAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMg" +
        "b25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVzcyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgoj" +
        "IEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3Iu" +
        "AAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAeJXcml0ZSBhIHNjaGVkdWxlZCBmZWUgdGhhdCBoYXMgcmVhY2hlZCBpdHMgbGVkZ2VyIGFzIHRoZSBjdXJyZW50IGZlZQphbmQgcmV0dXJuIGl0ICgjNDI2KS4KCk9wdGlvbmFsOiB0aGUgZmVlIGFwcGxpZXMgZnJvbSBgZWZmZWN0aXZlX2F0YCBlaXRo" +
        "ZXIgd2F5LCBhbmQgdGhlCm5leHQgbmV3IG1hbmRhdGUgYWN0aXZhdGVzIGl0IHRvby4gQ2FsbGluZyB0aGlzIHB1Ymxpc2hlcwpbYEZlZUFjdGl2YXRlZGBdIHdpdGhvdXQgd2FpdGluZyBmb3Igb25lLgoKIyBBdXRoCk5vbmUuIEFueW9uZSBtYXkgY2FsbCBpdDsg" +
        "dGhlIGFkbWluIGFscmVhZHkgY2hvc2UgdGhlIG91dGNvbWUuCgojIEV2ZW50cwpFbWl0cyBbYEZlZUFjdGl2YXRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb1BlbmRpbmdGZWVgXSBpZiBub3RoaW5nIGlzIHNjaGVkdWxlZCwgb3IKW2BFcnJvcjo6" +
        "RmVlTm90RWZmZWN0aXZlYF0gYmVmb3JlIGBlZmZlY3RpdmVfYXRgLgAAAAAADGFjdGl2YXRlX2ZlZQAAAAAAAAABAAAD6QAAAAQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAo9DaGFyZ2Ugc2V2ZXJhbCBtYW5kYXRlcyBpbiBvbmUgdHJhbnNhY3Rpb24gKCM0MjQpLgoKRWFjaCBtYW5kYXRlIGlzIHNldHRsZWQgZXhhY3RseSBhcyBieSBgY2hhcmdlYCwgd2l0aCBgb3BlcmF0b3JgIGFzCnRoZSBrZWVwZXIgdGhhdCByZWNlaXZl" +
        "cyBhbnkgdGlwLiBPbmUgdGhhdCBjYW5ub3QgYmUgY2hhcmdlZCBpcwpza2lwcGVkIHdpdGggaXRzIGVycm9yIGNvZGUgaW4gdGhlIHJlc3VsdCwgYW5kIHRoZSByZXN0IHN0aWxsCnNldHRsZS4gUmVzdWx0cyBhcmUgaW4gdGhlIG9yZGVyIG9mIGBtYW5kYXRlX2lk" +
        "c2AuCgojIFJvbGUKKipvcGVyYXRvcioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG9wZXJhdG9yYC4KCiMgRXZlbnRzCkFzIGBjaGFyZ2VgLCBmb3IgZWFjaCBtYW5kYXRlIGNoYXJnZWQuCgojIEVycm9ycwpSZXR1cm5zIFtg" +
        "RXJyb3I6Ok5vdE9wZXJhdG9yYF0gaWYgYG9wZXJhdG9yYCBkb2VzIG5vdCBob2xkIHRoZSByb2xlLApbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdIHdoaWxlIGBzZXRfcHJvdG9jb2xfcGF1c2VkYCBpcyBvbiwgb3IKW2BFcnJvcjo6SW52YWxpZEJhdGNoU2l6ZWBd" +
        "IGlmIGBtYW5kYXRlX2lkc2AgaXMgZW1wdHkgb3IgbG9uZ2VyIHRoYW4KYGNoYXJnZV9iYXRjaF9saW1pdGAuAAAAAAxjaGFyZ2VfYmF0Y2gAAAACAAAAAAAAAAhvcGVyYXRvcgAAABMAAAAAAAAAC21hbmRhdGVfaWRzAAAAA+oAAAAGAAAAAQAAA+kAAAPqAAAH0AAA" +
        "ABFCYXRjaENoYXJnZVJlc3VsdAAAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAABABTZXR0bGUgdGhlIHN1YnNjcmliZXIncyBzaW5nbGUgcHJlLWF1dGhvcml6ZWQgYWRkaXRpb25hbCBjaGFyZ2UuCgpUaGUgYW1vdW50IG11c3QgYmUgcG9zaXRpdmUgYW5kIG5vIGdyZWF0ZXIgdGhhbiB0aGUgc3Vic2NyaWJlcidzCmN1cnJlbnQgY2Fw" +
        "LiBTZXR0bGVtZW50IGlzIHBlcm1pc3Npb25sZXNzIG9uY2UgYXV0aG9yaXplZCwgbGlrZSBhCnJlY3VycmluZyBjaGFyZ2UuIEl0IG1heSBoYXBwZW4gYmVmb3JlIHRoZSBuZXh0IHJlY3VycmluZyBkdWUgZGF0ZTsKdGhlIGF1dGhvcml6YXRpb24gaXMgY29uc3Vt" +
        "ZWQgb25seSBpZiB0aGUgdmF1bHQgZGViaXQgc3VjY2VlZHMuClRoZSBleHRyYSBjaGFyZ2UgY291bnRzIHRvd2FyZCB0aGUgbWFuZGF0ZSdzIGNoYXJnZSBhbmQgc3BlbmQgY2FwcywKYnV0IGxlYXZlcyBpdHMgcmVjdXJyaW5nIHNjaGVkdWxlIHVuY2hhbmdlZC4K" +
        "CiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGtlZXBlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgRXh0cmFDaGFyZ2VkYF0uIElmIHRoaXMgY2hhcmdlIHJlYWNoZXMKYSBtYW5kYXRlIGNhcCwgYWxzbyBlbWl0" +
        "cyBbYE1hbmRhdGVDb21wbGV0ZWRgXS4gV2hlbiBpdCBpcyB0aGUgZmlyc3QKc2V0dGxlZCBjaGFyZ2Ugb2YgYSBtYW5kYXRlIHdpdGggYSBgc3RhcnRfbGVkZ2VyYCwgYWxzbyBlbWl0cwpbYE1hbmRhdGVBY3RpdmF0ZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BF" +
        "cnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiBpdCBpcyBub3QgY2hhcmdlYWJsZSwKW2BFcnJvcjo6Tm90WWV0QWN0aXZlYF0gYmVmb3JlIHRoZSBtYW5kYXRl" +
        "J3MgYHN0YXJ0X2xlZGdlcmAgKCM1MDgpLApbYEVycm9yOjpFeHRyYUNoYXJnZU5vdEF1dGhvcml6ZWRgXSBpZiBubyBhdXRob3JpemF0aW9uIGlzIHBlbmRpbmcsCltgRXJyb3I6OkV4dHJhQ2hhcmdlRXhjZWVkc0NhcGBdIGlmIHRoAAAADGNoYXJnZV9leHRyYQAA" +
        "AAMAAAAAAAAABmtlZXBlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAfQAAAADENoYXJnZVJlc3VsdAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAmpJZHMgb2YgZHVlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IGBtZXJjaGFudGAncyBwbGFucywgaW4gaW5kZXgKb3JkZXIuIEEga2VlcGVyIHNldHRsaW5nIG9uZSBtZXJjaGFudCBvdGhlcndpc2UgaGFzIHRvIHJlYWQgZXZlcnkKbWFuZGF0ZSB0aGUg" +
        "bWVyY2hhbnQgaGFzIGV2ZXIgaGFkIGFuZCB0ZXN0IGVhY2ggb25lIGl0c2VsZi4KClJlYWRzIGF0IG1vc3Qgb25lIHBhZ2Ugb2YgaW5kZXggc2xvdHMgYW5kIHRoZWlyIG1hbmRhdGUgZW50cmllcywKcGx1cyBhdCBtb3N0IHR3byB3b3JkcyBvZiB0aGUgbWVyY2hh" +
        "bnQncyBjbG9zZWQtcG9zaXRpb24gYml0bWFzazoKYSBjYW5jZWxsZWQgbWFuZGF0ZSBvcGVuZWQgYWZ0ZXIgIzQ0NCBpcyBza2lwcGVkIHdpdGhvdXQgcmVhZGluZwppdHMgc2xvdCBvciBpdHMgcmVjb3JkLiBJdCBjYW5ub3QgYWZmb3JkIGEgcGxhbi1yZWdpc3Ry" +
        "eSByZWFkIHBlcgpjYW5kaWRhdGUsIHNvIGl0IHJlcG9ydHMgdGhlIG1hbmRhdGVzIHdob3NlIG93biBzY2hlZHVsZSBpcyBkdWU7CmBpc19kdWVgIGFuZCBgY2hhcmdlYCBhZGQgdGhlIHBsYW4tcGF1c2UgY2hlY2sgYW5kIGFyZSB0aGUgZmluYWwKYXV0aG9yaXR5" +
        "IGJlZm9yZSBzZXR0bGVtZW50ICgjMzE1KS4AAAAAAAxkdWVfbWFuZGF0ZXMAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAAzVSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGBjaGFyZ2VgIHdvdWxkIHBheSByaWdodCBub3cuCgpgYW1vdW50YCBpcyB0aGUgc3Vic2NyaWJlcidzIHRvdGFsIGRlYml0LCBgZmVlYCB0aGUgcHJvdG9jb2wgc2hhcmUKYW5kIGBtZXJjaGFudF9hbW91" +
        "bnRgIHRoZSBtZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBib3RoIHRoZSBmZWUKYW5kIHRoZSBrZWVwZXIgdGlwLiBgZHVlX2F0YCBpcyB0aGUgbWFuZGF0ZSdzIG5leHQgY2hhcmdlCnRpbWVzdGFtcCwgYW5kIGBjaGFyZ2VhYmxlYCBtaXJyb3JzIGBpc19kdWVg" +
        "OiBhY3RpdmUgc3RhdHVzLCBjYXAKbm90IHJlYWNoZWQsIGFuZCB0aGUgbGVkZ2VyIHRpbWUgaGFzIHJlYWNoZWQgYGR1ZV9hdGAuIExpa2UKYGlzX2R1ZWAsIGl0IGRvZXMgbm90IGNoZWNrIHRoZSB2YXVsdCBiYWxhbmNlLiBRdW90aW5nIHJlYWRzCnN0b3JhZ2Ug" +
        "YnV0IG5ldmVyIHdyaXRlcyBpdC4KClRoZSBzcGxpdCBjb21lcyBmcm9tIHRoZSBzYW1lIHByaXZhdGUgaGVscGVyIGBjaGFyZ2VgIHVzZXMsIHNvIGEKY2xpZW50IGNhbiBkaXNwbGF5IHRoZSBleGFjdCBpbnRlZ2VycyBzZXR0bGVtZW50IHdpbGwgbW92ZSByYXRo" +
        "ZXIKdGhhbiByZWltcGxlbWVudGluZyB0aGUgcm91bmRpbmcuCgpgcmV0cnlfd2luZG93X2xlZGdlcnNgIGFuZCBgcmV0cnlfYXRgIGV4cG9zZSB0aGUgcGxhbidzIHJldHJ5IHdpbmRvdwpmcm96ZW4gaW50byB0aGlzIG1hbmRhdGUgKCMzNDMpLiBXaGlsZSBgbm93" +
        "IDwgcmV0cnlfYXRgLCBhIGZhaWxlZApjaGFyZ2UgY2Fubm90IGJlIG1hcmtlZCBmYWlsZWQgYW5kIG1heSBzdGlsbCBiZSByZXRyaWVkLgAAAAAAAAxxdW90ZV9jaGFyZ2UAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAfQAAAAC0NoYXJnZVF1" +
        "b3RlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAcJFbmFibGUgbWV0ZXJlZCBiaWxsaW5nIGZvciBhIG1hbmRhdGUgYnkgc2V0dGluZyBpdHMgcGVyLXBlcmlvZCBjZWlsaW5nCmFuZCByZXBvcnQgYWN0dWFsIHVzYWdlIGZvciB0aGUgY3VycmVudCBiaWxsaW5nIHBlcmlvZCAoIzM1KS4KCk9ubHkgdGhl" +
        "IG1hbmRhdGUncyBtZXJjaGFudCBtYXkgY2FsbCB0aGlzLiBgYW1vdW50YCBtdXN0IGJlIGF0IG1vc3QKYG1hbmRhdGUubWF4X2Ftb3VudGAgd2hlbiBtZXRlcmluZyBpcyBlbmFibGVkLCBvciBhdCBtb3N0CmBtYW5kYXRlLmFtb3VudGAgd2hlbiBpdCBpcyBub3Qg" +
        "KHdoaWNoIGVmZmVjdGl2ZWx5IGVuYWJsZXMgbWV0ZXJpbmcpLgpPbmx5IG9uZSByZXBvcnQgaXMgYWNjZXB0ZWQgcGVyIHBlcmlvZDsgYSBzZWNvbmQgY2FsbCBiZWZvcmUgdGhlIG5leHQKY2hhcmdlIGZhaWxzIHdpdGggW2BFcnJvcjo6VXNhZ2VBbHJlYWR5UmVw" +
        "b3J0ZWRgXS4AAAAAAAxyZXBvcnRfdXNhZ2UAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAWFHaXZlIGBvcGVyYXRvcmAgdGhlIG9wZXJhdG9yIHJvbGUsIHJlcGxhY2luZyBhbnkgY3VycmVudCBvbmUgKCM0MjQpLgoKVGhlIG9wZXJhdG9yIGNhbiBjYWxsIGBjaGFyZ2VfYmF0Y2hgIGFuZCBgc2V0X2NoYXJnZV9iYXRjaF9saW1pdGAsCmFuZCBu" +
        "b3RoaW5nIHJlc2VydmVkIGZvciB0aGUgYWRtaW4uCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYC4KCiMgRXZlbnRzCkVtaXRzIFtgT3BlcmF0b3JDaGFuZ2VkYF0uCgojIEVycm9ycwpS" +
        "ZXR1cm5zIFtgRXJyb3I6Ok5vdEFkbWluYF0gaWYgYGFkbWluYCBkb2VzIG5vdCBob2xkIHRoZSByb2xlLgAAAAAAAAxzZXRfb3BlcmF0b3IAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IA" +
        "AAA=",
        "AAAAAAAABABPcGVuIGEgbWFuZGF0ZSB3aG9zZSBmaXJzdCBjaGFyZ2UgZmFsbHMgZHVlIGF0IGBzdGFydGAgcmF0aGVyIHRoYW4Kbm93LCBzbyBhIHN1YnNjcmliZXIgY2FuIHNldCB1cCBiaWxsaW5nIGFoZWFkIG9mIHRpbWUuCgpgc3RhcnRgIG11c3QgYmUgdGhl" +
        "IGN1cnJlbnQgbGVkZ2VyIHRpbWVzdGFtcCBvciBsYXRlciwgYW5kIG5vIG1vcmUKdGhhbiBgTUFYX1NUQVJUX09GRlNFVGAgKG9uZSB5ZWFyKSBhZnRlciBpdDogYSBtYW5kYXRlIG1heSBiZQpzY2hlZHVsZWQgaW4gYWR2YW5jZSwgYnV0IG5laXRoZXIgYmFja2Rh" +
        "dGVkIG5vciBsb2NrZWQgYXdheSBpbiB0aGUKZGlzdGFudCBmdXR1cmUuIEV2ZXJ5dGhpbmcgZWxzZSBpcyBpZGVudGljYWwgdG8gYHN1YnNjcmliZWAg4oCUIHRoZQpwbGFuJ3MgdGVybXMgYXJlIGNvcGllZCBpbnRvIHRoZSBtYW5kYXRlIGFuZCBuZXZlciByZS1y" +
        "ZWFkIOKAlCBhbmQKYFN1YnNjcmliZWRgIGNhcnJpZXMgYHN0YXJ0YCBhcyBgbmV4dF9jaGFyZ2VgLCBzbyBpbmRleGVycyBsZWFybiB3aGVuCmJpbGxpbmcgYmVnaW5zIGZyb20gdGhlIGV2ZW50IGFsb25lLgoKYHN0YXJ0X2xlZGdlcmAgb3B0aW9uYWxseSBzY2hl" +
        "ZHVsZXMgbWFuZGF0ZSBhY3RpdmF0aW9uIGF0IGEgbGVkZ2VyCnNlcXVlbmNlICgjNTA4KTogYmVmb3JlIHRoYXQgbGVkZ2VyLCBgY2hhcmdlYCwgYGNoYXJnZV9iYXRjaGAgYW5kCmBjaGFyZ2VfZXh0cmFgIGZhaWwgd2l0aCBbYEVycm9yOjpOb3RZZXRBY3RpdmVg" +
        "XSBldmVuIHdoZW4gdGhlCm1hbmRhdGUgaXMgb3RoZXJ3aXNlIGR1ZS4gYE5vbmVgIGxlYXZlcyB0aGUgbWFuZGF0ZSBhY3RpdmUgZnJvbQpjcmVhdGlvbi4gVGhlIG1hbmRhdGUgZW1pdHMgW2BNYW5kYXRlQWN0aXZhdGVkYF0gb24gaXRzIGZpcnN0CnNldHRsZWQg" +
        "Y2hhcmdlIHdoZW4gYSBgc3RhcnRfbGVkZ2VyYCB3YXMgc2V0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgU3ViAAAADHN1YnNjcmliZV9hdAAA" +
        "AAgAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAAAAAAAAltYXhfdG90YWwAAAAAAAALAAAAAAAAAAVzdGFydAAAAAAAAAYAAAAAAAAADHN0YXJ0X2xl" +
        "ZGdlcgAAA+gAAAAEAAAAAAAAAAhyZWZlcnJlcgAAA+gAAAATAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAARFSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRo" +
        "ZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZvciB0cmFuc3BhcmVuY3kuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAMdXBncmFkZV93YXNt" +
        "AAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAlFSdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3" +
        "ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpgbWluX2ZlZV9kZWxheWAgaXMgdGhlIGZld2VzdCBsZWRnZXJzIGJldHdlZW4gc2NoZWR1bGluZyBhIGZlZSBjaGFuZ2UKYW5kIGl0IHRha2lu" +
        "ZyBlZmZlY3QgKCM0MjYpOyBpdCBjYW5ub3QgYmUgY2hhbmdlZCBhZnRlcndhcmRzLgoKIyBBdXRoCk5vbmUgKGludm9rZWQgZHVyaW5nIGRlcGxveW1lbnQpLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpGZWVU" +
        "b29IaWdoYF0gaWYgYGZlZV9icHMgPiBNQVhfRkVFX0JQU2AsIG9yCltgRXJyb3I6OkludmFsaWRBZGRyZXNzYF0gaWYgYHBsYW5fcmVnaXN0cnlgIG9yIGB2YXVsdGAgaXMgdGhpcwpjb250cmFjdCwgb3IgaWYgYHZhdWx0YCBlcXVhbHMgYHBsYW5fcmVnaXN0cnlg" +
        "LgAAAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAA1wbGFuX3JlZ2lzdHJ5AAAAAAAAEwAAAAAAAAAFdmF1bHQAAAAAAAATAAAAAAAAAAdmZWVfYnBzAAAAAAQAAAAAAAAABmZlZV90bwAAAAAAEwAAAAAAAAANbWluX2Zl" +
        "ZV9kZWxheQAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAY9Fc3RpbWF0ZSB3aGVuIHRoZSBtYW5kYXRlJ3MgZmluYWwgY2FwcGVkIGNoYXJnZSBpcyBzY2hlZHVsZWQuCgpUaGUgZXN0aW1hdGUgZm9sbG93cyB0aGUgY3VycmVudCBzY2hlZHVsZSwgaW5jbHVkaW5nIGFueSBkcmlmdCBmcm9tCmxhdGUgY2hhcmdl" +
        "cy4gUmV0dXJucyBgTm9uZWAgZm9yIGFuIG9wZW4tZW5kZWQgbWFuZGF0ZSBhbmQgaXRzIGFjdHVhbApmaW5hbCBjaGFyZ2UgdGltZSBvbmNlIHRoZSBjYXAgaGFzIGJlZW4gcmVhY2hlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5k" +
        "YF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsIG9yCltgRXJyb3I6OlNjaGVkdWxlT3ZlcmZsb3dgXSBpZiB0aGUgcmVtYWluaW5nIHNjaGVkdWxlIG92ZXJmbG93cyBgdTY0YC4AAAAADWVzdGltYXRlZF9lbmQAAAAAAAABAAAAAAAAAAptYW5kYXRlX2lk" +
        "AAAAAAAGAAAAAQAAA+kAAAPoAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAW1SZWFkIHRoZSBtYW5kYXRlJ3MgcHJpY2UsIGJpbGxpbmcgcGVyaW9kLCBmZWVzLCBjYXBzLCBwYXVzZSBzdGF0ZQphbmQgbmV4dCBzY2hlZHVsZWQgY2hhcmdlIGluIG9uZSBjYWxsLgoKYHBhdXNlZGAgaXMgdHJ1ZSBvbmx5IHdoaWxlIGEgbWFuZGF0" +
        "ZS1sZXZlbCBwYXVzZSBjdXJyZW50bHkgYmxvY2tzCmNoYXJnaW5nOyBhbiBleHBpcmVkIHNjaGVkdWxlZCBwYXVzZSBpcyByZXBvcnRlZCBhcyByZXN1bWVkLiBJdCBkb2VzCm5vdCBpbmNsdWRlIHBsYW4tbGV2ZWwgb3IgcHJvdG9jb2wtd2lkZSBwYXVzZXMuCgoj" +
        "IEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LgAAAAAAAA1tYW5kYXRlX3Rlcm1zAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAH0AAAAAxNYW5kYXRlVGVy" +
        "bXMAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAcFNYXJrIGEgZHVlIG1hbmRhdGUgYXMgcGFzdCBkdWUgd2hlbiB0aGUgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2UgaXMKdG9vIGxvdyB0byBzZXR0bGUgaXQgKCMzNCkuCgpBbnkgY2FsbGVyIG1heSBpbnZva2UgdGhpcy4gVGhlIG1hbmRhdGUgbXVz" +
        "dCBiZSBkdWUgKGBub3cgPj0gbmV4dF9jaGFyZ2VgKQphbmQgdGhlIHZhdWx0IG11c3QgYmUgdW5hYmxlIHRvIGNvdmVyIHRoZSBjaGFyZ2UgKGJhbGFuY2UgPCBhbW91bnQpLgpPbiBzdWNjZXNzIHRoZSBtYW5kYXRlIHRyYW5zaXRpb25zIHRvIGBQYXN0RHVlYCBh" +
        "bmQgdGhlIHRpbWVzdGFtcCBpcwpyZWNvcmRlZC4gQSBzdWJzZXF1ZW50IHN1Y2Nlc3NmdWwgYGNoYXJnZWAgcmVzdG9yZXMgYEFjdGl2ZWAuClJldHVybnMgW2BFcnJvcjo6Tm90WWV0QWN0aXZlYF0gYmVmb3JlIHRoZSBtYW5kYXRlJ3MgYHN0YXJ0X2xlZGdlcmAK" +
        "KCM1MDgpLgAAAAAAAA1tYXJrX3Bhc3RfZHVlAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAEtGZXdlc3QgbGVkZ2VycyBiZXR3ZWVuIHNjaGVkdWxpbmcgYSBmZWUgY2hhbmdlIGFuZCBpdCB0YWtpbmcgZWZmZWN0CigjNDI2KS4AAAAADW1pbl9mZWVfZGVsYXkAAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAJhQZW5kaW5nIG1ldGVyZWQgdXNhZ2UgZm9yIGBtYW5kYXRlX2lkYCBmb3IgdGhlIGN1cnJlbnQgYmlsbGluZwpwZXJpb2QsIGFzIHJlcG9ydGVkIGJ5IHRoZSBtZXJjaGFudCAoIzM1KS4gUmV0dXJucyAwIHdoZW4gbm8gdXNhZ2UKaGFzIGJlZW4gcmVw" +
        "b3J0ZWQgeWV0LgAAAA1wZW5kaW5nX3VzYWdlAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAL",
        "AAAAAAAAAIZJZHMgb2YgdGhlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IHBsYW4gYHBsYW5faWRgLCBvbGRlc3QgZmlyc3QsCnN0YXJ0aW5nIGF0IHBvc2l0aW9uIGBzdGFydGAuIFJldHVybnMgYXQgbW9zdCBgbWluKGxpbWl0LCBNQVhfUEFHRSlgLgAAAAAADXBs" +
        "YW5fbWFuZGF0ZXMAAAAAAAADAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAADFBZGRyZXNzIG9mIHRoZSBjb25maWd1cmVkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QuAAAAAAAADXBsYW5fcmVnaXN0cnkAAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAflQcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2Fk" +
        "bWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBob3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEg" +
        "bGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5p" +
        "dGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAADXByb3Bvc2VfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAhBSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGB1cGdyYWRlYCB0byBgbmV3X3BsYW5faWRgIHdvdWxkIGNoYXJnZQpyaWdodCBub3cgKCM0MjcpLgoKUnVucyB0aGUgc2FtZSBjaGVja3MgYW5kIHRoZSBzYW1lIHByb3JhdGlvbiBhcyBgdXBncmFkZWAs" +
        "IHNvIGFuCnVwZ3JhZGUgdGhhdCB3b3VsZCBiZSByZWZ1c2VkIGlzIHJlZnVzZWQgaGVyZSB3aXRoIHRoZSBzYW1lIGVycm9yLgpMaWtlIGBxdW90ZV9jaGFyZ2VgLCBpdCBkb2VzIG5vdCBjaGVjayB0aGUgdmF1bHQgYmFsYW5jZS4KYGRlYml0X25vd2Agc2hyaW5r" +
        "cyBhcyB0aGUgcGVyaW9kIHJ1bnMgb3V0LCBzbyBxdW90ZSBhZ2FpbiBzaG9ydGx5CmJlZm9yZSB1cGdyYWRpbmcuCgojIEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgdGhlIHNhbWUgZXJyb3JzIGFzIFtgdXBn" +
        "cmFkZWBdKFNlbGY6OnVwZ3JhZGUpLCBleGNlcHQKW2BFcnJvcjo6Tm90U3Vic2NyaWJlcmBdIGFuZCBbYEVycm9yOjpWYXVsdENhbGxGYWlsZWRgXS4AAAANcXVvdGVfdXBncmFkZQAAAAAAAAIAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAAC25ld19wbGFu" +
        "X2lkAAAAAAYAAAABAAAD6QAAB9AAAAAOUHJvcmF0aW9uUXVvdGUAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAq1QZXJtYW5lbnRseSBkZWxldGUgYSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIG1hbmRhdGUgYW5kIHJlY29yZCBpdHMgSUQKaW4gdGhlIHRvbWJzdG9uZSBzZXQgc28gaXQgY2FuIG5ldmVyIGJlIHJlY3ljbGVkICgjMzY4KS4KClJlbW92ZXMgdGhlIG1h" +
        "bmRhdGUgcmVjb3JkIGFuZCBpdHMgYXV4aWxpYXJ5IHBlci1tYW5kYXRlIGtleXMgZnJvbQpzdG9yYWdlIHdoaWxlIG1hcmtpbmcgYG1hbmRhdGVfaWRgIGFzIHRvbWJzdG9uZWQgaW4gcGVyc2lzdGVudApzdG9yYWdlLiBPbmx5IHRlcm1pbmFsIG1hbmRhdGVzIChg" +
        "Q2FuY2VsbGVkYCBvciBgQ29tcGxldGVkYCkgbWF5IGJlCmRlbGV0ZWQ7IG9wZW4gbWFuZGF0ZXMgbXVzdCBiZSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIGZpcnN0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2" +
        "ZW50cwpFbWl0cyBbYE1hbmRhdGVEZWxldGVkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBu" +
        "b3QgdGhlIHN1YnNjcmliZXIsIG9yCltgRXJyb3I6Ok1hbmRhdGVTdGlsbEFjdGl2ZWBdIGlmIHRoZSBtYW5kYXRlIGlzIHN0aWxsIGFjdGl2ZSBvciBwYXVzZWQuAAAAAAAADmRlbGV0ZV9tYW5kYXRlAAAAAAACAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAA" +
        "AAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAiBTdG9wIG5ldyBtYW5kYXRlcyBmcm9tIGJlaW5nIGNyZWF0ZWQgKCM0MjUpLgoKV2hpbGUgb24sIGBzdWJzY3JpYmVgLCBgc3Vic2NyaWJlX3dpdGhfaWRgLCBgc3Vic2NyaWJlX2F0YCBhbmQKYHN1YnNjcmliZV93aXRoX2RlcG9zaXRgIGZhaWwgd2l0" +
        "aCBbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdLgpFeGlzdGluZyBtYW5kYXRlcyBhcmUgdW5hZmZlY3RlZDogdGhleSBjYW4gc3RpbGwgYmUgY2hhcmdlZCwKdXBncmFkZWQgYW5kIGNhbmNlbGxlZC4gVG8gaGFsdCBjaGFyZ2VzIGFzIHdlbGwsIHVzZQpgc2V0X3By" +
        "b3RvY29sX3BhdXNlZGA7IHRoZSB0d28gc3dpdGNoZXMgYXJlIGluZGVwZW5kZW50LgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYFByb3RvY29sUGF1" +
        "c2VkYF0sIHVubGVzcyBhbHJlYWR5IHBhdXNlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUuAAAADnBhdXNlX3Byb3RvY29sAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAB" +
        "AAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAjZBdHRhY2ggYSBkaXNjb3VudCB0byBhbiBvcGVuIG1hbmRhdGUgKCMzNykuCgpUaGUgZGlzY291bnQgbG93ZXJzIHRoZSBjaGFyZ2UgYW1vdW50IGZvciB0aGUgbmV4dCBgZGlzY291bnRfY2hhcmdlc2AKYmlsbGluZyBwZXJpb2RzLiBgZGlzY291bnRf" +
        "YnBzYCBpcyBjYXBwZWQgYXQgYDlfOTk5YCBzbyB0aGUgc3Vic2NyaWJlcgphbHdheXMgcGF5cyBhdCBsZWFzdCBvbmUgc3Ryb29wOyBhIGxhcmdlciB2YWx1ZSBpcyByZWplY3RlZCB3aXRoCltgRXJyb3I6OkludmFsaWREaXNjb3VudGBdLiBEaXNjb3VudHMgbmV2" +
        "ZXIgaW5jcmVhc2UgdGhlIHByaWNlOiBpZgphIGZ1dHVyZSBgZGlzY291bnRfYnBzYCB3b3VsZCBleGNlZWQgdGhlIG1hbmRhdGUncyBjdXJyZW50IGRpc2NvdW50LAp0aGUgY2FsbCBzdWNjZWVkcyBhbmQgdGhlIGxvd2VyIGRpc2NvdW50IHRha2VzIGVmZmVjdC4g" +
        "U2V0dGluZyBib3RoCmZpZWxkcyB0byAwIGNsZWFycyBhbnkgYWN0aXZlIGRpc2NvdW50IGltbWVkaWF0ZWx5LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgbWFuZGF0ZSdzIG1lcmNoYW50LgAAAAAAD2F0dGFjaF9kaXNjb3VudAAAAAAE" +
        "AAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAADGRpc2NvdW50X2JwcwAAAAQAAAAAAAAAEGRpc2NvdW50X2NoYXJnZXMAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAL9DYW5jZWwgYSBwYXN0LWR1ZSBtYW5kYXRlIGFmdGVyIHRoZSBtZXJjaGFudC1zZXQgZ3JhY2UgcGVyaW9kIGhhcwplbGFwc2VkICgjMzQpLgoKQW55IGNhbGxlciBtYXkgaW52b2tlIHRoaXMuIEZhaWxzIGlmIHRoZSBtYW5kYXRlIGlzIG5vdCBgUGFz" +
        "dER1ZWAgb3IKaWYgdGhlIGdyYWNlIHBlcmlvZCBoYXMgbm90IHlldCBlbGFwc2VkLgAAAAAPZXhwaXJlX3Bhc3RfZHVlAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAHhUaGUgaWQgdGhlIG5leHQgb3BlbmVkIG1hbmRhdGUgd2lsbCBnZXQgKHNraXBwaW5nIGFueSB0b21ic3RvbmVkIG9yCmFscmVhZHktb2NjdXBpZWQgaWRzKS4gTWFuZGF0ZXMgYXJlIG51bWJlcmVkIGZyb20gMS4AAAAPbmV4dF9tYW5kYXRlX2lkAAAA" +
        "AAAAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADFXaGV0aGVyIHRoZSBhZG1pbiBoYXMgcGF1c2VkIHRoZSBwcm90b2NvbCAoIzI4NSkuAAAAAAAAD3Byb3RvY29sX3BhdXNlZAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAQ9SZW1vdmUgdGhlIG9wZXJhdG9yICgjNDI0KS4gQSBuby1vcCB3aXRob3V0IGFuIGV2ZW50IGlmIG5vbmUgaXMgc2V0LgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgoj" +
        "IEV2ZW50cwpFbWl0cyBbYE9wZXJhdG9yQ2hhbmdlZGBdIHdpdGggYG9wZXJhdG9yOiBOb25lYC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUuAAAAAA9yZW1vdmVfb3BlcmF0b3IA" +
        "AAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAP5SYWlzZSBvciBsb3dlciBhIG1hbmRhdGUncyBgbWF4X2NoYXJnZXNgICgwID0gdW5saW1pdGVkKS4gT25seSB0aGUKc3Vic2NyaWJlciBtYXkgY2hhbmdlIGl0LCBhbmQgbm90IGJlbG93IHRoZSBjaGFyZ2VzIGFscmVhZHkgbWFkZSBvcgp0aGUgbWFu" +
        "ZGF0ZSdzIGZyb3plbiBtaW5pbXVtIGNvbW1pdG1lbnQuClJlYWNoaW5nIHRoZSBuZXcgY2FwIGNvbXBsZXRlcyB0aGUgbWFuZGF0ZSBhbmQgcmVsZWFzZXMgaXRzIHNlYXQuCihGcm9tICMxNTguKQAAAAAAD3NldF9tYXhfY2hhcmdlcwAAAAADAAAAAAAAAApzdWJz" +
        "Y3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAoVQcmV2aWV3IHRoZSBleGFjdCByZWNpcGllbnRzIGFuZCBhbW91bnRzIHRoZSBuZXh0IGBjaGFyZ2VgIHdvdWxkCnRyYW5zZmVyLCB3aXRob3V0IHJlcXVpcmluZyBhdXRob3JpemF0aW9uIG9yIGNoYW5naW5nIHN0YXRlLgoKYGNoYXJnZWFibGVgIGNv" +
        "dmVycyBwcm90b2NvbCBhbmQgcGxhbiBwYXVzZXMsIHRpbWluZywgbWFuZGF0ZSBzdGF0dXMKYW5kIHNwZW5kIGNhcHMuIExpa2UgW2BxdW90ZV9jaGFyZ2VgXShTZWxmOjpxdW90ZV9jaGFyZ2UpLCBpdCBkb2VzCm5vdCBjaGVjayBhdXRob3JpemF0aW9uIG9yIHZh" +
        "dWx0IGZ1bmRzLiBga2VlcGVyYCBpcyB0aGUgcHJvcG9zZWQKY2hhcmdlIGNhbGxlciBhbmQgcmVjZWl2ZXMgdGhlIHRpcCBpZiBvbmUgaXMgZHVlLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2Vz" +
        "IG5vdCBleGlzdCwKW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHJlZ2lzdHJ5IGNhbm5vdCBwcm92aWRlIGl0cyBwYXVzZQpzdGF0ZSwKW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBjb25maWd1cmF0aW9uIGlzIG1pc3NpbmcsIG9yCltgRXJyb3I6" +
        "OkFtb3VudE92ZXJmbG93YF0gaWYgdGhlIHNwbGl0IGNhbGN1bGF0aW9uIG92ZXJmbG93cy4AAAAAAAAPc2ltdWxhdGVfY2hhcmdlAAAAAAIAAAAAAAAABmtlZXBlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAH0AAAABBDaGFyZ2VTaW11" +
        "bGF0aW9uAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5k" +
        "IHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dhc21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdy" +
        "YWRlUmVjb3JkAAAA",
        "AAAAAAAAAStBbGxvdyBuZXcgbWFuZGF0ZXMgYWdhaW4gYWZ0ZXIgYHBhdXNlX3Byb3RvY29sYCAoIzQyNSkuIERvZXMgbm90CmxpZnQgYHNldF9wcm90b2NvbF9wYXVzZWRgLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9y" +
        "aXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYFByb3RvY29sVW5wYXVzZWRgXSwgdW5sZXNzIGFscmVhZHkgdW5wYXVzZWQuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEFkbWluYF0gaWYgYGFkbWluYCBkb2VzIG5vdCBob2xkIHRo" +
        "ZSByb2xlLgAAAAAQdW5wYXVzZV9wcm90b2NvbAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIpJZHMgb2YgdGhlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IGBtZXJjaGFudGAncyBwbGFucywgb2xkZXN0IGZpcnN0LApzdGFydGluZyBhdCBwb3NpdGlvbiBgc3RhcnRgLiBSZXR1cm5zIGF0IG1vc3QgYG1pbihsaW1pdCwgTUFYX1BBR0UpYC4AAAAA" +
        "ABFtZXJjaGFudF9tYW5kYXRlcwAAAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6gAAAAY=",
        "AAAAAAAAA8BPcGVuIGEgbWFuZGF0ZSBhZ2FpbnN0IGEgcHVibGlzaGVkIHBsYW4gd2l0aCBhbiBleHBsaWNpdGx5IHJlcXVlc3RlZApgbWFuZGF0ZV9pZGAgKCMzNjgpLgoKQmVoYXZlcyBsaWtlIFtgU3Vic2NyaXB0aW9uOjpzdWJzY3JpYmVgXSwgZXhjZXB0IHRo" +
        "ZSBjYWxsZXIgY2hvb3Nlcwp0aGUgbWFuZGF0ZSBJRCBpbnN0ZWFkIG9mIHVzaW5nIGBOZXh0TWFuZGF0ZUlkYC4gUmVqZWN0cyBgMGAKKFtgRXJyb3I6OkludmFsaWRNYW5kYXRlSWRgXSksIGFueSB0b21ic3RvbmVkIElEIGZyb20gYSBwcmV2aW91c2x5CmRlbGV0" +
        "ZWQgbWFuZGF0ZSAoW2BFcnJvcjo6TWFuZGF0ZUlkVG9tYnN0b25lZGBdKSwgYW5kIGFueSBJRApjdXJyZW50bHkgaGVsZCBieSBhbiBleGlzdGluZyBtYW5kYXRlCihbYEVycm9yOjpNYW5kYXRlQWxyZWFkeUV4aXN0c2BdKS4KCiMgQXV0aApSZXF1aXJlcyBhdXRo" +
        "b3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYFN1YnNjcmliZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZE1hbmRhdGVJZGBdIGlmIGBtYW5kYXRlX2lkID09IDBg" +
        "LApbYEVycm9yOjpNYW5kYXRlSWRUb21ic3RvbmVkYF0gaWYgYG1hbmRhdGVfaWRgIGhhcyBiZWVuIHRvbWJzdG9uZWQsCltgRXJyb3I6Ok1hbmRhdGVBbHJlYWR5RXhpc3RzYF0gaWYgYG1hbmRhdGVfaWRgIGFscmVhZHkgZXhpc3RzLApbYEVycm9yOjpUb2tlbk5v" +
        "dEFjY2VwdGVkYF0gaWYgYHRva2VuYCBpcyBub3QgYWNjZXB0ZWQgYnkgdGhlIHBsYW4sCltgRXJyb3I6OkludmFsaWRNYXhUb3RhbGBdIGlmIGBtYXhfdG90YWwgPCAwYCwKW2BFcnJvcjo6UGxhbkluYWN0aXZlYF0gaWYgdGhlIHRhcmdldCBwbGFuIGlzIGluYWN0" +
        "aXZlLCBvcgpbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIGNvbmZpZ3VyYXRpb24ga2V5cyBhcmUgbWlzc2luZy4AAAARc3Vic2NyaWJlX3dpdGhfaWQAAAAAAAAHAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRv" +
        "a2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAALbWF4X2NoYXJnZXMAAAAABAAAAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAAAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAABABUZXJtaW5hdGUgYSBtYW5kYXRlIHBlcm1hbmVudGx5IGFuZCByZWNvcmQgd2h5LgoKQmVoYXZlIGV4YWN0bHkgbGlrZSBbYFN1YnNjcmlwdGlvbjo6Y2FuY2VsYF0g4oCUIHNhbWUgYXV0aG9yaXphdGlvbiwKc2FtZSBzdGF0ZSBjaGFuZ2UsIHNhbWUg" +
        "ZXZlbnRzIOKAlCBhbmQgYWRkaXRpb25hbGx5IHJlcG9ydCB0aGUKc3Vic2NyaWJlcidzIHJlYXNvbiBpbiB0aGUgW2BDYW5jZWxsZWRgXSBldmVudCwgc28gYSBtZXJjaGFudCBjYW4KbWVhc3VyZSBjaHVybiBmcm9tIGNoYWluIGRhdGEgYWxvbmUgaW5zdGVhZCBv" +
        "ZiBhc2tpbmcgaXRzIHVzZXJzLgoKVGhlIHJlYXNvbiBjYW5ub3QgY2hhbmdlIHdoYXQgdGhlIGNhbGwgZG9lczogdGhlIG1hbmRhdGUgaXMKY2FuY2VsbGVkIGVpdGhlciB3YXksIHNvIGEgY29kZSBjYW4gbmV2ZXIga2VlcCBhIG1hbmRhdGUgYWxpdmUsIG1vdmUK" +
        "bW9uZXksIG9yIG1ha2UgYSBjaGFyZ2UgY29zdCBtb3JlLiBUaGUgc2V0IGlzIGNsb3NlZDoKCnwgQ29kZSB8IENvbnN0YW50IHwgTWVhbmluZyB8CnwtLS18LS0tfC0tLXwKfCAwIHwgW2BDQU5DRUxfUkVBU09OX05PTkVgXSB8IE5vIHJlYXNvbiBnaXZlbjsgd2hh" +
        "dCBgY2FuY2VsYCBlbWl0cyB8CnwgMSB8IFtgQ0FOQ0VMX1JFQVNPTl9UT09fRVhQRU5TSVZFYF0gfCBUb28gZXhwZW5zaXZlIHwKfCAyIHwgW2BDQU5DRUxfUkVBU09OX05PVF9VU0lOR2BdIHwgTm8gbG9uZ2VyIHVzaW5nIHRoZSBzZXJ2aWNlIHwKfCAzIHwgW2BD" +
        "QU5DRUxfUkVBU09OX01JU1NJTkdfRkVBVFVSRWBdIHwgTWlzc2luZyBhIG5lZWRlZCBmZWF0dXJlIHwKfCA0IHwgW2BDQU5DRUxfUkVBU09OX1NFUlZJQ0VfUVVBTElUWWBdIHwgVW5oYXBweSB3aXRoIHRoZSBzZXJ2aWNlIHwKfCA1IHwgW2BDQU5DRUxfUkVBU09O" +
        "X09USEVSYF0gfCBTb21ldGhpbmcgZWxzZSB8CgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BDYW5jZWxsZWRgXSwgAAAAEmNhbmNlbF93aXRoX3Jl" +
        "YXNvbgAAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGcmVhc29uAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAADFNb3N0IG1hbmRhdGVzIG9uZSBgY2hhcmdlX2JhdGNoYCBtYXkgdGFrZSAoIzQyNCkuAAAAAAAAEmNoYXJnZV9iYXRjaF9saW1pdAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAABABSZWNvcmQgdGhhdCBhIGR1ZSBjaGFyZ2UgZmFpbHMsIGFuZCBub3RpZnkgdGhlIG1lcmNoYW50IHRoZSBmaXJzdAp0aW1lIGl0IGRvZXMgKCMyOTYpLgoKQSBmYWlsZWQgYGNoYXJnZWAgaXMgcm9sbGVkIGJhY2sgdG9nZXRoZXIgd2l0aCBhbnkgZXZl" +
        "bnQgaXQgd291bGQKZW1pdCwgc28gYSBrZWVwZXIgd2hvc2UgY2hhcmdlIGZhaWxzIGNhbGxzIHRoaXMgaW5zdGVhZC4gSXQgcHJvdmVzCnRoZSBmYWlsdXJlIG9uIGNoYWluIGJlZm9yZSByZWNvcmRpbmcgYW55dGhpbmc6IHRoZSBtYW5kYXRlIG11c3QgYmUKZHVl" +
        "IGV4YWN0bHkgYXMgYGNoYXJnZWAgcmVxdWlyZXMsIGFuZCB0aGUgdmF1bHQgbXVzdCBiZSB1bmFibGUgdG8KY292ZXIgdGhlIGNoYXJnZSByaWdodCBub3cgKGJhbGFuY2UsIHRoaXMgbWFuZGF0ZSdzIHJlc2VydmUgYW5kIHRoZQpzdWJzY3JpYmVyJ3Mgc3BlbmQg" +
        "bGltaXQgYWxsIGNvbnNpZGVyZWQpLiBBIGZsYWcgY2FuIHRoZXJlZm9yZQpuZXZlciBiZSByYWlzZWQgYWdhaW5zdCBhIG1hbmRhdGUgdGhhdCB3b3VsZCBoYXZlIHBhaWQuCgpUaGUgZmlyc3QgZmxhZyBpbiBhIHJ1biBvZiBmYWlsdXJlcyBzdG9yZXMgdGhlIHRp" +
        "bWVzdGFtcCBhbmQgZW1pdHMKW2BDaGFyZ2VGYWlsZWRgXSB3aXRoIHRoZSBtZXJjaGFudCBhcyBhIHRvcGljLCBzbyBvZmYtY2hhaW4gZHVubmluZwpjYW4gcmVhY3QgcHJvbXB0bHkuIEZ1cnRoZXIgZmxhZ3MgcmV0dXJuIGBmYWxzZWAgYW5kIGVtaXQgbm90aGlu" +
        "ZywKc28gcmV0cmllcyBjYW5ub3Qgc3BhbSB0aGUgbWVyY2hhbnQuIFRoZSBuZXh0IHN1Y2Nlc3NmdWwgYGNoYXJnZWAKZW5kcyB0aGUgcnVuOyB0aGUgZmFpbHVyZSBhZnRlciB0aGF0IG5vdGlmaWVzIGFnYWluLgoKUGVybWlzc2lvbmxlc3MsIGxpa2UgYGNoYXJn" +
        "ZWA6IGl0IG1vdmVzIG5vIG1vbmV5IGFuZCBvbmx5IHJlY29yZHMKYSBmYWN0IGFueW9uZSBjYW4gY2hlY2suCgojIEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIFtgQ2hhcmdlRmFpbGVkYF0gb24gdGhlIGZpcnN0IGZsYWcgb2YgAAAAEmZsYWdfZmFpbGVkX2No" +
        "YXJnZQAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAQAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAw5XaGV0aGVyIGBtYW5kYXRlX2lkYCBpcyBpbnNpZGUgdGhlIGdyYWNlIHdpbmRvdyBpdCB3YXMgb3BlbmVkIHdpdGgKKCMzMTIpLCBzbyBhIHdhbGxldCBjYW4gd2FybiB0aGUgc3Vic2NyaWJlciBiZWZvcmUgdGhlIG1hbmRhdGUKbGFwc2VzLgoKVGhl" +
        "IHdpbmRvdyBzdGFydHMgd2hlbiB0aGUgY2hhcmdlIGZhbGxzIGR1ZSAoYG5leHRfY2hhcmdlYCksIG5vdAp3aGVuIGEga2VlcGVyIGdldHMgYXJvdW5kIHRvIGZsYWdnaW5nIHRoZSBmYWlsdXJlLCBhbmQgbGFzdHMgZm9yIHRoZQptYW5kYXRlJ3MgZnJvemVuIGdy" +
        "YWNlIHdpbmRvdy4gQSBtYW5kYXRlIHdpdGggYSB6ZXJvIHdpbmRvdyBpcyBuZXZlcgppbiBncmFjZS4gSW5kZWZpbml0ZWx5IHBhdXNlZCwgY2FuY2VsbGVkIGFuZCBjb21wbGV0ZWQgbWFuZGF0ZXMgYXJlCm5vdCBpbiBncmFjZSBlaXRoZXI7IGEgc2NoZWR1bGVk" +
        "IHBhdXNlIHRoYXQgaGFzIHJ1biBpdHMgY291cnNlIGlzCnRyZWF0ZWQgYXMgYWN0aXZlLCBtYXRjaGluZyBgY2hhcmdlYC4KClRoZSB3aW5kb3cgaXMgaW5jbHVzaXZlIG9mIGl0cyBzdGFydCBhbmQgZXhjbHVzaXZlIG9mIGl0cyBlbmQ6IGF0CmV4YWN0bHkgYG5l" +
        "eHRfY2hhcmdlICsgZ3JhY2VfcGVyaW9kX3NlY3NgIHRoZSBncmFjZSBwZXJpb2QgaGFzCmVsYXBzZWQuIFRoaXMgaXMgYSBwdXJlIHJlYWQ6IG5vIHN0b3JhZ2Ugd3JpdGVzIGFuZCBubyBldmVudHMuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVO" +
        "b3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LgAAAAAAEmlzX2luX2dyYWNlX3BlcmlvZAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAQAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAEJOdW1iZXIgb2YgbWFuZGF0ZXMgZXZlciBvcGVuZWQgYWdhaW5zdCBwbGFuIGBwbGFuX2lkYCAoZnJvbSAjMTM0KS4AAAAAABJwbGFuX21hbmRhdGVfY291bnQAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAE",
        "AAAAAAAAAKdXaGVuIHRoZSBtYW5kYXRlJ3MgY3VycmVudCBydW4gb2YgZmFpbGVkIGNoYXJnZXMgd2FzIGZpcnN0IGZsYWdnZWQKYnkgYGZsYWdfZmFpbGVkX2NoYXJnZWAsIG9yIGBOb25lYCBpZiBpdHMgbGFzdCBjaGFyZ2UgYXR0ZW1wdCBoYXMKbm90IGJlZW4g" +
        "ZmxhZ2dlZCBhcyBmYWlsZWQgKCMyOTYpLgAAAAATZmlyc3RfZmFpbGVkX2NoYXJnZQAAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+gAAAAG",
        "AAAAAAAAAx9QYXVzZSBvciByZXN1bWUgdGhlIHdob2xlIHByb3RvY29sIGR1cmluZyBhbiBpbmNpZGVudCAoIzI4NSkuCkFkbWluIG9ubHkuCgpXaGlsZSBwYXVzZWQsIGBzdWJzY3JpYmVgLCBgc3Vic2NyaWJlX3dpdGhfaWRgLCBgc3Vic2NyaWJlX2F0YCwKYHN1" +
        "YnNjcmliZV93aXRoX2RlcG9zaXRgLCBgY2hhcmdlYCBhbmQgYHVwZ3JhZGVgIGZhaWwgd2l0aApbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdIGJlZm9yZSB0b3VjaGluZyBhbnkgc3RhdGUuIEV2ZXJ5dGhpbmcgdGhhdApsZXRzIGEgc3Vic2NyaWJlciBvciBtZXJj" +
        "aGFudCBnZXQgb3V0IGtlZXBzIHdvcmtpbmc6IGV2ZXJ5IHZpZXcsCmBjYW5jZWxgLCBgY2FuY2VsX3BhZ2VgLCBgZW5kX21hbmRhdGVgLCBgZGVsZXRlX21hbmRhdGVgLApwZXItbWFuZGF0ZSBwYXVzaW5nLCBgcmVmdW5kYCwgYW5kIHRoZSB2YXVsdCdzIHdpdGhk" +
        "cmF3YWxzICh0aGUgdmF1bHQKaXMgYSBzZXBhcmF0ZSBjb250cmFjdCBhbmQgbmV2ZXIgcmVhZHMgdGhpcyBzd2l0Y2gpLiBBIG1hbmRhdGUgdGhhdApmYWxscyBkdWUgZHVyaW5nIHRoZSBwYXVzZSBpcyBub3QgbG9zdDogaXRzIGBuZXh0X2NoYXJnZWAgaXMKdW5j" +
        "aGFuZ2VkLCBzbyBpdCBpcyBjaGFyZ2VhYmxlIGFzIHNvb24gYXMgdGhlIHByb3RvY29sIHJlc3VtZXMuCgpTZXR0aW5nIHRoZSBzd2l0Y2ggdG8gaXRzIGN1cnJlbnQgdmFsdWUgaXMgYSBuby1vcCBhbmQgZW1pdHMgbm8KZXZlbnQ7IG90aGVyd2lzZSBbYFByb3Rv" +
        "Y29sUGF1c2VDaGFuZ2VkYF0gaXMgcHVibGlzaGVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAABNzZXRfcHJvdG9jb2xfcGF1c2VkAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIBJZHMgb2YgdGhlIG1hbmRhdGVzIGBzdWJzY3JpYmVyYCBvcGVuZWQsIG9sZGVzdCBmaXJzdCwgc3RhcnRpbmcgYXQKcG9zaXRpb24gYHN0YXJ0YC4gUmV0dXJucyBhdCBtb3N0IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgaWRzLgAAABNzdWJzY3JpYmVy" +
        "X21hbmRhdGVzAAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAALJBY2NlcHQgYSBwZW5kaW5nIG1hbmRhdGUgb3duZXJzaGlwIHRyYW5zZmVyLiBGdXR1cmUgY2hhcmdlcyBhcmUgZGViaXRlZApmcm9tIHRoZSBuZXcgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2U7IHRoZSBtZXJjaGFudCBpbmRleCBhbmQgYWxsCmZy" +
        "b3plbiBtYW5kYXRlIHRlcm1zIHJlbWFpbiB1bmNoYW5nZWQuAAAAAAAUYWNjZXB0X21hbmRhdGVfb3duZXIAAAACAAAAAAAAAA5uZXdfc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAn1DYW5jZWwgdGhlIG1hbmRhdGVzIG9mIGEgcGxhbiB0aGUgcmVnaXN0cnkgaXMgZGVsZXRpbmcgKCM0MjgpLgoKQ2FsbGVkIGJ5IHRoZSBwbGFuIHJlZ2lzdHJ5J3MgYGRlbGV0ZV9wbGFuYC4gU2NhbnMgdXAgdG8KW2BNQVhfUExBTl9DQU5DRUxfUEFH" +
        "RWBdIG1hbmRhdGVzIGFuZCByZXR1cm5zIGhvdyBtYW55IGFyZSBzdGlsbCB0bwpiZSBzY2FubmVkOyBgY2FuY2VsX2RlbGV0ZWRfcGxhbl9wYWdlYCBkb2VzIHRoZSByZXN0LiBNaW5pbXVtCmNvbW1pdG1lbnRzIGRvIG5vdCBhcHBseTogdGhleSBiaW5kIHRoZSBz" +
        "dWJzY3JpYmVyLCBub3QgdGhlCm1lcmNoYW50LiBXb3JrcyB3aGlsZSB0aGUgcHJvdG9jb2wgaXMgcGF1c2VkLCBsaWtlIGBjYW5jZWxgLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcGxhbiByZWdpc3RyeSBjb250cmFjdC4KCiMgRXZl" +
        "bnRzCkVtaXRzIFtgTWFuZGF0ZUNhbmNlbGxlZGBdIHBlciBjYW5jZWxsZWQgbWFuZGF0ZSwgYW5kCltgQ29tbWl0dGVkUmV2ZW51ZUNoYW5nZWRgXSBwZXIgdG9rZW4gd2hvc2UgcmV2ZW51ZSBkcm9wcyB0byAwLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpO" +
        "b3RJbml0aWFsaXplZGBdIGlmIG5vIHJlZ2lzdHJ5IGlzIGNvbmZpZ3VyZWQuAAAAAAAAFGNhbmNlbF9wbGFuX21hbmRhdGVzAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABnRva2VucwAAAAAD6gAAABMAAAAAAAAABnBl" +
        "cmlvZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAjxUb3RhbCBjb21taXR0ZWQgc3BlbmQgb2YgYHN1YnNjcmliZXJgIGluIGB0b2tlbmAgcGVyIGBwZXJpb2Rfc2Vjc2AsCm5vcm1hbGlzaW5nIG1hbmRhdGVzIHdpdGggZGlmZmVyZW50IGJpbGxpbmcgcGVyaW9kcyB0byB0aGUgcGVyaW9kIHRoZQpjYWxs" +
        "ZXIgYXNrcyBhYm91dC4gTW9udGhseSBhbmQgd2Vla2x5IG1hbmRhdGVzIHRoZXJlZm9yZSBhZGQgdXAgdG8gb25lCmZpZ3VyZSB0aGUgc3Vic2NyaWJlciBjYW4gZnVuZCB0aGVpciB2YXVsdCBhZ2FpbnN0LgoKT25seSBtYW5kYXRlcyB0aGF0IGBjaGFyZ2VgIHdv" +
        "dWxkIHRyZWF0IGFzIGFjdGl2ZSBhcmUgY291bnRlZDoKY2FuY2VsbGVkLCBjb21wbGV0ZWQsIGluZGVmaW5pdGVseSBwYXVzZWQgYW5kIG5vdC15ZXQtZHVlLXNjaGVkdWxlZAptYW5kYXRlcyBjb250cmlidXRlIG5vdGhpbmcuIEF0IG1vc3QgYE1BWF9QQUdFYCBt" +
        "YW5kYXRlcyAodGhlIGZpcnN0CnBhZ2Ugb2YgdGhlIHN1YnNjcmliZXIncyBpbmRleCkgYXJlIHJlYWQsIHNvIHRoZSBjYWxsIHN0YXlzIHdlbGwKaW5zaWRlIHRoZSBsZWRnZXIncyAxMDAtZW50cnkgZm9vdHByaW50IGxpbWl0LgAAABRjb21taXR0ZWRfcGVyX3Bl" +
        "cmlvZAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALcGVyaW9kX3NlY3MAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAXNbYGVzdGltYXRlZF9lbmRgXShTZWxmOjplc3RpbWF0ZWRfZW5kKSBleHByZXNzZWQgYXMgYSB0aW1lc3RhbXAsCmFuIGV4cGVjdGVkIGxlZGdlciBzZXF1ZW5jZSBhbmQgYSBwZXJpb2QgY291bnQgKCMyODcpLCBzbyBVSXMgbmVlZApubyBleHRyYSBt" +
        "YXRoLiBSZXR1cm5zIGBOb25lYCBmb3IgYW4gb3Blbi1lbmRlZCBtYW5kYXRlLgoKVGhlIGxlZGdlciBmaWd1cmUgYXNzdW1lcyBbYFNFQ09ORFNfUEVSX0xFREdFUmBdLXNlY29uZCBsZWRnZXJzIGFuZApzYXR1cmF0ZXMgYXQgYHUzMjo6TUFYYDsgaXQgaXMgYSBo" +
        "aW50LCBub3QgYSBndWFyYW50ZWUuCgojIEVycm9ycwpTYW1lIGFzIFtgZXN0aW1hdGVkX2VuZGBdKFNlbGY6OmVzdGltYXRlZF9lbmQpLgAAAAAUZXN0aW1hdGVkX2VuZF9kZXRhaWwAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAPoAAAH0AAA" +
        "AAxFc3RpbWF0ZWRFbmQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAMpHcmFjZSB3aW5kb3cgaW4gc2Vjb25kcyBmcm96ZW4gaW50byBgbWFuZGF0ZV9pZGAgd2hlbiBpdCB3YXMgb3BlbmVkCigjMzEyKS4gYDBgIG1lYW5zIHRoZSBwbGFuIGhhZCBubyBncmFjZSB3aW5kb3cgYXQgc2lnbi11cC4KCiMgRXJyb3JzClJldHVy" +
        "bnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QuAAAAAAAUbWFuZGF0ZV9ncmFjZV9wZXJpb2QAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAwhTZXQgb3IgcmV2b2tlIGEgb25lLXRpbWUgYXV0aG9yaXphdGlvbiBmb3IgYW4gYWRkaXRpb25hbCBjaGFyZ2UuCgpUaGUgY2FwIGlzIGNvbnN1bWVkIGJ5IG9uZSBzdWNjZXNzZnVsIGBjaGFyZ2VfZXh0cmFgOyBhIGZhaWxlZApzZXR0bGVtZW50IGxl" +
        "YXZlcyBpdCBhdmFpbGFibGUuIFNldHRpbmcgdGhlIGNhcCB0byAwIHJldm9rZXMgaXQuClRoZSBleHRyYSBjaGFyZ2UgY291bnRzIHRvd2FyZCBgbWF4X2NoYXJnZXNgIGFuZCBgbWF4X3RvdGFsYCwgYnV0CmRvZXMgbm90IGFkdmFuY2UgdGhlIHJlY3VycmluZyBg" +
        "bmV4dF9jaGFyZ2VgLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgRXh0cmFDaGFyZ2VDYXBDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtg" +
        "RXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgaXRzIHN1YnNjcmliZXIsCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiBp" +
        "dCBpcyBjYW5jZWxsZWQgb3IgY29tcGxldGVkLApbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGNhcGAgaXMgbmVnYXRpdmUsIG9yCltgRXJyb3I6OkV4dHJhQ2hhcmdlQWxyZWFkeVVzZWRgXSBpZiBhIG5ldyBub24temVybyBjYXAgaXMgc2V0IGFmdGVyCnRo" +
        "ZSBhdXRob3JpemF0aW9uIGhhcyBiZWVuIGNvbnN1bWVkLgAAABRzZXRfZXh0cmFfY2hhcmdlX2NhcAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAAA2NhcAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJv" +
        "cgAAAA==",
        "AAAAAAAAAEhXaGV0aGVyIGBtYW5kYXRlX2lkYCBoYXMgYmVlbiBkZWxldGVkIGFuZCBwZXJtYW5lbnRseSB0b21ic3RvbmVkCigjMzY4KS4AAAAVaXNfbWFuZGF0ZV90b21ic3RvbmVkAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAB",
        "AAAAAAAAAH9OdW1iZXIgb2YgY3VycmVudGx5LW9wZW4gbWFuZGF0ZXMgYWdhaW5zdCBgcGxhbl9pZGA7IHRoZSBjb3VudCB0aGUKcGxhbidzIGBtYXhfc3Vic2NyaWJlcnNgIGNhcCBpcyBjaGVja2VkIGFnYWluc3QgKGZyb20gIzE1OCkuAAAAABVwbGFuX3N1YnNj" +
        "cmliZXJfY291bnQAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAABA==",
        "AAAAAAAAAPRQcm9wb3NlIG1vdmluZyBhIG1hbmRhdGUgdG8gYG5ld19zdWJzY3JpYmVyYC4gVGhlIGN1cnJlbnQgc3Vic2NyaWJlcgpzdXBwbGllcyB0aGUgcG9zaXRpb24gZnJvbSBgc3Vic2NyaWJlcl9tYW5kYXRlc2A7IHRoaXMgbGV0cyB0cmFuc2ZlcnMKdXBk" +
        "YXRlIG9sZCBpbmRleGVzIGluIGNvbnN0YW50IHRpbWUsIGluY2x1ZGluZyBtYW5kYXRlcyBjcmVhdGVkIGJlZm9yZQpyZXZlcnNlLXBvc2l0aW9uIG1ldGFkYXRhIGV4aXN0ZWQuAAAAFXByb3Bvc2VfbWFuZGF0ZV9vd25lcgAAAAAAAAQAAAAAAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAADm5ld19zdWJzY3JpYmVyAAAAAAATAAAAAAAAABNzdWJzY3JpYmVyX3Bvc2l0aW9uAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAD5Ib3cgbWFueSBtYW5kYXRlcyBoYXZlIGJlZW4gb3BlbmVkIGFnYWluc3QgYG1lcmNoYW50YCdzIHBsYW5zLgAAAAAAFm1lcmNoYW50X21hbmRhdGVfY291bnQAAAAAAAEAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAE",
        "AAAAAAAABABBbm5vdW5jZSBhIG1hbmRhdGUncyBuZXh0IGNoYXJnZSBiZWZvcmUgaXQgZmFsbHMgZHVlICgjNDM3KS4KCkEgY29udHJhY3QgY2Fubm90IHdha2UgaXRzZWxmIHVwLCBzbyBhIGtlZXBlciBvciBpbmRleGVyIGNhbGxzIHRoaXMKb25jZSB0aGUgcGxh" +
        "bidzIHByZS1jaGFyZ2Ugbm90aWNlIHdpbmRvdyBoYXMgb3BlbmVkLCB0aGF0IGlzIGF0IG9yCmFmdGVyIGBuZXh0X2NoYXJnZSAtIHByZV9jaGFyZ2Vfbm90aWNlX2xlZGdlcnMgKiBTRUNPTkRTX1BFUl9MRURHRVJgCmFuZCBiZWZvcmUgYG5leHRfY2hhcmdlYC4g" +
        "SXQgZW1pdHMgW2BDaGFyZ2VVcGNvbWluZ2BdIGZvciB0aGUKYmFja2VuZCB0byBub3RpZnkgdGhlIHN1YnNjcmliZXIgYW5kIHJldHVybnMgdGhlIGR1ZSB0aW1lc3RhbXAuCkVhY2ggYmlsbGluZyBjeWNsZSBpcyBhbm5vdW5jZWQgb25jZTogYWZ0ZXIgYSBub3Rp" +
        "Y2UsIGZ1cnRoZXIgY2FsbHMKZmFpbCB1bnRpbCBgY2hhcmdlYCBtb3ZlcyBgbmV4dF9jaGFyZ2VgIG9uLgoKUGVybWlzc2lvbmxlc3MsIGxpa2UgYGNoYXJnZWA6IGl0IG1vdmVzIG5vIG1vbmV5IGFuZCBvbmx5IHJlcG9ydHMKd2hhdCBhbnlvbmUgY2FuIHJlYWQu" +
        "IEEgbWFuZGF0ZSB0aGF0IHdvdWxkIG5vdCBiZSBjaGFyZ2VkIGF0IGl0cwpkdWUgdGltZSAoY2FuY2VsbGVkLCBjb21wbGV0ZWQsIHBhdXNlZCBwYXN0IGl0LCBhdCBhIGNhcCwgb3Igb24gYQpwbGFuIHdob3NlIGNoYXJnZXMgYXJlIHBhdXNlZCkgaXMgbm90IGFu" +
        "bm91bmNlZC4KCiMgQXV0aApOb25lLgoKIyBFdmVudHMKRW1pdHMgW2BDaGFyZ2VVcGNvbWluZ2BdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6TWFuZGF0" +
        "ZU5vdEFjdGl2ZWBdIGlmIGl0IHdpbGwgbm90IGJlIGFjdGl2ZSB3aGVuIHRoZQpjaGFyZ2UgZmFsbHMgZHVlLCBbYEVycm9yOjpNYXhDaGFyZ2VzUmVhY2hlZGBdIGlmIGl0IHJlYWNoZWQgYSBjYXAsCltgRXJyb3I6OkNoYXJnZUFsAAAAFm5vdGlmeV91cGNvbWlu" +
        "Z19jaGFyZ2UAAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAPVDb21taXR0ZWQgcmV2ZW51ZSBwZXIgcGVyaW9kIGZvciBgcGxhbl9pZGAgYW5kIGB0b2tlbmAsIG5vcm1hbGl6ZWQgdG8KdGhlIHBsYW4ncyBiaWxsaW5nIHBlcmlvZC4gVGhpcyBpcyB0aGUgc3VtIG9mIGFjdGl2ZSBtYW5kYXRlcycKcGVyLXBlcmlv" +
        "ZCBhbW91bnRzIHNldHRsZWQgaW4gYHRva2VuYC4gUmV0dXJucyAwIGlmIG5vIGFjdGl2ZQptYW5kYXRlcyB1c2UgdGhlIHRva2VuIG9yIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LgAAAAAAABZwbGFuX2NvbW1pdHRlZF9yZXZlbnVlAAAAAAACAAAAAAAAAAdwbGFu" +
        "X2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAL",
        "AAAAAAAAAU5TZXQgaG93IG1hbnkgbWFuZGF0ZXMgb25lIGBjaGFyZ2VfYmF0Y2hgIG1heSB0YWtlICgjNDI0KS4KCiMgUm9sZQoqKm9wZXJhdG9yKiogKCM0MjQpLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgb3BlcmF0b3JgLgoKIyBFdmVu" +
        "dHMKRW1pdHMgW2BDaGFyZ2VCYXRjaExpbWl0Q2hhbmdlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RPcGVyYXRvcmBdIGlmIGBvcGVyYXRvcmAgZG9lcyBub3QgaG9sZCB0aGUgcm9sZSwKb3IgW2BFcnJvcjo6SW52YWxpZEJhdGNoU2l6ZWBdIGlm" +
        "IGBsaW1pdGAgaXMgMCBvciBhYm92ZQpgTUFYX0NIQVJHRV9CQVRDSGAuAAAAAAAWc2V0X2NoYXJnZV9iYXRjaF9saW1pdAAAAAAAAgAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA5VGdW5kIHRoZSB2YXVsdCBhbmQgb3BlbiBhIG1hbmRhdGUgaW4gb25lIHRyYW5zYWN0aW9uLCBzbyBhIG5ldwpzdWJzY3JpYmVyIHNpZ25zIG9uY2UgaW5zdGVhZCBvZiBzaWduaW5nIGEgZGVwb3NpdCBhbmQgdGhlbiBhCnN1YnNjcmliZSDigJQgdGhl" +
        "IGdhcCBiZXR3ZWVuIHRoZSB0d28gaXMgd2hlcmUgc2lnbi11cHMgd2VyZSBsb3N0LgoKVGhlIHN1YnNjcmliZXIncyBvbmUgYHJlcXVpcmVfYXV0aGAgYXQgdGhlIHRvcCBpcyB0aGUgb25seSBzaWduYXR1cmUKbmVlZGVkOiB0aGUgbmVzdGVkIGB2YXVsdC5kZXBv" +
        "c2l0YCAoYW5kIHRoZSB0b2tlbiB0cmFuc2ZlciBpdCBtYWtlcykKcnVuIGFzIHN1Yi1pbnZvY2F0aW9ucyBvZiB0aGlzIHNhbWUgYXV0aG9yaXphdGlvbiwgYW5kIHRoZSBtYW5kYXRlCmlzIHRoZW4gY3JlYXRlZCB0aHJvdWdoIHRoZSBub3JtYWwgYHN1YnNjcmli" +
        "ZV9hdGAgcGF0aCAoc3RhcnQgPQpub3cpLCBzbyBpdCBjYXJyaWVzIHRoZSBmdWxsLCBjdXJyZW50IG1hbmRhdGUgdGVybXMuCgpBdG9taWMgYnkgY29uc3RydWN0aW9uOiBpZiB0aGUgZGVwb3NpdCBmYWlscyB0aGUgd2hvbGUgaW52b2NhdGlvbgphYm9ydHMgYW5k" +
        "IG5vIG1hbmRhdGUgaXMgY3JlYXRlZDsgaWYgbWFuZGF0ZSBjcmVhdGlvbiB0aGVuIGZhaWxzLAp0aGUgZGVwb3NpdCBpcyByb2xsZWQgYmFjayB3aXRoIGl0LgoKKE1lcmdlZCBmcm9tICMxMzQsIGV4dGVuZGVkIHdpdGggYG1heF90b3RhbGAgZm9yIHBhcml0eSB3" +
        "aXRoIHRoZQpjdXJyZW50IGBzdWJzY3JpYmVgLCB3aGljaCAjMTM0IHByZWRhdGVkLikKCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFcnJvcnMKQXMgYHN1YnNjcmliZWAsIHBsdXMgYW55IGVycm9yIHRoZSB2YXVs" +
        "dCdzIGBkZXBvc2l0YCBjYW4gcmV0dXJuLgAAAAAAABZzdWJzY3JpYmVfd2l0aF9kZXBvc2l0AAAAAAAHAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALbWF4X2NoYXJnZXMAAAAABAAA" +
        "AAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAAAAAAAHZGVwb3NpdAAAAAALAAAAAAAAAAhyZWZlcnJlcgAAA+gAAAATAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAF9XaGV0aGVyIGBwYXVzZV9wcm90b2NvbGAgaXMgaW4gZm9yY2UgKCM0MjUpLiBgcHJvdG9jb2xfcGF1c2VkYApyZXBvcnRzIHRoZSBzZXBhcmF0ZSBmdWxsIHBhdXNlLgAAAAAXbWFuZGF0ZV9jcmVhdGlvbl9wYXVzZWQAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAbNDYW5jZWwgdGhlIG5leHQgcGFnZSBvZiBtYW5kYXRlcyBvbiBhbiBhbHJlYWR5IGRlbGV0ZWQgcGxhbiAoIzQyOCkKYW5kIHJldHVybiBob3cgbWFueSBhcmUgc3RpbGwgdG8gYmUgc2Nhbm5lZC4gQ2FsbCBpdCB1bnRpbCBpdApyZXR1cm5zIDAgd2hl" +
        "biBgZGVsZXRlX3BsYW5gIGNvdWxkIG5vdCBjb3ZlciB0aGVtIGFsbC4KClBlcm1pc3Npb25sZXNzOiBpdCBvbmx5IGZpbmlzaGVzIHdoYXQgdGhlIG1lcmNoYW50IGF1dGhvcml6ZWQgYnkKZGVsZXRpbmcgdGhlIHBsYW4sIGFuZCBtb3ZlcyBubyBtb25leS4KCiMg" +
        "QXV0aApOb25lLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlQ2FuY2VsbGVkYF0gcGVyIGNhbmNlbGxlZCBtYW5kYXRlLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90RGVsZXRlZGBdIGlmIHRoZSBwbGFuIHdhcyBub3QgZGVsZXRlZC4AAAAAGGNh" +
        "bmNlbF9kZWxldGVkX3BsYW5fcGFnZQAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADhIb3cgbWFueSBtYW5kYXRlcyBgc3Vic2NyaWJlcmAgaGFzIG9wZW5lZCwgaW4gYW55IHN0YXRlLgAAABhzdWJzY3JpYmVyX21hbmRhdGVfY291bnQAAAABAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAAAQ=",
        "AAAAAAAAAL1Db21taXR0ZWQgYW1vdW50IHBlciBwZXJpb2QgZm9yIGBwbGFuX2lkYCBpbiBgdG9rZW5gLCBub3JtYWxpemVkIHRvCnRoYXQgcGxhbidzIGJpbGxpbmcgcGVyaW9kLiBBbGlhcyBvZiBgcGxhbl9jb21taXR0ZWRfcmV2ZW51ZWA7CnJldHVybnMgMCB3" +
        "aGVuIHRoZXJlIGFyZSBubyBhY3RpdmUgbWFuZGF0ZXMgaW4gdGhhdCB0b2tlbi4AAAAAAAAZcGxhbl9jb21taXR0ZWRfcGVyX3BlcmlvZAAAAAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAK9XaGV0aGVyIFtgU3Vic2NyaXB0aW9uOjpub3RpZnlfdXBjb21pbmdfY2hhcmdlYF0gd291bGQgZW1pdCBhCm5vdGljZSBmb3IgYG1hbmRhdGVfaWRgIHJpZ2h0IG5vdyAoIzQzNykuIFJlYWRzIG9ubHksIHNvIGEga2VlcGVyCmNhbiBzY2FuIG1hbmRh" +
        "dGVzIHdpdGhvdXQgc2ltdWxhdGluZyBlYWNoIGNhbGwuAAAAABpjYW5fbm90aWZ5X3VwY29taW5nX2NoYXJnZQAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAB",
        "AAAAAAAAANNNaW5pbXVtIGNvbW1pdHRlZCBiaWxsaW5nIHBlcmlvZHMgZnJvemVuIGludG8gYG1hbmRhdGVfaWRgIHdoZW4gaXQKd2FzIG9wZW5lZC4gRXhpc3RpbmcgbWFuZGF0ZXMgZnJvbSBiZWZvcmUgdGhpcyBzZXR0aW5nIGRlZmF1bHQgdG8gMC4KCiMgRXJy" +
        "b3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QuAAAAABptYW5kYXRlX21pbmltdW1fY29tbWl0bWVudAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAF" +
        "RXJyb3IAAAA=",
        "AAAAAAAAA9ZFeHRlbmQgdGhlIHN0b3JhZ2UgVFRMIG9mIGEgcGFnZSBvZiBgbWVyY2hhbnRgJ3Mgb3BlbiBtYW5kYXRlcyBpbgpvbmUgY2FsbCAoIzI4NCksIGluc3RlYWQgb2Ygb25lIHRyYW5zYWN0aW9uIHBlciBtYW5kYXRlLgoKV2Fsa3MgcG9zaXRpb25zIGBz" +
        "dGFydCAuLiBzdGFydCArIG1pbihsaW1pdCwgTUFYX1BBR0UpYCBvZiB0aGUKbWVyY2hhbnQgaW5kZXggYW5kLCBmb3IgZXZlcnkgbWFuZGF0ZSB0aGF0IGlzIHN0aWxsIGBBY3RpdmVgIG9yCmBQYXVzZWRgLCBidW1wcyB0aGUgbWFuZGF0ZSBlbnRyeSBhbmQgaXRz" +
        "IGluZGV4IHNsb3QgdG8gdGhlCnN0YW5kYXJkIHBlcnNpc3RlbnQgVFRMLiBUaGUgaW5kZXggY291bnQgaXMgYnVtcGVkIHRvbywgc28gdGhlCmluZGV4IHN0YXlzIHJlYWRhYmxlLiBDYW5jZWxsZWQgYW5kIGNvbXBsZXRlZCBtYW5kYXRlcyBhcmUgc2tpcHBlZDoK" +
        "dGhleSBjYW4gbm8gbG9uZ2VyIGJlIGNoYXJnZWQsIHNvIGtlZXBpbmcgdGhlbSBhbGl2ZSBvbmx5IGNvc3RzIHJlbnQuCgpQZXJtaXNzaW9ubGVzczogZXh0ZW5kaW5nIGEgVFRMIGNoYW5nZXMgbm8gY29udHJhY3Qgc3RhdGUgdGhhdCBhbnkKcmVhZCBjYW4gb2Jz" +
        "ZXJ2ZSwgYW5kIFNvcm9iYW4gbGV0cyBhbnlvbmUgZXh0ZW5kIGFueSBlbnRyeSBhbnl3YXkuCldvcmtzIHdoaWxlIHRoZSBwcm90b2NvbCBpcyBwYXVzZWQsIHNvIGEgbG9uZyBpbmNpZGVudCBjYW5ub3QgbGV0Cm1hbmRhdGVzIGV4cGlyZS4gUmV0dXJucyB0aGUg" +
        "bnVtYmVyIG9mIG1hbmRhdGVzIGV4dGVuZGVkLgoKQ29zdDogb25lIGNhbGwgcmVhZHMgYXQgbW9zdCAxIGNvdW50ICsgNTAgc2xvdHMgKyA1MCBtYW5kYXRlcwooMTAxIGVudHJpZXMsIHRoZSB0cmFuc2FjdGlvbiBmb290cHJpbnQgbGltaXQpIGFuZCB3cml0ZXMg" +
        "bm9uZSwgc28gYQprZWVwZXIgY292ZXJpbmcgTiBvcGVuIG1hbmRhdGVzIG5lZWRzIGBjZWlsKE4gLyA1MClgIHRyYW5zYWN0aW9ucwppbnN0ZWFkIG9mIE4uAAAAAAAcZXh0ZW5kX21lcmNoYW50X21hbmRhdGVzX3R0bAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAA" +
        "AAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAABA==",
        "AAAAAAAAAP1TdW1tYXJpZXMgb2YgdGhlIG1hbmRhdGVzIGBzdWJzY3JpYmVyYCBvcGVuZWQsIG9sZGVzdCBmaXJzdCwgc3RhcnRpbmcgYXQKcG9zaXRpb24gYHN0YXJ0YC4gUmV0dXJucyBhdCBtb3N0IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgc3VtbWFyaWVzLgpF" +
        "YWNoIHN1bW1hcnkgY29udGFpbnMgdGhlIGtleSBmaWVsZHMgYSB3YWxsZXQgbmVlZHMgdG8gZGlzcGxheSBhCnN1YnNjcmlwdGlvbiB3aXRob3V0IGZldGNoaW5nIHRoZSBmdWxsIG1hbmRhdGUuAAAAAAAAHHN1YnNjcmliZXJfbWFuZGF0ZV9zdW1tYXJpZXMAAAAD" +
        "AAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAA5NYW5kYXRlU3VtbWFyeQAA",
        "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mg" +
        "b25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAAAAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRl" +
        "cGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFu" +
        "dGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ"
      ]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; plan_registry: string | Address; vault: string | Address; fee_bps: number; fee_to: string | Address; min_fee_delay: number }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, Error>>,
    vault : this.txFromJson<Result<string, Error>>,
    cancel : this.txFromJson<Result<null, Error>>,
    charge : this.txFromJson<Result<ChargeResult, Error>>,
    health : this.txFromJson<Result<ContractHealth, Error>>,
    is_due : this.txFromJson<Result<boolean, Error>>,
    refund : this.txFromJson<Result<null, Error>>,
    fee_bps : this.txFromJson<Result<number, Error>>,
    upgrade : this.txFromJson<Result<null, Error>>,
    version : this.txFromJson<string>,
    operator : this.txFromJson<string | null>,
    set_seats : this.txFromJson<Result<null, Error>>,
    subscribe : this.txFromJson<Result<bigint, Error>>,
    set_paused : this.txFromJson<Result<null, Error>>,
    cancel_page : this.txFromJson<Result<number, Error>>,
    end_mandate : this.txFromJson<Result<null, Error>>,
    get_mandate : this.txFromJson<Result<Mandate, Error>>,
    pause_until : this.txFromJson<Result<null, Error>>,
    pending_fee : this.txFromJson<PendingFee | null>,
    set_fee_bps : this.txFromJson<Result<null, Error>>,
    accept_admin : this.txFromJson<Result<null, Error>>,
    activate_fee : this.txFromJson<Result<number, Error>>,
    charge_batch : this.txFromJson<Result<Array<BatchChargeResult>, Error>>,
    charge_extra : this.txFromJson<Result<ChargeResult, Error>>,
    due_mandates : this.txFromJson<Array<bigint>>,
    quote_charge : this.txFromJson<Result<ChargeQuote, Error>>,
    report_usage : this.txFromJson<Result<null, Error>>,
    set_operator : this.txFromJson<Result<null, Error>>,
    subscribe_at : this.txFromJson<Result<bigint, Error>>,
    upgrade_wasm : this.txFromJson<Result<null, Error>>,
    estimated_end : this.txFromJson<Result<bigint | null, Error>>,
    mandate_terms : this.txFromJson<Result<MandateTerms, Error>>,
    mark_past_due : this.txFromJson<Result<null, Error>>,
    min_fee_delay : this.txFromJson<number>,
    pending_usage : this.txFromJson<bigint>,
    plan_mandates : this.txFromJson<Array<bigint>>,
    plan_registry : this.txFromJson<Result<string, Error>>,
    propose_admin : this.txFromJson<Result<null, Error>>,
    quote_upgrade : this.txFromJson<Result<ProrationQuote, Error>>,
    delete_mandate : this.txFromJson<Result<null, Error>>,
    pause_protocol : this.txFromJson<Result<null, Error>>,
    attach_discount : this.txFromJson<Result<null, Error>>,
    expire_past_due : this.txFromJson<Result<null, Error>>,
    next_mandate_id : this.txFromJson<Result<bigint, Error>>,
    protocol_paused : this.txFromJson<boolean>,
    remove_operator : this.txFromJson<Result<null, Error>>,
    set_max_charges : this.txFromJson<Result<null, Error>>,
    simulate_charge : this.txFromJson<Result<ChargeSimulation, Error>>,
    upgrade_history : this.txFromJson<Array<UpgradeRecord>>,
    unpause_protocol : this.txFromJson<Result<null, Error>>,
    mandate_setup_fee : this.txFromJson<Result<bigint, Error>>,
    merchant_mandates : this.txFromJson<Array<bigint>>,
    subscribe_with_id : this.txFromJson<Result<bigint, Error>>,
    cancel_with_reason : this.txFromJson<Result<null, Error>>,
    charge_batch_limit : this.txFromJson<number>,
    flag_failed_charge : this.txFromJson<Result<boolean, Error>>,
    is_in_grace_period : this.txFromJson<Result<boolean, Error>>,
    plan_mandate_count : this.txFromJson<number>,
    first_failed_charge : this.txFromJson<bigint | null>,
    set_protocol_paused : this.txFromJson<Result<null, Error>>,
    subscriber_mandates : this.txFromJson<Array<bigint>>,
    accept_mandate_owner : this.txFromJson<Result<null, Error>>,
    cancel_plan_mandates : this.txFromJson<Result<number, Error>>,
    committed_per_period : this.txFromJson<Result<bigint, Error>>,
    estimated_end_detail : this.txFromJson<Result<EstimatedEnd | null, Error>>,
    mandate_grace_period : this.txFromJson<Result<bigint, Error>>,
    mandate_trial_period : this.txFromJson<Result<bigint, Error>>,
    set_extra_charge_cap : this.txFromJson<Result<null, Error>>,
    is_mandate_tombstoned : this.txFromJson<boolean>,
    plan_subscriber_count : this.txFromJson<number>,
    propose_mandate_owner : this.txFromJson<Result<null, Error>>,
    merchant_mandate_count : this.txFromJson<number>,
    notify_upcoming_charge : this.txFromJson<Result<bigint, Error>>,
    plan_committed_revenue : this.txFromJson<bigint>,
    set_charge_batch_limit : this.txFromJson<Result<null, Error>>,
    subscribe_with_deposit : this.txFromJson<Result<bigint, Error>>,
    mandate_creation_paused : this.txFromJson<boolean>,
    cancel_deleted_plan_page : this.txFromJson<Result<number, Error>>,
    subscriber_mandate_count : this.txFromJson<number>,
    plan_committed_per_period : this.txFromJson<bigint>,
    can_notify_upcoming_charge : this.txFromJson<boolean>,
    mandate_minimum_commitment : this.txFromJson<Result<number, Error>>,
    extend_merchant_mandates_ttl : this.txFromJson<number>,
    subscriber_mandate_summaries : this.txFromJson<Array<MandateSummary>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "Charged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Charged", topicValues);
  }
  /**
   * Build a topics filter row for the "Refunded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  refundedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Refunded", topicValues);
  }
  /**
   * Build a topics filter row for the "Upgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  upgradedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Upgraded", topicValues);
  }
  /**
   * Build a topics filter row for the "Cancelled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  cancelledEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Cancelled", topicValues);
  }
  /**
   * Build a topics filter row for the "FeePending" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  feePendingEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("FeePending", topicValues);
  }
  /**
   * Build a topics filter row for the "Subscribed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  subscribedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Subscribed", topicValues);
  }
  /**
   * Build a topics filter row for the "ChargeFailed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargeFailedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ChargeFailed", topicValues);
  }
  /**
   * Build a topics filter row for the "ExtraCharged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  extraChargedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ExtraCharged", topicValues);
  }
  /**
   * Build a topics filter row for the "FeeActivated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  feeActivatedEventFilter(): string[] {
    return this.spec.eventTopicFilter("FeeActivated");
  }
  /**
   * Build a topics filter row for the "MandateEnded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateEndedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateEnded", topicValues);
  }
  /**
   * Build a topics filter row for the "PauseChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  pauseChangedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("PauseChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ReferralPaid" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  referralPaidEventFilter(topicValues?: { mandate_id?: bigint; referrer?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ReferralPaid", topicValues);
  }
  /**
   * Build a topics filter row for the "SeatsChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  seatsChangedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SeatsChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ChargeReceipt" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargeReceiptEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ChargeReceipt", topicValues);
  }
  /**
   * Build a topics filter row for the "ChargeSkipped" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargeSkippedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ChargeSkipped", topicValues);
  }
  /**
   * Build a topics filter row for the "MarkedPastDue" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  markedPastDueEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MarkedPastDue", topicValues);
  }
  /**
   * Build a topics filter row for the "PartialCharge" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  partialChargeEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("PartialCharge", topicValues);
  }
  /**
   * Build a topics filter row for the "UsageReported" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  usageReportedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("UsageReported", topicValues);
  }
  /**
   * Build a topics filter row for the "ChargeUpcoming" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargeUpcomingEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ChargeUpcoming", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateDeleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateDeletedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateDeleted", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateUpdatedEventFilter(topicValues?: { mandate_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("MandateUpdated", topicValues);
  }
  /**
   * Build a topics filter row for the "PastDueExpired" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  pastDueExpiredEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("PastDueExpired", topicValues);
  }
  /**
   * Build a topics filter row for the "ProtocolPaused" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  protocolPausedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProtocolPaused", topicValues);
  }
  /**
   * Build a topics filter row for the "OperatorChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  operatorChangedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("OperatorChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ContractUpgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  contractUpgradedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ContractUpgraded", topicValues);
  }
  /**
   * Build a topics filter row for the "DiscountAttached" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  discountAttachedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DiscountAttached", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateCancelled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateCancelledEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("MandateCancelled", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateCompleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateCompletedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateCompleted", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateActivated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateActivatedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateActivated", topicValues);
  }
  /**
   * Build a topics filter row for the "ProtocolUnpaused" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  protocolUnpausedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProtocolUnpaused", topicValues);
  }
  /**
   * Build a topics filter row for the "MaxChargesChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  maxChargesChangedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MaxChargesChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateTransferred" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateTransferredEventFilter(topicValues?: { mandate_id?: bigint; old_subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateTransferred", topicValues);
  }
  /**
   * Build a topics filter row for the "ProtocolPauseChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  protocolPauseChangedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProtocolPauseChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ExtraChargeCapChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  extraChargeCapChangedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ExtraChargeCapChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "ChargeBatchLimitChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  chargeBatchLimitChangedEventFilter(topicValues?: { operator?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ChargeBatchLimitChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "CommittedRevenueChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  committedRevenueChangedEventFilter(topicValues?: { plan_id?: bigint; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("CommittedRevenueChanged", topicValues);
  }
}