import {Error, ChargeResult, ContractHealth, Mandate, PendingFee, BatchChargeResult, MandateTerms, ChargeQuote, ProrationQuote, Dispute, ChargeSimulation, UpgradeRecord, SpendLimit, EstimatedEnd, StorageOperation, MandateSummary, ContractEvent} from './types.js';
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
   * True when `charge` would succeed on timing, status and activation
   * ledger grounds. Does not check vault balance; a funded-ness check
   * is the caller's job.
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
   * [`Error::PlanInactive`] if the target plan is inactive,
   * [`Error::PlanExpired`] if its expiry ledger has been reached
   * (#479), or [`Error::NotInitialized`] if configuration keys are
   * missing.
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
   * a mandate cap, also emits [`MandateCompleted`] and [`MandateExpiring`]
   * (#486). When it is the first
   * settled charge of a mandate with a `start_ledger`, also emits
   * [`MandateActivated`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::MandateNotActive`] if it is not chargeable,
   * [`Error::NotYetActive`] before the mandate's `start_ledger` (#508),
   * [`Error::ExtraChargeNotAuthorized`] if no authorization is pending,
   * [`Error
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
   * The mandate view (#360): everything
   * [`mandate_terms`](Self::mandate_terms) returns, including the
   * estimated `next_charge_ledger` at which `charge` would accept the
   * next charge as due. Alias of `mandate_terms`, kept as a named
   * mandate-info view for clients that ask for it.
   *
   * # Auth
   * None.
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist.
   */
  mandate_info(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<MandateTerms, Error>>>;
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
   * Emits [`MandateUpdated`] and [`Sub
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
   * Returns [`Error::NotYetActive`] before the mandate's `start_ledger`
   * (#508).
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
   * Flag a settled charge under a mandate as disputed (#483).
   *
   * The disputed amount — the mandate's recurring price at the moment
   * the dispute opens — is recorded on chain and held pending an answer.
   * While the dispute is open the mandate cannot be charged at all, so
   * no further money can leave the subscriber under it; the merchant
   * either refunds part or all of the amount with
   * [`Subscription::resolve_dispute`] or lets the resolution timeout
   * pass, after which anyone may close the dispute with
   * [`Subscription::finalize_dispute`].
   *
   * Only one dispute may be open per mandate at a time. The subscriber
   * can still cancel the mandate while it is disputed.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`DisputeOpened`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotSubscriber`] if the caller is not its subscriber,
   * [`Error::MandateNotActive`] if it is cancelled or completed,
   * [`Error::NothingToDispute`] if no charge has ever settled under it,
   * or [`Error::DisputeAlrea
   */
  dispute_charge(args: { subscriber: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * The ledger count a dispute waits for the merchant (#483).
   *
   * [`DEFAULT_DISPUTE_TIMEOUT_LEDGERS`] until the admin sets another.
   */
  dispute_timeout(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Cancel a past-due mandate after the merchant-set grace period has
   * elapsed (#34).
   *
   * Any caller may invoke this. Fails if the mandate is not `PastDue` or
   * if the grace period has not yet elapsed. The same cancellation also
   * runs from `mark_past_due` and `flag_failed_charge` when the window has
   * already closed (#469).
   */
  expire_past_due(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The mandate's open dispute (#483), or `None` when none is open.
   */
  mandate_dispute(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Dispute | null>>;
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
   * Answer a dispute: close it and optionally refund the subscriber
   * (#483).
   *
   * The merchant returns `refund_amount` — at most the disputed amount —
   * from its own wallet straight to the subscriber, exactly as
   * [`Subscription::refund`] does, and the refund counts against the
   * same collected-revenue ceiling. `refund_amount == 0` records that the
   * merchant stands by the charge; either way the dispute closes and the
   * mandate may be charged again.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`Refunded`] and [`MandateUpdated`] when `refund_amount > 0`,
   * then [`DisputeResolved`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::NotMerchant`] if the caller is not its merchant,
   * [`Error::NoOpenDispute`] if no dispute is open,
   * [`Error::InvalidAmount`] if `refund_amount` is negative or above the
   * disputed amount, [`Error::RefundExceedsReceived`] if the refund is
   * above what the merchant collected, or
   * [`Error::UnexpectedTransferAmount`] if the token does not deliver
   * exactly `re
   */
  resolve_dispute(args: { merchant: string | Address; mandate_id: bigint; refund_amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Raise or lower a mandate's `max_charges` (0 = unlimited). Only the
   * subscriber may change it, and not below the charges already made or
   * the mandate's frozen minimum commitment.
   * Reaching the new cap completes the mandate and releases its seat.
   * (From #158.)
   */
  set_max_charges(args: { subscriber: string | Address; mandate_id: bigint; max_charges: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set, change or clear the rolling-window spending limit of a mandate
   * (#480).
   *
   * `amount` is the most this one mandate may settle inside any window
   * of `window_ledgers` ledgers. A charge that would cross the ceiling
   * is refused with [`Error::SpendLimitExceeded`] before anything moves,
   * so the limit only ever protects the subscriber: it can never raise
   * what a charge costs or pay the merchant more. The mandate's lifetime
   * cap (`max_total`) and the vault's per-token limit still apply on top
   * of it.
   *
   * Windows are fixed-length and measured in ledgers. The first settled
   * charge opens a window; once `window_ledgers` ledgers have passed
   * since it opened, the next settled charge opens a fresh one. Setting
   * a new limit restarts the window, so a new ceiling is judged on usage
   * from that point on.
   *
   * `amount == 0` clears the limit and its window tracker entirely.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`SpendLimitChanged`].
   *
   * # Errors
   * Returns [`Error::MandateNotFound`] if the mandate does not exist,
   * [`Error::No
   */
  set_spend_limit(args: { subscriber: string | Address; mandate_id: bigint; amount: bigint; window_ledgers: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * Open one mandate per subscriber against the same plan in a single
   * transaction, for onboarding many accounts at once (#473).
   *
   * Each mandate is exactly what `subscribe` would have created: the
   * caps and `referrer` apply to every mandate separately, each
   * subscriber's own vault balance must cover the first charge, and the
   * first charge is due immediately.
   *
   * Atomic: if any subscriber cannot be subscribed, the call fails with
   * that error and no mandate is created. Returns the mandate IDs in the
   * order of `subscribers`.
   *
   * # Auth
   * Requires authorization from every address in `subscribers`. Each
   * one signs the whole call, so nobody can be added to, or moved
   * between, batches they did not sign.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`Subscribed`] per mandate, then at
   * most one [`CommittedRevenueChanged`] per accepted token.
   *
   * # Errors
   * Returns [`Error::EmptyBatch`] if `subscribers` is empty,
   * [`Error::BatchTooLarge`] if it holds more than
   * [`MAX_SUBSCRIBE_BATCH`] addresses, [`Error::DuplicateSubscriber`] if
   * an address appears twice,
   */
  subscribe_batch(args: { subscribers: Array<string | Address>; plan_id: bigint; token: string | Address; max_charges: number; max_total: bigint; referrer: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<bigint>, Error>>>;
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
   * Move a mandate onto another plan and return the prorated credit.
   *
   * Same behaviour, authorization, events and errors as
   * [`upgrade`](Self::upgrade). The return value is the prorated credit
   * collected for the unused part of the current billing period and
   * applied to the new plan (zero for a downgrade or when the share
   * truncates to zero).
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`], [`Upgraded`] and [`MandateUpgraded`].
   */
  upgrade_mandate(args: { subscriber: string | Address; mandate_id: bigint; new_plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Close a dispute the merchant never answered, once its resolution
   * timeout has passed (#483).
   *
   * Permissionless: the timeout, not the caller, is what closes the
   * dispute. The mandate is cancelled so no further charge can settle
   * under it — the merchant's only lever after a timeout is the money it
   * already holds. A timeout cannot move the merchant's funds, so
   * `refunded` on the event is always 0; the subscriber keeps the option
   * of a normal [`Subscription::refund`] afterwards.
   *
   * A mandate whose subscriber cancelled it during the dispute still
   * closes the same way; it is already terminal and is not touched.
   *
   * # Auth
   * None. The timeout is the authorization.
   *
   * # Events
   * Emits [`DisputeResolved`] with [`DisputeOutcome::TimedOut`], and
   * [`MandateUpdated`] if the mandate was still open and is cancelled.
   *
   * # Errors
   * Returns [`Error::NoOpenDispute`] if no dispute is open, or
   * [`Error::DisputeNotExpired`] if the timeout has not passed yet.
   */
  finalize_dispute(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Move a mandate to `new_subscriber` in one call that both parties
   * sign (#471), for example when a company changes accounts.
   *
   * Has the same effect as `propose_mandate_owner` followed by
   * `accept_mandate_owner`, for parties that can sign one transaction
   * together. The mandate keeps its ID, charge history, schedule, caps
   * and frozen terms, so the new subscriber inherits exactly the charges
   * that remain, debited from their own vault balance.
   *
   * Two things do not carry over. An unused one-off charge authorization
   * (`set_extra_charge_cap`) is revoked, because it was the old
   * subscriber's consent. A reserve the old subscriber made for this
   * mandate stays in their vault balance; they release it with the
   * vault's `set_reserve(.., 0)`.
   *
   * `subscriber_position` is the mandate's position in the current
   * subscriber's `subscriber_mandates`, as for `propose_mandate_owner`.
   * Any pending proposal for the mandate is discarded.
   *
   * # Auth
   * Requires authorization from both `subscriber` and `new_subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`
   */
  transfer_mandate(args: { subscriber: string | Address; new_subscriber: string | Address; mandate_id: bigint; subscriber_position: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * Pure view function for the prorated upgrade credit.
   *
   * Returns the amount collected for the unused part of the current
   * billing period when moving from `old_amount` to `new_amount`:
   * `(new_amount - old_amount) * remaining / old_period`, truncated
   * towards zero. It reads no storage, emits no events and requires no
   * authorization, so a client can compute a quote offline.
   *
   * # Errors
   * Returns [`Error::AmountOverflow`] if the multiplication overflows.
   */
  calculate_proration(args: { old_amount: bigint; new_amount: bigint; old_period: bigint; next_charge: bigint; now: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * When the mandate's current run of failed charges was first flagged
   * by `flag_failed_charge`, or `None` if its last charge attempt has
   * not been flagged as failed (#296).
   */
  first_failed_charge(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<bigint | null>>;
  /**
   * The mandate's rolling-window spending limit (#480).
   *
   * `amount == 0` means the mandate has no window limit.
   */
  mandate_spend_limit(args: { mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<SpendLimit>>;
  /**
   * Change how long a dispute waits for the merchant before it can be
   * finalized (#483).
   *
   * The timeout is counted in ledgers and applies to disputes opened
   * after the change; an open dispute keeps the ledger it was given when
   * it opened. `0` and values above `MAX_DISPUTE_TIMEOUT_LEDGERS` are
   * refused.
   *
   * # Role
   * **admin** (#424).
   *
   * # Auth
   * Requires authorization from `admin`.
   *
   * # Events
   * Emits [`DisputeTimeoutChanged`].
   *
   * # Errors
   * Returns [`Error::NotAdmin`] if `admin` does not hold the role, or
   * [`Error::InvalidDisputeTimeout`] if `ledger_count` is 0 or above
   * `MAX_DISPUTE_TIMEOUT_LEDGERS`.
   */
  set_dispute_timeout(args: { admin: string | Address; ledger_count: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * frozen mandate terms remain unchanged. An unused one-off charge
   * authorization is revoked (#471).
   *
   * # Auth
   * Requires authorization from `new_subscriber`.
   *
   * # Events
   * Emits [`MandateUpdated`] and [`MandateTransferred`].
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
   * Estimate the XLM rent, in stroops, of the storage a Payflow
   * operation creates (#487): publishing a plan, opening a vault
   * balance or opening a mandate.
   *
   * A pure view: it reads nothing from storage, writes nothing and
   * charges no authorization, so a UI can call it before a user signs
   * and show the expected cost. It covers the rent of the entries the
   * operation writes for their 90-day lifetime, and nothing else. See
   * [`payflow_common::estimate_storage_cost`] for the model.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits no events.
   */
  estimate_storage_cost(args: { operation: StorageOperation }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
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
        "AAAABAAAAC1FcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdC4AAAAAAAAAAAAABUVycm9yAAAAAAAAUwAAACpUaGUgY29udHJhY3QgaGFzIGFscmVhZHkgYmVlbiBpbml0aWFsaXplZC4AAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAS0AAABCVGhlIGNvbnRyYWN0IGhhcyBub3QgYmVlbiBpbml0aWFsaXplZCB3aXRoIHJlcXVpcmVkIGNvbmZpZ3VyYXRpb24uAAAAAAAOTm90SW5pdGlhbGl6" +
        "ZWQAAAAAAS4AAAAzVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGRvZXMgbm90IGV4aXN0IGluIHN0b3JhZ2UuAAAAAA9NYW5kYXRlTm90Rm91bmQAAAABLwAAADhUaGUgY2FsbGVyIGlzIG5vdCB0aGUgc3Vic2NyaWJlciB3aG8gb3BlbmVkIHRoZSBtYW5kYXRlLgAAAA1Ob3RTdWJzY3JpYmVyAAAAAAABMAAAADxUaGUgbWFuZGF0ZSBpcyBub3QgYWN0aXZlIChwYXVzZWQsIGNhbmNlbGxlZCwgb3IgY29tcGxldGVkKS4AAAAQ" +
        "TWFuZGF0ZU5vdEFjdGl2ZQAAATEAAABMVGhlIGN1cnJlbnQgbGVkZ2VyIHRpbWVzdGFtcCBpcyBlYXJsaWVyIHRoYW4gdGhlIG1hbmRhdGUncyBuZXh0IGNoYXJnZSB0aW1lLgAAAAZOb3REdWUAAAAAATIAAABDVGhlIHBsYW4gaXMgaW5hY3RpdmUgYW5kIGRvZXMgbm90IGFjY2VwdCBzdWJzY3JpcHRpb25zIG9yIHVwZ3JhZGVzLgAAAAAMUGxhbkluYWN0aXZlAAABMwAAAEFUaGUgcmVxdWVzdGVkIHByb3RvY29sIGZlZSBp" +
        "biBiYXNpcyBwb2ludHMgZXhjZWVkcyBgTUFYX0ZFRV9CUFNgLgAAAAAAAApGZWVUb29IaWdoAAAAAAE0AAAAMVRoZSBtYW5kYXRlIGhhcyByZWFjaGVkIGl0cyBtYXhpbXVtIGNoYXJnZSBjb3VudC4AAAAAAAARTWF4Q2hhcmdlc1JlYWNoZWQAAAAAAAE1AAAALlRoZSBtYXhpbXVtIGNoYXJnZSBjb3VudCBwYXJhbWV0ZXIgaXMgaW52YWxpZC4AAAAAABFJbnZhbGlkTWF4Q2hhcmdlcwAAAAAAATYAAAAuVGhlIGNhbGxlciBp" +
        "cyBub3QgdGhlIG1lcmNoYW50IG9mIHRoZSBtYW5kYXRlLgAAAAAAC05vdE1lcmNoYW50AAAAATcAAAA1RmVlIG9yIHRpcCBtYXRoIHdvdWxkIG92ZXJmbG93IGBpMTI4YCBhdCB0aGlzIGFtb3VudC4AAAAAAAAOQW1vdW50T3ZlcmZsb3cAAAAAATgAAABsYHBhdXNlX3VudGlsYCB3YXMgZ2l2ZW4gYSBkYXRlIHRoYXQgaGFzIGFscmVhZHkgcGFzc2VkLiBQYXVzaW5nIG11c3QKbW92ZSBiaWxsaW5nIGZvcndhcmRzLCBuZXZl" +
        "ciBiYWNrd2FyZHMuAAAADEludmFsaWRVbnRpbAAAATkAAABGQSByZWZ1bmQgbGFyZ2VyIHRoYW4gd2hhdCB0aGUgbWVyY2hhbnQgaGFzIGNvbGxlY3RlZCBmb3IgdGhpcyBtYW5kYXRlLgAAAAAAFVJlZnVuZEV4Y2VlZHNSZWNlaXZlZAAAAAAAAToAAAApQSByZWZ1bmQgYW1vdW50IHRoYXQgaXMgemVybyBvciBuZWdhdGl2ZS4AAAAAAAANSW52YWxpZEFtb3VudAAAAAAAATsAAAC3VGhlIHBsYW4gYSBtYW5kYXRlIGlzIGJl" +
        "aW5nIG1vdmVkIHRvIGlzIGRlbm9taW5hdGVkIGluIGFub3RoZXIgdG9rZW4uCkEgbWFuZGF0ZSdzIHRva2VuIGlzIGZyb3plbiB3aGVuIGl0IGlzIG9wZW5lZCwgc28gYW4gdXBncmFkZSBjYW4gbmV2ZXIKY2hhbmdlIHdoaWNoIGFzc2V0IHRoZSBzdWJzY3JpYmVyIHBheXMgaW4uAAAAAA5EaWZmZXJlbnRUb2tlbgAAAAABPAAAAM1UaGUgcGxhbiBhIG1hbmRhdGUgaXMgYmVpbmcgbW92ZWQgdG8gYmVsb25ncyB0byBhbm90" +
        "aGVyIG1lcmNoYW50LgpNb3ZpbmcgYmV0d2VlbiBtZXJjaGFudHMgaXMgYSBjYW5jZWwgYW5kIGEgbmV3IHN1YnNjcmlwdGlvbiwgbm90IGFuCnVwZ3JhZGU6IHRoZSBtYW5kYXRlJ3MgbWVyY2hhbnQgZGVjaWRlcyB3aG8gaXMgcGFpZCBhbmQgd2hvIG1heQpyZWZ1bmQuAAAAAAAAEURpZmZlcmVudE1lcmNoYW50AAAAAAABPQAAAE9UaGUgZXN0aW1hdGVkIGVuZCB0aW1lc3RhbXAgZm9yIGEgbWFuZGF0ZSdzIHJlbWFpbmlu" +
        "ZyBzY2hlZHVsZSBvdmVyZmxvd3MgYHU2NGAuAAAAABBTY2hlZHVsZU92ZXJmbG93AAABPgAAADpUaGUgc2VhdCBjb3VudCBpcyB6ZXJvLCBvciBleGNlZWRzIHRoZSBwbGFuJ3MgYG1heF9zZWF0c2AuAAAAAAAMSW52YWxpZFNlYXRzAAABPwAAAF5UaGUgc2VhdCBjb3VudCB3YXMgc3VwcGxpZWQgZm9yIGEgcGxhbiB0aGF0IGlzIG5vdCBzZWF0LWJhc2VkLCBvciB3YXMKb21pdHRlZCBmb3Igb25lIHRoYXQgaXMuAAAAAAAS" +
        "U2VhdHNOb3RBcHBsaWNhYmxlAAAAAAFAAAAAIWBwcmljZSAqIHNlYXRzYCBvdmVyZmxvd3MgYGkxMjhgLgAAAAAAAA1TZWF0c092ZXJmbG93AAAAAAABQQAAACNBIHRvdGFsLXNwZW5kIGNhcCB0aGF0IGlzIG5lZ2F0aXZlLgAAAAAPSW52YWxpZE1heFRvdGFsAAAAAUIAAABoVGhlIHBhdXNlIGhhcyBsYXN0ZWQgbG9uZ2VyIHRoYW4gdGhlIG1heGltdW0gcGF1c2UgbGVuZ3RoIGZyb3plbiBpbnRvCnRoZSBtYW5kYXRlLCBz" +
        "byBpdCBjYW4gYmUgZXhwaXJlZC4AAAAPUGF1c2VOb3RFeHBpcmVkAAAAAUMAAABrVGhlIHBhdXNlIGhhcyBleGNlZWRlZCBpdHMgbWF4aW11bSBsZW5ndGggYW5kIG11c3QgYmUgZXhwaXJlZCB3aXRoCmBleHBpcmVfcGF1c2VgLCBub3QgcmVzdW1lZCBvciBleHRlbmRlZC4AAAAADFBhdXNlRXhwaXJlZAAAAUQAAABPYHN1YnNjcmliZV9iYXRjaGAgd2FzIGdpdmVuIG1vcmUgc3Vic2NyaWJlcnMgdGhhbgpgTUFYX1NVQlND" +
        "UklCRV9CQVRDSGAgKCM0NzMpLgAAAAANQmF0Y2hUb29MYXJnZQAAAAAAAUUAAAAyYHN1YnNjcmliZV9iYXRjaGAgd2FzIGdpdmVuIG5vIHN1YnNjcmliZXJzICgjNDczKS4AAAAAAApFbXB0eUJhdGNoAAAAAAFGAAAAwGBzdWJzY3JpYmVfYXRgIHdhcyBnaXZlbiBhIGBzdGFydGAgYmVmb3JlIHRoZSBjdXJyZW50IGxlZGdlciB0aW1lc3RhbXAKb3IgbW9yZSB0aGFuIGBNQVhfU1RBUlRfT0ZGU0VUYCAob25lIHllYXIpIGFm" +
        "dGVyIGl0LCBvciBhIGBzdGFydF9sZWRnZXJgCmVhcmxpZXIgdGhhbiB0aGUgY3VycmVudCBsZWRnZXIgc2VxdWVuY2UgKCM1MDgpLgAAAAxJbnZhbGlkU3RhcnQAAAFHAAAAwkEgY2FuY2VsbGF0aW9uIHJlYXNvbiBvdXRzaWRlIHRoZSBkb2N1bWVudGVkIGBDQU5DRUxfUkVBU09OXypgIGNvZGUKc2V0IHdhcyBzdXBwbGllZC4gVGhlIHNldCBpcyBjbG9zZWQgc28gYW4gaW5kZXhlciBjYW4gbWFwIGV2ZXJ5CmBDYW5jZWxs" +
        "ZWRgIGV2ZW50IGl0IHdpbGwgZXZlciBzZWUgd2l0aG91dCBhIGNhdGNoLWFsbCBicmFuY2guAAAAAAATSW52YWxpZENhbmNlbFJlYXNvbgAAAAFIAAAAilRoZSBjYWxsZXIgZ2F2ZSBhIHBvc2l0aW9uIGluIGBzdWJzY3JpYmVyX21hbmRhdGVzYCB0aGF0IGRvZXMgbm90IGhvbGQKdGhpcyBtYW5kYXRlLCBzbyB0aGUgdHJhbnNmZXIgY2Fubm90IHVwZGF0ZSB0aGUgb2xkIGluZGV4IGluIHBsYWNlLgAAAAAAFkludmFsaWRT" +
        "dWJzY3JpYmVySW5kZXgAAAAAAUkAAAB1YGFjY2VwdF9tYW5kYXRlX293bmVyYCB3YXMgY2FsbGVkIGZvciBhIG1hbmRhdGUgd2l0aCBubyBwZW5kaW5nCnRyYW5zZmVyLCBvciBhZnRlciB0aGUgdHJhbnNmZXIgd2FzIGFscmVhZHkgYWNjZXB0ZWQuAAAAAAAAEU5vUGVuZGluZ1RyYW5zZmVyAAAAAAABSgAAAG1UaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIHRyYW5zZmVyIGlzIG5vdCB0aGUgb25lIHRoZSBjdXJyZW50CnN1" +
        "YnNjcmliZXIgcHJvcG9zZWQgaW4gYHByb3Bvc2VfbWFuZGF0ZV9vd25lcmAuAAAAAAAAEE5vdFByb3Bvc2VkT3duZXIAAAFLAAAAc0EgdHJhbnNmZXIgd2FzIHByb3Bvc2VkIHRvIHRoZSBtYW5kYXRlJ3MgY3VycmVudCBzdWJzY3JpYmVyOyBhIG1vdmUgdG8KdGhlIHNhbWUgYWRkcmVzcyBpcyBhIG5vLW9wIGFuZCBpcyByZWplY3RlZC4AAAAADlNhbWVTdWJzY3JpYmVyAAAAAAFMAAAAVFRoZSBuZXcgc3Vic2NyaWJlciBh" +
        "bHJlYWR5IGhvbGRzIHRoZSBtYXhpbXVtIG51bWJlciBvZiBtYW5kYXRlcyBpdHMKaW5kZXggY2FuIHRyYWNrLgAAABBNYW5kYXRlSW5kZXhGdWxsAAABTQAAAFZBIG5ldyBzdWJzY3JpcHRpb24gd2FzIHJlamVjdGVkIGJlY2F1c2UgdGhlIHBsYW4gaXMgYXQgaXRzCmBtYXhfc3Vic2NyaWJlcnNgIHNlYXQgY2FwLgAAAAAACFBsYW5GdWxsAAABTgAAALVgZmxhZ19mYWlsZWRfY2hhcmdlYCB3YXMgY2FsbGVkIGZvciBhIGR1" +
        "ZSBtYW5kYXRlIHdob3NlIGNoYXJnZSB3b3VsZApzdWNjZWVkIHJpZ2h0IG5vdzogdGhlIHN1YnNjcmliZXIncyB2YXVsdCBjb3ZlcnMgaXQuIE9ubHkgYSBjaGFyZ2UKdGhhdCB3b3VsZCByZWFsbHkgZmFpbCBjYW4gYmUgZmxhZ2dlZCAoIzI5NikuAAAAAAAAEkNoYXJnZVdvdWxkU3VjY2VlZAAAAAABTwAAAD1UaGUgcGxhbiByZWdpc3RyeSBkaWQgbm90IHJldHVybiBhIHBsYW4gZm9yIHRoZSByZXF1ZXN0ZWQgSUQuAAAA" +
        "AAAADFBsYW5Ob3RGb3VuZAAAAVAAAACpVGhlIHZhdWx0IHJlamVjdGVkIGEgZGVwb3NpdCBvciBkZWJpdC4gVGhlIHN1YnNjcmlwdGlvbiBjYWxsIGZhaWxzCndpdGhvdXQgY2hhbmdpbmcgbWFuZGF0ZSBzdGF0ZTsgdGhlIHZhdWx0J3Mgb3duIGVycm9yIGNvZGUgaXMgcHJlc2VydmVkCmluIHRoZSBpbnZvY2F0aW9uIGRpYWdub3N0aWNzLgAAAAAAAA9WYXVsdENhbGxGYWlsZWQAAAABUQAAAIJUaGUgbWFuZGF0ZSdzIHBs" +
        "YW4gaGFzIGNoYXJnaW5nIHBhdXNlZCBieSBpdHMgbWVyY2hhbnQgKCMzMTUpLiBUaGUKbWFuZGF0ZSBpdHNlbGYgaXMgc3RpbGwgb3BlbjsgcmV0cnkgYWZ0ZXIgdGhlIG1lcmNoYW50IHJlc3VtZXMuAAAAAAARUGxhbkNoYXJnZXNQYXVzZWQAAAAAAAFSAAAAu1RoZSBhZG1pbiBoYXMgcGF1c2VkIHRoZSBwcm90b2NvbCAoIzI4NSkuIE5ldyBzdWJzY3JpcHRpb25zLCBjaGFyZ2VzCmFuZCBwbGFuIHVwZ3JhZGVzIGFyZSBy" +
        "ZWZ1c2VkIHVudGlsIGl0IGlzIHJlc3VtZWQ7IHJlYWRzLApjYW5jZWxsYXRpb25zLCByZWZ1bmRzIGFuZCB2YXVsdCB3aXRoZHJhd2FscyBhcmUgdW5hZmZlY3RlZC4AAAAADlByb3RvY29sUGF1c2VkAAAAAAFTAAAAukEgcmVmdW5kIHRyYW5zZmVyIGRpZCBub3QgZGVsaXZlciBleGFjdGx5IHRoZSByZWNvcmRlZCByZWZ1bmQgYW1vdW50LApzbyB0aGUgdG9rZW4gaXMgdW5zYWZlIGZvciBleGFjdC1hbW91bnQgYWNjb3Vu" +
        "dGluZyAoZm9yIGV4YW1wbGUgYQpmZWUtb24tdHJhbnNmZXIgdG9rZW4pLiBUaGUgcmVmdW5kIGlzIHJvbGxlZCBiYWNrLgAAAAAAGFVuZXhwZWN0ZWRUcmFuc2ZlckFtb3VudAAAAVQAAABsYGFjY2VwdF9hZG1pbmAgd2FzIGNhbGxlZCB3aXRoIG5vIHBlbmRpbmcgYWRtaW4gaGFuZG92ZXIsIG9yIGFmdGVyIHRoZQpwcm9wb3NhbCB3YXMgYWxyZWFkeSBhY2NlcHRlZCAoIzIzOCkuAAAAFFBlbmRpbmdBZG1pbk5vdEZvdW5k" +
        "AAABVQAAAGlUaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIGFkbWluIHJvbGUgaXMgbm90IHRoZSBvbmUgdGhlIGN1cnJlbnQgYWRtaW4KcHJvcG9zZWQgaW4gYHByb3Bvc2VfYWRtaW5gICgjMjM4KS4AAAAAAAAPTm90UGVuZGluZ0FkbWluAAAAAVYAAABYVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGhhcyBiZWVuIHRvbWJzdG9uZWQgYWZ0ZXIgZGVsZXRpb24gYW5kIGNhbm5vdApiZSByZXVzZWQgKCMzNjgpLgAAABNNYW5k" +
        "YXRlSWRUb21ic3RvbmVkAAAAAVcAAABLVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGlzIGFscmVhZHkgYXNzaWduZWQgdG8gYW4gZXhpc3RpbmcgbWFuZGF0ZSAoIzM2OCkuAAAAABRNYW5kYXRlQWxyZWFkeUV4aXN0cwAAAVgAAABEVGhlIHJlcXVlc3RlZCBtYW5kYXRlIElEIGlzIGludmFsaWQgKG1hbmRhdGUgSURzIHN0YXJ0IGF0IDEpICgjMzY4KS4AAAAQSW52YWxpZE1hbmRhdGVJZAAAAVkAAABYQW4gYWN0aXZlIG9y" +
        "IHBhdXNlZCBtYW5kYXRlIGNhbm5vdCBiZSBkZWxldGVkIHVudGlsIGl0IGlzIGNhbmNlbGxlZCBvcgpjb21wbGV0ZWQgKCMzNjgpLgAAABJNYW5kYXRlU3RpbGxBY3RpdmUAAAAAAVoAAAD8QSBjb25maWd1cmVkIGFkZHJlc3MgaXMgdGhlIGNvbnRyYWN0IGl0c2VsZiBvciBvdGhlcndpc2UgaW52YWxpZCBmb3IKdGhpcyByb2xlICgjMjgyKS4KCkV2ZXJ5IGVudHJ5IHBvaW50IHRoYXQgdGFrZXMgYW4gYEFkZHJlc3NgIGFu" +
        "ZCByZXR1cm5zIGEgYFJlc3VsdGAKcmVmdXNlcyB0aGUgemVybyBhY2NvdW50IGFuZCBjb250cmFjdCBhZGRyZXNzZXMgd2l0aCB0aGlzLCBpbmNsdWRpbmcKYW4gb3B0aW9uYWwgYHJlZmVycmVyYCAoIzQ0MikuAAAADkludmFsaWRBZGRyZXNzAAAAAAFbAAAAnmBmbGFnX2ZhaWxlZF9jaGFyZ2VgIHdhcyBjYWxsZWQgaW5zaWRlIHRoZSBwbGFuJ3MgZnJvemVuIHJldHJ5IHdpbmRvdwooIzM0MykuIFRoZSBjaGFyZ2UgbWF5" +
        "IHN0aWxsIHN1Y2NlZWQsIHNvIG5vIGZhaWx1cmUgaXMgcmVjb3JkZWQgdW50aWwKdGhlIHdpbmRvdyBjbG9zZXMuAAAAAAARUmV0cnlXaW5kb3dBY3RpdmUAAAAAAAFcAAAAeEEgYGRpc2NvdW50X2Jwc2Agb2YgYDEwXzAwMGAgb3IgZ3JlYXRlciB3b3VsZCBtYWtlIHRoZSBjaGFyZ2UgYW1vdW50IHplcm8Kb3IgbmVnYXRpdmUsIHdoaWNoIGlzIG5vdCBhIHZhbGlkIHByaWNlICgjMzcpLgAAAA9JbnZhbGlkRGlzY291bnQA" +
        "AAABXQAAAPlBIG1hbmRhdGUgaXMgYFBhc3REdWVgIGFuZCBpdHMgZnJvemVuIGdyYWNlIHdpbmRvdyBoYXMgZWxhcHNlZCB3aXRob3V0CmEgc3VjY2Vzc2Z1bCBjaGFyZ2UgKCMzNCwgIzQ2OSkuIGBjaGFyZ2VgIGFuZCBgY2hhcmdlX2V4dHJhYCByZWZ1c2UgdG8KcmV2aXZlIGl0OyB0aGUgbGFwc2UgaXMgZmluYWxpc2VkIGJ5IGBleHBpcmVfcGFzdF9kdWVgLCBhIHJlcGVhdGVkCmBtYXJrX3Bhc3RfZHVlYCBvciBgZmxh" +
        "Z19mYWlsZWRfY2hhcmdlYC4AAAAAAAAOTWFuZGF0ZVBhc3REdWUAAAAAAV4AAAD9YG1hcmtfcGFzdF9kdWVgIHdhcyBjYWxsZWQgb24gYSBtYW5kYXRlIHRoYXQgaXMgbm90IGN1cnJlbnRseSBkdWUsCndob3NlIHZhdWx0IGJhbGFuY2UgaXMgc3VmZmljaWVudCB0byBjb3ZlciB0aGUgY2hhcmdlLCBvciBvbiBhCmBQYXN0RHVlYCBtYW5kYXRlIHdob3NlIGdyYWNlIHdpbmRvdyBoYXMgbm90IGVsYXBzZWQ7IG9yCmBleHBp" +
        "cmVfcGFzdF9kdWVgIHJhbiBiZWZvcmUgdGhlIGdyYWNlIHdpbmRvdyBlbGFwc2VkICgjMzQsICM0NjkpLgAAAAAAAApOb3RQYXN0RHVlAAAAAAFfAAAAYEEgbWFuZGF0ZSB3YXMgc3VibWl0dGVkIGZvciBgcmVwb3J0X3VzYWdlYCBidXQgaXQgZG9lcyBub3QgYmVsb25nIHRvCnRoZSBjYWxsaW5nIG1lcmNoYW50ICgjMzUpLgAAABNVc2FnZU5vdEZvck1lcmNoYW50AAAAAWAAAAB4YHJlcG9ydF91c2FnZWAgd2FzIGNhbGxl" +
        "ZCB3aXRoIGFuIGFtb3VudCB0aGF0IGV4Y2VlZHMgdGhlIG1hbmRhdGUncwpgbWF4X2Ftb3VudGAgY2VpbGluZyBzZXQgYXQgc3Vic2NyaXB0aW9uIHRpbWUgKCMzNSkuAAAAFVVzYWdlRXhjZWVkc01heEFtb3VudAAAAAAAAWEAAABxYHJlcG9ydF91c2FnZWAgd2FzIGNhbGxlZCBtb3JlIHRoYW4gb25jZSBpbiB0aGUgc2FtZSBiaWxsaW5nIHBlcmlvZCBmb3IKdGhpcyBtYW5kYXRlLCB3aGljaCBpcyBub3QgYWxsb3dlZCAo" +
        "IzM1KS4AAAAAAAAUVXNhZ2VBbHJlYWR5UmVwb3J0ZWQAAAFiAAAAM05vIHN1YnNjcmliZXItYXV0aG9yaXplZCBvbmUtb2ZmIGNoYXJnZSBpcyBwZW5kaW5nLgAAAAAYRXh0cmFDaGFyZ2VOb3RBdXRob3JpemVkAAABYwAAADdBIG9uZS1vZmYgY2hhcmdlIGV4Y2VlZHMgdGhlIHN1YnNjcmliZXItYXV0aG9yaXplZCBjYXAuAAAAABVFeHRyYUNoYXJnZUV4Y2VlZHNDYXAAAAAAAAFkAAAASFRoZSBtYW5kYXRlJ3Mgb25lLXRp" +
        "bWUgZXh0cmEtY2hhcmdlIGF1dGhvcml6YXRpb24gaGFzIGFscmVhZHkgYmVlbiB1c2VkLgAAABZFeHRyYUNoYXJnZUFscmVhZHlVc2VkAAAAAAFlAAAAgkNhbmNlbGxhdGlvbiwgYW4gdXBncmFkZSwgb3IgYSBtYW5kYXRlIGNhcCB3b3VsZCBwcmV2ZW50IHRoZSBtYW5kYXRlCmZyb20gY29tcGxldGluZyBpdHMgZnJvemVuIG1pbmltdW0gbnVtYmVyIG9mIGJpbGxpbmcgcGVyaW9kcy4AAAAAABdNaW5pbXVtQ29tbWl0bWVu" +
        "dE5vdE1ldAAAAAFmAAAAXVRoZSBzdWJzY3JpYmVyJ3MgdW5yZXNlcnZlZCB2YXVsdCBiYWxhbmNlIGNhbm5vdCBjb3ZlciBvbmUgcGVyaW9kJ3MKY2hhcmdlIGZvciBhIG5ldyBtYW5kYXRlLgAAAAAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAAWcAAAA5VGhlIHNlbGVjdGVkIHRva2VuIGlzIG5vdCBhY2NlcHRlZCBieSB0aGUgcmVxdWVzdGVkIHBsYW4uAAAAAAAAEFRva2VuTm90QWNjZXB0ZWQAAAFoAAAAblRoZSBtYW5k" +
        "YXRlJ3MgcGxhbiBoYXMgbm8gcHJlLWNoYXJnZSBub3RpY2Ugd2luZG93IGNvbmZpZ3VyZWQsIHNvCnRoZXJlIGlzIG5vIGBDaGFyZ2VVcGNvbWluZ2AgdG8gZW1pdCAoIzQzNykuAAAAAAAUQ2hhcmdlTm90aWNlRGlzYWJsZWQAAAFpAAAAbFRoZSBjaGFyZ2UgaXMgZnVydGhlciBhd2F5IHRoYW4gdGhlIHBsYW4ncyBwcmUtY2hhcmdlIG5vdGljZSB3aW5kb3cKKCM0MzcpOyB0cnkgYWdhaW4gb25jZSB0aGUgd2luZG93IG9w" +
        "ZW5zLgAAABRDaGFyZ2VOb3RpY2VUb29FYXJseQAAAWoAAAA+VGhlIGNoYXJnZSBpcyBhbHJlYWR5IGR1ZSwgc28gaXQgaXMgbm8gbG9uZ2VyIHVwY29taW5nICgjNDM3KS4AAAAAABBDaGFyZ2VBbHJlYWR5RHVlAAABawAAAExBIGBDaGFyZ2VVcGNvbWluZ2Agbm90aWNlIHdhcyBhbHJlYWR5IGVtaXR0ZWQgZm9yIHRoaXMgYmlsbGluZyBjeWNsZQooIzQzNykuAAAAF0NoYXJnZU5vdGljZUFscmVhZHlTZW50AAAAAWwAAABV" +
        "YGNhbmNlbF9kZWxldGVkX3BsYW5fcGFnZWAgd2FzIGNhbGxlZCBmb3IgYSBwbGFuIGl0cyBtZXJjaGFudCBoYXMgbm90CmRlbGV0ZWQgKCM0MjgpLgAAAAAAAA5QbGFuTm90RGVsZXRlZAAAAAABbQAAADZUaGUgYGFkbWluYCBhcmd1bWVudCBpcyBub3QgdGhlIGNvbnRyYWN0IGFkbWluICgjNDI0KS4AAAAAAAhOb3RBZG1pbgAAAW4AAABVVGhlIGBvcGVyYXRvcmAgYXJndW1lbnQgaXMgbm90IHRoZSBjb25maWd1cmVkIG9w" +
        "ZXJhdG9yLCBvciBub25lIGlzCmNvbmZpZ3VyZWQgKCM0MjQpLgAAAAAAAAtOb3RPcGVyYXRvcgAAAAFvAAAAcEEgYmF0Y2ggaXMgZW1wdHkgb3IgYWJvdmUgdGhlIGJhdGNoIGxpbWl0LCBvciB0aGUgcmVxdWVzdGVkIGJhdGNoIGxpbWl0CmlzIDAgb3IgYWJvdmUgYE1BWF9DSEFSR0VfQkFUQ0hgICgjNDI0KS4AAAAQSW52YWxpZEJhdGNoU2l6ZQAAAXAAAABHQSBmZWUgY2hhbmdlIHdhcyBzY2hlZHVsZWQgc29vbmVyIHRo" +
        "YW4gdGhlIG1pbmltdW0gZGVsYXkgYWxsb3dzICgjNDI2KS4AAAAAEEZlZURlbGF5VG9vU2hvcnQAAAFxAAAAPGBhY3RpdmF0ZV9mZWVgIHdhcyBjYWxsZWQgd2l0aCBubyBmZWUgY2hhbmdlIHBlbmRpbmcgKCM0MjYpLgAAAAxOb1BlbmRpbmdGZWUAAAFyAAAASFRoZSBwZW5kaW5nIGZlZSBjaGFuZ2UgaGFzIG5vdCByZWFjaGVkIGl0cyBgZWZmZWN0aXZlX2F0YCBsZWRnZXIgKCM0MjYpLgAAAA9GZWVOb3RFZmZlY3RpdmUA" +
        "AAABcwAAAEVgY2hhcmdlYCB3YXMgYXR0ZW1wdGVkIGJlZm9yZSB0aGUgbWFuZGF0ZSdzIGFjdGl2YXRpb24gbGVkZ2VyICgjNTA4KS4AAAAAAAAMTm90WWV0QWN0aXZlAAABdAAAAJ1BIG5ldyBzdWJzY3JpcHRpb24gd2FzIHJlamVjdGVkIGJlY2F1c2UgdGhlIHBsYW4ncyBleHBpcnkgbGVkZ2VyIGhhcwpiZWVuIHJlYWNoZWQgKCM0NzkpLiBNYW5kYXRlcyBvcGVuZWQgYmVmb3JlIHRoZSBleHBpcnkgYXJlIHVuYWZmZWN0" +
        "ZWQKYW5kIGtlZXAgY2hhcmdpbmcuAAAAAAAAC1BsYW5FeHBpcmVkAAAAAXUAAABGYHN1YnNjcmliZV9iYXRjaGAgd2FzIGdpdmVuIHRoZSBzYW1lIHN1YnNjcmliZXIgbW9yZSB0aGFuIG9uY2UgKCM0NzMpLgAAAAAAE0R1cGxpY2F0ZVN1YnNjcmliZXIAAAABdgAAAHBBIG5ldyBzdWJzY3JpcHRpb24gb3IgdXBncmFkZSB3YXMgcmVqZWN0ZWQgYmVjYXVzZSB0aGUgcGxhbidzCmFjdGl2YXRpb24gbGVkZ2VyIGhhcyBub3Qg" +
        "YmVlbiByZWFjaGVkIHlldCAoIzIxNikuAAAAEFBsYW5Ob3RZZXRBY3RpdmUAAAF3AAAAh0EgY2hhcmdlIHdvdWxkIHB1c2ggdGhlIG1hbmRhdGUgcGFzdCB0aGUgY2VpbGluZyBvZiBpdHMgcm9sbGluZyBzcGVuZAp3aW5kb3cgKCM0ODApLiBOb3RoaW5nIHNldHRsZXM7IHJldHJ5IG9uY2UgdGhlIHdpbmRvdyByb2xscyBvdmVyLgAAAAASU3BlbmRMaW1pdEV4Y2VlZGVkAAAAAAF4AAAAZ2BzZXRfc3BlbmRfbGltaXRgIHdh" +
        "cyBnaXZlbiBhIG5lZ2F0aXZlIGNlaWxpbmcsIG9yIGEgbm9uLXplcm8gY2VpbGluZwp3aXRoIGEgemVybyBsZWRnZXIgd2luZG93ICgjNDgwKS4AAAAADUludmFsaWRXaW5kb3cAAAAAAAF5AAAAgFRoZSBtYW5kYXRlIGhhcyBhbiBvcGVuIGRpc3B1dGUgKCM0ODMpLCBzbyBpdCBjYW5ub3QgYmUgY2hhcmdlZCB1bnRpbAp0aGUgbWVyY2hhbnQgcmVzb2x2ZXMgaXQgb3IgaXRzIHJlc29sdXRpb24gdGltZW91dCBwYXNzZXMu" +
        "AAAAD01hbmRhdGVEaXNwdXRlZAAAAAF6AAAATVRoZSBkaXNwdXRlIGVudHJ5IHBvaW50IHdhcyBjYWxsZWQgZm9yIGEgbWFuZGF0ZSB3aXRoIG5vIG9wZW4gZGlzcHV0ZQooIzQ4MykuAAAAAAAADU5vT3BlbkRpc3B1dGUAAAAAAAF7AAAAh2BkaXNwdXRlX2NoYXJnZWAgd2FzIGNhbGxlZCBmb3IgYSBtYW5kYXRlIHRoYXQgYWxyZWFkeSBoYXMgYW4gb3BlbgpkaXNwdXRlICgjNDgzKS4gT25lIGRpc3B1dGUgYXQgYSB0aW1l" +
        "IGtlZXBzIHRoZSBlc2Nyb3cgcmVjb3JkIGV4YWN0LgAAAAASRGlzcHV0ZUFscmVhZHlPcGVuAAAAAAF8AAAAe2BmaW5hbGl6ZV9kaXNwdXRlYCB3YXMgY2FsbGVkIGJlZm9yZSB0aGUgZGlzcHV0ZSdzIHJlc29sdXRpb24gdGltZW91dApwYXNzZWQgKCM0ODMpOyB0aGUgbWVyY2hhbnQgc3RpbGwgaGFzIHRpbWUgdG8gYW5zd2VyLgAAAAARRGlzcHV0ZU5vdEV4cGlyZWQAAAAAAAF9AAAAXGBzZXRfZGlzcHV0ZV90aW1lb3V0" +
        "YCB3YXMgZ2l2ZW4gMCBvciBtb3JlIHRoYW4KYE1BWF9ESVNQVVRFX1RJTUVPVVRfTEVER0VSU2AgbGVkZ2VycyAoIzQ4MykuAAAAFUludmFsaWREaXNwdXRlVGltZW91dAAAAAAAAX4AAABxYGRpc3B1dGVfY2hhcmdlYCB3YXMgY2FsbGVkIGZvciBhIG1hbmRhdGUgdGhhdCBoYXMgbmV2ZXIgc2V0dGxlZCBhCmNoYXJnZSwgc28gdGhlcmUgaXMgbm90aGluZyB0byBkaXNwdXRlICgjNDgzKS4AAAAAAAAQTm90aGluZ1RvRGlz" +
        "cHV0ZQAAAX8=",
        "AAAAAQAAAUdBIHN1YnNjcmliZXIncyBkaXNwdXRlIG9uIGEgY2hhcmdlIHVuZGVyIG9uZSBtYW5kYXRlICgjNDgzKS4KClRoZSBkaXNwdXRlZCBhbW91bnQgaXMgdHJhY2tlZCBvbiBjaGFpbiwgdGhlIG1hbmRhdGUgY2Fubm90IGJlIGNoYXJnZWQKd2hpbGUgdGhlIGRpc3B1dGUgaXMgb3BlbiwgYW5kIG9ubHkgdGhlIG1lcmNoYW50J3MgYHJlc29sdmVfZGlzcHV0ZWAgb3IgdGhlCnRpbWVvdXQgaW4gW2BEaXNwdXRlOjpy" +
        "ZXNvbHZlX2J5X2xlZGdlcmBdIGNsb3NlcyBpdC4gU3RvcmVkIGluIGEgc2lkZSBrZXkKc28gdGhlIHNoYXJlZCBgTWFuZGF0ZWAgbGF5b3V0IGlzIHVuY2hhbmdlZC4AAAAAAAAAAAdEaXNwdXRlAAAAAAQAAACxRGlzcHV0ZWQgYW1vdW50OiB0aGUgbWFuZGF0ZSdzIHJlY3VycmluZyBwcmljZSB3aGVuIHRoZSBkaXNwdXRlIHdhcwpvcGVuZWQuIFRoZSBleGFjdCBhbW91bnQgYSBzcGVjaWZpYyBjaGFyZ2Ugc2V0dGxlZCBm" +
        "b3IgaXMgb24gdGhhdApjaGFyZ2UncyBgQ2hhcmdlZGAgLyBgQ2hhcmdlUmVjZWlwdGAgZXZlbnQuAAAAAAAABmFtb3VudAAAAAAACwAAAClVbml4IHNlY29uZHMgd2hlbiB0aGUgZGlzcHV0ZSB3YXMgb3BlbmVkLgAAAAAAAAlvcGVuZWRfYXQAAAAAAAAGAAAAMExlZGdlciBzZXF1ZW5jZSBpbiB3aGljaCB0aGUgZGlzcHV0ZSB3YXMgb3BlbmVkLgAAAA1vcGVuZWRfbGVkZ2VyAAAAAAAABAAAAH1MYXN0IGxlZGdlciBpbiB3" +
        "aGljaCB0aGUgbWVyY2hhbnQgbWF5IHN0aWxsIHJlc29sdmUgdGhlIGRpc3B1dGUuIEZyb20KdGhlIG5leHQgbGVkZ2VyIG9uLCBhbnlvbmUgbWF5IGNhbGwgYGZpbmFsaXplX2Rpc3B1dGVgLgAAAAAAABFyZXNvbHZlX2J5X2xlZGdlcgAAAAAAAAQ=",
        "AAAAAQAAAIBBIHN0YW5kaW5nIGF1dGhvcml6YXRpb24gZnJvbSBhIHN1YnNjcmliZXIgdG8gYSBtZXJjaGFudCwgYm91bmRlZCBpbgphbW91bnQsIGZyZXF1ZW5jeSwgdG90YWwgbnVtYmVyIG9mIGNoYXJnZXMgYW5kIHRvdGFsIHNwZW5kLgAAAAAAAAAHTWFuZGF0ZQAAAAAhAAAASEZyb3plbiBhdCBzdWJzY3JpYmUgdGltZS4gQSBsYXRlciBwbGFuIGVkaXQgY2Fubm90IHJlcHJpY2UgdGhpcyBtYW5kYXRlLgAAAAZhbW91" +
        "bnQAAAAAAAsAAAAvTnVtYmVyIG9mIGNoYXJnZXMgc3VjY2Vzc2Z1bGx5IGV4ZWN1dGVkIHNvIGZhci4AAAAADGNoYXJnZXNfbWFkZQAAAAQAAAApVW5peCBzZWNvbmRzIHdoZW4gdGhlIG1hbmRhdGUgd2FzIG9wZW5lZC4AAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAANpEaXNjb3VudCBvbiB0aGUgbWFuZGF0ZSdzIGBhbW91bnRgIGluIGJhc2lzIHBvaW50cywgc2V0IGJ5IHRoZSBtZXJjaGFudC4KQSBgZGlzY291bnRfYnBz" +
        "YCBvZiBgMV8wMDBgIG1lYW5zIHRoZSBzdWJzY3JpYmVyIHBheXMgOTAlIG9mIHRoZSBub3JtYWwKcHJpY2UuIDAgbWVhbnMgbm8gZGlzY291bnQgaXMgYWN0aXZlLiBEaXNjb3VudHMgY2FuIG9ubHkgbG93ZXIgdGhlIHByaWNlLgAAAAAADGRpc2NvdW50X2JwcwAAAAQAAAC2TnVtYmVyIG9mIHJlbWFpbmluZyBjaGFyZ2VzIGZvciB3aGljaCB0aGUgZGlzY291bnQgc3RpbGwgYXBwbGllcy4gQWZ0ZXIKZWFjaCBjaGFyZ2Vk" +
        "IHBlcmlvZCB0aGUgY291bnRlciBkZWNyZW1lbnRzOyBhdCAwIHRoZSBmdWxsIGBhbW91bnRgIGlzCnJlc3RvcmVkLiAwIG1lYW5zIG5vIGRpc2NvdW50IGlzIGFjdGl2ZS4AAAAAABBkaXNjb3VudF9jaGFyZ2VzAAAABAAAAIpNYXhpbXVtIGFtb3VudCBhIG9uZS1vZmYgY2hhcmdlIG1heSBkZWJpdC4gWmVybyBtZWFucyBubyBhdXRob3JpemF0aW9uCmlzIHBlbmRpbmc7IGEgc3VjY2Vzc2Z1bCBvbmUtb2ZmIGNoYXJnZSBj" +
        "b25zdW1lcyB0aGUgYXV0aG9yaXphdGlvbi4AAAAAABBleHRyYV9jaGFyZ2VfY2FwAAAACwAAAIJNZXJjaGFudCdzIG5ldCBwcm9jZWVkcyBmcm9tIHRoZSBvbmUtb2ZmIGNoYXJnZSwgaW5jbHVkZWQgaW4gdGhlIHJlZnVuZApjZWlsaW5nLiBaZXJvIGZvciBtYW5kYXRlcyB3aXRob3V0IGEgc2V0dGxlZCBleHRyYSBjaGFyZ2UuAAAAAAAeZXh0cmFfY2hhcmdlX21lcmNoYW50X3JlY2VpdmVkAAAAAAALAAAAQldoZXRoZXIg" +
        "dGhpcyBtYW5kYXRlJ3Mgc2luZ2xlIG9uZS1vZmYgYXV0aG9yaXphdGlvbiBoYXMgYmVlbiB1c2VkLgAAAAAAEWV4dHJhX2NoYXJnZV91c2VkAAAAAAAAAQAAAMdQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzLCBmcm96ZW4gYXQgc3Vic2NyaWJlIHRpbWUuIEFuIGFkbWluIGZlZQpjaGFuZ2UgdGhlcmVmb3JlIGNhbm5vdCBhbHRlciB0aGUgZWNvbm9taWNzIG9mIGEgbWFuZGF0ZSB0aGF0IGlzCmFscmVhZHkgb3BlbiDi" +
        "gJQgdGhlIHNhbWUgZ3VhcmFudGVlIHRoZSBwbGFuJ3MgcHJpY2UgYWxyZWFkeSBoYXMuAAAAAAdmZWVfYnBzAAAAAAQAAAAhVW5pcXVlIGlkZW50aWZpZXIgb2YgdGhlIG1hbmRhdGUuAAAAAAAAAmlkAAAAAAAGAAAAtEtlZXBlciB0aXAgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtZXJjaGFudCBzaGFyZSwgZnJvemVuIGF0IHN1YnNjcmliZQp0aW1lIGZvciB0aGUgc2FtZSByZWFzb24gYXMgYGZlZV9icHNgOiBhIGxhdGVy" +
        "IHBsYW4gY2Fubm90IHJhaXNlIHdoYXQgYW4Kb3BlbiBtYW5kYXRlIHBheXMgd2hvZXZlciBzZXR0bGVzIGl0LgAAAAprZWVwZXJfYnBzAAAAAAAEAAAARFVuaXggc2Vjb25kcyB3aGVuIHRoZSBtb3N0IHJlY2VudCBjaGFyZ2Ugd2FzIGV4ZWN1dGVkLCBvciAwIGlmIG5vbmUuAAAAC2xhc3RfY2hhcmdlAAAAAAYAAAENTWF4aW11bSBtZXRlcmVkIGFtb3VudCBwZXIgYmlsbGluZyBwZXJpb2QgKCMzNSkuIDAgbWVhbnMgdGhp" +
        "cyBpcyBhCnN0YW5kYXJkIChub24tbWV0ZXJlZCkgbWFuZGF0ZSB0aGF0IGFsd2F5cyBjaGFyZ2VzIHRoZSBmaXhlZCBgYW1vdW50YC4KV2hlbiBub24temVybywgdGhlIG1lcmNoYW50IHJlcG9ydHMgYWN0dWFsIHVzYWdlIGVhY2ggcGVyaW9kIHZpYQpgcmVwb3J0X3VzYWdlYCwgYW5kIHRoZSBjaGFyZ2UgdGFrZXMgdGhhdCByZXBvcnRlZCBhbW91bnQgaW5zdGVhZC4AAAAAAAAKbWF4X2Ftb3VudAAAAAAACwAAABMwIG1l" +
        "YW5zIG9wZW4tZW5kZWQuAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAA5E1heGltdW0gY29udGludW91cyBwYXVzZSBsZW5ndGggaW4gc2Vjb25kcywgZnJvemVuIGF0IHN1YnNjcmliZSB0aW1lCmZyb20gdGhlIHBsYW4ncyBgbWF4X3BhdXNlX3NlY3NgLiAwIG1lYW5zIHVubGltaXRlZC4gTWFuZGF0ZXMgb3BlbmVkCmJlZm9yZSB0aGlzIGZpZWxkIGV4aXN0ZWQgZGVjb2RlIHRvIDAgYW5kIGFyZSB0aGVyZWZvcmUgdW5saW1p" +
        "dGVkLCBzbwp0aGV5IGFyZSB1bmFmZmVjdGVkLgAAAA5tYXhfcGF1c2Vfc2VjcwAAAAAABgAAAL5DZWlsaW5nIG9uIGV2ZXJ5dGhpbmcgdGhpcyBtYW5kYXRlIG1heSBldmVyIGRlYml0LCBmcm96ZW4gd2hlbiB0aGUKc3Vic2NyaWJlciBvcGVuZWQgaXQuIDAgbWVhbnMgb3Blbi1lbmRlZC4gTWFuZGF0ZXMgb3BlbmVkIGJlZm9yZSB0aGlzCmZpZWxkIGV4aXN0ZWQgZGVjb2RlIHRvIDAgYW5kIGFyZSB0aGVyZWZvcmUgdW5j" +
        "YXBwZWQuAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAC5NZXJjaGFudCByZWNlaXZpbmcgcGF5bWVudCB1bmRlciB0aGlzIG1hbmRhdGUuAAAAAAAIbWVyY2hhbnQAAAATAAAAhE1pbmltdW0gbnVtYmVyIG9mIGJpbGxpbmcgcGVyaW9kcyB0aGUgc3Vic2NyaWJlciBjb21taXR0ZWQgdG8gYmVmb3JlCnRoZXkgbWF5IGNhbmNlbCwgZnJvemVuIGZyb20gdGhlIHBsYW4gYXQgc2lnbi11cC4gMCBtZWFucyBub25lLgAAABJtaW5p" +
        "bXVtX2NvbW1pdG1lbnQAAAAAAAQAAABAVW5peCBzZWNvbmRzLiBDaGFyZ2VhYmxlIG9uY2UgdGhlIGxlZGdlciB0aW1lc3RhbXAgcmVhY2hlcyB0aGlzLgAAAAtuZXh0X2NoYXJnZQAAAAAGAAAAwlVuaXggc2Vjb25kcyB3aGVuIGEgc2NoZWR1bGVkIHBhdXNlIChgcGF1c2VfdW50aWxgKSBsaWZ0cyBieSBpdHNlbGYuCjAgbWVhbnMgbm8gc2NoZWR1bGU6IGEgcGF1c2VkIG1hbmRhdGUgc3RheXMgcGF1c2VkIHVudGlsIGBz" +
        "ZXRfcGF1c2VkYApyZXN1bWVzIGl0LiBPbmx5IG1lYW5pbmdmdWwgd2hpbGUgYHN0YXR1c2AgaXMgYFBhdXNlZGAuAAAAAAAMcGF1c2VkX3VudGlsAAAABgAAAMBBY2NvdW50IHRoYXQgcmVjZWl2ZXMgdGhlIG1lcmNoYW50J3Mgc2hhcmUgb2YgZWFjaCBjaGFyZ2UsIGZyb3plbiBmcm9tCnRoZSBwbGFuJ3MgYHBheW91dGAgYXQgc2lnbi11cC4gQSBsYXRlciBwYXlvdXQgY2hhbmdlIG9yIGEgcGxhbi1vd25lcgp0cmFuc2Zl" +
        "ciBuZXZlciByZWRpcmVjdHMgdGhpcyBvcGVuIG1hbmRhdGUncyBmdW5kcy4AAAAGcGF5b3V0AAAAAAATAAAAKkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMgYmV0d2VlbiBjaGFyZ2VzLgAAAAAABnBlcmlvZAAAAAAABgAAAEFJRCBvZiB0aGUgcGxhbiBhZ2FpbnN0IHdoaWNoIHRoaXMgbWFuZGF0ZSB3YXMgb3BlbmVkIG9yIHVwZ3JhZGVkLgAAAAAAAAdwbGFuX2lkAAAAAAYAAAA7UGxhbiB0ZXJtcyBjb3BpZWQgYXQgc2ln" +
        "bi11cCAob3IgYXQgdGhlIGxhc3QgcGxhbiB1cGdyYWRlKS4AAAAADXBsYW5fc25hcHNob3QAAAAAAAfQAAAADFBsYW5TbmFwc2hvdAAAAHZSZWZlcnJhbCBzaGFyZSBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIG1lcmNoYW50J3Mgc2hhcmUsIGZyb3plbiBmcm9tIHRoZQpwbGFuIGF0IHNpZ24tdXAuIENhcHBlZCBhdCBgTUFYX1JFRkVSUkFMX0JQU2AuAAAAAAAMcmVmZXJyYWxfYnBzAAAABAAAAHZPcHRpb25hbCByZWZlcnJl" +
        "ciBwYWlkIGEgc2hhcmUgb2YgdGhlIG1lcmNoYW50J3MgbW9uZXkgb24gZXZlcnkgY2hhcmdlLgpgTm9uZWAgZGlzYWJsZXMgdGhlIHJlZmVycmFsIGZvciB0aGlzIG1hbmRhdGUuAAAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAAKtUb3RhbCBhbW91bnQgdGhlIG1lcmNoYW50IGhhcyByZWZ1bmRlZCBvbiB0aGlzIG1hbmRhdGUgc28gZmFyLiBUaGUKbWVyY2hhbnQgY2FuIG5ldmVyIHJlZnVuZCBtb3JlIHRoYW4gaXQgaGFzIGNv" +
        "bGxlY3RlZCwgc28gdGhpcyBjb3VudGVyCmlzIHRoZSBoYXJkIGNhcCBgcmVmdW5kYCBlbmZvcmNlcy4AAAAACHJlZnVuZGVkAAAACwAAAIpOdW1iZXIgb2Ygc2VhdHMgdGhlIHN1YnNjcmliZXIgaXMgcGF5aW5nIGZvci4gYDFgIGZvciBub24tc2VhdCBwbGFucy4KYGFtb3VudGAgYWxyZWFkeSBlcXVhbHMgdGhlIHBlci1zZWF0IHByaWNlIG11bHRpcGxpZWQgYnkgdGhpcyB2YWx1ZS4AAAAAAAVzZWF0cwAAAAAAAAQAAAES" +
        "Rmlyc3QgbGVkZ2VyIHNlcXVlbmNlIGF0IHdoaWNoIHRoaXMgbWFuZGF0ZSBtYXkgYmUgY2hhcmdlZCAoIzUwOCkuCmBOb25lYCBtZWFucyB0aGUgbWFuZGF0ZSB3YXMgYWN0aXZlIGZyb20gY3JlYXRpb24uIEEgbWFuZGF0ZSB3aXRoIGEKZnV0dXJlIGFjdGl2YXRpb24gbGVkZ2VyIHJlamVjdHMgYGNoYXJnZWAgd2l0aCBgTm90WWV0QWN0aXZlYCBiZWZvcmUKdGhhdCBsZWRnZXIsIGFuZCBlbWl0cyBgTWFuZGF0ZUFjdGl2" +
        "YXRlZGAgb24gaXRzIGZpcnN0IHNldHRsZWQgY2hhcmdlLgAAAAAADHN0YXJ0X2xlZGdlcgAAA+gAAAAEAAAAJ0N1cnJlbnQgbGlmZWN5Y2xlIHN0YXRlIG9mIHRoZSBtYW5kYXRlLgAAAAAGc3RhdHVzAAAAAAfQAAAADU1hbmRhdGVTdGF0dXMAAAAAAAAxQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBwYXlpbmcgZm9yIHRoZSBtYW5kYXRlLgAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAOVRva2VuIGNvbnRyYWN0IGFkZHJl" +
        "c3MgaW4gd2hpY2ggcGF5bWVudHMgYXJlIGRlbm9taW5hdGVkLgAAAAAAAAV0b2tlbgAAAAAAABMAAABFVG90YWwgZGViaXRlZCBieSBzZXR0bGVkIGNoYXJnZXMgc28gZmFyLCB0aGUgZmlndXJlIGBtYXhfdG90YWxgIGNhcHMuAAAAAAAAC3RvdGFsX3NwZW50AAAAAAs=",
        "AAAAAQAAADVBIGZlZSBjaGFuZ2Ugd2FpdGluZyBmb3IgaXRzIGVmZmVjdGl2ZSBsZWRnZXIgKCM0MjYpLgAAAAAAAAAAAAAKUGVuZGluZ0ZlZQAAAAAAAgAAACpGaXJzdCBsZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggaXQgYXBwbGllcy4AAAAAAAxlZmZlY3RpdmVfYXQAAAAGAAAALVByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMgdGhhdCB3aWxsIGFwcGx5LgAAAAAAAAdmZWVfYnBzAAAAAAQ=",
        "AAAAAwAAAJdXaHkgYGNoYXJnZV9iYXRjaGAgc2tpcHBlZCBhIGR1ZSBtYW5kYXRlLCBjYXJyaWVkIGJ5IGBDaGFyZ2VTa2lwcGVkYCAoIzIyOSkuCkVuY29kZWQgYXMgaXRzIG51bWJlci4gQ29kZXMgYXJlIGFwcGVuZC1vbmx5OiBuZXZlciByZW51bWJlciBvciByZXVzZSBvbmUuAAAAAAAAAAAKU2tpcFJlYXNvbgAAAAAABAAAAENUaGUgdmF1bHQgYmFsYW5jZSB0aGlzIG1hbmRhdGUgbWF5IHNwZW5kIGRvZXMgbm90IGNv" +
        "dmVyIHRoZSBjaGFyZ2UuAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAAAEAAABQVGhlIHN1YnNjcmliZXIgcGF1c2VkIHRoZSBtYW5kYXRlLCBvciB0aGUgbWVyY2hhbnQgcGF1c2VkIGNoYXJnaW5nIGZvcgppdHMgcGxhbi4AAAAGUGF1c2VkAAAAAAACAAAAgFRoZSBjaGFyZ2Ugd291bGQgY3Jvc3MgdGhlIG1hbmRhdGUncyBjaGFyZ2Ugb3Igc3BlbmQgY2FwLCBpdHMgcm9sbGluZwpzcGVuZCBsaW1pdCAoIzQ4MCksIG9y" +
        "IHRoZSBzdWJzY3JpYmVyJ3MgdmF1bHQgc3BlbmQgbGltaXQuAAAABkNhcHBlZAAAAAAAAwAAADlBbnl0aGluZyBlbHNlOyBgQ2hhcmdlU2tpcHBlZC5lcnJvcl9jb2RlYCBoYXMgdGhlIGRldGFpbC4AAAAAAAAFT3RoZXIAAAAAAAAE",
        "AAAAAQAAAX9Sb2xsaW5nLXdpbmRvdyBzcGVuZGluZyBsaW1pdCBvbiBvbmUgbWFuZGF0ZSAoIzQ4MCkuCgpJbmRlcGVuZGVudCBvZiB0aGUgbWFuZGF0ZSdzIGBtYXhfdG90YWxgIChhIGxpZmV0aW1lIGNlaWxpbmcpIGFuZCBvZiB0aGUKdmF1bHQncyBwZXItYCh1c2VyLCB0b2tlbilgIGxpbWl0OiB0aGlzIG9uZSBjYXBzIGhvdyBtdWNoIGEgc2luZ2xlIG1hbmRhdGUKbWF5IHNldHRsZSBpbnNpZGUgYSB3aW5kb3cgb2Yg" +
        "bGVkZ2Vycywgc28gYSBtZXRlcmVkIHBsYW4gd2l0aCByYXBpZCByZXBlYXQKY2hhcmdlcyBjYW5ub3QgZHJhaW4gYSB2YXVsdCBpbiBhIGJ1cnN0LiBTdG9yZWQgaW4gYSBzaWRlIGtleSBzbyB0aGUKc2hhcmVkIGBNYW5kYXRlYCBsYXlvdXQgaXMgdW5jaGFuZ2VkLgAAAAAAAAAAClNwZW5kTGltaXQAAAAAAAIAAABCTW9zdCB0aGUgbWFuZGF0ZSBtYXkgc2V0dGxlIGluc2lkZSBvbmUgd2luZG93LiBgMGAgbWVhbnMgbm8g" +
        "bGltaXQuAAAAAAAGYW1vdW50AAAAAAALAAAAOFdpbmRvdyBsZW5ndGggaW4gbGVkZ2Vycy4gYDBgIG9ubHkgd2hlbiBgYW1vdW50YCBpcyBgMGAuAAAADndpbmRvd19sZWRnZXJzAAAAAAAE",
        "AAAAAQAAAMxSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGBjaGFyZ2VgIHdvdWxkIHBheSByaWdodCBub3cuCgpDbGllbnRzIHVzZSB0aGlzIGluc3RlYWQgb2YgcmVjb21wdXRpbmcgdGhlIG1lcmNoYW50L2ZlZSBzcGxpdCwgc28gYSBxdW90ZQpjYW4gbmV2ZXIgZGlzYWdyZWUgd2l0aCBzZXR0bGVtZW50IGJlY2F1c2Ugb2YgYSBkaWZmZXJlbnQgcm91bmRpbmcgcnVsZS4AAAAAAAAAC0NoYXJnZVF1b3RlAAAAAAcAAABC" +
        "VG90YWwgdGhlIHN1YnNjcmliZXIgd291bGQgYmUgZGViaXRlZDogdGhlIG1hbmRhdGUncyBmcm96ZW4gcHJpY2UuAAAAAAAGYW1vdW50AAAAAAALAAAAflRydWUgd2hlbiBgY2hhcmdlYCB3b3VsZCBwYXNzIGl0cyBzdGF0dXMsIGNhcCBhbmQgdGltaW5nIGNoZWNrcyByaWdodApub3cuIFZhdWx0IGJhbGFuY2UgaXMgbm90IGNvbnNpZGVyZWQsIG1hdGNoaW5nIGBpc19kdWVgLgAAAAAACmNoYXJnZWFibGUAAAAAAAEAAAA6" +
        "VW5peCBzZWNvbmRzIGF0IHdoaWNoIHRoZSBtYW5kYXRlIG5leHQgYmVjb21lcyBjaGFyZ2VhYmxlLgAAAAAABmR1ZV9hdAAAAAAABgAAAEJQcm90b2NvbCBmZWUsIHRydW5jYXRlZCB0byB3aG9sZSBzdHJvb3BzIGV4YWN0bHkgYXMgYGNoYXJnZWAgZG9lcy4AAAAAAANmZWUAAAAACwAAAERUaGUgbWVyY2hhbnQncyBzaGFyZSBhZnRlciBib3RoIHRoZSBwcm90b2NvbCBmZWUgYW5kIHRoZSBrZWVwZXIgdGlwLgAAAA9tZXJj" +
        "aGFudF9hbW91bnQAAAAACwAAALFVbml4IHNlY29uZHMgYXQgd2hpY2ggdGhlIHJldHJ5IHdpbmRvdyBjbG9zZXMsIGNvbXB1dGVkIGFzIGBkdWVfYXRgCnBsdXMgdGhlIGZyb3plbiB3aW5kb3cuIEVxdWFscyBgZHVlX2F0YCB3aGVuIHRoZXJlIGlzIG5vIHdpbmRvdywgc28gYQpjbGllbnQgY2FuIGFsd2F5cyBjb21wYXJlIG9uZSBkZWFkbGluZS4AAAAAAAAIcmV0cnlfYXQAAAAGAAAAhkxlZGdlci1jb3VudCByZXRyeSB3" +
        "aW5kb3cgZnJvemVuIGludG8gdGhlIG1hbmRhdGUgYXQgc2lnbi11cCAoIzM0MykuCmBOb25lYCBtZWFucyBhIGZhaWxlZCBjaGFyZ2UgbWF5IGJlIGZsYWdnZWQgYXMgc29vbiBhcyBpdCBpcyBkdWUuAAAAAAAUcmV0cnlfd2luZG93X2xlZGdlcnMAAAPoAAAABA==",
        "AAAAAQAAAIVWYWx1ZXMgZnJvbSBhIHNldHRsZWQgY2hhcmdlLiBgbWVyY2hhbnRfYW1vdW50YCBtYXRjaGVzIGBDaGFyZ2VkLmFtb3VudGA6CnRoZSBtZXJjaGFudCdzIHNoYXJlIGFmdGVyIHRoZSBwcm90b2NvbCBmZWUgYW5kIGtlZXBlciB0aXAuAAAAAAAAAAAAAAxDaGFyZ2VSZXN1bHQAAAAFAAAASFRvdGFsIG51bWJlciBvZiBjaGFyZ2VzIGNvbXBsZXRlZCB1bmRlciB0aGlzIG1hbmRhdGUgaW5jbHVkaW5nIHRoaXMg" +
        "b25lLgAAAAxjaGFyZ2VzX21hZGUAAAAEAAAARFdoZXRoZXIgdGhlIG1hbmRhdGUgaGFzIHJlYWNoZWQgaXRzIGNoYXJnZSBjYXAgYW5kIGlzIG5vdyBjb21wbGV0ZWQuAAAACWNvbXBsZXRlZAAAAAAAAAEAAAAlUHJvdG9jb2wgZmVlIGNvbGxlY3RlZCBvbiB0aGUgY2hhcmdlLgAAAAAAAANmZWUAAAAACwAAAEdBbW91bnQgdHJhbnNmZXJyZWQgdG8gdGhlIG1lcmNoYW50IGFmdGVyIGZlZSBhbmQga2VlcGVyIHRpcCBkZWR1" +
        "Y3Rpb25zLgAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAA5VGltZXN0YW1wIGluIFVuaXggc2Vjb25kcyB3aGVuIHRoZSBuZXh0IGNoYXJnZSBmYWxscyBkdWUuAAAAAAAAC25leHRfY2hhcmdlAAAAAAY=",
        "AAAAAQAAASJFc3RpbWF0ZWQgZW5kIG9mIGEgY2FwcGVkIG1hbmRhdGUsIGluIHRoZSB1bml0cyBhIFVJIG5lZWRzIHdpdGhvdXQgZXh0cmEKbWF0aCAoIzI4NykuIGB0aW1lc3RhbXBgIGlzIFVuaXggc2Vjb25kcyAoZm9ybWF0IGl0IGFzIElTTy04NjAxIGNsaWVudApzaWRlKSwgYGxlZGdlcmAgdGhlIGxlZGdlciBzZXF1ZW5jZSB0aGF0IHRpbWUgaXMgZXhwZWN0ZWQgdG8gbGFuZCBpbiwgYW5kCmBwZXJpb2RzX3JlbWFp" +
        "bmluZ2AgaG93IG1hbnkgYmlsbGluZyBwZXJpb2RzIHNlcGFyYXRlIG5vdyBmcm9tIHRoYXQgZW5kLgAAAAAAAAAAAAxFc3RpbWF0ZWRFbmQAAAAEAAAAekxlZGdlciBzZXF1ZW5jZSBleHBlY3RlZCBhdCBgdGltZXN0YW1wYCwgYXNzdW1pbmcKYFNFQ09ORFNfUEVSX0xFREdFUmAtc2Vjb25kIGxlZGdlcnMuIE5ldmVyIGVhcmxpZXIgdGhhbiB0aGUgY3VycmVudCBvbmUuAAAAAAAGbGVkZ2VyAAAAAAAEAAAAX1dob2xlIGJp" +
        "bGxpbmcgcGVyaW9kcyBmcm9tIG5vdyB1bnRpbCBgdGltZXN0YW1wYCwgcm91bmRlZCB1cC4gWmVybyBvbmNlCnRoZSBlbmQgaXMgaW4gdGhlIHBhc3QuAAAAABFwZXJpb2RzX3JlbWFpbmluZwAAAAAAAAYAAAAzQ2hhcmdlcyBzdGlsbCB0byBiZSBtYWRlIGJlZm9yZSB0aGUgY2FwIGlzIHJlYWNoZWQuAAAAABFyZW1haW5pbmdfY2hhcmdlcwAAAAAAAAQAAABIVW5peCBzZWNvbmRzIG9mIHRoZSBmaW5hbCBzY2hlZHVsZWQg" +
        "KG9yLCBvbmNlIGNvbXBsZXRlZCwgYWN0dWFsKSBjaGFyZ2UuAAAACXRpbWVzdGFtcAAAAAAAAAY=",
        "AAAAAQAAADtGcm96ZW4gYmlsbGluZyB0ZXJtcyBhbmQgY3VycmVudCBwYXVzZSBzdGF0ZSBmb3IgYSBtYW5kYXRlLgAAAAAAAAAADE1hbmRhdGVUZXJtcwAAAAwAAAAxQW1vdW50IGNoYXJnZWQgZm9yIGVhY2ggc2NoZWR1bGVkIGJpbGxpbmcgcGVyaW9kLgAAAAAAAAZhbW91bnQAAAAAAAsAAAA2TWF4aW11bSBhbW91bnQgb2YgYSBwZW5kaW5nIG9uZS1vZmYgY2hhcmdlICgwID0gbm9uZSkuAAAAAAAQZXh0cmFfY2hhcmdl" +
        "X2NhcAAAAAsAAABBUHJvdG9jb2wgZmVlIGluIGJhc2lzIHBvaW50cywgZnJvemVuIHdoZW4gdGhlIG1hbmRhdGUgd2FzIG9wZW5lZC4AAAAAAAAHZmVlX2JwcwAAAAAEAAAAKk1heGltdW0gbnVtYmVyIG9mIGNoYXJnZXMgKDAgPSB1bmxpbWl0ZWQpLgAAAAAAC21heF9jaGFyZ2VzAAAAAAQAAAA7TWF4aW11bSBjb250aW51b3VzIHBhdXNlIGxlbmd0aCBpbiBzZWNvbmRzICgwID0gdW5saW1pdGVkKS4AAAAADm1heF9wYXVz" +
        "ZV9zZWNzAAAAAAAGAAAAJ01heGltdW0gbGlmZXRpbWUgZGViaXQgKDAgPSB1bmxpbWl0ZWQpLgAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAIRNaW5pbXVtIG51bWJlciBvZiBiaWxsaW5nIHBlcmlvZHMgdG8gY29tcGxldGUgYmVmb3JlIHN1YnNjcmliZXIKY2FuY2VsbGF0aW9uLiBNYW5kYXRlcyBvcGVuZWQgYmVmb3JlIHRoaXMgZmllbGQgZXhpc3RlZCBkZWNvZGUgdG8gMC4AAAASbWluaW11bV9jb21taXRtZW50AAAAAAAE" +
        "AAAANlVuaXggc2Vjb25kcyB3aGVuIHRoZSBuZXh0IHNjaGVkdWxlZCBjaGFyZ2UgZmFsbHMgZHVlLgAAAAAAC25leHRfY2hhcmdlAAAAAAYAAADfRXN0aW1hdGVkIGxlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCBgbmV4dF9jaGFyZ2VgIGFycml2ZXMsIGFzc3VtaW5nCmBTRUNPTkRTX1BFUl9MRURHRVJgLXNlY29uZCBsZWRnZXJzICgjMzYwKS4gVGhpcyBpcyB0aGUgbGVkZ2VyIGF0IHdoaWNoCmBjaGFyZ2VgIHdvdWxkIGFj" +
        "Y2VwdCB0aGUgbmV4dCBjaGFyZ2UgYXMgZHVlLiBOZXZlciBlYXJsaWVyIHRoYW4gdGhlCmN1cnJlbnQgbGVkZ2VyLgAAAAASbmV4dF9jaGFyZ2VfbGVkZ2VyAAAAAAAEAAAALFdoZXRoZXIgYSBwYXVzZSBjdXJyZW50bHkgcHJldmVudHMgY2hhcmdpbmcuAAAABnBhdXNlZAAAAAAAAQAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABgAAAB1QbGFuIHRlcm1zIGNvcGllZCBhdCBzaWduLXVw" +
        "LgAAAAAAAA1wbGFuX3NuYXBzaG90AAAAAAAH0AAAAAxQbGFuU25hcHNob3Q=",
        "AAAAAQAAAI1QbGFuIHRlcm1zIGNhcHR1cmVkIHdoZW4gYSBtYW5kYXRlIGlzIG9wZW5lZCBvciB1cGdyYWRlZC4gVGhlIHJlZ2lzdHJ5J3MKbXV0YWJsZSBzdGF0ZSAoc3VjaCBhcyBjaGFyZ2luZyBwYXVzZSBzdGF0dXMpIHJlbWFpbnMgYXV0aG9yaXRhdGl2ZS4AAAAAAAAAAAAADFBsYW5TbmFwc2hvdAAAAAMAAAAgVG90YWwgY2hhcmdlIHBlciBiaWxsaW5nIHBlcmlvZC4AAAAGYW1vdW50AAAAAAALAAAAOVBsYW4gbmFt" +
        "ZSBhdCB0aGUgdGltZSB0aGUgc3Vic2NyaWJlciBhZ3JlZWQgdG8gaXRzIHRlcm1zLgAAAAAAAARuYW1lAAAAEAAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABg==",
        "AAAAAgAAACtMaWZlY3ljbGUgc3RhdHVzIG9mIGEgc3Vic2NyaXB0aW9uIG1hbmRhdGUuAAAAAAAAAAANTWFuZGF0ZVN0YXR1cwAAAAAAAAUAAAAAAAAAFENoYXJnZWFibGUgd2hlbiBkdWUuAAAABkFjdGl2ZQAAAAAAAAAAADJUZW1wb3JhcmlseSBub3QgY2hhcmdlYWJsZS4gU3Vic2NyaWJlciBjYW4gcmVzdW1lLgAAAAAABlBhdXNlZAAAAAAAAAAAACtUZXJtaW5hdGVkIGJ5IHRoZSBzdWJzY3JpYmVyLiBJcnJldmVyc2li" +
        "bGUuAAAAAAlDYW5jZWxsZWQAAAAAAAAAAAAAM1JlYWNoZWQgYG1heF9jaGFyZ2VzYCBvciBgbWF4X3RvdGFsYC4gSXJyZXZlcnNpYmxlLgAAAAAJQ29tcGxldGVkAAAAAAAAAAAAAHxEdWUgYnV0IHZhdWx0IGJhbGFuY2UgaW5zdWZmaWNpZW50OyBwZW5kaW5nIGNhbmNlbGxhdGlvbiAoIzM0KS4KQSBzdWNjZXNzZnVsIGBjaGFyZ2VgIHdoaWxlIGluIHRoaXMgc3RhdGUgcmVzdG9yZXMgYEFjdGl2ZWAuAAAAB1Bhc3REdWUA",
        "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNlbWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUg" +
        "bmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==",
        "AAAAAgAAACBIb3cgYSBkaXNwdXRlIHdhcyBjbG9zZWQgKCM0ODMpLgAAAAAAAAAORGlzcHV0ZU91dGNvbWUAAAAAAAIAAAAAAAAAT1RoZSBtZXJjaGFudCBhbnN3ZXJlZCB3aXRoIGByZXNvbHZlX2Rpc3B1dGVgOyB0aGUgbWFuZGF0ZSBtYXkgYmUKY2hhcmdlZCBhZ2Fpbi4AAAAACFJlc29sdmVkAAAAAAAAAKxUaGUgcmVzb2x1dGlvbiB0aW1lb3V0IHBhc3NlZCB3aXRoIG5vIG1lcmNoYW50IGFuc3dlci4gVGhlIG1hbmRh" +
        "dGUgaXMKY2FuY2VsbGVkIHNvIG5vIGZ1cnRoZXIgY2hhcmdlIGNhbiBzZXR0bGUsIGFuZCBub3RoaW5nIG1vcmUgY2FuIGxlYXZlCnRoZSBzdWJzY3JpYmVyJ3MgdmF1bHQgdW5kZXIgaXQuAAAACFRpbWVkT3V0",
        "AAAAAQAAAIRTdW1tYXJ5IG9mIGEgbWFuZGF0ZSBmb3IgbGlzdCB2aWV3cy4gQ29udGFpbnMgdGhlIGZpZWxkcyBhIHdhbGxldCBuZWVkcyB0bwpkaXNwbGF5IGEgc3Vic2NyaXB0aW9uIHdpdGhvdXQgZmV0Y2hpbmcgdGhlIGZ1bGwgbWFuZGF0ZS4AAAAAAAAADk1hbmRhdGVTdW1tYXJ5AAAAAAALAAAAGkFtb3VudCBjaGFyZ2VkIHBlciBwZXJpb2QuAAAAAAAGYW1vdW50AAAAAAALAAAAL051bWJlciBvZiBjaGFyZ2VzIHN1" +
        "Y2Nlc3NmdWxseSBleGVjdXRlZCBzbyBmYXIuAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAIVVuaXF1ZSBpZGVudGlmaWVyIG9mIHRoZSBtYW5kYXRlLgAAAAAAAAJpZAAAAAAABgAAACpNYXhpbXVtIG51bWJlciBvZiBjaGFyZ2VzICgwID0gdW5saW1pdGVkKS4AAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAALk1lcmNoYW50IHJlY2VpdmluZyBwYXltZW50IHVuZGVyIHRoaXMgbWFuZGF0ZS4AAAAAAAhtZXJjaGFudAAAABMAAAAs" +
        "VW5peCBzZWNvbmRzIHdoZW4gdGhlIG5leHQgY2hhcmdlIGZhbGxzIGR1ZS4AAAALbmV4dF9jaGFyZ2UAAAAABgAAAJVFc3RpbWF0ZWQgbGVkZ2VyIHNlcXVlbmNlIGF0IHdoaWNoIGBuZXh0X2NoYXJnZWAgYXJyaXZlcywgYXNzdW1pbmcKYFNFQ09ORFNfUEVSX0xFREdFUmAtc2Vjb25kIGxlZGdlcnMgKCMzNjApLiBOZXZlciBlYXJsaWVyIHRoYW4gdGhlCmN1cnJlbnQgbGVkZ2VyLgAAAAAAABJuZXh0X2NoYXJnZV9sZWRn" +
        "ZXIAAAAAAAQAAAAaQmlsbGluZyBwZXJpb2QgaW4gc2Vjb25kcy4AAAAAAAZwZXJpb2QAAAAAAAYAAAAoUGxhbiBJRCB0aGlzIG1hbmRhdGUgd2FzIG9wZW5lZCBhZ2FpbnN0LgAAAAdwbGFuX2lkAAAAAAYAAAAnQ3VycmVudCBsaWZlY3ljbGUgc3RhdGUgb2YgdGhlIG1hbmRhdGUuAAAAAAZzdGF0dXMAAAAAB9AAAAANTWFuZGF0ZVN0YXR1cwAAAAAAADlUb2tlbiBjb250cmFjdCBhZGRyZXNzIGluIHdoaWNoIHBheW1lbnRz" +
        "IGFyZSBkZW5vbWluYXRlZC4AAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAAClSZWFkLW9ubHkgcHJldmlldyBvZiBhbiBgdXBncmFkZWAgKCM0MjcpLgAAAAAAAAAAAAAOUHJvcmF0aW9uUXVvdGUAAAAAAAMAAAB8V2hhdCB0aGUgc3Vic2NyaWJlciBpcyBkZWJpdGVkIG9uIHVwZ3JhZGluZyBub3c6IHRoZSBwcmljZSBkaWZmZXJlbmNlCmZvciB0aGUgcmVzdCBvZiB0aGUgY3VycmVudCBwZXJpb2QuIDAgZm9yIGEgZG93bmdyYWRlLgAAAAlkZWJpdF9ub3cAAAAAAAALAAAAQlVuaXggc2Vj" +
        "b25kcyBvZiB0aGUgbmV4dCBjaGFyZ2UsIHRoZSBmaXJzdCBhdCBgbmV3X3BlcmlvZF9hbW91bnRgLgAAAAAADGVmZmVjdGl2ZV9hdAAAAAYAAAA8VGhlIG5ldyBwbGFuJ3MgcHJpY2UgcGVyIHBlcmlvZCwgYmVmb3JlIGFueSBhY3RpdmUgZGlzY291bnQuAAAAEW5ld19wZXJpb2RfYW1vdW50AAAAAAAACw==",
        "AAAAAQAAAEFFeGFjdCBzZXR0bGVtZW50IHJlY2lwaWVudHMgYW5kIGFtb3VudHMgZm9yIGEgcHJvc3BlY3RpdmUgY2hhcmdlLgAAAAAAAAAAAAAQQ2hhcmdlU2ltdWxhdGlvbgAAAA0AAAApVG90YWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2NyaWJlci4AAAAAAAAGYW1vdW50AAAAAAALAAAAR1doZXRoZXIgdGltaW5nLCBzdGF0dXMsIGNhcHMgYW5kIGNvbmZpZ3VyZWQgcGF1c2VzIHBlcm1pdCBjaGFyZ2luZyBu" +
        "b3cuAAAAAApjaGFyZ2VhYmxlAAAAAAABAAAAKFVuaXggc2Vjb25kcyBhdCB3aGljaCB0aGUgY2hhcmdlIGlzIGR1ZS4AAAAGZHVlX2F0AAAAAAAGAAAADVByb3RvY29sIGZlZS4AAAAAAAADZmVlAAAAAAsAAAAjQWRkcmVzcyByZWNlaXZpbmcgdGhlIHByb3RvY29sIGZlZS4AAAAABmZlZV90bwAAAAAAEwAAADFQcm9wb3NlZCBrZWVwZXIgYWRkcmVzcyBhbmQgcmVjaXBpZW50IG9mIGFueSB0aXAuAAAAAAAABmtlZXBlcgAA" +
        "AAAAEwAAADlNZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBmZWVzLCBrZWVwZXIgdGlwIGFuZCByZWZlcnJhbC4AAAAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAArQWRkcmVzcyByZWNlaXZpbmcgdGhlIG1lcmNoYW50J3MgbmV0IHNoYXJlLgAAAAAGcGF5b3V0AAAAAAATAAAAMlJlZmVycmFsIHBheW1lbnQgKHplcm8gd2hlbiB0aGVyZSBpcyBubyByZWZlcnJlcikuAAAAAAAIcmVmZXJyYWwAAAALAAAAG1JlZmVycmFs" +
        "IHJlY2lwaWVudCwgaWYgYW55LgAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAADBTdWJzY3JpYmVyIHdob3NlIHZhdWx0IGJhbGFuY2Ugd291bGQgYmUgZGViaXRlZC4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAtLZWVwZXIgdGlwLgAAAAADdGlwAAAAAAsAAAAaVG9rZW4gdXNlZCBmb3IgdGhlIGNoYXJnZS4AAAAAAAV0b2tlbgAAAAAAABM=",
        "AAAAAQAAADdPdXRjb21lIG9mIG9uZSBtYW5kYXRlIGluIGEgYGNoYXJnZV9iYXRjaGAgY2FsbCAoIzQyNCkuAAAAAAAAAAARQmF0Y2hDaGFyZ2VSZXN1bHQAAAAAAAADAAAAIFdoZXRoZXIgdGhlIG1hbmRhdGUgd2FzIGNoYXJnZWQuAAAAB2NoYXJnZWQAAAAAAQAAAD9UaGUgYEVycm9yYCBjb2RlIHRoYXQgc3RvcHBlZCB0aGUgY2hhcmdlLCBvciAwIGlmIGl0IHN1Y2NlZWRlZC4AAAAACmVycm9yX2NvZGUAAAAAAAQAAAAc" +
        "TWFuZGF0ZSB0aGlzIG91dGNvbWUgaXMgZm9yLgAAAAptYW5kYXRlX2lkAAAAAAAG",
        "AAAABQAAADdFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIGNoYXJnZSBpcyBzdWNjZXNzZnVsbHkgZXhlY3V0ZWQuAAAAAAAAAAAHQ2hhcmdlZAAAAAABAAAAB2NoYXJnZWQAAAAADQAAABpJRCBvZiB0aGUgY2hhcmdlZCBtYW5kYXRlLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAIkFjY291bnQgb2YgdGhlIHN1YnNjcmliZXIgZGViaXRlZC4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAACFBY2NvdW50IG9mIHRoZSBt" +
        "ZXJjaGFudCBjcmVkaXRlZC4AAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAK5TRVAtNDEgdG9rZW4gdGhhdCBgYW1vdW50YCwgYGZlZWAgYW5kIGB0aXBgIGFyZSBkZW5vbWluYXRlZCBpbi4gV2l0aG91dAppdCBhbiBpbmRleGVyIG11c3Qgam9pbiBvbiB0aGUgbWFuZGF0ZSB0byB0b3RhbCByZXZlbnVlIHBlciB0b2tlbiwgYW5kCmNhbm5vdCBkbyBzbyBmcm9tIGV2ZW50cyBhbG9uZS4AAAAAAAV0b2tlbgAAAAAAABMAAAAA" +
        "AAAAOU1lcmNoYW50IHNoYXJlIGFmdGVyIHRoZSBwcm90b2NvbCBmZWUgYW5kIHRoZSBrZWVwZXIgdGlwLgAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAFlByb3RvY29sIGZlZSBkZWR1Y3RlZC4AAAAAAANmZWUAAAAACwAAAAAAAACHUGFpZCB0byBga2VlcGVyYCBvdXQgb2YgdGhlIG1lcmNoYW50IHNoYXJlLiBUaGUgc3Vic2NyaWJlcidzIHRvdGFsIGRlYml0CmlzIGBhbW91bnQgKyBmZWUgKyB0aXBgIGV4YWN0bHkgYXMg" +
        "aXQgd2FzIGJlZm9yZSB0aXBzIGV4aXN0ZWQuAAAAAAN0aXAAAAAACwAAAAAAAAA2QWNjb3VudCB0aGF0IHNldHRsZWQgdGhpcyBjaGFyZ2UgYW5kIHJlY2VpdmVkIHRoZSB0aXAuAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAADVUb3RhbCBudW1iZXIgb2YgY2hhcmdlcyBjb21wbGV0ZWQgdW5kZXIgdGhpcyBtYW5kYXRlLgAAAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAAAAAAC5Vbml4IHRpbWVzdGFtcCB3aGVuIHRoZSBuZXh0" +
        "IGNoYXJnZSBmYWxscyBkdWUuAAAAAAALbmV4dF9jaGFyZ2UAAAAABgAAAAAAAABiUmVmZXJyYWwgc2hhcmUgcGFpZCB0byBgcmVmZXJyZXJgIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZSwgMCB3aGVuCnRoZSBtYW5kYXRlIGhhcyBubyByZWZlcnJlci4AAAAAAAhyZWZlcnJhbAAAAAsAAAAAAAAAKEFjY291bnQgcGFpZCB0aGUgcmVmZXJyYWwgc2hhcmUsIGlmIGFueS4AAAAIcmVmZXJyZXIAAAPoAAAAEwAAAAAAAAA5" +
        "TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAARtBIG1lcmNoYW50IHJlZnVuZGVkIHBhcnQgb2Ygd2hhdCBpdCBjb2xsZWN0ZWQgZm9yIGEgbWFuZGF0ZS4gVGhlIGV2ZW50CmxpbmtzIHRoZSByZWZ1bmQgdG8gdGhlIG1hbmRhdGUsIHNvIGJvdGggc2lkZXMgY2FuIHByb3ZlIGEgcmVmdW5kIGZyb20KY2hhaW4gZGF0YSBhbG9uZS4gYHJlZnVuZGVkX3RvdGFsYCBpcyB0aGUgcnVubmluZyB0b3RhbCByZWZ1bmRlZCBvbiB0aGlzCm1hbmRhdGUsIHdoaWNoIGlz" +
        "IHdoYXQgdGhlIGNvbnRyYWN0IGNhcHMgYXQgdGhlIG1lcmNoYW50J3MgcmVjZWlwdHMuAAAAAAAAAAAIUmVmdW5kZWQAAAABAAAACHJlZnVuZGVkAAAABgAAABtJRCBvZiB0aGUgcmVmdW5kZWQgbWFuZGF0ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAI1N1YnNjcmliZXIgd2hvIHJlY2VpdmVkIHRoZSByZWZ1bmQuAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAAB9NZXJjaGFudCB3aG8gaXNzdWVkIHRoZSByZWZ1" +
        "bmQuAAAAAAhtZXJjaGFudAAAABMAAAABAAAALFJlZnVuZCBhbW91bnQgdHJhbnNmZXJyZWQgaW4gdGhpcyBvcGVyYXRpb24uAAAABmFtb3VudAAAAAAACwAAAAAAAAAyQ3VtdWxhdGl2ZSBhbW91bnQgcmVmdW5kZWQgb24gdGhpcyBtYW5kYXRlIHNvIGZhci4AAAAAAA5yZWZ1bmRlZF90b3RhbAAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAA" +
        "AAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAXhFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIG1vdmVzIGEgbWFuZGF0ZSBvbnRvIGEgZGlmZmVyZW50IHBsYW4uCgpgY2hhcmdlZGAgaXMgdGhlIHByb3JhdGVkIGRpZmZlcmVuY2UgY29sbGVjdGVkIGZvciB0aGUgcGFydCBvZiB0aGUKY3VycmVudCBwZXJpb2QgdGhhdCB3YXMgc3RpbGwgYWhlYWQ7IGl0IGlzIHplcm8gZm9yIGEgZG93bmdyYWRlLCB3aGljaAp0YWtlcyBlZmZlY3QgYXQgdGhlIG5leHQgY2hh" +
        "cmdlIGFuZCBuZXZlciByZWZ1bmRzIGFueXRoaW5nLiBUaGUgZXZlbnQKY2FycmllcyB0aGUgb2xkIGFuZCB0aGUgbmV3IHRlcm1zIHNvIGFuIGluZGV4ZXIgY2FuIHNob3cgdGhlIGNoYW5nZQp3aXRob3V0IGEgZm9sbG93LXVwIGNvbnRyYWN0IHJlYWQuAAAAAAAAAAhVcGdyYWRlZAAAAAEAAAAIdXBncmFkZWQAAAALAAAAG0lEIG9mIHRoZSB1cGdyYWRlZCBtYW5kYXRlLgAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAY" +
        "U3Vic2NyaWJlciB3aG8gdXBncmFkZWQuAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAALU1lcmNoYW50IHJlY2VpdmluZyBwYXltZW50IHVuZGVyIHRoZSBtYW5kYXRlLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAEVByZXZpb3VzIHBsYW4gSUQuAAAAAAAAC29sZF9wbGFuX2lkAAAAAAYAAAAAAAAADE5ldyBwbGFuIElELgAAAAtuZXdfcGxhbl9pZAAAAAAGAAAAAAAAADlUaGUgcHJpY2UgdGhlIG1hbmRhdGUgcGFpZCBw" +
        "ZXIgcGVyaW9kIGJlZm9yZSB0aGUgdXBncmFkZS4AAAAAAAAKb2xkX2Ftb3VudAAAAAAACwAAAAAAAAA6VGhlIHByaWNlIHRoZSBtYW5kYXRlIHBheXMgcGVyIHBlcmlvZCBmcm9tIHRoZSB1cGdyYWRlIG9uLgAAAAAACm5ld19hbW91bnQAAAAAAAsAAAAAAAAASkRpZmZlcmVuY2UgY29sbGVjdGVkIG5vdywgcHJvcmF0ZWQgYW5kIHJvdW5kZWQgZG93bi4gWmVybyBmb3IgYQpkb3duZ3JhZGUuAAAAAAAHY2hhcmdlZAAAAAAL" +
        "AAAAAAAAACJUaGUgbmV3IHBsYW4ncyBwZXJpb2QsIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAAD1XaGVuIHRoZSBuZXh0IGNoYXJnZSBmYWxscyBkdWUuIFRoZSB1cGdyYWRlIGRvZXMgbm90IG1vdmUgaXQuAAAAAAAAC25leHRfY2hhcmdlAAAAAAYAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAA" +
        "AAAAAg==",
        "AAAABQAAACxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNhbmNlbHMgYSBtYW5kYXRlLgAAAAAAAAAJQ2FuY2VsbGVkAAAAAAAAAQAAAAljYW5jZWxsZWQAAAAAAAAFAAAAHElEIG9mIHRoZSBjYW5jZWxsZWQgbWFuZGF0ZS4AAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAoQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciB3aG8gY2FuY2VsbGVkLgAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAADZUb3RhbCBudW1iZXIgb2Yg" +
        "Y2hhcmdlcyBjb21wbGV0ZWQgYmVmb3JlIGNhbmNlbGxhdGlvbi4AAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAAAAAAPJXaHkgdGhlIHN1YnNjcmliZXIgbGVmdCwgYXMgb25lIG9mIHRoZSBkb2N1bWVudGVkIGBDQU5DRUxfUkVBU09OXypgCmNvZGVzLiBgMGAgbWVhbnMgbm8gcmVhc29uIGdpdmVuLCB3aGljaCBpcyB3aGF0IGBjYW5jZWxgIGFuZApgY2FuY2VsX3BhZ2VgIGVtaXQuIENhcnJpZWQgb24gdGhlIHdpcmUgc28g" +
        "YSBtZXJjaGFudCBjYW4gY29tcHV0ZQpjaHVybiB3aXRob3V0IGEgY29udHJhY3QgcmVhZCBwZXIgY2FuY2VsbGF0aW9uLgAAAAAABnJlYXNvbgAAAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAIZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNjaGVkdWxlcyBhIHByb3RvY29sIGZlZSBjaGFuZ2UgKCM0MjYpLiBBIGxhdGVyCmBGZWVQZW5kaW5nYCByZXBsYWNlcyBhbiBlYXJsaWVyIG9uZSB0aGF0IGhhcyBub3QgdGFrZW4gZWZmZWN0LgAAAAAAAAAAAApGZWVQZW5kaW5nAAAAAAABAAAAC2ZlZV9wZW5kaW5nAAAAAAUAAAAoQWRtaW4gYWNjb3VudCB0aGF0IHNjaGVkdWxlZCB0aGUgY2hhbmdlLgAAAAVhZG1p" +
        "bgAAAAAAABMAAAABAAAAO1Byb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMgaW4gZm9yY2UgdW50aWwgYGVmZmVjdGl2ZV9hdGAuAAAAAAtvbGRfZmVlX2JwcwAAAAAEAAAAAAAAADRQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzIGZyb20gYGVmZmVjdGl2ZV9hdGAgb24uAAAAC25ld19mZWVfYnBzAAAAAAQAAAAAAAAAM0ZpcnN0IGxlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgbmV3IGZlZSBhcHBsaWVzLgAAAAAM" +
        "ZWZmZWN0aXZlX2F0AAAABgAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAD1FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIG9wZW5zIGEgbmV3IG1hbmRhdGUgYWdhaW5zdCBhIHBsYW4uAAAAAAAAAAAAAApTdWJzY3JpYmVkAAAAAAABAAAACnN1YnNjcmliZWQAAAAAABIAAAAvVW5pcXVlIGlkZW50aWZpZXIgb2YgdGhlIG5ld2x5IGNyZWF0ZWQgbWFuZGF0ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAGkFjY291bnQgb2YgdGhlIHN1YnNjcmliZXIuAAAAAAAKc3Vic2NyaWJlcgAA" +
        "AAAAEwAAAAEAAAAYQWNjb3VudCBvZiB0aGUgbWVyY2hhbnQuAAAACG1lcmNoYW50AAAAEwAAAAEAAAAdSUQgb2YgdGhlIHBsYW4gc3Vic2NyaWJlZCB0by4AAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAACJBbW91bnQgY2hhcmdlZCBwZXIgYmlsbGluZyBwZXJpb2QuAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAABpCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAAsVW5peCB0aW1lc3Rh" +
        "bXAgd2hlbiB0aGUgZmlyc3QgY2hhcmdlIGlzIGR1ZS4AAAALbmV4dF9jaGFyZ2UAAAAABgAAAAAAAACCMCBtZWFucyBvcGVuLWVuZGVkLiBDYXJyaWVkIGluIHRoZSBldmVudCBzbyBpbmRleGVycyBkbyBub3QgaGF2ZSB0bwptYWtlIGEgZm9sbG93LXVwIGNvbnRyYWN0IHJlYWQgdG8gbGVhcm4gYSBtYW5kYXRlJ3Mgc3BlbmQgY2FwLgAAAAAAC21heF9jaGFyZ2VzAAAAAAQAAAAAAAAAEzAgbWVhbnMgb3Blbi1lbmRlZC4A" +
        "AAAACW1heF90b3RhbAAAAAAAAAsAAAAAAAAAO1RoZSBmZWUgcmF0ZSBmcm96ZW4gaW50byB0aGlzIG1hbmRhdGUsIGZvciB0aGUgc2FtZSByZWFzb24uAAAAAAdmZWVfYnBzAAAAAAQAAAAAAAAAPVRoZSBrZWVwZXIgdGlwIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSwgZm9yIHRoZSBzYW1lIHJlYXNvbi4AAAAAAAAKa2VlcGVyX2JwcwAAAAAABAAAAAAAAAAuVGhlIHJlZmVycmVyIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0" +
        "ZSwgaWYgYW55LgAAAAAACHJlZmVycmVyAAAD6AAAABMAAAAAAAAAVFRoZSByZWZlcnJhbCByYXRlIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSwgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZQptZXJjaGFudCdzIHNoYXJlLgAAAAxyZWZlcnJhbF9icHMAAAAEAAAAAAAAADtNaW5pbXVtIG51bWJlciBvZiBiaWxsaW5nIHBlcmlvZHMgZnJvemVuIGludG8gdGhpcyBtYW5kYXRlLgAAAAASbWluaW11bV9jb21taXRtZW50AAAAAAAE" +
        "AAAAAAAAAHVGaXJzdCBsZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggdGhlIG1hbmRhdGUgbWF5IGJlIGNoYXJnZWQgKCM1MDgpLCBvcgpgTm9uZWAgd2hlbiB0aGUgbWFuZGF0ZSBpcyBhY3RpdmUgZnJvbSBjcmVhdGlvbi4AAAAAAAAMc3RhcnRfbGVkZ2VyAAAD6AAAAAQAAAAAAAAAdUZyZWUgdHJpYWwgbGVuZ3RoIGluIHNlY29uZHMgZnJvemVuIGZyb20gdGhlIHBsYW4gKCMyMTcpLiBgMGAgbWVhbnMgbm8KdHJpYWwsIHNv" +
        "IGBuZXh0X2NoYXJnZWAgZXF1YWxzIHRoZSBzdGFydCB0aW1lLgAAAAAAABF0cmlhbF9wZXJpb2Rfc2VjcwAAAAAAAAYAAAAAAAAAWk9uZS10aW1lIHNldHVwIGZlZSBmcm96ZW4gZnJvbSB0aGUgcGxhbiAoIzIxNyksIGFkZGVkIHRvIHRoZSBmaXJzdApjaGFyZ2UuIGAwYCBtZWFucyBub25lLgAAAAAACXNldHVwX2ZlZQAAAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NI" +
        "RU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAkpNZXJjaGFudCBub3RpZmljYXRpb24gaG9vayAoIzI5Nik6IGVtaXR0ZWQgdGhlIGZpcnN0IHRpbWUgYSBkdWUgbWFuZGF0ZSdzCmNoYXJnZSBmYWlscywgc28gb2ZmLWNoYWluIGR1bm5pbmcgY2FuIHJlYWN0IHByb21wdGx5LgoKQSBmYWlsZWQgYGNoYXJnZWAgaXMgcm9sbGVkIGJhY2sgdG9nZXRoZXIgd2l0aCBhbnkgZXZlbnQgaXQgd291bGQgZW1pdCwgc28KdGhlIGZhaWx1cmUgaXMgcmVjb3JkZWQgYnkg" +
        "YGZsYWdfZmFpbGVkX2NoYXJnZWAsIHdoaWNoIHByb3ZlcyBvbiBjaGFpbiB0aGF0CnRoZSBjaGFyZ2Ugd291bGQgZmFpbCByaWdodCBub3cuIFRoZSBldmVudCBmaXJlcyBvbmNlIHBlciBydW4gb2YgZmFpbHVyZXM6CmZ1cnRoZXIgZmxhZ3MgYXJlIG5vLW9wcyB1bnRpbCBhIHN1Y2Nlc3NmdWwgYGNoYXJnZWAgY2xlYXJzIHRoZSBydW4sIGFmdGVyCndoaWNoIHRoZSBuZXh0IGZhaWx1cmUgbm90aWZpZXMgYWdhaW4uCgpg" +
        "bWVyY2hhbnRgIGlzIGEgdG9waWMgc28gYSBtZXJjaGFudCdzIGR1bm5pbmcgc2VydmljZSBjYW4gc3Vic2NyaWJlIHRvIGl0cwpvd24gZmFpbHVyZXMgd2l0aCBhIHNpbmdsZSB0b3BpYyBmaWx0ZXIuAAAAAAAAAAAADENoYXJnZUZhaWxlZAAAAAEAAAANY2hhcmdlX2ZhaWxlZAAAAAAAAAoAAAAmSUQgb2YgdGhlIG1hbmRhdGUgd2hvc2UgY2hhcmdlIGZhaWxlZC4AAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAEFNZXJj" +
        "aGFudCBvd2VkIHRoZSBjaGFyZ2U7IHRoZSB0b3BpYyBhIGR1bm5pbmcgc2VydmljZSBmaWx0ZXJzIG9uLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAMlN1YnNjcmliZXIgd2hvc2UgdmF1bHQgY291bGQgbm90IGNvdmVyIHRoZSBjaGFyZ2UuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAfUGxhbiB0aGUgbWFuZGF0ZSBiaWxscyBhZ2FpbnN0LgAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAACNUb2tlbiB0aGUgY2hhcmdl" +
        "IGlzIGRlbm9taW5hdGVkIGluLgAAAAAFdG9rZW4AAAAAAAATAAAAAAAAADVBbW91bnQgdGhlIGNoYXJnZSBuZWVkZWQ6IHRoZSBtYW5kYXRlJ3MgZnJvemVuIHByaWNlLgAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMVVuaXggc2Vjb25kcyB0aGUgY2hhcmdlIGZlbGwgZHVlIChgbmV4dF9jaGFyZ2VgKS4AAAAAAAAGZHVlX2F0AAAAAAAGAAAAAAAAACVVbml4IHNlY29uZHMgdGhlIGZhaWx1cmUgd2FzIGZsYWdnZWQuAAAA" +
        "AAAACWZhaWxlZF9hdAAAAAAAAAYAAAAAAAAAKkNoYXJnZXMgc2V0dGxlZCBzbyBmYXIgdW5kZXIgdGhpcyBtYW5kYXRlLgAAAAAADGNoYXJnZXNfbWFkZQAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAElFbWl0dGVkIHdoZW4gYSBtYW5kYXRlJ3Mgb25lLXRpbWUgYWRkaXRpb25hbCBjaGFyZ2Ugc2V0dGxlcyBzdWNjZXNzZnVsbHkuAAAAAAAAAAAAAAxFeHRyYUNoYXJnZWQAAAABAAAADWV4dHJhX2NoYXJnZWQAAAAAAAAMAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAiQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBkZWJpdGVkLgAAAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAABAAAAIUFjY291bnQgb2YgdGhlIG1lcmNoYW50IGNyZWRpdGVkLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAIlRva2VuIHVzZWQgZm9yIHRoZSBvbmUtb2ZmIGNoYXJnZS4AAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAANFRvdGFsIGFkZGl0aW9uYWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2NyaWJlci4AAAAGYW1vdW50AAAAAAALAAAAAAAAADlNZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBm" +
        "ZWVzLCBrZWVwZXIgdGlwIGFuZCByZWZlcnJhbC4AAAAAAAAPbWVyY2hhbnRfYW1vdW50AAAAAAsAAAAAAAAAFlByb3RvY29sIGZlZSBkZWR1Y3RlZC4AAAAAAANmZWUAAAAACwAAAAAAAAAsS2VlcGVyIHRpcCBwYWlkIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZS4AAAADdGlwAAAAAAsAAAAAAAAAJktlZXBlciB3aG8gc2V0dGxlZCB0aGUgb25lLW9mZiBjaGFyZ2UuAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAADBSZWZl" +
        "cnJhbCBzaGFyZSBwYWlkIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZS4AAAAIcmVmZXJyYWwAAAALAAAAAAAAAChBY2NvdW50IHBhaWQgdGhlIHJlZmVycmFsIHNoYXJlLCBpZiBhbnkuAAAACHJlZmVycmVyAAAD6AAAABMAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAANxFbWl0dGVkIHdoZW4gYSBzY2hlZHVsZWQgcHJvdG9jb2wgZmVlIGlzIHdyaXR0ZW4gYXMgdGhlIGN1cnJlbnQgZmVlICgjNDI2KSwKYnkgdGhlIGZpcnN0IG5ldyBtYW5kYXRlLCBgYWN0aXZhdGVfZmVlYCBvciBgc2V0X2ZlZV9icHNgIGNhbGwgYXQgb3IgYWZ0ZXIKYGVmZmVjdGl2ZV9hdGAuIEV4aXN0aW5nIG1hbmRhdGVzIGtlZXAgdGhlIGZlZSB0aGV5IHdlcmUgb3BlbmVkIHdpdGguAAAAAAAAAAxGZWVB" +
        "Y3RpdmF0ZWQAAAABAAAADWZlZV9hY3RpdmF0ZWQAAAAAAAAEAAAAJlByZXZpb3VzIHByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMuAAAAAAALb2xkX2ZlZV9icHMAAAAABAAAAAAAAAAhTmV3IHByb3RvY29sIGZlZSBpbiBiYXNpcyBwb2ludHMuAAAAAAAAC25ld19mZWVfYnBzAAAAAAQAAAAAAAAAL0xlZGdlciBzZXF1ZW5jZSBmcm9tIHdoaWNoIHRoZSBuZXcgZmVlIGFwcGxpZXMuAAAAAAxlZmZlY3RpdmVfYXQAAAAG" +
        "AAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAMRFbWl0dGVkIHdoZW4gdGhlIG1lcmNoYW50IGVuZHMgYSBtYW5kYXRlLCBmb3IgZXhhbXBsZSBiZWNhdXNlIGl0IHN0b3BwZWQKb2ZmZXJpbmcgdGhlIHNlcnZpY2UuIFRoZSBtYW5kYXRlIGlzIGNhbmNlbGxlZCBleGFjdGx5IGFzIGlmIHRoZQpzdWJzY3JpYmVyIGhhZCBjYW5jZWxsZWQgaXQ7IHRoZSBldmVudCByZWNvcmRzIHdobyBkaWQgaXQuAAAAAAAAAAxNYW5kYXRlRW5kZWQAAAABAAAADW1hbmRhdGVf" +
        "ZW5kZWQAAAAAAAAFAAAAGElEIG9mIHRoZSBlbmRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAB9NZXJjaGFudCB3aG8gZW5kZWQgdGhlIG1hbmRhdGUuAAAAAAhtZXJjaGFudAAAABMAAAABAAAAI1N1YnNjcmliZXIgd2hvc2UgbWFuZGF0ZSB3YXMgZW5kZWQuAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAADBUb3RhbCBudW1iZXIgb2YgY2hhcmdlcyBjb21wbGV0ZWQgYmVmb3JlIGVuZGluZy4AAAAM" +
        "Y2hhcmdlc19tYWRlAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAACxFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIGlzIHBhdXNlZCBvciByZXN1bWVkLgAAAAAAAAAMUGF1c2VDaGFuZ2VkAAAAAQAAAA1wYXVzZV9jaGFuZ2VkAAAAAAAABAAAAC1JRCBvZiB0aGUgbWFuZGF0ZSB3aG9zZSBwYXVzZSBzdGF0dXMgY2hhbmdlZC4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAaQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlci4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAAEBXaGV0" +
        "aGVyIHRoZSBtYW5kYXRlIGlzIG5vdyBwYXVzZWQgKGB0cnVlYCkgb3IgcmVzdW1lZCAoYGZhbHNlYCkuAAAABnBhdXNlZAAAAAAAAQAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAFZFbWl0dGVkIHdoZW4gYSByZWZlcnJhbCBzaGFyZSBpcyBwYWlkIG91dCB0byBhIHJlZmVycmVyIG9uIGEgc3VjY2Vzc2Z1bCBjaGFyZ2UgKCMzNjQpLgAAAAAAAAAAAAxSZWZlcnJhbFBhaWQAAAABAAAADXJlZmVycmFsX3BhaWQAAAAAAAAFAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAmQWNjb3VudCByZWNlaXZpbmcgdGhlIHJlZmVycmFsIHJld2Fy" +
        "ZC4AAAAAAAhyZWZlcnJlcgAAABMAAAABAAAAJFNFUC00MSB0b2tlbiB0aGUgcmV3YXJkIHdhcyBwYWlkIGluLgAAAAV0b2tlbgAAAAAAABMAAAAAAAAANkFtb3VudCBwYWlkIHRvIHRoZSByZWZlcnJlciBvdXQgb2YgdGhlIG1lcmNoYW50IHNoYXJlLgAAAAAABmFtb3VudAAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24A" +
        "AAAABAAAAAAAAAAC",
        "AAAABQAAAKtFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNoYW5nZXMgdGhlIHNlYXQgY291bnQgb24gdGhlaXIgbWFuZGF0ZS4KClRoZSBuZXcgc2VhdCBjb3VudCB0YWtlcyBlZmZlY3QgZnJvbSB0aGUgbmV4dCBjaGFyZ2U7IG5vIG1vbmV5IG1vdmVzIGF0IHRoZQp0aW1lIHRoaXMgZXZlbnQgaXMgZW1pdHRlZC4AAAAAAAAAAAxTZWF0c0NoYW5nZWQAAAABAAAADXNlYXRzX2NoYW5nZWQAAAAAAAAFAAAAK0lEIG9mIHRo" +
        "ZSBtYW5kYXRlIHdob3NlIHNlYXQgY291bnQgY2hhbmdlZC4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAH1N1YnNjcmliZXIgd2hvIG1hZGUgdGhlIGNoYW5nZS4AAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAHVNlYXQgY291bnQgYmVmb3JlIHRoZSBjaGFuZ2UuAAAAAAAACW9sZF9zZWF0cwAAAAAAAAQAAAAAAAAAPFNlYXQgY291bnQgYWZ0ZXIgdGhlIGNoYW5nZSwgZWZmZWN0aXZlIGZyb20gdGhlIG5leHQgY2hh" +
        "cmdlLgAAAAluZXdfc2VhdHMAAAAAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAPlEZXRhaWxlZCByZWNlaXB0IGZvciBhIHN1Y2Nlc3NmdWwgY2hhcmdlLgoKRW1pdHRlZCBvbiBldmVyeSBzdWNjZXNzZnVsIGBjaGFyZ2VgIGFuZCBmb3IgZWFjaCBtYW5kYXRlIHNldHRsZWQgYnkKYGNoYXJnZV9iYXRjaGAsIGFsb25nc2lkZSBbYENoYXJnZWRgXS4gVGhlIGFtb3VudHMgYWRkIHVwIGV4YWN0bHk6CmBncm9zc19hbW91bnQgPT0gcHJvdG9jb2xfZmVlICsga2VlcGVyX3RpcCArIHJlZmVycmFs" +
        "ICsgbWVyY2hhbnRfbmV0YC4AAAAAAAAAAAAADUNoYXJnZVJlY2VpcHQAAAAAAAABAAAADmNoYXJnZV9yZWNlaXB0AAAAAAALAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAiQWNjb3VudCBvZiB0aGUgc3Vic2NyaWJlciBkZWJpdGVkLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAIUFjY291bnQgb2YgdGhlIG1lcmNoYW50IGNyZWRpdGVkLgAAAAAAAAhtZXJj" +
        "aGFudAAAABMAAAABAAAALFNFUC00MSB0b2tlbiB0aGUgYW1vdW50cyBhcmUgZGVub21pbmF0ZWQgaW4uAAAABXRva2VuAAAAAAAAEwAAAAAAAABKVG90YWwgYW1vdW50IGRlYml0ZWQgZnJvbSB0aGUgc3Vic2NyaWJlciwgaW5jbHVkaW5nIGZlZSwgdGlwIGFuZApyZWZlcnJhbC4AAAAAAAxncm9zc19hbW91bnQAAAALAAAAAAAAACpQcm90b2NvbCBmZWUgZGVkdWN0ZWQgZnJvbSBgZ3Jvc3NfYW1vdW50YC4AAAAAAAxwcm90" +
        "b2NvbF9mZWUAAAALAAAAAAAAADFUaXAgcGFpZCB0byB0aGUga2VlcGVyIG91dCBvZiB0aGUgbWVyY2hhbnQgc2hhcmUuAAAAAAAACmtlZXBlcl90aXAAAAAAAAsAAAAAAAAAYlJlZmVycmFsIHNoYXJlIHBhaWQgdG8gdGhlIHJlZmVycmVyIG91dCBvZiB0aGUgbWVyY2hhbnQgc2hhcmUsIDAgd2hlbgp0aGUgbWFuZGF0ZSBoYXMgbm8gcmVmZXJyZXIuAAAAAAAIcmVmZXJyYWwAAAALAAAAAAAAAFROZXQgYW1vdW50IHRoZSBt" +
        "ZXJjaGFudCByZWNlaXZlczogYGdyb3NzX2Ftb3VudGAgbWludXMgZmVlLCBrZWVwZXIgdGlwCmFuZCByZWZlcnJhbC4AAAAMbWVyY2hhbnRfbmV0AAAACwAAAAAAAABAU3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2UgaW4gYHRva2VuYCBhZnRlciB0aGlzIGNoYXJnZSBzZXR0bGVkLgAAABd2YXVsdF9iYWxhbmNlX3JlbWFpbmluZwAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5U" +
        "X1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAbZFbWl0dGVkIGJ5IGBjaGFyZ2VfYmF0Y2hgIGZvciBlYWNoIGR1ZSBtYW5kYXRlIGl0IGNvdWxkIG5vdCBzZXR0bGUgKCMyMjkpLApzbyBhIGRhc2hib2FyZCBjYW4gdGVsbCB3aHkgcmV2ZW51ZSBkaWQgbm90IGFycml2ZS4KCkEgZmFpbGVkIGBjaGFyZ2VgIHJldHVybnMgYW4gZXJyb3IsIHdoaWNoIHJvbGxzIGJhY2sgZXZlcnkgZXZlbnQgaXQgd291bGQKZW1pdCwgc28gb25seSB0aGUgYmF0Y2gsIHdoaWNo" +
        "IGNhcnJpZXMgb24gcGFzdCBhIGZhaWx1cmUsIGNhbiByZXBvcnQgb25lLiBBCm1hbmRhdGUgdGhhdCBpcyBub3QgZHVlLCBoYXMgZW5kZWQgb3IgZG9lcyBub3QgZXhpc3QgaXMgbm90IHJlcG9ydGVkLgoKVG9waWNzIG1pcnJvciBbYENoYXJnZUZhaWxlZGBdLCBzbyBvbmUgZmlsdGVyIG9uIGBtZXJjaGFudGAgb3IKYHN1YnNjcmliZXJgIGNhdGNoZXMgYm90aC4AAAAAAAAAAAANQ2hhcmdlU2tpcHBlZAAAAAAAAAEAAAAO" +
        "Y2hhcmdlX3NraXBwZWQAAAAAAAoAAAArSUQgb2YgdGhlIGR1ZSBtYW5kYXRlIHRoYXQgd2FzIG5vdCBjaGFyZ2VkLgAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAZTWVyY2hhbnQgb3dlZCB0aGUgY2hhcmdlLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAJ1N1YnNjcmliZXIgd2hvIHdvdWxkIGhhdmUgYmVlbiBkZWJpdGVkLgAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAfUGxhbiB0aGUgbWFuZGF0ZSBiaWxscyBh" +
        "Z2FpbnN0LgAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAACNUb2tlbiB0aGUgY2hhcmdlIGlzIGRlbm9taW5hdGVkIGluLgAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAFJBbW91bnQgdGhlIGNoYXJnZSB3b3VsZCBoYXZlIGRlYml0ZWQsIHdpdGggYW55IGRpc2NvdW50IG9yIHJlcG9ydGVkCnVzYWdlIGFwcGxpZWQuAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAADFVbml4IHNlY29uZHMgdGhlIGNoYXJnZSBmZWxsIGR1ZSAoYG5leHRf" +
        "Y2hhcmdlYCkuAAAAAAAABmR1ZV9hdAAAAAAABgAAAAAAAAAbV2h5IHRoZSBjaGFyZ2Ugd2FzIHNraXBwZWQuAAAAAAZyZWFzb24AAAAAB9AAAAAKU2tpcFJlYXNvbgAAAAAAAAAAADlUaGUgYEVycm9yYCBjb2RlIGBjaGFyZ2VfYmF0Y2hgIHJldHVybnMgZm9yIHRoaXMgbWFuZGF0ZS4AAAAAAAAKZXJyb3JfY29kZQAAAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFf" +
        "VkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAIVFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGZsYWdzIGEgY2hhcmdlIHVuZGVyIGEgbWFuZGF0ZSBhcyBkaXNwdXRlZAooIzQ4MykuIFdoaWxlIHRoZSBkaXNwdXRlIGlzIG9wZW4gdGhlIG1hbmRhdGUgY2Fubm90IGJlIGNoYXJnZWQuAAAAAAAAAAAAAA1EaXNwdXRlT3BlbmVkAAAAAAAAAQAAAA5kaXNwdXRlX29wZW5lZAAAAAAABwAAACBJRCBvZiB0aGUgbWFuZGF0ZSB1bmRlciBkaXNwdXRlLgAAAAptYW5k" +
        "YXRlX2lkAAAAAAAGAAAAAQAAACJTdWJzY3JpYmVyIHdobyBvcGVuZWQgdGhlIGRpc3B1dGUuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAfTWVyY2hhbnQgdGhhdCBoYXMgdG8gYW5zd2VyIGl0LgAAAAAIbWVyY2hhbnQAAAATAAAAAQAAADVEaXNwdXRlZCBhbW91bnQsIHJlY29yZGVkIGFzIGhlbGQgcGVuZGluZyByZXNvbHV0aW9uLgAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAJFVuaXggc2Vjb25kcyB0aGUgZGlz" +
        "cHV0ZSB3YXMgb3BlbmVkLgAAAAlvcGVuZWRfYXQAAAAAAAAGAAAAAAAAADFMYXN0IGxlZGdlciBpbiB3aGljaCB0aGUgbWVyY2hhbnQgbWF5IHJlc29sdmUgaXQuAAAAAAAAEXJlc29sdmVfYnlfbGVkZ2VyAAAAAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIHRyYW5zaXRpb25zIGludG8gdGhlIGBQYXN0RHVlYCBzdGF0ZSAoIzM0KS4AAAAAAAAAAAANTWFya2VkUGFzdER1ZQAAAAAAAAEAAAAPbWFya2VkX3Bhc3RfZHVlAAAAAAUAAAAjSUQgb2YgdGhlIG1hbmRhdGUgdGhhdCBpcyBwYXN0IGR1ZS4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAIE1lcmNoYW50IG93ZWQgdGhlIG1pc3NlZCBjaGFyZ2UuAAAACG1lcmNoYW50" +
        "AAAAEwAAAAEAAAAwU3Vic2NyaWJlciB3aG9zZSB2YXVsdCBiYWxhbmNlIHdhcyBpbnN1ZmZpY2llbnQuAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAMlVuaXggc2Vjb25kcyB3aGVuIHRoZSBtYW5kYXRlIHdhcyBtYXJrZWQgcGFzdCBkdWUuAAAAAAAOcGFzdF9kdWVfc2luY2UAAAAAAAYAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJz" +
        "aW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAI9FbWl0dGVkIHdpdGggYENoYXJnZWRgIHdoZW4gYSBjaGFyZ2Ugc2V0dGxlcyBmb3IgbGVzcyB0aGFuIHRoZSBmdWxsIHByaWNlCmJlY2F1c2UgdGhlIHZhdWx0IGNvdWxkIG5vdCBjb3ZlciBpdCBhbmQgdGhlIHBsYW4gYWxsb3dzIHRoYXQgKCM0MjkpLgAAAAAAAAAADVBhcnRpYWxDaGFyZ2UAAAAAAAABAAAADnBhcnRpYWxfY2hhcmdlAAAAAAAHAAAAGklEIG9mIHRoZSBjaGFyZ2VkIG1hbmRhdGUuAAAAAAAK" +
        "bWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAYQWNjb3VudCB0aGF0IHdhcyBiaWxsZWQuAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAGE1lcmNoYW50IG9mIHRoZSBtYW5kYXRlLgAAAAhtZXJjaGFudAAAABMAAAABAAAAIFRva2VuIHRoZSBjaGFyZ2Ugd2FzIHNldHRsZWQgaW4uAAAABXRva2VuAAAAAAAAEwAAAAAAAAAnRnVsbCBhbW91bnQgdGhhdCB3YXMgZHVlIGZvciB0aGUgY3ljbGUuAAAAAAphbW91bnRfZHVlAAAAAAAL" +
        "AAAAAAAAAENBbW91bnQgYWN0dWFsbHkgZGViaXRlZCBmcm9tIHRoZSBzdWJzY3JpYmVyLCBmZWUgYW5kIHRpcHMgaW5jbHVkZWQuAAAAAA1hbW91bnRfYmlsbGVkAAAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCByZXBvcnRzIG1ldGVyZWQgdXNhZ2UgZm9yIGEgbWFuZGF0ZSAoIzM1KS4AAAAAAAAAAAANVXNhZ2VSZXBvcnRlZAAAAAAAAAEAAAAOdXNhZ2VfcmVwb3J0ZWQAAAAAAAQAAAAvSUQgb2YgdGhlIG1hbmRhdGUgZm9yIHdoaWNoIHVzYWdlIHdhcyByZXBvcnRlZC4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAHU1lcmNoYW50IHJlcG9ydGluZyB0aGUgdXNhZ2UuAAAA" +
        "AAAACG1lcmNoYW50AAAAEwAAAAEAAAA4QW1vdW50IG9mIHVzYWdlIHJlcG9ydGVkIGZvciB0aGUgY3VycmVudCBiaWxsaW5nIHBlcmlvZC4AAAAGYW1vdW50AAAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAcpFbWl0dGVkIGFoZWFkIG9mIGEgcmVjdXJyaW5nIGNoYXJnZSwgYXQgbW9zdCBvbmNlIHBlciBiaWxsaW5nIGN5Y2xlLCB3aGVuCnRoZSBtYW5kYXRlJ3MgcGxhbiBoYXMgYSBwcmUtY2hhcmdlIG5vdGljZSB3aW5kb3cgKCM0MzcpLiBUaGUgc3Vic2NyaXB0aW9uCmNvbnRyYWN0IGNhbm5vdCBydW4gb24gYSB0aW1lciwgc28gYSBrZWVwZXIgb3IgaW5kZXhlciB0cmlnZ2VycyBpdCB3aXRoCmBub3RpZnlfdXBj" +
        "b21pbmdfY2hhcmdlYCBvbmNlIHRoZSB3aW5kb3cgb3BlbnM7IHRoZSBiYWNrZW5kIGxpc3RlbnMgZm9yIGl0CnRvIHdhcm4gdGhlIHN1YnNjcmliZXIgYmVmb3JlIHRoZSBkZWJpdC4KClRvcGljcyBtaXJyb3IgW2BDaGFyZ2VGYWlsZWRgXSBzbyBvbmUgZmlsdGVyIG9uIGBtZXJjaGFudGAgb3IgYHN1YnNjcmliZXJgCmNhdGNoZXMgYm90aCB0aGUgd2FybmluZyBhbmQgYSBsYXRlciBmYWlsdXJlLgAAAAAAAAAAAA5DaGFy" +
        "Z2VVcGNvbWluZwAAAAAAAQAAAA9jaGFyZ2VfdXBjb21pbmcAAAAACQAAACZJRCBvZiB0aGUgbWFuZGF0ZSBhYm91dCB0byBiZSBjaGFyZ2VkLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAG01lcmNoYW50IHRoYXQgd2lsbCBiZSBwYWlkLgAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAExTdWJzY3JpYmVyIHdobyB3aWxsIGJlIGRlYml0ZWQ7IHRoZSB0b3BpYyBhIG5vdGlmaWNhdGlvbiBzZXJ2aWNlCmZpbHRlcnMgb24u" +
        "AAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAH1BsYW4gdGhlIG1hbmRhdGUgYmlsbHMgYWdhaW5zdC4AAAAAB3BsYW5faWQAAAAABgAAAAAAAAAjVG9rZW4gdGhlIGNoYXJnZSBpcyBkZW5vbWluYXRlZCBpbi4AAAAABXRva2VuAAAAAAAAEwAAAAAAAACSQW1vdW50IGBjaGFyZ2VgIHdvdWxkIGRlYml0IGlmIHNldHRsZWQgbm93OiB0aGUgZnJvemVuIHByaWNlIHdpdGggYW55CmFjdGl2ZSBkaXNjb3VudCBhcHBsaWVkLCBv" +
        "ciB0aGUgdXNhZ2UgcmVwb3J0ZWQgc28gZmFyIGZvciBhIG1ldGVyZWQKbWFuZGF0ZS4AAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMlVuaXggc2Vjb25kcyB0aGUgY2hhcmdlIGZhbGxzIGR1ZSAoYG5leHRfY2hhcmdlYCkuAAAAAAAGZHVlX2F0AAAAAAAGAAAAAAAAAEJUaGUgcGxhbidzIG5vdGljZSB3aW5kb3csIGluIGxlZGdlcnMsIHdoZW4gdGhlIG5vdGljZSB3YXMgZW1pdHRlZC4AAAAAAA5ub3RpY2VfbGVkZ2VycwAA" +
        "AAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAI9FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlbGV0ZXMgYSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIG1hbmRhdGUsCnJlbW92aW5nIGl0cyByZWNvcmQgZnJvbSBzdG9yYWdlIGFuZCBwZXJtYW5lbnRseSB0b21ic3RvbmluZyBpdHMgSUQgKCMzNjgpLgAAAAAAAAAADk1hbmRhdGVEZWxldGVkAAAAAAABAAAAD21hbmRhdGVfZGVsZXRlZAAAAAADAAAAKUlEIG9mIHRoZSBkZWxldGVkIGFuZCB0b21ic3RvbmVk" +
        "IG1hbmRhdGUuAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAMkFjY291bnQgb2YgdGhlIHN1YnNjcmliZXIgd2hvIGRlbGV0ZWQgdGhlIG1hbmRhdGUuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAALZFbWl0dGVkIGFmdGVyIGV2ZXJ5IHN0YXRlIGNoYW5nZSB0byBhIG1hbmRhdGUsIGNhcnJ5aW5nIGEgY29tcGxldGUgc25hcHNob3QKb2YgdGhlIG1hbmRhdGUgc28gaW5kZXhlcnMgZG8gbm90IGhhdmUgdG8gcmVjb25zdHJ1Y3Qgc3RhdGUgb3IgcmlzayBkcmlmdApmcm9tIG1pc3NlZCBpbnRlcm1lZGlhdGUgZXZlbnRzLgAAAAAAAAAAAA5NYW5kYXRlVXBkYXRlZAAAAAAAAQAAAA9tYW5kYXRlX3VwZGF0ZWQA" +
        "AAAAAwAAABpJZCBvZiB0aGUgdXBkYXRlZCBtYW5kYXRlLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAALkNvbXBsZXRlIHNuYXBzaG90IG9mIHRoZSBtYW5kYXRlIGFmdGVyIHVwZGF0ZS4AAAAAAAdtYW5kYXRlAAAAB9AAAAAHTWFuZGF0ZQAAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAPdFbWl0dGVkIHdoZW4gYSBwYXN0LWR1ZSBtYW5kYXRlIGlzIGNhbmNlbGxlZCBhZnRlciB0aGUgZ3JhY2UgcGVyaW9kICgjMzQpLgoKUHVibGlzaGVkIGJ5IGBleHBpcmVfcGFzdF9kdWVgLCBhbmQgYWxzbyBieSBgbWFya19wYXN0X2R1ZWAgb3IKYGZsYWdfZmFpbGVkX2NoYXJnZWAgd2hlbiB0aGUgZnJvemVuIGdyYWNlIHdpbmRvdyBoYXMgYWxyZWFkeSBlbGFwc2VkCigjNDY5KS4gSXQgaXMgZm9sbG93ZWQg" +
        "YnkgYENhbmNlbGxlZGAuAAAAAAAAAAAOUGFzdER1ZUV4cGlyZWQAAAAAAAEAAAAQcGFzdF9kdWVfZXhwaXJlZAAAAAQAAAAcSUQgb2YgdGhlIGNhbmNlbGxlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAACdTdWJzY3JpYmVyIHdob3NlIG1hbmRhdGUgd2FzIGNhbmNlbGxlZC4AAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAOFVuaXggc2Vjb25kcyB3aGVuIHRoZSBtYW5kYXRlIHdhcyBmaXJzdCBtYXJr" +
        "ZWQgcGFzdCBkdWUuAAAADnBhc3RfZHVlX3NpbmNlAAAAAAAGAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAGZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHN0b3BzIG5ldyBtYW5kYXRlcyBmcm9tIGJlaW5nIGNyZWF0ZWQgKCM0MjUpLgpFeGlzdGluZyBtYW5kYXRlcyBhcmUgdW5hZmZlY3RlZC4AAAAAAAAAAAAOUHJvdG9jb2xQYXVzZWQAAAAAAAEAAAAPcHJvdG9jb2xfcGF1c2VkAAAAAAIAAAArQWRtaW4gYWNjb3VudCB0aGF0IHBhdXNlZCBtYW5kYXRlIGNyZWF0aW9uLgAAAAAFYWRtaW4AAAAAAAATAAAAAQAAADlMYXlv" +
        "dXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAEtFbWl0dGVkIHdoZW4gYSBkaXNwdXRlIGlzIGNsb3NlZCwgYnkgdGhlIG1lcmNoYW50IG9yIGJ5IGl0cyB0aW1lb3V0ICgjNDgzKS4AAAAAAAAAAA9EaXNwdXRlUmVzb2x2ZWQAAAAAAQAAABBkaXNwdXRlX3Jlc29sdmVkAAAABQAAACdJRCBvZiB0aGUgbWFuZGF0ZSB3aG9zZSBkaXNwdXRlIGNsb3NlZC4AAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAGlN1YnNjcmliZXIgb2YgdGhlIG1hbmRhdGUuAAAAAAAK" +
        "c3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAXSG93IHRoZSBkaXNwdXRlIGNsb3NlZC4AAAAAB291dGNvbWUAAAAH0AAAAA5EaXNwdXRlT3V0Y29tZQAAAAAAAAAAAIBBbW91bnQgdGhlIG1lcmNoYW50IHJlZnVuZGVkLiBgMGAgd2hlbiBpdCByZWZ1bmRlZCBub3RoaW5nIG9yIHRoZQpkaXNwdXRlIHRpbWVkIG91dDsgYSB0aW1lb3V0IGNhbm5vdCBtb3ZlIHRoZSBtZXJjaGFudCdzIGZ1bmRzLgAAAAhyZWZ1bmRlZAAAAAsAAAAA" +
        "AAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAfxTdHJ1Y3R1cmVkIG5vdGlmaWNhdGlvbiAoIzQ4Nik6IGVtaXR0ZWQgd2hlbiBhIHNldHRsZWQgY2hhcmdlIGxlYXZlcyBpdHMKbWFuZGF0ZSB3aXRoIG5vIGZ1cnRoZXIgY2hhcmdlIHBvc3NpYmxlLCBzbyB0aGUgbWFuZGF0ZSBleHBpcmVzLgoKQSBjYXBwZWQgbWFuZGF0ZSByZWFjaGVzIHRoaXMgb24gdGhlIGNoYXJnZSB0aGF0IG1lZXRzIGl0cyBgbWF4X2NoYXJnZXNgIG9yCml0cyBgbWF4X3RvdGFsYDsg" +
        "W2BNYW5kYXRlQ29tcGxldGVkYF0gcmVjb3JkcyB0aGUgc2FtZSBzZXR0bGVtZW50LCBhbmQgYm90aApyaWRlIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uLiBBbiBvZmYtY2hhaW4gc3lzdGVtIHRoYXQgcmVuZXdzIHN1YnNjcmliZXJzIG9yCmtlZXBzIGEgZHVubmluZyBsaXN0IGNhbiBhY3Qgb24gdGhpcyBvbmUgZXZlbnQgaW5zdGVhZCBvZiByZWNvbXB1dGluZyBldmVyeQptYW5kYXRlJ3MgcmVtYWluaW5nIHNjaGVkdWxl" +
        "LiBPcGVuLWVuZGVkIG1hbmRhdGVzIG5ldmVyIGVtaXQgaXQuAAAAAAAAAA9NYW5kYXRlRXhwaXJpbmcAAAAAAQAAABBtYW5kYXRlX2V4cGlyaW5nAAAACQAAAB9JRCBvZiB0aGUgbWFuZGF0ZSB0aGF0IGV4cGlyZXMuAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAADxTdWJzY3JpYmVyIHdobyB3aWxsIG5vdCBiZSBjaGFyZ2VkIGFnYWluIHVuZGVyIHRoaXMgbWFuZGF0ZS4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA5" +
        "TWVyY2hhbnQgdGhhdCBzdG9wcyByZWNlaXZpbmcgY2hhcmdlcyB1bmRlciB0aGlzIG1hbmRhdGUuAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAgUGxhbiB0aGUgbWFuZGF0ZSBiaWxsZWQgYWdhaW5zdC4AAAAHcGxhbl9pZAAAAAAGAAAAAAAAABxUb2tlbiB0aGUgbWFuZGF0ZSBiaWxsZWQgaW4uAAAABXRva2VuAAAAAAAAEwAAAAAAAAA8Q2hhcmdlcyBzZXR0bGVkIHVuZGVyIHRoZSBtYW5kYXRlLCBpbmNsdWRpbmcgdGhp" +
        "cyBmaW5hbCBvbmUuAAAADGNoYXJnZXNfbWFkZQAAAAQAAAAAAAAAKVVuaXggc2Vjb25kcyBvZiB0aGUgZmluYWwgc2V0dGxlZCBjaGFyZ2UuAAAAAAAAC2xhc3RfY2hhcmdlAAAAAAYAAAAAAAAAWGB0cnVlYCB3aGVuIHRoZSBtYW5kYXRlIGVuZGVkIGF0IGl0cyBjaGFyZ2UgY2FwLCBgZmFsc2VgIHdoZW4gaXQgZW5kZWQKYXQgaXRzIHNwZW5kIGNhcC4AAAATbWF4X2NoYXJnZXNfcmVhY2hlZAAAAAABAAAAAAAAADlMYXlv" +
        "dXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAXlFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHVwZ3JhZGVzIGEgbWFuZGF0ZSBvbnRvIGFub3RoZXIgcGxhbiB2aWEKYHVwZ3JhZGVfbWFuZGF0ZWAgKG9yIGB1cGdyYWRlYCkuCgpgY3JlZGl0YCBpcyB0aGUgcHJvcmF0ZWQgY3JlZGl0IGNvbGxlY3RlZCBmb3IgdGhlIHVudXNlZCBwYXJ0IG9mIHRoZQpjdXJyZW50IGJpbGxpbmcgcGVyaW9kIGFuZCBhcHBsaWVkIHRvIHRoZSBuZXcgcGxhbi4gSXQgaXMgemVy" +
        "byBmb3IgYQpkb3duZ3JhZGUgb3Igd2hlbiB0aGUgcHJvcmF0ZWQgc2hhcmUgdHJ1bmNhdGVzIHRvIHplcm8uIGBjcmVkaXRfYW1vdW50YApjYXJyaWVzIHRoZSBzYW1lIHZhbHVlIGZvciBjb25zdW1lcnMgdGhhdCBuYW1lIHRoZSBmaWVsZCBpbiBmdWxsLgAAAAAAAAAAAAAPTWFuZGF0ZVVwZ3JhZGVkAAAAAAEAAAAQbWFuZGF0ZV91cGdyYWRlZAAAAAwAAAAbSUQgb2YgdGhlIHVwZ3JhZGVkIG1hbmRhdGUuAAAAAAptYW5k" +
        "YXRlX2lkAAAAAAAGAAAAAQAAABhTdWJzY3JpYmVyIHdobyB1cGdyYWRlZC4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAtTWVyY2hhbnQgcmVjZWl2aW5nIHBheW1lbnQgdW5kZXIgdGhlIG1hbmRhdGUuAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAARUHJldmlvdXMgcGxhbiBJRC4AAAAAAAALb2xkX3BsYW5faWQAAAAABgAAAAAAAAAMTmV3IHBsYW4gSUQuAAAAC25ld19wbGFuX2lkAAAAAAYAAAAAAAAAOVRoZSBwcmlj" +
        "ZSB0aGUgbWFuZGF0ZSBwYWlkIHBlciBwZXJpb2QgYmVmb3JlIHRoZSB1cGdyYWRlLgAAAAAAAApvbGRfYW1vdW50AAAAAAALAAAAAAAAADpUaGUgcHJpY2UgdGhlIG1hbmRhdGUgcGF5cyBwZXIgcGVyaW9kIGZyb20gdGhlIHVwZ3JhZGUgb24uAAAAAAAKbmV3X2Ftb3VudAAAAAAACwAAAAAAAAA6UHJvcmF0ZWQgY3JlZGl0IGNvbGxlY3RlZCBub3cgYW5kIGFwcGxpZWQgdG8gdGhlIG5ldyBwbGFuLgAAAAAABmNyZWRpdAAA" +
        "AAAACwAAAAAAAAAmU2FtZSB2YWx1ZSBhcyBgY3JlZGl0YCwgbmFtZWQgaW4gZnVsbC4AAAAAAA1jcmVkaXRfYW1vdW50AAAAAAAACwAAAAAAAAAiVGhlIG5ldyBwbGFuJ3MgcGVyaW9kLCBpbiBzZWNvbmRzLgAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAA9V2hlbiB0aGUgbmV4dCBjaGFyZ2UgZmFsbHMgZHVlLiBUaGUgdXBncmFkZSBkb2VzIG5vdCBtb3ZlIGl0LgAAAAAAAAtuZXh0X2NoYXJnZQAAAAAGAAAAAAAAADlMYXlv" +
        "dXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAEVFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNldHMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIG9wZXJhdG9yICgjNDI0KS4AAAAAAAAAAAAAD09wZXJhdG9yQ2hhbmdlZAAAAAABAAAAEG9wZXJhdG9yX2NoYW5nZWQAAAADAAAAI0FkbWluIGFjY291bnQgdGhhdCBtYWRlIHRoZSBjaGFuZ2UuAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAMk5ldyBvcGVyYXRvciwgb3IgYE5vbmVgIHdoZW4gdGhlIHJvbGUgd2FzIHJl" +
        "bW92ZWQuAAAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAPhFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdyb3RlLgpOYW1lZCBgQ29udHJhY3RVcGdyYWRlZGAgYmVjYXVzZSBgVXBncmFkZWRgIGlzIGFscmVhZHkgdGFrZW4gYnkgdGhlCm1hbmRhdGUtcGxhbiB1cGdy" +
        "YWRlIGV2ZW50IGFib3ZlLgAAAAAAAAAQQ29udHJhY3RVcGdyYWRlZAAAAAEAAAARY29udHJhY3RfdXBncmFkZWQAAAAAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAD9FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBhdHRhY2hlcyBhIGRpc2NvdW50IHRvIGEgbWFuZGF0ZSAoIzM3KS4AAAAAAAAAABBEaXNjb3VudEF0dGFjaGVkAAAAAQAAABFkaXNjb3VudF9hdHRhY2hlZAAAAAAAAAUAAAApSUQgb2YgdGhlIG1hbmRhdGUgcmVjZWl2aW5nIHRoZSBkaXNjb3VudC4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAjTWVyY2hhbnQgd2hvIGF0dGFjaGVkIHRoZSBkaXNjb3VudC4A" +
        "AAAACG1lcmNoYW50AAAAEwAAAAEAAABHRGlzY291bnQgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtYW5kYXRlJ3MgYW1vdW50IChlLmcuIDEwMDAgPSAxMCUgb2ZmKS4AAAAADGRpc2NvdW50X2JwcwAAAAQAAAAAAAAAMU51bWJlciBvZiBjaGFyZ2VzIGZvciB3aGljaCB0aGUgZGlzY291bnQgYXBwbGllcy4AAAAAAAAQZGlzY291bnRfY2hhcmdlcwAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNl" +
        "ZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAALdFbWl0dGVkIG9uY2UsIG9uIHRoZSBmaXJzdCBzZXR0bGVkIGNoYXJnZSBvZiBhIG1hbmRhdGUgY3JlYXRlZCB3aXRoIGEKZnV0dXJlIGFjdGl2YXRpb24gbGVkZ2VyICgjNTA4KS4gTWFuZGF0ZXMgY3JlYXRlZCB3aXRob3V0IG9uZSBhcmUgYWN0aXZlCmZyb20gY3JlYXRpb24gYW5kIG5ldmVyIGVtaXQgdGhpcyBldmVudC4AAAAAAAAAABBNYW5kYXRlQWN0aXZhdGVkAAAAAQAAABFtYW5kYXRlX2FjdGl2YXRl" +
        "ZAAAAAAAAAUAAAAcSUQgb2YgdGhlIGFjdGl2YXRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpBY2NvdW50IG9mIHRoZSBzdWJzY3JpYmVyLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAP0xlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgbWFuZGF0ZSB3YXMgc2NoZWR1bGVkIHRvIGFjdGl2YXRlLgAAAAAMc3RhcnRfbGVkZ2VyAAAABAAAAAAAAAA3TGVkZ2VyIHNlcXVlbmNlIGluIHdoaWNo" +
        "IHRoZSBhY3RpdmF0aW5nIGNoYXJnZSBzZXR0bGVkLgAAAAAGbGVkZ2VyAAAAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAGJFbWl0dGVkIGZvciBlYWNoIG1hbmRhdGUgY2FuY2VsbGVkIHdpdGhvdXQgaXRzIHN1YnNjcmliZXIgYXNraW5nLCBiZWNhdXNlCml0cyBwbGFuIGlzIGdvbmUgKCM0MjgpLgAAAAAAAAAAABBNYW5kYXRlQ2FuY2VsbGVkAAAAAQAAABFtYW5kYXRlX2NhbmNlbGxlZAAAAAAAAAUAAAAcSUQgb2YgdGhlIGNhbmNlbGxlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpTdWJzY3JpYmVyIG9mIHRo" +
        "ZSBtYW5kYXRlLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAGFBsYW4gdGhlIG1hbmRhdGUgd2FzIG9uLgAAAAdwbGFuX2lkAAAAAAYAAAABAAAAMldoeSBpdCB3YXMgY2FuY2VsbGVkLiBBbHdheXMgYHBsYW5fZGVsZXRlZGAgdG9kYXkuAAAAAAAGcmVhc29uAAAAAAARAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAE" +
        "AAAAAAAAAAI=",
        "AAAABQAAAElFbWl0dGVkIHdoZW4gYSBtYW5kYXRlIHJlYWNoZXMgaXRzIG1heGltdW0gYWxsb3dlZCBjaGFyZ2VzIGFuZCBjb21wbGV0ZXMuAAAAAAAAAAAAABBNYW5kYXRlQ29tcGxldGVkAAAAAQAAABFtYW5kYXRlX2NvbXBsZXRlZAAAAAAAAAQAAAAcSUQgb2YgdGhlIGNvbXBsZXRlZCBtYW5kYXRlLgAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpBY2NvdW50IG9mIHRoZSBzdWJzY3JpYmVyLgAAAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAABAAAAIVRvdGFsIG51bWJlciBvZiBjaGFyZ2VzIGV4ZWN1dGVkLgAAAAAAAAxjaGFyZ2VzX21hZGUAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAADhFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGFsbG93cyBuZXcgbWFuZGF0ZXMgYWdhaW4gKCM0MjUpLgAAAAAAAAAQUHJvdG9jb2xVbnBhdXNlZAAAAAEAAAARcHJvdG9jb2xfdW5wYXVzZWQAAAAAAAACAAAALEFkbWluIGFjY291bnQgdGhhdCByZXN1bWVkIG1hbmRhdGUgY3JlYXRpb24uAAAABWFkbWluAAAAAAAAEwAAAAEAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFf" +
        "VkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAIdFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGNoYW5nZXMgdGhlIGNoYXJnZSBjYXAgb2YgdGhlaXIgb3duIG9wZW4KbWFuZGF0ZS4gVGhlIG1hbmRhdGUga2VlcHMgaXRzIGlkIGFuZCBoaXN0b3J5OyBvbmx5IHRoZSBsaW1pdCBtb3Zlcy4AAAAAAAAAABFNYXhDaGFyZ2VzQ2hhbmdlZAAAAAAAAAEAAAATbWF4X2NoYXJnZXNfY2hhbmdlZAAAAAAEAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAAAAAAAK" +
        "c3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAvTmV3IGNhcC4gMCBtZWFucyB0aGUgbWFuZGF0ZSBpcyBub3cgb3Blbi1lbmRlZC4AAAAAC21heF9jaGFyZ2VzAAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAGFFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgY2xlYXJzIHRoZSByb2xsaW5nIHNwZW5kaW5nCmxpbWl0IG9mIGEgbWFuZGF0ZSAoIzQ4MCkuAAAAAAAAAAAAABFTcGVuZExpbWl0Q2hhbmdlZAAAAAAAAAEAAAATc3BlbmRfbGltaXRfY2hhbmdlZAAAAAAFAAAAJklEIG9mIHRoZSBtYW5kYXRlIHdob3NlIGxpbWl0IGNoYW5nZWQuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAd" +
        "U3Vic2NyaWJlciB3aG8gc2V0IHRoZSBsaW1pdC4AAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA6TmV3IGNlaWxpbmcgcGVyIHdpbmRvdywgb3IgYDBgIHdoZW4gdGhlIGxpbWl0IHdhcyBjbGVhcmVkLgAAAAAABmFtb3VudAAAAAAACwAAAAAAAABATmV3IHdpbmRvdyBsZW5ndGggaW4gbGVkZ2Vycywgb3IgYDBgIHdoZW4gdGhlIGxpbWl0IHdhcyBjbGVhcmVkLgAAAA53aW5kb3dfbGVkZ2VycwAAAAAABAAAAAAAAAA5" +
        "TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAXNFbWl0dGVkIHdoZW4gYSBzZXR0bGVkIGNoYXJnZSBicmluZ3MgYSBtYW5kYXRlJ3Mgcm9sbGluZy13aW5kb3cgc3BlbmQgdG8KaXRzIGNlaWxpbmcgKCM0ODApLgoKQSBjaGFyZ2UgdGhhdCB3b3VsZCBnbyBwYXN0IHRoZSBjZWlsaW5nIGlzIHJlamVjdGVkIHdpdGgKYFNwZW5kTGltaXRFeGNlZWRlZGAsIGFuZCB0aGUgcmVqZWN0aW9uIHJvbGxzIGJhY2sgdGhlIGBTcGVuZExpbWl0UmVhY2hlZGAKaXQgd291" +
        "bGQgaGF2ZSBwdWJsaXNoZWQsIHNvIHRoaXMgZXZlbnQgbWFya3MgdGhlIGNoYXJnZSB0aGF0IGxhbmRlZCBleGFjdGx5Cm9uIHRoZSBsaW1pdC4gVGhlIG5leHQgY2hhcmdlIGlzIHJlZnVzZWQgdW50aWwgdGhlIHdpbmRvdyByb2xscyBvdmVyLgAAAAAAAAAAEVNwZW5kTGltaXRSZWFjaGVkAAAAAAAAAQAAABNzcGVuZF9saW1pdF9yZWFjaGVkAAAAAAcAAAAySUQgb2YgdGhlIG1hbmRhdGUgdGhhdCByZWFjaGVkIGl0cyB3" +
        "aW5kb3cgY2VpbGluZy4AAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAABpTdWJzY3JpYmVyIG9mIHRoZSBtYW5kYXRlLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAE1RoZSB3aW5kb3cgY2VpbGluZy4AAAAABmFtb3VudAAAAAAACwAAAAAAAAAzVG90YWwgc2V0dGxlZCBpbnNpZGUgdGhlIHdpbmRvdywgZXF1YWwgdG8gYGFtb3VudGAuAAAAAAVzcGVudAAAAAAAAAsAAAAAAAAAM0xlZGdlciBzZXF1ZW5jZSBhdCB3" +
        "aGljaCB0aGUgY3VycmVudCB3aW5kb3cgb3BlbmVkLgAAAAATd2luZG93X3N0YXJ0X2xlZGdlcgAAAAAEAAAAAAAAABlXaW5kb3cgbGVuZ3RoIGluIGxlZGdlcnMuAAAAAAAADndpbmRvd19sZWRnZXJzAAAAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAU9FbWl0dGVkIHdoZW4gYSBtYW5kYXRlIGVudGVycyBpdHMgZ3JhY2UgcGVyaW9kIGFmdGVyIGEgZmFpbGVkIGNoYXJnZSAoIzQ2OSkuCgpUaGUgZ3JhY2UgcGVyaW9kIHN0YXJ0cyB3aGVuIGBtYXJrX3Bhc3RfZHVlYCBtb3ZlcyBhIGR1ZSwgdW5wYWlkIG1hbmRhdGUgdG8KYFBhc3REdWVgIGFuZCB0aGUgbWFuZGF0ZSBoYXMgYSBub24temVybyBmcm96ZW4gZ3JhY2Ugd2luZG93LiBBIHN1Y2Nlc3NmdWwKYGNo" +
        "YXJnZWAgYmVmb3JlIGBleHBpcmVzX2F0YCByZXN0b3JlcyBgQWN0aXZlYDsgb3RoZXJ3aXNlIHRoZSBtYW5kYXRlIGlzCmNhbmNlbGxlZCBvbmNlIHRoZSB3aW5kb3cgY2xvc2VzLgAAAAAAAAAAEkdyYWNlUGVyaW9kU3RhcnRlZAAAAAAAAQAAABRncmFjZV9wZXJpb2Rfc3RhcnRlZAAAAAcAAAAmSUQgb2YgdGhlIG1hbmRhdGUgaW4gaXRzIGdyYWNlIHBlcmlvZC4AAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAACBNZXJj" +
        "aGFudCBvd2VkIHRoZSBtaXNzZWQgY2hhcmdlLgAAAAhtZXJjaGFudAAAABMAAAABAAAANlN1YnNjcmliZXIgd2hvIGNhbiBzdGlsbCB0b3AgdXAgYW5kIHNldHRsZSB0aGUgY2hhcmdlLgAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAAMlVuaXggc2Vjb25kcyB3aGVuIHRoZSBtYW5kYXRlIHdhcyBtYXJrZWQgcGFzdCBkdWUuAAAAAAAOcGFzdF9kdWVfc2luY2UAAAAAAAYAAAAAAAAAPEZyb3plbiBncmFjZSB3aW5kb3cg" +
        "aW4gc2Vjb25kcy4gWmVybyBuZXZlciBlbWl0cyB0aGlzIGV2ZW50LgAAABFncmFjZV9wZXJpb2Rfc2VjcwAAAAAAAAYAAAAAAAAARFVuaXggc2Vjb25kcyB3aGVuIHRoZSBncmFjZSBwZXJpb2QgZW5kcyBhbmQgY2FuY2VsbGF0aW9uIGlzIGFsbG93ZWQuAAAACmV4cGlyZXNfYXQAAAAAAAYAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJz" +
        "aW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAadFbWl0dGVkIHdoZW4gYSBtYW5kYXRlJ3Mgb3duZXJzaGlwIG1vdmVzIGZyb20gb25lIHN1YnNjcmliZXIgdG8gYW5vdGhlciB2aWEKYHByb3Bvc2VfbWFuZGF0ZV9vd25lcmAgLyBgYWNjZXB0X21hbmRhdGVfb3duZXJgLCBvciBpbiBvbmUgY2FsbCB2aWEKYHRyYW5zZmVyX21hbmRhdGVgICgjNDcxKS4gRnV0dXJlIGNoYXJnZXMgYXJlIGRlYml0ZWQgZnJvbSB0aGUgbmV3CnN1YnNjcmliZXIncyB2YXVsdDsg" +
        "dGhlIG1hbmRhdGUncyBoaXN0b3J5LCBpdHMgZnJvemVuIHRlcm1zIGFuZCB0aGUgbWVyY2hhbnQKaW5kZXggYXJlIHVuY2hhbmdlZC4gQW4gdW51c2VkIG9uZS1vZmYgY2hhcmdlIGF1dGhvcml6YXRpb24gZG9lcyBub3QgY2FycnkKb3Zlci4gUHJlY2VkZWQgYnkgYSBgTWFuZGF0ZVVwZGF0ZWRgIHdpdGggdGhlIGZ1bGwgbWFuZGF0ZS4AAAAAAAAAABJNYW5kYXRlVHJhbnNmZXJyZWQAAAAAAAEAAAATbWFuZGF0ZV90cmFu" +
        "c2ZlcnJlZAAAAAAEAAAAHklEIG9mIHRoZSB0cmFuc2ZlcnJlZCBtYW5kYXRlLgAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAAJ1N1YnNjcmliZXIgdGhlIG1hbmRhdGUgbW92ZWQgYXdheSBmcm9tLgAAAAAOb2xkX3N1YnNjcmliZXIAAAAAABMAAAABAAAAIFN1YnNjcmliZXIgdGhlIG1hbmRhdGUgbW92ZWQgdG8uAAAADm5ld19zdWJzY3JpYmVyAAAAAAATAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50" +
        "LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAKFFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHBhdXNlcyBvciByZXN1bWVzIHRoZSBwcm90b2NvbCAoIzI4NSkuIE9ubHkgZW1pdHRlZAp3aGVuIHRoZSBzd2l0Y2ggYWN0dWFsbHkgY2hhbmdlcywgc28gYW4gaW5kZXhlciBjYW4gdHJlYXQgZXZlcnkgZXZlbnQgYXMgYQp0cmFuc2l0aW9uLgAAAAAAAAAAAAAUUHJvdG9jb2xQYXVzZUNoYW5nZWQAAAABAAAAFnByb3RvY29sX3BhdXNlX2NoYW5nZWQAAAAAAAMAAAAm" +
        "QWRtaW4gYWNjb3VudCB0aGF0IGZsaXBwZWQgdGhlIHN3aXRjaC4AAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAQGB0cnVlYCB3aGVuIHRoZSBwcm90b2NvbCBpcyBub3cgcGF1c2VkLCBgZmFsc2VgIHdoZW4gaXQgcmVzdW1lZC4AAAAGcGF1c2VkAAAAAAABAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAEVFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIGRpc3B1dGUgcmVzb2x1dGlvbiB0aW1lb3V0ICgjNDgzKS4AAAAAAAAAAAAAFURpc3B1dGVUaW1lb3V0Q2hhbmdlZAAAAAAAAAEAAAAXZGlzcHV0ZV90aW1lb3V0X2NoYW5nZWQAAAAAAwAAABtBZG1pbiB0aGF0IG1hZGUgdGhlIGNoYW5nZS4AAAAABWFkbWluAAAAAAAAEwAAAAEAAAAXTmV3IHRpbWVvdXQgaW4gbGVkZ2Vycy4AAAAADGxlZGdlcl9j" +
        "b3VudAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAEpFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmV2b2tlcyB0aGUgb25lLW9mZiBjaGFyZ2UgY2FwLgAAAAAAAAAAABVFeHRyYUNoYXJnZUNhcENoYW5nZWQAAAAAAAABAAAAGGV4dHJhX2NoYXJnZV9jYXBfY2hhbmdlZAAAAAQAAAA2SUQgb2YgdGhlIG1hbmRhdGUgd2hvc2Ugb25lLW9mZiBhdXRob3JpemF0aW9uIGNoYW5nZWQuAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAt" +
        "U3Vic2NyaWJlciB3aG8gYXV0aG9yaXplZCB0aGUgb25lLW9mZiBjaGFyZ2UuAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAABAAAALU1heGltdW0gYW1vdW50IGF1dGhvcml6ZWQsIG9yIDAgd2hlbiByZXZva2VkLgAAAAAAAANjYXAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIG9wZXJhdG9yIGNoYW5nZXMgdGhlIGBjaGFyZ2VfYmF0Y2hgIGxpbWl0ICgjNDI0KS4AAAAAAAAAAAAXQ2hhcmdlQmF0Y2hMaW1pdENoYW5nZWQAAAAAAQAAABpjaGFyZ2VfYmF0Y2hfbGltaXRfY2hhbmdlZAAAAAAAAwAAACBPcGVyYXRvciB0aGF0IGNoYW5nZWQgdGhlIGxpbWl0LgAAAAhvcGVyYXRvcgAAABMAAAABAAAALk1vc3QgbWFuZGF0ZXMgb25lIGBjaGFyZ2VfYmF0Y2hg" +
        "IG1heSBub3cgdGFrZS4AAAAAAAVsaW1pdAAAAAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAItFbWl0dGVkIHdoZW4gYSBwbGFuJ3MgY29tbWl0dGVkIHJldmVudWUgcGVyIHBlcmlvZCBjaGFuZ2VzLiBUaGlzIGFsbG93cwpkYXNoYm9hcmRzIHRvIHRyYWNrIE1SUi9BUlIgb24tY2hhaW4gd2l0aG91dCBzY2FubmluZyBhbGwgbWFuZGF0ZXMuAAAAAAAAAAAXQ29tbWl0dGVkUmV2ZW51ZUNoYW5nZWQAAAAAAQAAABljb21taXR0ZWRfcmV2ZW51ZV9jaGFuZ2VkAAAAAAAABgAAAC9JRCBvZiB0aGUgcGxhbiB3" +
        "aG9zZSBjb21taXR0ZWQgcmV2ZW51ZSBjaGFuZ2VkLgAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAABlNZXJjaGFudCBvd25pbmcgdGhlIHBsYW4uAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAhVG9rZW4gdGhlIHBsYW4gaXMgZGVub21pbmF0ZWQgaW4uAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAgTmV3IGNvbW1pdHRlZCBhbW91bnQgcGVyIHBlcmlvZC4AAAANbmV3X2NvbW1pdHRlZAAAAAAAAAsAAAAAAAAAGkJpbGxpbmcg" +
        "cGVyaW9kIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAAAAAAACZBZGRyZXNzIG9mIHRoZSBjb250cmFjdCBhZG1pbmlzdHJhdG9yLgAAAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAClBZGRyZXNzIG9mIHRoZSBjb25maWd1cmVkIHZhdWx0IGNvbnRyYWN0LgAAAAAAAAV2YXVsdAAAAAAAAAAAAAABAAAD6QAAABMAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAr5UZXJtaW5hdGUgYSBtYW5kYXRlIHBlcm1hbmVudGx5LiBPbmx5IHRoZSBzdWJzY3JpYmVyIG1heSBkbyB0aGlzLCBhbmQKaXQgaXMgYWxsb3dlZCBvbmNlIHRoZSBtYW5kYXRlJ3MgbWluaW11bSBjb21taXRtZW50IGhhcyBiZWVuIG1ldC4KClRoaXMgaXMgW2BTdWJzY3JpcHRpb246OmNhbmNlbF93aXRoX3JlYXNvbmBdIHdpdGgKW2BDQU5DRUxfUkVBU09OX05PTkVgXTogdGhlIG1hbmRhdGUgaXMgY2FuY2Vs" +
        "bGVkIGV4YWN0bHkgYXMgYmVmb3JlIGFuZAp0aGUgW2BDYW5jZWxsZWRgXSBldmVudCByZXBvcnRzIHJlYXNvbiBgMGAuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BDYW5jZWxsZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBu" +
        "b3QgZXhpc3QsCltgRXJyb3I6Ok5vdFN1YnNjcmliZXJgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgc3Vic2NyaWJlciwKW2BFcnJvcjo6TWFuZGF0ZU5vdEFjdGl2ZWBdIGlmIHRoZSBtYW5kYXRlIGlzIGFscmVhZHkgY2FuY2VsbGVkIG9yIGNvbXBsZXRlZCwKb3IgW2BFcnJvcjo6TWluaW11bUNvbW1pdG1lbnROb3RNZXRgXSBpZiBpdHMgY29tbWl0dGVkIHBlcmlvZHMgaGF2ZSBub3QgZWxhcHNlZC4AAAAAAAZjYW5j" +
        "ZWwAAAAAAAIAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABFeGVjdXRlIGEgZHVlIGNoYXJnZS4KCk9wZW4gdG8gYW55IGNhbGxlcjogdGhlIG1hbmRhdGUgaXRzZWxmIGlzIHRoZSBhdXRob3JpemF0aW9uLCBzbyB0aGUKbWVyY2hhbnQsIGEga2VlcGVyIGJvdCwgb3IgdGhlIHN1YnNjcmliZXIgbWF5IGFsbCBzZXR0bGUgaXQuIGBrZWVwZXJgCm11c3QgYXV0aG9yaXplIHRoaXMgY2FsbCwgYmVjYXVzZSB0aGUgcGxhbidzIHRpcCBpcyBwYWlkIHRvIGl0OyB0aGF0IGlz" +
        "CnRoZSBvbmx5IHNpZ25hdHVyZSByZXF1aXJlZCwgYW5kIGl0IGdyYW50cyBubyBwb3dlciBvdmVyIHRoZSBtYW5kYXRlLgpDb21wZXRpbmcga2VlcGVycyBhcmUgd2hhdCBrZWVwcyBiaWxsaW5nIGFsaXZlIHdpdGhvdXQgdHJ1c3Rpbmcgb25lCm9wZXJhdG9yIHRvIHN0YXkgb25saW5lLgoKVGhlIHRpcCBpcyBwYWlkIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZSAoc2VlIHRoZSBwbGFuJ3MKYGtlZXBlcl9icHNgKSwg" +
        "c28gdGhlIHN1YnNjcmliZXIgaXMgZGViaXRlZCBleGFjdGx5IGBtYW5kYXRlLmFtb3VudGAKd2hldGhlciBvciBub3QgYSB0aXAgaXMgcGFpZCwgYW5kIHRoZSBwcm90b2NvbCBmZWUgaXMgdW5hZmZlY3RlZC4KCmBuZXh0X2NoYXJnZWAgYWR2YW5jZXMgdG8gYG5vdyArIHBlcmlvZGAgcmF0aGVyIHRoYW4KYG5leHRfY2hhcmdlICsgcGVyaW9kYC4gQSBrZWVwZXIgb3V0YWdlIHRoZXJlZm9yZSBkZWxheXMgYmlsbGluZyBp" +
        "bnN0ZWFkCm9mIGFjY3VtdWxhdGluZyBhIGJhY2tsb2cgdGhhdCBjb3VsZCBkcmFpbiBhIHZhdWx0IGluIG9uZSBidXJzdC4gVGhlCnRyYWRlb2ZmIGlzIHNsb3cgZm9yd2FyZCBkcmlmdCwgd2hpY2ggZmF2b3VycyB0aGUgc3Vic2NyaWJlci4KClNlZSBbQURSIDAwMDVdKC4uLy4uL2RvY3MvYWRyLzAwMDUtcGVybWlzc2lvbmxlc3MtY2hhcmdlLm1kKSBmb3IgYQpkZXRhaWxlZCBleHBsYW5hdGlvbiBvZiB3aHkgcGVybWlz" +
        "c2lvbmxlc3MgY2hhcmdpbmcgaXMgc2FmZSBhbmQKa2VlcGVyIG9wZXJhdGlvbmFsIGd1aWRhbmNlLgoKIyBBdXRoClJlcXVpAAAABmNoYXJnZQAAAAAAAgAAAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAfQAAAADENoYXJnZVJlc3VsdAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADxSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgbGlua2VkIGNvbnRyYWN0IGFkZHJlc3Nlcy4AAAAGaGVhbHRoAAAAAAAAAAAAAQAAA+kAAAfQAAAADkNvbnRyYWN0SGVhbHRoAAAAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAJhUcnVlIHdoZW4gYGNoYXJnZWAgd291bGQgc3VjY2VlZCBvbiB0aW1pbmcsIHN0YXR1cyBhbmQgYWN0aXZhdGlvbgpsZWRnZXIgZ3JvdW5kcy4gRG9lcyBub3QgY2hlY2sgdmF1bHQgYmFsYW5jZTsgYSBmdW5kZWQtbmVzcyBjaGVjawppcyB0aGUgY2FsbGVyJ3Mgam9iLgAAAAZpc19kdWUAAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABSZWZ1bmQgcGFydCBvZiB3aGF0IHRoaXMgbWFuZGF0ZSBwYWlkIHRoZSBtZXJjaGFudC4KClRoZSBtZXJjaGFudCByZXR1cm5zIG1vbmV5IGZyb20gaXRzIG93biB3YWxsZXQsIHN0cmFpZ2h0IHRvIHRoZQpzdWJzY3JpYmVyJ3Mgd2FsbGV0LCBhbmQgdGhlIGNvbnRyYWN0IHJlY29yZHMgdGhlIHJlZnVuZCBvbiB0aGUKbWFuZGF0ZSBhbmQgZW1pdHMgYFJlZnVuZGVkYCwgc28gdGhlIGRpc3B1dGUgdHJhaWwg" +
        "bGl2ZXMgb24gY2hhaW4KaW5zdGVhZCBvZiBpbiBhZC1ob2MgdHJhbnNmZXJzIG5vYm9keSBjYW4gYXR0cmlidXRlLiBJdCBkZWxpYmVyYXRlbHkKZG9lcyBub3QgdG91Y2ggdGhlIHZhdWx0OiBjcmVkaXRpbmcgaW50ZXJuYWwgYmFsYW5jZXMgd2l0aG91dCBtb3ZpbmcKdG9rZW5zIHdvdWxkIGJyZWFrIHRoZSB2YXVsdCdzIGludmFyaWFudCB0aGF0IGludGVybmFsIGJhbGFuY2VzIHN1bSB0bwppdHMgaG9sZGluZ3MuCgpU" +
        "b3RhbCByZWZ1bmRzIGFyZSBjYXBwZWQgYXQgd2hhdCB0aGUgbWVyY2hhbnQgYWN0dWFsbHkgY29sbGVjdGVkIGZvcgp0aGlzIG1hbmRhdGUgKHByaWNlIG1pbnVzIHRoZSBmcm96ZW4gZmVlIGFuZCB0aXAsIHBlciBzZXR0bGVkIGNoYXJnZSksCnNvIGEgbWVyY2hhbnQgY2FuIG5ldmVyICJyZWZ1bmQiIG1vcmUgdGhhbiBpdCBldmVyIHJlY2VpdmVkLiBUaGUgY2FwCmhvbGRzIHJlZ2FyZGxlc3Mgb2YgbWFuZGF0ZSBzdGF0" +
        "dXMsIHdoaWNoIGlzIHdoeSBhIGNhbmNlbGxlZCBtYW5kYXRlCnJlbWFpbnMgcmVmdW5kYWJsZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG1lcmNoYW50YC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BSZWZ1bmRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJv" +
        "cjo6Tm90TWVyY2hhbnRgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgbWVyY2hhbnQsCltgRXJyb3I6OkludmFsaWRBbW91AAAABnJlZnVuZAAAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAIJQcm90b2NvbCBmZWUgaW4gYmFzaXMgcG9pbnRzIGEgbWFuZGF0ZSBvcGVuZWQgbm93IHdvdWxkIGdldC4gSW5jbHVkZXMKYSBzY2hlZHVsZWQgY2hhbmdlIGZyb20gaXRzIGBlZmZlY3RpdmVfYXRgIGxlZGdlciBvbiAoIzQyNikuAAAAAAAHZmVlX2JwcwAAAAAAAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABNb3ZlIGEgbWFuZGF0ZSBvbnRvIGEgZGlmZmVyZW50IHBsYW4uCgpNb3ZpbmcgdG8gYSBtb3JlIGV4cGVuc2l2ZSBwbGFuIGNvbGxlY3RzIHRoZSBwcmljZSBkaWZmZXJlbmNlIGZvciB0aGUKcGFydCBvZiB0aGUgY3VycmVudCBwZXJpb2QgdGhhdCBpcyBzdGlsbCBhaGVhZCwgcHJvcmF0ZWQgYW5kIHJvdW5kZWQKaW4gdGhlIHN1YnNjcmliZXIncyBmYXZvdXIuIE1vdmluZyB0byBhIGNoZWFwZXIgcGxhbiB0" +
        "YWtlcyBlZmZlY3QgYXQKdGhlIG5leHQgY2hhcmdlIGFuZCBuZXZlciByZWZ1bmRzIGFueXRoaW5nOiB0aGUgc3Vic2NyaWJlciBoYXMKYWxyZWFkeSBwYWlkIGZvciB0aGUgcGVyaW9kIHRoZXkgYXJlIGluLgoKVGhlIHJ1bGVzIHRoYXQga2VlcCB0aGlzIHNhZmU6CgotIE9ubHkgdGhlIHN1YnNjcmliZXIgbWF5IGNhbGwgaXQsIGFuZCBvbmx5IGZvciB0aGVpciBvd24gbWFuZGF0ZS4KLSBUaGUgbmV3IHBsYW4gbXVzdCBi" +
        "ZSBhY3RpdmUsIGRlbm9taW5hdGVkIGluIHRoZSBzYW1lIHRva2VuIChhCm1hbmRhdGUncyB0b2tlbiBpcyBmcm96ZW4gd2hlbiBpdCBpcyBvcGVuZWQpIGFuZCBiZWxvbmcgdG8gdGhlIHNhbWUKbWVyY2hhbnQgKHRoZSBtYW5kYXRlJ3MgbWVyY2hhbnQgZGVjaWRlcyB3aG8gaXMgcGFpZCBhbmQgd2hvIG1heQpyZWZ1bmQpLgotIFRoZSBhbW91bnQgY2hhcmdlZCBub3cgaXMgdGhlIHByaWNlIGRpZmZlcmVuY2UgbXVsdGlw" +
        "bGllZCBieSB0aGUKZnJhY3Rpb24gb2YgdGhlIGN1cnJlbnQgcGVyaW9kIHRoYXQgaXMgbGVmdCwgdHJ1bmNhdGVkIHRvd2FyZHMgemVyby4KVGhlIHN1YnNjcmliZXIgdGhlcmVmb3JlIG5ldmVyIHBheXMgbW9yZSB0aGFuIHRoZSBleGFjdCBkaWZmZXJlbmNlLAphbmQgbmV2ZXIgbGVzcyB0aGFuIHplcm8uCi0gVGhlIGJpbGxpbmcgZGF0ZSBkb2VzIG5vdCBtb3ZlOiB0aGUgbmV4dCBjaGFyZ2Ugc3RpbGwgZmFsbHMgZHVl" +
        "IGF0CmBuZXh0X2NoYXJnZWAsIGFuZCBjYXJyaWVzIHRoZSBuZXcgcGxhbidzIHByaWNlIGZyb20gdGhlbiBvbi4KClNlZSBbAAAAB3VwZ3JhZGUAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAALbmV3X3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAMNUaGlzIGNvbnRyYWN0J3MgbmFtZSBhbmQgdmVyc2lvbiwgYXMgYG5hbWVAc2VtdmVyYCwgZm9yIGV4YW1wbGUKYHBheWZsb3ctc3Vic2NyaXB0aW9uQDEuMC4wYC4gQm90aCBwYXJ0cyBjb21lIGZyb20gQ2FyZ28gYXQgY29tcGlsZQp0aW1lICgjNDIzKS4gW2BDb250cmFjdEhlYWx0aDo6dmVyc2lvbmBdIHN0YXlzIHRoZSBiYXJlIHNlbXZlci4AAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAQ",
        "AAAAAAAAADVUaGUgYWRkcmVzcyBob2xkaW5nIHRoZSBvcGVyYXRvciByb2xlLCBpZiBhbnkgKCM0MjQpLgAAAAAAAAhvcGVyYXRvcgAAAAAAAAABAAAD6AAAABM=",
        "AAAAAAAAAtVDaGFuZ2UgdGhlIHNlYXQgY291bnQgb24gYW4gYWN0aXZlIG1hbmRhdGUuCgpTZWF0LWJhc2VkIHBsYW5zIHByaWNlIGJ5IHRoZSBudW1iZXIgb2YgdXNlcnMgb24gYSB0ZWFtLiBUaGlzIGZ1bmN0aW9uCmxldHMgdGhlIHN1YnNjcmliZXIgZ3JvdyBvciBzaHJpbmsgdGhlIHNlYXQgY291bnQ7IHRoZSBuZXcgY291bnQgdGFrZXMKZWZmZWN0IGZyb20gdGhlIG5leHQgY2hhcmdlIHNvIG5vIHByb3JhdGlvbiBp" +
        "cyBuZWVkZWQuIE9ubHkgdGhlCnN1YnNjcmliZXIgbWF5IGNhbGwgaXQsIHRoZSBtYW5kYXRlIG11c3QgYmUgYWN0aXZlIChub3QgY2FuY2VsbGVkIG9yCmNvbXBsZXRlZCksIGFuZCBgc2VhdHNgIG11c3QgYmUgYXQgbGVhc3QgMS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYFNlYXRzQ2hhbmdlZGBdLgoK" +
        "IyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90U3Vic2NyaWJlcmBdIGlmIHRoZSBjYWxsZXIgaXMgbm90IHRoZSBzdWJzY3JpYmVyLApbYEVycm9yOjpNYW5kYXRlTm90QWN0aXZlYF0gaWYgdGhlIG1hbmRhdGUgaXMgY2FuY2VsbGVkIG9yIGNvbXBsZXRlZCwgb3IKW2BFcnJvcjo6SW52YWxpZFNlYXRzYF0gaWYgYHNl" +
        "YXRzYCBpcyB6ZXJvLgAAAAAAAAlzZXRfc2VhdHMAAAAAAAADAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAVzZWF0cwAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA5NPcGVuIGEgbWFuZGF0ZSBhZ2FpbnN0IGEgcHVibGlzaGVkIHBsYW4uCgpUaGUgcGxhbidzIHRlcm1zIGFuZCB0aGUgc3Vic2NyaWJlcidzIHNlbGVjdGVkIHRva2VuIGFyZSBjb3BpZWQgaW50bwp0aGUgbWFuZGF0ZSBoZXJlIGFuZCBuZXZlciByZS1yZWFkLCBzbyBhIG1lcmNoYW50IGNhbm5vdCBjaGFuZ2UgdGhlCnByaWNlIG9yIHNldHRsZW1lbnQgdG9rZW4gb2YgYSBzdWJzY3JpcHRpb24gYWZ0ZXIgdGhl" +
        "IGZhY3QuClRoZSBmaXJzdCBjaGFyZ2UgaXMgZHVlIGltbWVkaWF0ZWx5OiB0aGlzIGlzIGBzdWJzY3JpYmVfYXQoLi4uLCBub3cpYC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYFN1YnNjcmliZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZE1heFRvdGFsYF0gaWYgYG1heF90b3Rh" +
        "bCA8IDBgLApbYEVycm9yOjpNaW5pbXVtQ29tbWl0bWVudE5vdE1ldGBdIGlmIGBtYXhfY2hhcmdlc2Agb3IgYG1heF90b3RhbGAKd291bGQgbGV0IHRoaXMgbWFuZGF0ZSBlbmQgYmVmb3JlIGl0cyBwbGFuJ3MgY29tbWl0bWVudCwKUmV0dXJucyBbYEVycm9yOjpUb2tlbk5vdEFjY2VwdGVkYF0gaWYgYHRva2VuYCBpcyBub3QgYWNjZXB0ZWQgYnkgdGhlCnBsYW4sIFtgRXJyb3I6OkludmFsaWRNYXhUb3RhbGBdIGlmIGBt" +
        "YXhfdG90YWwgPCAwYCwKW2BFcnJvcjo6UGxhbkluYWN0aXZlYF0gaWYgdGhlIHRhcmdldCBwbGFuIGlzIGluYWN0aXZlLApbYEVycm9yOjpQbGFuRXhwaXJlZGBdIGlmIGl0cyBleHBpcnkgbGVkZ2VyIGhhcyBiZWVuIHJlYWNoZWQKKCM0NzkpLCBvciBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIGNvbmZpZ3VyYXRpb24ga2V5cyBhcmUKbWlzc2luZy4AAAAACXN1YnNjcmliZQAAAAAAAAYAAAAAAAAACnN1YnNjcmli" +
        "ZXIAAAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAAAAAAAAltYXhfdG90YWwAAAAAAAALAAAAAAAAAAhyZWZlcnJlcgAAA+gAAAATAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAjNQYXVzZSBvciByZXN1bWUgYmlsbGluZyB3aXRob3V0IGxvc2luZyB0aGUgbWFuZGF0ZSdzIGhpc3RvcnkuCgpBbiBvcGVuLWVuZGVkIHBhdXNlOiBhIG1hbmRhdGUgcGF1c2VkIHRoaXMgd2F5IHN0YXlzIHBhdXNlZCB1bnRpbCBpdCBpcwpyZXN1bWVkIGhlcmUuIGBwYXVzZV91bnRpbGAgaXMgdGhlIGFsdGVybmF0aXZlIGZvciBhIHBhdXNlIHRoYXQgc2hvdWxkCmxpZnQgYnkgaXRzZWxmLgoKIyBBdXRoClJl" +
        "cXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgUGF1c2VDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgdGhlIHN1YnNjcmliZXIsIG9yCltg" +
        "RXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBjYW5ub3QgYmUgdHJhbnNpdGlvbmVkIChlLmcuIGNhbmNlbGxlZC9jb21wbGV0ZWQpLgAAAAAKc2V0X3BhdXNlZAAAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAArBQZXJtYW5lbnRseSBjYW5jZWwgZXZlcnkgY2FuY2VsbGFibGUgbWFuZGF0ZSBpbiBvbmUgcGFnZSBvZiB0aGUKc3Vic2NyaWJlcidzIGluZGV4LiBUaGUgc2NhbiBpcyBjYXBwZWQgYXQgYE1BWF9QQUdFYDsgcmVhZGluZyBpbmRleApzbG90cyBkaXJlY3RseSBhdm9pZHMgdG91Y2hpbmcgdGhlIHNlcGFyYXRlIGNvdW50IGVudHJ5LCBrZWVwaW5nIGEKZnVsbCBwYWdlIHdpdGhpbiB0aGUgMTAwLWVudHJ5IHRy" +
        "YW5zYWN0aW9uIGxpbWl0LgoKTWFuZGF0ZXMgYWxyZWFkeSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIGFyZSBza2lwcGVkLCBzbyBjYWxsaW5nIGl0CnR3aWNlIGlzIGhhcm1sZXNzLiBPcGVuIG1hbmRhdGVzIHdob3NlIG1pbmltdW0gY29tbWl0bWVudCBoYXMgbm90CmJlZW4gbWV0IGFyZSBhbHNvIHNraXBwZWQuIFJldHVybnMgaG93IG1hbnkgdGhpcyBjYWxsIGNhbmNlbGxlZC4gRWFjaApbYENhbmNlbGxlZGBdIGV2ZW50" +
        "IHJlcG9ydHMgcmVhc29uIFtgQ0FOQ0VMX1JFQVNPTl9OT05FYF06IGEKc3Vic2NyaWJlciB3aG8gY2xlYXJzIG91dCBldmVyeXRoaW5nIGlzIG5vdCBleHBsYWluaW5nIG9uZSBieSBvbmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIG9uZSBbYENhbmNlbGxlZGBdIHBlciBtYW5kYXRlIGl0IGNhbmNlbHMuAAAAC2NhbmNlbF9wYWdlAAAAAAMAAAAA" +
        "AAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAllFbmQgYSBtYW5kYXRlIGZyb20gdGhlIG1lcmNoYW50J3Mgc2lkZSwgZm9yIGV4YW1wbGUgd2hlbiB0aGUgc2VydmljZSBpcwpkaXNjb250aW51ZWQuIERlYWN0aXZhdGluZyBhIHBsYW4gb25seSBzdG9wcyBuZXcgc3Vic2NyaXB0aW9uczsgdGhpcyBpcwpob3cgYSBtZXJjaGFudCBzdG9wcyBiaWxsaW5nIHRoZSBvbmVzIGFscmVhZHkgb3Blbi4gTGlrZSBgY2FuY2VsYCwgaXQKaXMgcGVybWFuZW50LCBhbmQg" +
        "aXQgY2FuIG9ubHkgZXZlciByZWR1Y2Ugd2hhdCB0aGUgc3Vic2NyaWJlciBwYXlzLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYE1hbmRhdGVFbmRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6" +
        "Tm90TWVyY2hhbnRgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCB0aGUgbWVyY2hhbnQsIG9yCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBpcyBhbHJlYWR5IGNhbmNlbGxlZCBvciBjb21wbGV0ZWQuAAAAAAAAC2VuZF9tYW5kYXRlAAAAAAIAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAACNMb29rIHVwIGEgbWFuZGF0ZSBieSBpdHMgdW5pcXVlIElELgAAAAALZ2V0X21hbmRhdGUAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAH0AAAAAdNYW5kYXRlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA8lQYXVzZSBiaWxsaW5nIHVudGlsIGEgZ2l2ZW4gZGF0ZSwgd2l0aG91dCBuZWVkaW5nIGEgdHJhbnNhY3Rpb24gZnJvbQp0aGUgc3Vic2NyaWJlciBhZnRlcndhcmRzLgoKVGhlIG1hbmRhdGUgaXMgcGF1c2VkIGxpa2UgYHNldF9wYXVzZWRgIGRvZXMsIGJ1dCBpdCBjYXJyaWVzIGEKc2NoZWR1bGU6IG9uY2UgdGhlIGxlZGdlciBjbG9jayByZWFjaGVzIGB1bnRpbGAsIGBjaGFyZ2VgIGFuZCBgaXNfZHVlYAp0" +
        "cmVhdCBpdCBhcyBBY3RpdmUgYWdhaW4gb24gdGhlaXIgb3duLiBUaGUgcmVzdW1lIGlzIHRoZXJlZm9yZSBmcmVlIOKAlApubyBrZWVwZXIgd2luZG93IGlzIG1pc3NlZCBiZWNhdXNlIHRoZSBzdWJzY3JpYmVyIGZvcmdvdCB0byByZXN1bWUsCndoaWNoIGlzIHdoYXQgbG9zZXMgbWVyY2hhbnRzIHRoZWlyIHJldHVybmluZyBjdXN0b21lcnMuCgpgbmV4dF9jaGFyZ2VgIGlzIHB1c2hlZCB0byBhdCBsZWFzdCBgdW50aWxg" +
        "LCBzbyBiaWxsaW5nIGNvbnRpbnVlcyBmcm9tCnRoZSBlbmQgb2YgdGhlIHBhdXNlIHJhdGhlciB0aGFuIGZyb20gYSBkYXRlIHRoYXQgaGFzIGFscmVhZHkgcGFzc2VkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgUGF1c2VDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVO" +
        "b3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgdGhlIHN1YnNjcmliZXIsCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiB0aGUgbWFuZGF0ZSBpcyBjYW5jZWxsZWQgb3IgY29tcGxldGVkLCBvcgpbYEVycm9yOjpJbnZhbGlkVW50aWxgXSBpZiBgdW50aWxgIGlzIGVhcmxpZXIgdGhhbiBvciBlcXVhbCB0byBj" +
        "dXJyZW50IHRpbWVzdGFtcC4AAAAAAAALcGF1c2VfdW50aWwAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAFdW50aWwAAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAERUaGUgc2NoZWR1bGVkIGZlZSBjaGFuZ2UgdGhhdCBoYXMgbm90IGJlZW4gYWN0aXZhdGVkLCBpZiBhbnkgKCM0MjYpLgAAAAtwZW5kaW5nX2ZlZQAAAAAAAAAAAQAAA+gAAAfQAAAAClBlbmRpbmdGZWUAAA==",
        "AAAAAAAAAudTY2hlZHVsZSBhIHByb3RvY29sIGZlZSBjaGFuZ2UgKCM0MjYpLgoKYG5ld19icHNgIGFwcGxpZXMgZnJvbSBsZWRnZXIgc2VxdWVuY2UgYGVmZmVjdGl2ZV9hdGAsIHdoaWNoIG11c3QgYmUKYXQgbGVhc3QgYG1pbl9mZWVfZGVsYXlgIGxlZGdlcnMgYXdheS4gVW50aWwgdGhlbiBuZXcgbWFuZGF0ZXMgc3RpbGwKZ2V0IHRoZSBvbGQgZmVlLiBFdmVyeSBvcGVuIG1hbmRhdGUga2VlcHMgdGhlIGZlZSBpdCB3" +
        "YXMgY3JlYXRlZAp3aXRoLCBzbyBhIGNoYW5nZSBuZXZlciByZXByaWNlcyBhbiBleGlzdGluZyBzdWJzY3JpYmVyLiBTY2hlZHVsaW5nCmFnYWluIHJlcGxhY2VzIGEgY2hhbmdlIHRoYXQgaGFzIG5vdCB0YWtlbiBlZmZlY3QuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYC4KCiMgRXZlbnRzCkVtaXRzIFtgRmVlUGVuZGluZ2BdLCBwcmVjZWRl" +
        "ZCBieSBbYEZlZUFjdGl2YXRlZGBdIGlmIGFuIGVhcmxpZXIKY2hhbmdlIGhhZCB0YWtlbiBlZmZlY3QgYnV0IHdhcyBub3QgeWV0IGFjdGl2YXRlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUsCltgRXJyb3I6OkZlZVRvb0hpZ2hgXSBpZiBgbmV3X2JwcyA+IE1BWF9GRUVfQlBTYCwgb3IKW2BFcnJvcjo6RmVlRGVsYXlUb29TaG9ydGBd" +
        "IGlmIGBlZmZlY3RpdmVfYXRgIGlzIHRvbyBzb29uLgAAAAALc2V0X2ZlZV9icHMAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAduZXdfYnBzAAAAAAQAAAAAAAAADGVmZmVjdGl2ZV9hdAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMgb25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVz" +
        "cyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3IuAAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJ" +
        "bmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAeJXcml0ZSBhIHNjaGVkdWxlZCBmZWUgdGhhdCBoYXMgcmVhY2hlZCBpdHMgbGVkZ2VyIGFzIHRoZSBjdXJyZW50IGZlZQphbmQgcmV0dXJuIGl0ICgjNDI2KS4KCk9wdGlvbmFsOiB0aGUgZmVlIGFwcGxpZXMgZnJvbSBgZWZmZWN0aXZlX2F0YCBlaXRoZXIgd2F5LCBhbmQgdGhlCm5leHQgbmV3IG1hbmRhdGUgYWN0aXZhdGVzIGl0IHRvby4gQ2FsbGluZyB0aGlzIHB1Ymxpc2hlcwpbYEZlZUFjdGl2YXRlZGBd" +
        "IHdpdGhvdXQgd2FpdGluZyBmb3Igb25lLgoKIyBBdXRoCk5vbmUuIEFueW9uZSBtYXkgY2FsbCBpdDsgdGhlIGFkbWluIGFscmVhZHkgY2hvc2UgdGhlIG91dGNvbWUuCgojIEV2ZW50cwpFbWl0cyBbYEZlZUFjdGl2YXRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb1BlbmRpbmdGZWVgXSBpZiBub3RoaW5nIGlzIHNjaGVkdWxlZCwgb3IKW2BFcnJvcjo6RmVlTm90RWZmZWN0aXZlYF0gYmVmb3JlIGBlZmZl" +
        "Y3RpdmVfYXRgLgAAAAAADGFjdGl2YXRlX2ZlZQAAAAAAAAABAAAD6QAAAAQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAtRDaGFyZ2Ugc2V2ZXJhbCBtYW5kYXRlcyBpbiBvbmUgdHJhbnNhY3Rpb24gKCM0MjQpLgoKRWFjaCBtYW5kYXRlIGlzIHNldHRsZWQgZXhhY3RseSBhcyBieSBgY2hhcmdlYCwgd2l0aCBgb3BlcmF0b3JgIGFzCnRoZSBrZWVwZXIgdGhhdCByZWNlaXZlcyBhbnkgdGlwLiBPbmUgdGhhdCBjYW5ub3QgYmUgY2hhcmdlZCBpcwpza2lwcGVkIHdpdGggaXRzIGVycm9yIGNvZGUgaW4gdGhlIHJlc3VsdCwgYW5kIHRo" +
        "ZSByZXN0IHN0aWxsCnNldHRsZS4gUmVzdWx0cyBhcmUgaW4gdGhlIG9yZGVyIG9mIGBtYW5kYXRlX2lkc2AuCgojIFJvbGUKKipvcGVyYXRvcioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG9wZXJhdG9yYC4KCiMgRXZlbnRzCkFzIGBjaGFyZ2VgLCBmb3IgZWFjaCBtYW5kYXRlIGNoYXJnZWQsIGFuZCBbYENoYXJnZVNraXBwZWRgXSBmb3IKZWFjaCBkdWUgbWFuZGF0ZSB0aGF0IGNv" +
        "dWxkIG5vdCBiZSAoIzIyOSkuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdE9wZXJhdG9yYF0gaWYgYG9wZXJhdG9yYCBkb2VzIG5vdCBob2xkIHRoZSByb2xlLApbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdIHdoaWxlIGBzZXRfcHJvdG9jb2xfcGF1c2VkYCBpcyBvbiwgb3IKW2BFcnJvcjo6SW52YWxpZEJhdGNoU2l6ZWBdIGlmIGBtYW5kYXRlX2lkc2AgaXMgZW1wdHkgb3IgbG9uZ2VyIHRoYW4KYGNoYXJnZV9i" +
        "YXRjaF9saW1pdGAuAAAADGNoYXJnZV9iYXRjaAAAAAIAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAAAAAALbWFuZGF0ZV9pZHMAAAAD6gAAAAYAAAABAAAD6QAAA+oAAAfQAAAAEUJhdGNoQ2hhcmdlUmVzdWx0AAAAAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABTZXR0bGUgdGhlIHN1YnNjcmliZXIncyBzaW5nbGUgcHJlLWF1dGhvcml6ZWQgYWRkaXRpb25hbCBjaGFyZ2UuCgpUaGUgYW1vdW50IG11c3QgYmUgcG9zaXRpdmUgYW5kIG5vIGdyZWF0ZXIgdGhhbiB0aGUgc3Vic2NyaWJlcidzCmN1cnJlbnQgY2FwLiBTZXR0bGVtZW50IGlzIHBlcm1pc3Npb25sZXNzIG9uY2UgYXV0aG9yaXplZCwgbGlrZSBhCnJlY3VycmluZyBjaGFyZ2UuIEl0IG1heSBoYXBwZW4gYmVm" +
        "b3JlIHRoZSBuZXh0IHJlY3VycmluZyBkdWUgZGF0ZTsKdGhlIGF1dGhvcml6YXRpb24gaXMgY29uc3VtZWQgb25seSBpZiB0aGUgdmF1bHQgZGViaXQgc3VjY2VlZHMuClRoZSBleHRyYSBjaGFyZ2UgY291bnRzIHRvd2FyZCB0aGUgbWFuZGF0ZSdzIGNoYXJnZSBhbmQgc3BlbmQgY2FwcywKYnV0IGxlYXZlcyBpdHMgcmVjdXJyaW5nIHNjaGVkdWxlIHVuY2hhbmdlZC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9u" +
        "IGZyb20gYGtlZXBlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgRXh0cmFDaGFyZ2VkYF0uIElmIHRoaXMgY2hhcmdlIHJlYWNoZXMKYSBtYW5kYXRlIGNhcCwgYWxzbyBlbWl0cyBbYE1hbmRhdGVDb21wbGV0ZWRgXSBhbmQgW2BNYW5kYXRlRXhwaXJpbmdgXQooIzQ4NikuIFdoZW4gaXQgaXMgdGhlIGZpcnN0CnNldHRsZWQgY2hhcmdlIG9mIGEgbWFuZGF0ZSB3aXRoIGEgYHN0YXJ0X2xl" +
        "ZGdlcmAsIGFsc28gZW1pdHMKW2BNYW5kYXRlQWN0aXZhdGVkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpNYW5kYXRlTm90QWN0aXZlYF0gaWYgaXQgaXMgbm90IGNoYXJnZWFibGUsCltgRXJyb3I6Ok5vdFlldEFjdGl2ZWBdIGJlZm9yZSB0aGUgbWFuZGF0ZSdzIGBzdGFydF9sZWRnZXJgICgjNTA4KSwKW2BF" +
        "cnJvcjo6RXh0cmFDaGFyZ2VOb3RBdXRob3JpemVkYF0gaWYgbm8gYXV0aG9yaXphdGlvbiBpcyBwZW5kaW5nLApbYEVycm9yAAAADGNoYXJnZV9leHRyYQAAAAMAAAAAAAAABmtlZXBlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAfQAAAADENoYXJnZVJlc3VsdAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAmpJZHMgb2YgZHVlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IGBtZXJjaGFudGAncyBwbGFucywgaW4gaW5kZXgKb3JkZXIuIEEga2VlcGVyIHNldHRsaW5nIG9uZSBtZXJjaGFudCBvdGhlcndpc2UgaGFzIHRvIHJlYWQgZXZlcnkKbWFuZGF0ZSB0aGUgbWVyY2hhbnQgaGFzIGV2ZXIgaGFkIGFuZCB0ZXN0IGVhY2ggb25lIGl0c2VsZi4KClJlYWRzIGF0IG1vc3Qgb25lIHBhZ2Ugb2YgaW5kZXggc2xvdHMgYW5k" +
        "IHRoZWlyIG1hbmRhdGUgZW50cmllcywKcGx1cyBhdCBtb3N0IHR3byB3b3JkcyBvZiB0aGUgbWVyY2hhbnQncyBjbG9zZWQtcG9zaXRpb24gYml0bWFzazoKYSBjYW5jZWxsZWQgbWFuZGF0ZSBvcGVuZWQgYWZ0ZXIgIzQ0NCBpcyBza2lwcGVkIHdpdGhvdXQgcmVhZGluZwppdHMgc2xvdCBvciBpdHMgcmVjb3JkLiBJdCBjYW5ub3QgYWZmb3JkIGEgcGxhbi1yZWdpc3RyeSByZWFkIHBlcgpjYW5kaWRhdGUsIHNvIGl0IHJl" +
        "cG9ydHMgdGhlIG1hbmRhdGVzIHdob3NlIG93biBzY2hlZHVsZSBpcyBkdWU7CmBpc19kdWVgIGFuZCBgY2hhcmdlYCBhZGQgdGhlIHBsYW4tcGF1c2UgY2hlY2sgYW5kIGFyZSB0aGUgZmluYWwKYXV0aG9yaXR5IGJlZm9yZSBzZXR0bGVtZW50ICgjMzE1KS4AAAAAAAxkdWVfbWFuZGF0ZXMAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAAWpUaGUgbWFuZGF0ZSB2aWV3ICgjMzYwKTogZXZlcnl0aGluZwpbYG1hbmRhdGVfdGVybXNgXShTZWxmOjptYW5kYXRlX3Rlcm1zKSByZXR1cm5zLCBpbmNsdWRpbmcgdGhlCmVzdGltYXRlZCBgbmV4dF9jaGFyZ2VfbGVkZ2VyYCBhdCB3aGljaCBgY2hhcmdlYCB3b3VsZCBhY2NlcHQgdGhlCm5leHQgY2hhcmdlIGFzIGR1ZS4gQWxpYXMgb2YgYG1hbmRhdGVfdGVybXNgLCBrZXB0IGFzIGEgbmFtZWQKbWFuZGF0" +
        "ZS1pbmZvIHZpZXcgZm9yIGNsaWVudHMgdGhhdCBhc2sgZm9yIGl0LgoKIyBBdXRoCk5vbmUuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LgAAAAAADG1hbmRhdGVfaW5mbwAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAB9AAAAAMTWFuZGF0ZVRlcm1zAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAzVSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGBjaGFyZ2VgIHdvdWxkIHBheSByaWdodCBub3cuCgpgYW1vdW50YCBpcyB0aGUgc3Vic2NyaWJlcidzIHRvdGFsIGRlYml0LCBgZmVlYCB0aGUgcHJvdG9jb2wgc2hhcmUKYW5kIGBtZXJjaGFudF9hbW91bnRgIHRoZSBtZXJjaGFudCdzIG5ldCBzaGFyZSBhZnRlciBib3RoIHRoZSBmZWUKYW5kIHRoZSBrZWVwZXIgdGlwLiBgZHVlX2F0YCBpcyB0aGUgbWFuZGF0" +
        "ZSdzIG5leHQgY2hhcmdlCnRpbWVzdGFtcCwgYW5kIGBjaGFyZ2VhYmxlYCBtaXJyb3JzIGBpc19kdWVgOiBhY3RpdmUgc3RhdHVzLCBjYXAKbm90IHJlYWNoZWQsIGFuZCB0aGUgbGVkZ2VyIHRpbWUgaGFzIHJlYWNoZWQgYGR1ZV9hdGAuIExpa2UKYGlzX2R1ZWAsIGl0IGRvZXMgbm90IGNoZWNrIHRoZSB2YXVsdCBiYWxhbmNlLiBRdW90aW5nIHJlYWRzCnN0b3JhZ2UgYnV0IG5ldmVyIHdyaXRlcyBpdC4KClRoZSBzcGxp" +
        "dCBjb21lcyBmcm9tIHRoZSBzYW1lIHByaXZhdGUgaGVscGVyIGBjaGFyZ2VgIHVzZXMsIHNvIGEKY2xpZW50IGNhbiBkaXNwbGF5IHRoZSBleGFjdCBpbnRlZ2VycyBzZXR0bGVtZW50IHdpbGwgbW92ZSByYXRoZXIKdGhhbiByZWltcGxlbWVudGluZyB0aGUgcm91bmRpbmcuCgpgcmV0cnlfd2luZG93X2xlZGdlcnNgIGFuZCBgcmV0cnlfYXRgIGV4cG9zZSB0aGUgcGxhbidzIHJldHJ5IHdpbmRvdwpmcm96ZW4gaW50byB0" +
        "aGlzIG1hbmRhdGUgKCMzNDMpLiBXaGlsZSBgbm93IDwgcmV0cnlfYXRgLCBhIGZhaWxlZApjaGFyZ2UgY2Fubm90IGJlIG1hcmtlZCBmYWlsZWQgYW5kIG1heSBzdGlsbCBiZSByZXRyaWVkLgAAAAAAAAxxdW90ZV9jaGFyZ2UAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAfQAAAAC0NoYXJnZVF1b3RlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAcJFbmFibGUgbWV0ZXJlZCBiaWxsaW5nIGZvciBhIG1hbmRhdGUgYnkgc2V0dGluZyBpdHMgcGVyLXBlcmlvZCBjZWlsaW5nCmFuZCByZXBvcnQgYWN0dWFsIHVzYWdlIGZvciB0aGUgY3VycmVudCBiaWxsaW5nIHBlcmlvZCAoIzM1KS4KCk9ubHkgdGhlIG1hbmRhdGUncyBtZXJjaGFudCBtYXkgY2FsbCB0aGlzLiBgYW1vdW50YCBtdXN0IGJlIGF0IG1vc3QKYG1hbmRhdGUubWF4X2Ftb3VudGAgd2hlbiBtZXRl" +
        "cmluZyBpcyBlbmFibGVkLCBvciBhdCBtb3N0CmBtYW5kYXRlLmFtb3VudGAgd2hlbiBpdCBpcyBub3QgKHdoaWNoIGVmZmVjdGl2ZWx5IGVuYWJsZXMgbWV0ZXJpbmcpLgpPbmx5IG9uZSByZXBvcnQgaXMgYWNjZXB0ZWQgcGVyIHBlcmlvZDsgYSBzZWNvbmQgY2FsbCBiZWZvcmUgdGhlIG5leHQKY2hhcmdlIGZhaWxzIHdpdGggW2BFcnJvcjo6VXNhZ2VBbHJlYWR5UmVwb3J0ZWRgXS4AAAAAAAxyZXBvcnRfdXNhZ2UAAAAD" +
        "AAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAWFHaXZlIGBvcGVyYXRvcmAgdGhlIG9wZXJhdG9yIHJvbGUsIHJlcGxhY2luZyBhbnkgY3VycmVudCBvbmUgKCM0MjQpLgoKVGhlIG9wZXJhdG9yIGNhbiBjYWxsIGBjaGFyZ2VfYmF0Y2hgIGFuZCBgc2V0X2NoYXJnZV9iYXRjaF9saW1pdGAsCmFuZCBub3RoaW5nIHJlc2VydmVkIGZvciB0aGUgYWRtaW4uCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZy" +
        "b20gYGFkbWluYC4KCiMgRXZlbnRzCkVtaXRzIFtgT3BlcmF0b3JDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEFkbWluYF0gaWYgYGFkbWluYCBkb2VzIG5vdCBob2xkIHRoZSByb2xlLgAAAAAAAAxzZXRfb3BlcmF0b3IAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAABABPcGVuIGEgbWFuZGF0ZSB3aG9zZSBmaXJzdCBjaGFyZ2UgZmFsbHMgZHVlIGF0IGBzdGFydGAgcmF0aGVyIHRoYW4Kbm93LCBzbyBhIHN1YnNjcmliZXIgY2FuIHNldCB1cCBiaWxsaW5nIGFoZWFkIG9mIHRpbWUuCgpgc3RhcnRgIG11c3QgYmUgdGhlIGN1cnJlbnQgbGVkZ2VyIHRpbWVzdGFtcCBvciBsYXRlciwgYW5kIG5vIG1vcmUKdGhhbiBgTUFYX1NUQVJUX09GRlNFVGAgKG9uZSB5ZWFyKSBhZnRlciBp" +
        "dDogYSBtYW5kYXRlIG1heSBiZQpzY2hlZHVsZWQgaW4gYWR2YW5jZSwgYnV0IG5laXRoZXIgYmFja2RhdGVkIG5vciBsb2NrZWQgYXdheSBpbiB0aGUKZGlzdGFudCBmdXR1cmUuIEV2ZXJ5dGhpbmcgZWxzZSBpcyBpZGVudGljYWwgdG8gYHN1YnNjcmliZWAg4oCUIHRoZQpwbGFuJ3MgdGVybXMgYXJlIGNvcGllZCBpbnRvIHRoZSBtYW5kYXRlIGFuZCBuZXZlciByZS1yZWFkIOKAlCBhbmQKYFN1YnNjcmliZWRgIGNhcnJp" +
        "ZXMgYHN0YXJ0YCBhcyBgbmV4dF9jaGFyZ2VgLCBzbyBpbmRleGVycyBsZWFybiB3aGVuCmJpbGxpbmcgYmVnaW5zIGZyb20gdGhlIGV2ZW50IGFsb25lLgoKYHN0YXJ0X2xlZGdlcmAgb3B0aW9uYWxseSBzY2hlZHVsZXMgbWFuZGF0ZSBhY3RpdmF0aW9uIGF0IGEgbGVkZ2VyCnNlcXVlbmNlICgjNTA4KTogYmVmb3JlIHRoYXQgbGVkZ2VyLCBgY2hhcmdlYCwgYGNoYXJnZV9iYXRjaGAgYW5kCmBjaGFyZ2VfZXh0cmFgIGZh" +
        "aWwgd2l0aCBbYEVycm9yOjpOb3RZZXRBY3RpdmVgXSBldmVuIHdoZW4gdGhlCm1hbmRhdGUgaXMgb3RoZXJ3aXNlIGR1ZS4gYE5vbmVgIGxlYXZlcyB0aGUgbWFuZGF0ZSBhY3RpdmUgZnJvbQpjcmVhdGlvbi4gVGhlIG1hbmRhdGUgZW1pdHMgW2BNYW5kYXRlQWN0aXZhdGVkYF0gb24gaXRzIGZpcnN0CnNldHRsZWQgY2hhcmdlIHdoZW4gYSBgc3RhcnRfbGVkZ2VyYCB3YXMgc2V0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhv" +
        "cml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgU3ViAAAADHN1YnNjcmliZV9hdAAAAAgAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAAAAAAAAltYXhfdG90YWwAAAAAAAALAAAAAAAAAAVzdGFydAAAAAAAAAYAAAAAAAAADHN0YXJ0X2xl" +
        "ZGdlcgAAA+gAAAAEAAAAAAAAAAhyZWZlcnJlcgAAA+gAAAATAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAARFSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRoZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZv" +
        "ciB0cmFuc3BhcmVuY3kuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAMdXBncmFkZV93YXNtAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAlFSdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpgbWluX2ZlZV9kZWxheWAgaXMgdGhl" +
        "IGZld2VzdCBsZWRnZXJzIGJldHdlZW4gc2NoZWR1bGluZyBhIGZlZSBjaGFuZ2UKYW5kIGl0IHRha2luZyBlZmZlY3QgKCM0MjYpOyBpdCBjYW5ub3QgYmUgY2hhbmdlZCBhZnRlcndhcmRzLgoKIyBBdXRoCk5vbmUgKGludm9rZWQgZHVyaW5nIGRlcGxveW1lbnQpLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpGZWVUb29IaWdoYF0gaWYgYGZlZV9icHMgPiBNQVhfRkVF" +
        "X0JQU2AsIG9yCltgRXJyb3I6OkludmFsaWRBZGRyZXNzYF0gaWYgYHBsYW5fcmVnaXN0cnlgIG9yIGB2YXVsdGAgaXMgdGhpcwpjb250cmFjdCwgb3IgaWYgYHZhdWx0YCBlcXVhbHMgYHBsYW5fcmVnaXN0cnlgLgAAAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAA1wbGFuX3JlZ2lzdHJ5AAAAAAAAEwAAAAAAAAAFdmF1bHQAAAAAAAATAAAAAAAAAAdmZWVfYnBzAAAAAAQAAAAA" +
        "AAAABmZlZV90bwAAAAAAEwAAAAAAAAANbWluX2ZlZV9kZWxheQAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAY9Fc3RpbWF0ZSB3aGVuIHRoZSBtYW5kYXRlJ3MgZmluYWwgY2FwcGVkIGNoYXJnZSBpcyBzY2hlZHVsZWQuCgpUaGUgZXN0aW1hdGUgZm9sbG93cyB0aGUgY3VycmVudCBzY2hlZHVsZSwgaW5jbHVkaW5nIGFueSBkcmlmdCBmcm9tCmxhdGUgY2hhcmdlcy4gUmV0dXJucyBgTm9uZWAgZm9yIGFuIG9wZW4tZW5kZWQgbWFuZGF0ZSBhbmQgaXRzIGFjdHVhbApmaW5hbCBjaGFyZ2UgdGltZSBvbmNlIHRoZSBjYXAg" +
        "aGFzIGJlZW4gcmVhY2hlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsIG9yCltgRXJyb3I6OlNjaGVkdWxlT3ZlcmZsb3dgXSBpZiB0aGUgcmVtYWluaW5nIHNjaGVkdWxlIG92ZXJmbG93cyBgdTY0YC4AAAAADWVzdGltYXRlZF9lbmQAAAAAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAPoAAAABgAAB9AAAAAF" +
        "RXJyb3IAAAA=",
        "AAAAAAAAAW1SZWFkIHRoZSBtYW5kYXRlJ3MgcHJpY2UsIGJpbGxpbmcgcGVyaW9kLCBmZWVzLCBjYXBzLCBwYXVzZSBzdGF0ZQphbmQgbmV4dCBzY2hlZHVsZWQgY2hhcmdlIGluIG9uZSBjYWxsLgoKYHBhdXNlZGAgaXMgdHJ1ZSBvbmx5IHdoaWxlIGEgbWFuZGF0ZS1sZXZlbCBwYXVzZSBjdXJyZW50bHkgYmxvY2tzCmNoYXJnaW5nOyBhbiBleHBpcmVkIHNjaGVkdWxlZCBwYXVzZSBpcyByZXBvcnRlZCBhcyByZXN1bWVk" +
        "LiBJdCBkb2VzCm5vdCBpbmNsdWRlIHBsYW4tbGV2ZWwgb3IgcHJvdG9jb2wtd2lkZSBwYXVzZXMuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LgAAAAAAAA1tYW5kYXRlX3Rlcm1zAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAH0AAAAAxNYW5kYXRlVGVybXMAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAcFNYXJrIGEgZHVlIG1hbmRhdGUgYXMgcGFzdCBkdWUgd2hlbiB0aGUgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2UgaXMKdG9vIGxvdyB0byBzZXR0bGUgaXQgKCMzNCkuCgpBbnkgY2FsbGVyIG1heSBpbnZva2UgdGhpcy4gVGhlIG1hbmRhdGUgbXVzdCBiZSBkdWUgKGBub3cgPj0gbmV4dF9jaGFyZ2VgKQphbmQgdGhlIHZhdWx0IG11c3QgYmUgdW5hYmxlIHRvIGNvdmVyIHRoZSBjaGFyZ2UgKGJhbGFuY2Ug" +
        "PCBhbW91bnQpLgpPbiBzdWNjZXNzIHRoZSBtYW5kYXRlIHRyYW5zaXRpb25zIHRvIGBQYXN0RHVlYCBhbmQgdGhlIHRpbWVzdGFtcCBpcwpyZWNvcmRlZC4gQSBzdWJzZXF1ZW50IHN1Y2Nlc3NmdWwgYGNoYXJnZWAgcmVzdG9yZXMgYEFjdGl2ZWAuClJldHVybnMgW2BFcnJvcjo6Tm90WWV0QWN0aXZlYF0gYmVmb3JlIHRoZSBtYW5kYXRlJ3MgYHN0YXJ0X2xlZGdlcmAKKCM1MDgpLgAAAAAAAA1tYXJrX3Bhc3RfZHVlAAAA" +
        "AAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAEtGZXdlc3QgbGVkZ2VycyBiZXR3ZWVuIHNjaGVkdWxpbmcgYSBmZWUgY2hhbmdlIGFuZCBpdCB0YWtpbmcgZWZmZWN0CigjNDI2KS4AAAAADW1pbl9mZWVfZGVsYXkAAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAJhQZW5kaW5nIG1ldGVyZWQgdXNhZ2UgZm9yIGBtYW5kYXRlX2lkYCBmb3IgdGhlIGN1cnJlbnQgYmlsbGluZwpwZXJpb2QsIGFzIHJlcG9ydGVkIGJ5IHRoZSBtZXJjaGFudCAoIzM1KS4gUmV0dXJucyAwIHdoZW4gbm8gdXNhZ2UKaGFzIGJlZW4gcmVwb3J0ZWQgeWV0LgAAAA1wZW5kaW5nX3VzYWdlAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAL",
        "AAAAAAAAAIZJZHMgb2YgdGhlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IHBsYW4gYHBsYW5faWRgLCBvbGRlc3QgZmlyc3QsCnN0YXJ0aW5nIGF0IHBvc2l0aW9uIGBzdGFydGAuIFJldHVybnMgYXQgbW9zdCBgbWluKGxpbWl0LCBNQVhfUEFHRSlgLgAAAAAADXBsYW5fbWFuZGF0ZXMAAAAAAAADAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAADFBZGRyZXNzIG9mIHRoZSBjb25maWd1cmVkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QuAAAAAAAADXBsYW5fcmVnaXN0cnkAAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAflQcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2FkbWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBo" +
        "b3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEgbGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25m" +
        "aWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAADXByb3Bvc2VfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAhBSZWFkLW9ubHkgcHJldmlldyBvZiB3aGF0IGB1cGdyYWRlYCB0byBgbmV3X3BsYW5faWRgIHdvdWxkIGNoYXJnZQpyaWdodCBub3cgKCM0MjcpLgoKUnVucyB0aGUgc2FtZSBjaGVja3MgYW5kIHRoZSBzYW1lIHByb3JhdGlvbiBhcyBgdXBncmFkZWAsIHNvIGFuCnVwZ3JhZGUgdGhhdCB3b3VsZCBiZSByZWZ1c2VkIGlzIHJlZnVzZWQgaGVyZSB3aXRoIHRoZSBzYW1lIGVycm9yLgpMaWtlIGBxdW90ZV9jaGFy" +
        "Z2VgLCBpdCBkb2VzIG5vdCBjaGVjayB0aGUgdmF1bHQgYmFsYW5jZS4KYGRlYml0X25vd2Agc2hyaW5rcyBhcyB0aGUgcGVyaW9kIHJ1bnMgb3V0LCBzbyBxdW90ZSBhZ2FpbiBzaG9ydGx5CmJlZm9yZSB1cGdyYWRpbmcuCgojIEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgdGhlIHNhbWUgZXJyb3JzIGFzIFtgdXBncmFkZWBdKFNlbGY6OnVwZ3JhZGUpLCBleGNlcHQK" +
        "W2BFcnJvcjo6Tm90U3Vic2NyaWJlcmBdIGFuZCBbYEVycm9yOjpWYXVsdENhbGxGYWlsZWRgXS4AAAANcXVvdGVfdXBncmFkZQAAAAAAAAIAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAAC25ld19wbGFuX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAOUHJvcmF0aW9uUXVvdGUAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAq1QZXJtYW5lbnRseSBkZWxldGUgYSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIG1hbmRhdGUgYW5kIHJlY29yZCBpdHMgSUQKaW4gdGhlIHRvbWJzdG9uZSBzZXQgc28gaXQgY2FuIG5ldmVyIGJlIHJlY3ljbGVkICgjMzY4KS4KClJlbW92ZXMgdGhlIG1hbmRhdGUgcmVjb3JkIGFuZCBpdHMgYXV4aWxpYXJ5IHBlci1tYW5kYXRlIGtleXMgZnJvbQpzdG9yYWdlIHdoaWxlIG1hcmtpbmcgYG1hbmRhdGVfaWRgIGFz" +
        "IHRvbWJzdG9uZWQgaW4gcGVyc2lzdGVudApzdG9yYWdlLiBPbmx5IHRlcm1pbmFsIG1hbmRhdGVzIChgQ2FuY2VsbGVkYCBvciBgQ29tcGxldGVkYCkgbWF5IGJlCmRlbGV0ZWQ7IG9wZW4gbWFuZGF0ZXMgbXVzdCBiZSBjYW5jZWxsZWQgb3IgY29tcGxldGVkIGZpcnN0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVEZWxldGVkYF0u" +
        "CgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgdGhlIHN1YnNjcmliZXIsIG9yCltgRXJyb3I6Ok1hbmRhdGVTdGlsbEFjdGl2ZWBdIGlmIHRoZSBtYW5kYXRlIGlzIHN0aWxsIGFjdGl2ZSBvciBwYXVzZWQuAAAAAAAADmRlbGV0ZV9tYW5kYXRlAAAAAAAC" +
        "AAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABGbGFnIGEgc2V0dGxlZCBjaGFyZ2UgdW5kZXIgYSBtYW5kYXRlIGFzIGRpc3B1dGVkICgjNDgzKS4KClRoZSBkaXNwdXRlZCBhbW91bnQg4oCUIHRoZSBtYW5kYXRlJ3MgcmVjdXJyaW5nIHByaWNlIGF0IHRoZSBtb21lbnQKdGhlIGRpc3B1dGUgb3BlbnMg4oCUIGlzIHJlY29yZGVkIG9uIGNoYWluIGFuZCBoZWxkIHBlbmRpbmcgYW4gYW5zd2VyLgpXaGlsZSB0aGUgZGlzcHV0ZSBpcyBvcGVuIHRoZSBtYW5k" +
        "YXRlIGNhbm5vdCBiZSBjaGFyZ2VkIGF0IGFsbCwgc28Kbm8gZnVydGhlciBtb25leSBjYW4gbGVhdmUgdGhlIHN1YnNjcmliZXIgdW5kZXIgaXQ7IHRoZSBtZXJjaGFudAplaXRoZXIgcmVmdW5kcyBwYXJ0IG9yIGFsbCBvZiB0aGUgYW1vdW50IHdpdGgKW2BTdWJzY3JpcHRpb246OnJlc29sdmVfZGlzcHV0ZWBdIG9yIGxldHMgdGhlIHJlc29sdXRpb24gdGltZW91dApwYXNzLCBhZnRlciB3aGljaCBhbnlvbmUgbWF5IGNs" +
        "b3NlIHRoZSBkaXNwdXRlIHdpdGgKW2BTdWJzY3JpcHRpb246OmZpbmFsaXplX2Rpc3B1dGVgXS4KCk9ubHkgb25lIGRpc3B1dGUgbWF5IGJlIG9wZW4gcGVyIG1hbmRhdGUgYXQgYSB0aW1lLiBUaGUgc3Vic2NyaWJlcgpjYW4gc3RpbGwgY2FuY2VsIHRoZSBtYW5kYXRlIHdoaWxlIGl0IGlzIGRpc3B1dGVkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0" +
        "cyBbYERpc3B1dGVPcGVuZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsCltgRXJyb3I6Ok5vdFN1YnNjcmliZXJgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCBpdHMgc3Vic2NyaWJlciwKW2BFcnJvcjo6TWFuZGF0ZU5vdEFjdGl2ZWBdIGlmIGl0IGlzIGNhbmNlbGxlZCBvciBjb21wbGV0ZWQsCltgRXJyb3I6Ok5vdGhpbmdUb0Rp" +
        "c3B1dGVgXSBpZiBubyBjaGFyZ2UgaGFzIGV2ZXIgc2V0dGxlZCB1bmRlciBpdCwKb3IgW2BFcnJvcjo6RGlzcHV0ZUFscmVhAAAADmRpc3B1dGVfY2hhcmdlAAAAAAACAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAiBTdG9wIG5ldyBtYW5kYXRlcyBmcm9tIGJlaW5nIGNyZWF0ZWQgKCM0MjUpLgoKV2hpbGUgb24sIGBzdWJzY3JpYmVgLCBgc3Vic2NyaWJlX3dpdGhfaWRgLCBgc3Vic2NyaWJlX2F0YCBhbmQKYHN1YnNjcmliZV93aXRoX2RlcG9zaXRgIGZhaWwgd2l0aCBbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdLgpFeGlzdGluZyBtYW5kYXRlcyBhcmUgdW5hZmZlY3RlZDogdGhleSBjYW4gc3RpbGwgYmUgY2hhcmdlZCwK" +
        "dXBncmFkZWQgYW5kIGNhbmNlbGxlZC4gVG8gaGFsdCBjaGFyZ2VzIGFzIHdlbGwsIHVzZQpgc2V0X3Byb3RvY29sX3BhdXNlZGA7IHRoZSB0d28gc3dpdGNoZXMgYXJlIGluZGVwZW5kZW50LgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYFByb3RvY29sUGF1c2VkYF0sIHVubGVzcyBhbHJlYWR5IHBhdXNlZC4K" +
        "CiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUuAAAADnBhdXNlX3Byb3RvY29sAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAjZBdHRhY2ggYSBkaXNjb3VudCB0byBhbiBvcGVuIG1hbmRhdGUgKCMzNykuCgpUaGUgZGlzY291bnQgbG93ZXJzIHRoZSBjaGFyZ2UgYW1vdW50IGZvciB0aGUgbmV4dCBgZGlzY291bnRfY2hhcmdlc2AKYmlsbGluZyBwZXJpb2RzLiBgZGlzY291bnRfYnBzYCBpcyBjYXBwZWQgYXQgYDlfOTk5YCBzbyB0aGUgc3Vic2NyaWJlcgphbHdheXMgcGF5cyBhdCBsZWFzdCBvbmUgc3Ryb29wOyBhIGxhcmdlciB2YWx1" +
        "ZSBpcyByZWplY3RlZCB3aXRoCltgRXJyb3I6OkludmFsaWREaXNjb3VudGBdLiBEaXNjb3VudHMgbmV2ZXIgaW5jcmVhc2UgdGhlIHByaWNlOiBpZgphIGZ1dHVyZSBgZGlzY291bnRfYnBzYCB3b3VsZCBleGNlZWQgdGhlIG1hbmRhdGUncyBjdXJyZW50IGRpc2NvdW50LAp0aGUgY2FsbCBzdWNjZWVkcyBhbmQgdGhlIGxvd2VyIGRpc2NvdW50IHRha2VzIGVmZmVjdC4gU2V0dGluZyBib3RoCmZpZWxkcyB0byAwIGNsZWFy" +
        "cyBhbnkgYWN0aXZlIGRpc2NvdW50IGltbWVkaWF0ZWx5LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgbWFuZGF0ZSdzIG1lcmNoYW50LgAAAAAAD2F0dGFjaF9kaXNjb3VudAAAAAAEAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAADGRpc2NvdW50X2JwcwAAAAQAAAAAAAAAEGRpc2NvdW50X2NoYXJnZXMAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJv" +
        "cgAAAA==",
        "AAAAAAAAAHxUaGUgbGVkZ2VyIGNvdW50IGEgZGlzcHV0ZSB3YWl0cyBmb3IgdGhlIG1lcmNoYW50ICgjNDgzKS4KCltgREVGQVVMVF9ESVNQVVRFX1RJTUVPVVRfTEVER0VSU2BdIHVudGlsIHRoZSBhZG1pbiBzZXRzIGFub3RoZXIuAAAAD2Rpc3B1dGVfdGltZW91dAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAThDYW5jZWwgYSBwYXN0LWR1ZSBtYW5kYXRlIGFmdGVyIHRoZSBtZXJjaGFudC1zZXQgZ3JhY2UgcGVyaW9kIGhhcwplbGFwc2VkICgjMzQpLgoKQW55IGNhbGxlciBtYXkgaW52b2tlIHRoaXMuIEZhaWxzIGlmIHRoZSBtYW5kYXRlIGlzIG5vdCBgUGFzdER1ZWAgb3IKaWYgdGhlIGdyYWNlIHBlcmlvZCBoYXMgbm90IHlldCBlbGFwc2VkLiBUaGUgc2FtZSBjYW5jZWxsYXRpb24gYWxzbwpydW5zIGZyb20gYG1h" +
        "cmtfcGFzdF9kdWVgIGFuZCBgZmxhZ19mYWlsZWRfY2hhcmdlYCB3aGVuIHRoZSB3aW5kb3cgaGFzCmFscmVhZHkgY2xvc2VkICgjNDY5KS4AAAAPZXhwaXJlX3Bhc3RfZHVlAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAD9UaGUgbWFuZGF0ZSdzIG9wZW4gZGlzcHV0ZSAoIzQ4MyksIG9yIGBOb25lYCB3aGVuIG5vbmUgaXMgb3Blbi4AAAAAD21hbmRhdGVfZGlzcHV0ZQAAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+gAAAfQAAAAB0Rpc3B1dGUA",
        "AAAAAAAAAHhUaGUgaWQgdGhlIG5leHQgb3BlbmVkIG1hbmRhdGUgd2lsbCBnZXQgKHNraXBwaW5nIGFueSB0b21ic3RvbmVkIG9yCmFscmVhZHktb2NjdXBpZWQgaWRzKS4gTWFuZGF0ZXMgYXJlIG51bWJlcmVkIGZyb20gMS4AAAAPbmV4dF9tYW5kYXRlX2lkAAAAAAAAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADFXaGV0aGVyIHRoZSBhZG1pbiBoYXMgcGF1c2VkIHRoZSBwcm90b2NvbCAoIzI4NSkuAAAAAAAAD3Byb3RvY29sX3BhdXNlZAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAQ9SZW1vdmUgdGhlIG9wZXJhdG9yICgjNDI0KS4gQSBuby1vcCB3aXRob3V0IGFuIGV2ZW50IGlmIG5vbmUgaXMgc2V0LgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYE9wZXJhdG9yQ2hhbmdlZGBdIHdpdGggYG9wZXJhdG9yOiBOb25lYC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90QWRt" +
        "aW5gXSBpZiBgYWRtaW5gIGRvZXMgbm90IGhvbGQgdGhlIHJvbGUuAAAAAA9yZW1vdmVfb3BlcmF0b3IAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABBbnN3ZXIgYSBkaXNwdXRlOiBjbG9zZSBpdCBhbmQgb3B0aW9uYWxseSByZWZ1bmQgdGhlIHN1YnNjcmliZXIKKCM0ODMpLgoKVGhlIG1lcmNoYW50IHJldHVybnMgYHJlZnVuZF9hbW91bnRgIOKAlCBhdCBtb3N0IHRoZSBkaXNwdXRlZCBhbW91bnQg4oCUCmZyb20gaXRzIG93biB3YWxsZXQgc3RyYWlnaHQgdG8gdGhlIHN1YnNjcmliZXIsIGV4YWN0bHkgYXMKW2BTdWJzY3JpcHRpb246OnJlZnVuZGBdIGRv" +
        "ZXMsIGFuZCB0aGUgcmVmdW5kIGNvdW50cyBhZ2FpbnN0IHRoZQpzYW1lIGNvbGxlY3RlZC1yZXZlbnVlIGNlaWxpbmcuIGByZWZ1bmRfYW1vdW50ID09IDBgIHJlY29yZHMgdGhhdCB0aGUKbWVyY2hhbnQgc3RhbmRzIGJ5IHRoZSBjaGFyZ2U7IGVpdGhlciB3YXkgdGhlIGRpc3B1dGUgY2xvc2VzIGFuZCB0aGUKbWFuZGF0ZSBtYXkgYmUgY2hhcmdlZCBhZ2Fpbi4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZy" +
        "b20gYG1lcmNoYW50YC4KCiMgRXZlbnRzCkVtaXRzIFtgUmVmdW5kZWRgXSBhbmQgW2BNYW5kYXRlVXBkYXRlZGBdIHdoZW4gYHJlZnVuZF9hbW91bnQgPiAwYCwKdGhlbiBbYERpc3B1dGVSZXNvbHZlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90TWVyY2hhbnRgXSBpZiB0aGUgY2FsbGVyIGlzIG5vdCBp" +
        "dHMgbWVyY2hhbnQsCltgRXJyb3I6Ok5vT3BlbkRpc3B1dGVgXSBpZiBubyBkaXNwdXRlIGlzIG9wZW4sCltgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgcmVmdW5kX2Ftb3VudGAgaXMgbmVnYXRpdmUgb3IgYWJvdmUgdGhlCmRpc3B1dGVkIGFtb3VudCwgW2BFcnJvcjo6UmVmdW5kRXhjZWVkc1JlY2VpdmVkYF0gaWYgdGhlIHJlZnVuZCBpcwphYm92ZSB3aGF0IHRoZSBtZXJjaGFudCBjb2xsZWN0ZWQsIG9yCltgRXJy" +
        "b3I6OlVuZXhwZWN0ZWRUcmFuc2ZlckFtb3VudGBdIGlmIHRoZSB0b2tlbiBkb2VzIG5vdCBkZWxpdmVyCmV4YWN0bHkgYHJlAAAAD3Jlc29sdmVfZGlzcHV0ZQAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAADXJlZnVuZF9hbW91bnQAAAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAP5SYWlzZSBvciBsb3dlciBhIG1hbmRhdGUncyBgbWF4X2NoYXJnZXNgICgwID0gdW5saW1pdGVkKS4gT25seSB0aGUKc3Vic2NyaWJlciBtYXkgY2hhbmdlIGl0LCBhbmQgbm90IGJlbG93IHRoZSBjaGFyZ2VzIGFscmVhZHkgbWFkZSBvcgp0aGUgbWFuZGF0ZSdzIGZyb3plbiBtaW5pbXVtIGNvbW1pdG1lbnQuClJlYWNoaW5nIHRoZSBuZXcgY2FwIGNvbXBsZXRlcyB0aGUgbWFuZGF0ZSBhbmQgcmVsZWFzZXMg" +
        "aXRzIHNlYXQuCihGcm9tICMxNTguKQAAAAAAD3NldF9tYXhfY2hhcmdlcwAAAAADAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAttYXhfY2hhcmdlcwAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABTZXQsIGNoYW5nZSBvciBjbGVhciB0aGUgcm9sbGluZy13aW5kb3cgc3BlbmRpbmcgbGltaXQgb2YgYSBtYW5kYXRlCigjNDgwKS4KCmBhbW91bnRgIGlzIHRoZSBtb3N0IHRoaXMgb25lIG1hbmRhdGUgbWF5IHNldHRsZSBpbnNpZGUgYW55IHdpbmRvdwpvZiBgd2luZG93X2xlZGdlcnNgIGxlZGdlcnMuIEEgY2hhcmdlIHRoYXQgd291bGQgY3Jvc3MgdGhlIGNlaWxpbmcKaXMgcmVmdXNlZCB3aXRoIFtgRXJy" +
        "b3I6OlNwZW5kTGltaXRFeGNlZWRlZGBdIGJlZm9yZSBhbnl0aGluZyBtb3ZlcywKc28gdGhlIGxpbWl0IG9ubHkgZXZlciBwcm90ZWN0cyB0aGUgc3Vic2NyaWJlcjogaXQgY2FuIG5ldmVyIHJhaXNlCndoYXQgYSBjaGFyZ2UgY29zdHMgb3IgcGF5IHRoZSBtZXJjaGFudCBtb3JlLiBUaGUgbWFuZGF0ZSdzIGxpZmV0aW1lCmNhcCAoYG1heF90b3RhbGApIGFuZCB0aGUgdmF1bHQncyBwZXItdG9rZW4gbGltaXQgc3RpbGwg" +
        "YXBwbHkgb24gdG9wCm9mIGl0LgoKV2luZG93cyBhcmUgZml4ZWQtbGVuZ3RoIGFuZCBtZWFzdXJlZCBpbiBsZWRnZXJzLiBUaGUgZmlyc3Qgc2V0dGxlZApjaGFyZ2Ugb3BlbnMgYSB3aW5kb3c7IG9uY2UgYHdpbmRvd19sZWRnZXJzYCBsZWRnZXJzIGhhdmUgcGFzc2VkCnNpbmNlIGl0IG9wZW5lZCwgdGhlIG5leHQgc2V0dGxlZCBjaGFyZ2Ugb3BlbnMgYSBmcmVzaCBvbmUuIFNldHRpbmcKYSBuZXcgbGltaXQgcmVzdGFy" +
        "dHMgdGhlIHdpbmRvdywgc28gYSBuZXcgY2VpbGluZyBpcyBqdWRnZWQgb24gdXNhZ2UKZnJvbSB0aGF0IHBvaW50IG9uLgoKYGFtb3VudCA9PSAwYCBjbGVhcnMgdGhlIGxpbWl0IGFuZCBpdHMgd2luZG93IHRyYWNrZXIgZW50aXJlbHkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgU3BlbmRMaW1pdENoYW5nZWRgXS4KCiMgRXJyb3JzClJldHVy" +
        "bnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QsCltgRXJyb3I6Ok5vAAAAD3NldF9zcGVuZF9saW1pdAAAAAAEAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAADndpbmRvd19sZWRnZXJzAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAoVQcmV2aWV3IHRoZSBleGFjdCByZWNpcGllbnRzIGFuZCBhbW91bnRzIHRoZSBuZXh0IGBjaGFyZ2VgIHdvdWxkCnRyYW5zZmVyLCB3aXRob3V0IHJlcXVpcmluZyBhdXRob3JpemF0aW9uIG9yIGNoYW5naW5nIHN0YXRlLgoKYGNoYXJnZWFibGVgIGNvdmVycyBwcm90b2NvbCBhbmQgcGxhbiBwYXVzZXMsIHRpbWluZywgbWFuZGF0ZSBzdGF0dXMKYW5kIHNwZW5kIGNhcHMuIExpa2UgW2BxdW90ZV9jaGFyZ2Vg" +
        "XShTZWxmOjpxdW90ZV9jaGFyZ2UpLCBpdCBkb2VzCm5vdCBjaGVjayBhdXRob3JpemF0aW9uIG9yIHZhdWx0IGZ1bmRzLiBga2VlcGVyYCBpcyB0aGUgcHJvcG9zZWQKY2hhcmdlIGNhbGxlciBhbmQgcmVjZWl2ZXMgdGhlIHRpcCBpZiBvbmUgaXMgZHVlLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6UGxhbk5vdEZv" +
        "dW5kYF0gaWYgdGhlIHJlZ2lzdHJ5IGNhbm5vdCBwcm92aWRlIGl0cyBwYXVzZQpzdGF0ZSwKW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBjb25maWd1cmF0aW9uIGlzIG1pc3NpbmcsIG9yCltgRXJyb3I6OkFtb3VudE92ZXJmbG93YF0gaWYgdGhlIHNwbGl0IGNhbGN1bGF0aW9uIG92ZXJmbG93cy4AAAAAAAAPc2ltdWxhdGVfY2hhcmdlAAAAAAIAAAAAAAAABmtlZXBlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAA" +
        "AAAABgAAAAEAAAPpAAAH0AAAABBDaGFyZ2VTaW11bGF0aW9uAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABPcGVuIG9uZSBtYW5kYXRlIHBlciBzdWJzY3JpYmVyIGFnYWluc3QgdGhlIHNhbWUgcGxhbiBpbiBhIHNpbmdsZQp0cmFuc2FjdGlvbiwgZm9yIG9uYm9hcmRpbmcgbWFueSBhY2NvdW50cyBhdCBvbmNlICgjNDczKS4KCkVhY2ggbWFuZGF0ZSBpcyBleGFjdGx5IHdoYXQgYHN1YnNjcmliZWAgd291bGQgaGF2ZSBjcmVhdGVkOiB0aGUKY2FwcyBhbmQgYHJlZmVycmVyYCBhcHBseSB0byBldmVyeSBtYW5kYXRl" +
        "IHNlcGFyYXRlbHksIGVhY2gKc3Vic2NyaWJlcidzIG93biB2YXVsdCBiYWxhbmNlIG11c3QgY292ZXIgdGhlIGZpcnN0IGNoYXJnZSwgYW5kIHRoZQpmaXJzdCBjaGFyZ2UgaXMgZHVlIGltbWVkaWF0ZWx5LgoKQXRvbWljOiBpZiBhbnkgc3Vic2NyaWJlciBjYW5ub3QgYmUgc3Vic2NyaWJlZCwgdGhlIGNhbGwgZmFpbHMgd2l0aAp0aGF0IGVycm9yIGFuZCBubyBtYW5kYXRlIGlzIGNyZWF0ZWQuIFJldHVybnMgdGhlIG1h" +
        "bmRhdGUgSURzIGluIHRoZQpvcmRlciBvZiBgc3Vic2NyaWJlcnNgLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBldmVyeSBhZGRyZXNzIGluIGBzdWJzY3JpYmVyc2AuIEVhY2gKb25lIHNpZ25zIHRoZSB3aG9sZSBjYWxsLCBzbyBub2JvZHkgY2FuIGJlIGFkZGVkIHRvLCBvciBtb3ZlZApiZXR3ZWVuLCBiYXRjaGVzIHRoZXkgZGlkIG5vdCBzaWduLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBk" +
        "YXRlZGBdIGFuZCBbYFN1YnNjcmliZWRgXSBwZXIgbWFuZGF0ZSwgdGhlbiBhdAptb3N0IG9uZSBbYENvbW1pdHRlZFJldmVudWVDaGFuZ2VkYF0gcGVyIGFjY2VwdGVkIHRva2VuLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpFbXB0eUJhdGNoYF0gaWYgYHN1YnNjcmliZXJzYCBpcyBlbXB0eSwKW2BFcnJvcjo6QmF0Y2hUb29MYXJnZWBdIGlmIGl0IGhvbGRzIG1vcmUgdGhhbgpbYE1BWF9TVUJTQ1JJQkVfQkFUQ0hg" +
        "XSBhZGRyZXNzZXMsIFtgRXJyb3I6OkR1cGxpY2F0ZVN1YnNjcmliZXJgXSBpZgphbiBhZGRyZXNzIGFwcGVhcnMgdHdpY2UsAAAAD3N1YnNjcmliZV9iYXRjaAAAAAAGAAAAAAAAAAtzdWJzY3JpYmVycwAAAAPqAAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAC21heF9jaGFyZ2VzAAAAAAQAAAAAAAAACW1heF90b3RhbAAAAAAAAAsAAAAAAAAACHJlZmVycmVyAAAD6AAAABMAAAAB" +
        "AAAD6QAAA+oAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5kIHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dh" +
        "c21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA",
        "AAAAAAAAAclNb3ZlIGEgbWFuZGF0ZSBvbnRvIGFub3RoZXIgcGxhbiBhbmQgcmV0dXJuIHRoZSBwcm9yYXRlZCBjcmVkaXQuCgpTYW1lIGJlaGF2aW91ciwgYXV0aG9yaXphdGlvbiwgZXZlbnRzIGFuZCBlcnJvcnMgYXMKW2B1cGdyYWRlYF0oU2VsZjo6dXBncmFkZSkuIFRoZSByZXR1cm4gdmFsdWUgaXMgdGhlIHByb3JhdGVkIGNyZWRpdApjb2xsZWN0ZWQgZm9yIHRoZSB1bnVzZWQgcGFydCBvZiB0aGUgY3VycmVudCBi" +
        "aWxsaW5nIHBlcmlvZCBhbmQKYXBwbGllZCB0byB0aGUgbmV3IHBsYW4gKHplcm8gZm9yIGEgZG93bmdyYWRlIG9yIHdoZW4gdGhlIHNoYXJlCnRydW5jYXRlcyB0byB6ZXJvKS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdLCBbYFVwZ3JhZGVkYF0gYW5kIFtgTWFuZGF0ZVVwZ3JhZGVkYF0uAAAAAAAAD3VwZ3JhZGVf" +
        "bWFuZGF0ZQAAAAADAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAtuZXdfcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAA55DbG9zZSBhIGRpc3B1dGUgdGhlIG1lcmNoYW50IG5ldmVyIGFuc3dlcmVkLCBvbmNlIGl0cyByZXNvbHV0aW9uCnRpbWVvdXQgaGFzIHBhc3NlZCAoIzQ4MykuCgpQZXJtaXNzaW9ubGVzczogdGhlIHRpbWVvdXQsIG5vdCB0aGUgY2FsbGVyLCBpcyB3aGF0IGNsb3NlcyB0aGUKZGlzcHV0ZS4gVGhlIG1hbmRhdGUgaXMgY2FuY2VsbGVkIHNvIG5vIGZ1cnRoZXIgY2hhcmdlIGNhbiBzZXR0bGUKdW5kZXIgaXQg" +
        "4oCUIHRoZSBtZXJjaGFudCdzIG9ubHkgbGV2ZXIgYWZ0ZXIgYSB0aW1lb3V0IGlzIHRoZSBtb25leSBpdAphbHJlYWR5IGhvbGRzLiBBIHRpbWVvdXQgY2Fubm90IG1vdmUgdGhlIG1lcmNoYW50J3MgZnVuZHMsIHNvCmByZWZ1bmRlZGAgb24gdGhlIGV2ZW50IGlzIGFsd2F5cyAwOyB0aGUgc3Vic2NyaWJlciBrZWVwcyB0aGUgb3B0aW9uCm9mIGEgbm9ybWFsIFtgU3Vic2NyaXB0aW9uOjpyZWZ1bmRgXSBhZnRlcndhcmRz" +
        "LgoKQSBtYW5kYXRlIHdob3NlIHN1YnNjcmliZXIgY2FuY2VsbGVkIGl0IGR1cmluZyB0aGUgZGlzcHV0ZSBzdGlsbApjbG9zZXMgdGhlIHNhbWUgd2F5OyBpdCBpcyBhbHJlYWR5IHRlcm1pbmFsIGFuZCBpcyBub3QgdG91Y2hlZC4KCiMgQXV0aApOb25lLiBUaGUgdGltZW91dCBpcyB0aGUgYXV0aG9yaXphdGlvbi4KCiMgRXZlbnRzCkVtaXRzIFtgRGlzcHV0ZVJlc29sdmVkYF0gd2l0aCBbYERpc3B1dGVPdXRjb21lOjpU" +
        "aW1lZE91dGBdLCBhbmQKW2BNYW5kYXRlVXBkYXRlZGBdIGlmIHRoZSBtYW5kYXRlIHdhcyBzdGlsbCBvcGVuIGFuZCBpcyBjYW5jZWxsZWQuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vT3BlbkRpc3B1dGVgXSBpZiBubyBkaXNwdXRlIGlzIG9wZW4sIG9yCltgRXJyb3I6OkRpc3B1dGVOb3RFeHBpcmVkYF0gaWYgdGhlIHRpbWVvdXQgaGFzIG5vdCBwYXNzZWQgeWV0LgAAAAAAEGZpbmFsaXplX2Rpc3B1dGUAAAAB" +
        "AAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABNb3ZlIGEgbWFuZGF0ZSB0byBgbmV3X3N1YnNjcmliZXJgIGluIG9uZSBjYWxsIHRoYXQgYm90aCBwYXJ0aWVzCnNpZ24gKCM0NzEpLCBmb3IgZXhhbXBsZSB3aGVuIGEgY29tcGFueSBjaGFuZ2VzIGFjY291bnRzLgoKSGFzIHRoZSBzYW1lIGVmZmVjdCBhcyBgcHJvcG9zZV9tYW5kYXRlX293bmVyYCBmb2xsb3dlZCBieQpgYWNjZXB0X21hbmRhdGVfb3duZXJgLCBmb3IgcGFydGllcyB0aGF0IGNhbiBzaWdu" +
        "IG9uZSB0cmFuc2FjdGlvbgp0b2dldGhlci4gVGhlIG1hbmRhdGUga2VlcHMgaXRzIElELCBjaGFyZ2UgaGlzdG9yeSwgc2NoZWR1bGUsIGNhcHMKYW5kIGZyb3plbiB0ZXJtcywgc28gdGhlIG5ldyBzdWJzY3JpYmVyIGluaGVyaXRzIGV4YWN0bHkgdGhlIGNoYXJnZXMKdGhhdCByZW1haW4sIGRlYml0ZWQgZnJvbSB0aGVpciBvd24gdmF1bHQgYmFsYW5jZS4KClR3byB0aGluZ3MgZG8gbm90IGNhcnJ5IG92ZXIuIEFuIHVu" +
        "dXNlZCBvbmUtb2ZmIGNoYXJnZSBhdXRob3JpemF0aW9uCihgc2V0X2V4dHJhX2NoYXJnZV9jYXBgKSBpcyByZXZva2VkLCBiZWNhdXNlIGl0IHdhcyB0aGUgb2xkCnN1YnNjcmliZXIncyBjb25zZW50LiBBIHJlc2VydmUgdGhlIG9sZCBzdWJzY3JpYmVyIG1hZGUgZm9yIHRoaXMKbWFuZGF0ZSBzdGF5cyBpbiB0aGVpciB2YXVsdCBiYWxhbmNlOyB0aGV5IHJlbGVhc2UgaXQgd2l0aCB0aGUKdmF1bHQncyBgc2V0X3Jlc2Vy" +
        "dmUoLi4sIDApYC4KCmBzdWJzY3JpYmVyX3Bvc2l0aW9uYCBpcyB0aGUgbWFuZGF0ZSdzIHBvc2l0aW9uIGluIHRoZSBjdXJyZW50CnN1YnNjcmliZXIncyBgc3Vic2NyaWJlcl9tYW5kYXRlc2AsIGFzIGZvciBgcHJvcG9zZV9tYW5kYXRlX293bmVyYC4KQW55IHBlbmRpbmcgcHJvcG9zYWwgZm9yIHRoZSBtYW5kYXRlIGlzIGRpc2NhcmRlZC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYm90aCBgc3Vi" +
        "c2NyaWJlcmAgYW5kIGBuZXdfc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgAAAAEHRyYW5zZmVyX21hbmRhdGUAAAAEAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAA5uZXdfc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAATc3Vic2NyaWJlcl9wb3NpdGlvbgAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAStBbGxvdyBuZXcgbWFuZGF0ZXMgYWdhaW4gYWZ0ZXIgYHBhdXNlX3Byb3RvY29sYCAoIzQyNSkuIERvZXMgbm90CmxpZnQgYHNldF9wcm90b2NvbF9wYXVzZWRgLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYFByb3RvY29sVW5wYXVzZWRgXSwgdW5sZXNzIGFscmVhZHkgdW5wYXVzZWQuCgojIEVy" +
        "cm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEFkbWluYF0gaWYgYGFkbWluYCBkb2VzIG5vdCBob2xkIHRoZSByb2xlLgAAAAAQdW5wYXVzZV9wcm90b2NvbAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAG9PbmUtdGltZSBzZXR1cCBmZWUgc3RpbGwgb3dlZCBieSB0aGlzIG1hbmRhdGUgKCMyMTcpOyBgMGAgbWVhbnMKbm9uZSBpcyBjb25maWd1cmVkIG9yIGl0IGhhcyBhbHJlYWR5IGJlZW4gcGFpZC4AAAAAEW1hbmRhdGVfc2V0dXBfZmVlAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIpJZHMgb2YgdGhlIG1hbmRhdGVzIG9wZW5lZCBhZ2FpbnN0IGBtZXJjaGFudGAncyBwbGFucywgb2xkZXN0IGZpcnN0LApzdGFydGluZyBhdCBwb3NpdGlvbiBgc3RhcnRgLiBSZXR1cm5zIGF0IG1vc3QgYG1pbihsaW1pdCwgTUFYX1BBR0UpYC4AAAAAABFtZXJjaGFudF9tYW5kYXRlcwAAAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAAB" +
        "AAAD6gAAAAY=",
        "AAAAAAAAA8BPcGVuIGEgbWFuZGF0ZSBhZ2FpbnN0IGEgcHVibGlzaGVkIHBsYW4gd2l0aCBhbiBleHBsaWNpdGx5IHJlcXVlc3RlZApgbWFuZGF0ZV9pZGAgKCMzNjgpLgoKQmVoYXZlcyBsaWtlIFtgU3Vic2NyaXB0aW9uOjpzdWJzY3JpYmVgXSwgZXhjZXB0IHRoZSBjYWxsZXIgY2hvb3Nlcwp0aGUgbWFuZGF0ZSBJRCBpbnN0ZWFkIG9mIHVzaW5nIGBOZXh0TWFuZGF0ZUlkYC4gUmVqZWN0cyBgMGAKKFtgRXJyb3I6Oklu" +
        "dmFsaWRNYW5kYXRlSWRgXSksIGFueSB0b21ic3RvbmVkIElEIGZyb20gYSBwcmV2aW91c2x5CmRlbGV0ZWQgbWFuZGF0ZSAoW2BFcnJvcjo6TWFuZGF0ZUlkVG9tYnN0b25lZGBdKSwgYW5kIGFueSBJRApjdXJyZW50bHkgaGVsZCBieSBhbiBleGlzdGluZyBtYW5kYXRlCihbYEVycm9yOjpNYW5kYXRlQWxyZWFkeUV4aXN0c2BdKS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoK" +
        "IyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYFN1YnNjcmliZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZE1hbmRhdGVJZGBdIGlmIGBtYW5kYXRlX2lkID09IDBgLApbYEVycm9yOjpNYW5kYXRlSWRUb21ic3RvbmVkYF0gaWYgYG1hbmRhdGVfaWRgIGhhcyBiZWVuIHRvbWJzdG9uZWQsCltgRXJyb3I6Ok1hbmRhdGVBbHJlYWR5RXhpc3RzYF0gaWYgYG1hbmRhdGVfaWRgIGFs" +
        "cmVhZHkgZXhpc3RzLApbYEVycm9yOjpUb2tlbk5vdEFjY2VwdGVkYF0gaWYgYHRva2VuYCBpcyBub3QgYWNjZXB0ZWQgYnkgdGhlIHBsYW4sCltgRXJyb3I6OkludmFsaWRNYXhUb3RhbGBdIGlmIGBtYXhfdG90YWwgPCAwYCwKW2BFcnJvcjo6UGxhbkluYWN0aXZlYF0gaWYgdGhlIHRhcmdldCBwbGFuIGlzIGluYWN0aXZlLCBvcgpbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIGNvbmZpZ3VyYXRpb24ga2V5cyBhcmUg" +
        "bWlzc2luZy4AAAARc3Vic2NyaWJlX3dpdGhfaWQAAAAAAAAHAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAALbWF4X2NoYXJnZXMAAAAABAAAAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAAAAAAAIcmVmZXJyZXIAAAPoAAAAEwAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAABABUZXJtaW5hdGUgYSBtYW5kYXRlIHBlcm1hbmVudGx5IGFuZCByZWNvcmQgd2h5LgoKQmVoYXZlIGV4YWN0bHkgbGlrZSBbYFN1YnNjcmlwdGlvbjo6Y2FuY2VsYF0g4oCUIHNhbWUgYXV0aG9yaXphdGlvbiwKc2FtZSBzdGF0ZSBjaGFuZ2UsIHNhbWUgZXZlbnRzIOKAlCBhbmQgYWRkaXRpb25hbGx5IHJlcG9ydCB0aGUKc3Vic2NyaWJlcidzIHJlYXNvbiBpbiB0aGUgW2BDYW5jZWxsZWRgXSBldmVudCwgc28g" +
        "YSBtZXJjaGFudCBjYW4KbWVhc3VyZSBjaHVybiBmcm9tIGNoYWluIGRhdGEgYWxvbmUgaW5zdGVhZCBvZiBhc2tpbmcgaXRzIHVzZXJzLgoKVGhlIHJlYXNvbiBjYW5ub3QgY2hhbmdlIHdoYXQgdGhlIGNhbGwgZG9lczogdGhlIG1hbmRhdGUgaXMKY2FuY2VsbGVkIGVpdGhlciB3YXksIHNvIGEgY29kZSBjYW4gbmV2ZXIga2VlcCBhIG1hbmRhdGUgYWxpdmUsIG1vdmUKbW9uZXksIG9yIG1ha2UgYSBjaGFyZ2UgY29zdCBt" +
        "b3JlLiBUaGUgc2V0IGlzIGNsb3NlZDoKCnwgQ29kZSB8IENvbnN0YW50IHwgTWVhbmluZyB8CnwtLS18LS0tfC0tLXwKfCAwIHwgW2BDQU5DRUxfUkVBU09OX05PTkVgXSB8IE5vIHJlYXNvbiBnaXZlbjsgd2hhdCBgY2FuY2VsYCBlbWl0cyB8CnwgMSB8IFtgQ0FOQ0VMX1JFQVNPTl9UT09fRVhQRU5TSVZFYF0gfCBUb28gZXhwZW5zaXZlIHwKfCAyIHwgW2BDQU5DRUxfUkVBU09OX05PVF9VU0lOR2BdIHwgTm8gbG9uZ2Vy" +
        "IHVzaW5nIHRoZSBzZXJ2aWNlIHwKfCAzIHwgW2BDQU5DRUxfUkVBU09OX01JU1NJTkdfRkVBVFVSRWBdIHwgTWlzc2luZyBhIG5lZWRlZCBmZWF0dXJlIHwKfCA0IHwgW2BDQU5DRUxfUkVBU09OX1NFUlZJQ0VfUVVBTElUWWBdIHwgVW5oYXBweSB3aXRoIHRoZSBzZXJ2aWNlIHwKfCA1IHwgW2BDQU5DRUxfUkVBU09OX09USEVSYF0gfCBTb21ldGhpbmcgZWxzZSB8CgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBm" +
        "cm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZVVwZGF0ZWRgXSBhbmQgW2BDYW5jZWxsZWRgXSwgAAAAEmNhbmNlbF93aXRoX3JlYXNvbgAAAAAAAwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAGcmVhc29uAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAADFNb3N0IG1hbmRhdGVzIG9uZSBgY2hhcmdlX2JhdGNoYCBtYXkgdGFrZSAoIzQyNCkuAAAAAAAAEmNoYXJnZV9iYXRjaF9saW1pdAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAABABSZWNvcmQgdGhhdCBhIGR1ZSBjaGFyZ2UgZmFpbHMsIGFuZCBub3RpZnkgdGhlIG1lcmNoYW50IHRoZSBmaXJzdAp0aW1lIGl0IGRvZXMgKCMyOTYpLgoKQSBmYWlsZWQgYGNoYXJnZWAgaXMgcm9sbGVkIGJhY2sgdG9nZXRoZXIgd2l0aCBhbnkgZXZlbnQgaXQgd291bGQKZW1pdCwgc28gYSBrZWVwZXIgd2hvc2UgY2hhcmdlIGZhaWxzIGNhbGxzIHRoaXMgaW5zdGVhZC4gSXQgcHJvdmVzCnRoZSBmYWlsdXJl" +
        "IG9uIGNoYWluIGJlZm9yZSByZWNvcmRpbmcgYW55dGhpbmc6IHRoZSBtYW5kYXRlIG11c3QgYmUKZHVlIGV4YWN0bHkgYXMgYGNoYXJnZWAgcmVxdWlyZXMsIGFuZCB0aGUgdmF1bHQgbXVzdCBiZSB1bmFibGUgdG8KY292ZXIgdGhlIGNoYXJnZSByaWdodCBub3cgKGJhbGFuY2UsIHRoaXMgbWFuZGF0ZSdzIHJlc2VydmUgYW5kIHRoZQpzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQgYWxsIGNvbnNpZGVyZWQpLiBBIGZsYWcg" +
        "Y2FuIHRoZXJlZm9yZQpuZXZlciBiZSByYWlzZWQgYWdhaW5zdCBhIG1hbmRhdGUgdGhhdCB3b3VsZCBoYXZlIHBhaWQuCgpUaGUgZmlyc3QgZmxhZyBpbiBhIHJ1biBvZiBmYWlsdXJlcyBzdG9yZXMgdGhlIHRpbWVzdGFtcCBhbmQgZW1pdHMKW2BDaGFyZ2VGYWlsZWRgXSB3aXRoIHRoZSBtZXJjaGFudCBhcyBhIHRvcGljLCBzbyBvZmYtY2hhaW4gZHVubmluZwpjYW4gcmVhY3QgcHJvbXB0bHkuIEZ1cnRoZXIgZmxhZ3Mg" +
        "cmV0dXJuIGBmYWxzZWAgYW5kIGVtaXQgbm90aGluZywKc28gcmV0cmllcyBjYW5ub3Qgc3BhbSB0aGUgbWVyY2hhbnQuIFRoZSBuZXh0IHN1Y2Nlc3NmdWwgYGNoYXJnZWAKZW5kcyB0aGUgcnVuOyB0aGUgZmFpbHVyZSBhZnRlciB0aGF0IG5vdGlmaWVzIGFnYWluLgoKUGVybWlzc2lvbmxlc3MsIGxpa2UgYGNoYXJnZWA6IGl0IG1vdmVzIG5vIG1vbmV5IGFuZCBvbmx5IHJlY29yZHMKYSBmYWN0IGFueW9uZSBjYW4gY2hl" +
        "Y2suCgojIEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIFtgQ2hhcmdlRmFpbGVkYF0gb24gdGhlIGZpcnN0IGZsYWcgb2YgAAAAEmZsYWdfZmFpbGVkX2NoYXJnZQAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAQAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAw5XaGV0aGVyIGBtYW5kYXRlX2lkYCBpcyBpbnNpZGUgdGhlIGdyYWNlIHdpbmRvdyBpdCB3YXMgb3BlbmVkIHdpdGgKKCMzMTIpLCBzbyBhIHdhbGxldCBjYW4gd2FybiB0aGUgc3Vic2NyaWJlciBiZWZvcmUgdGhlIG1hbmRhdGUKbGFwc2VzLgoKVGhlIHdpbmRvdyBzdGFydHMgd2hlbiB0aGUgY2hhcmdlIGZhbGxzIGR1ZSAoYG5leHRfY2hhcmdlYCksIG5vdAp3aGVuIGEga2VlcGVyIGdldHMgYXJvdW5kIHRv" +
        "IGZsYWdnaW5nIHRoZSBmYWlsdXJlLCBhbmQgbGFzdHMgZm9yIHRoZQptYW5kYXRlJ3MgZnJvemVuIGdyYWNlIHdpbmRvdy4gQSBtYW5kYXRlIHdpdGggYSB6ZXJvIHdpbmRvdyBpcyBuZXZlcgppbiBncmFjZS4gSW5kZWZpbml0ZWx5IHBhdXNlZCwgY2FuY2VsbGVkIGFuZCBjb21wbGV0ZWQgbWFuZGF0ZXMgYXJlCm5vdCBpbiBncmFjZSBlaXRoZXI7IGEgc2NoZWR1bGVkIHBhdXNlIHRoYXQgaGFzIHJ1biBpdHMgY291cnNl" +
        "IGlzCnRyZWF0ZWQgYXMgYWN0aXZlLCBtYXRjaGluZyBgY2hhcmdlYC4KClRoZSB3aW5kb3cgaXMgaW5jbHVzaXZlIG9mIGl0cyBzdGFydCBhbmQgZXhjbHVzaXZlIG9mIGl0cyBlbmQ6IGF0CmV4YWN0bHkgYG5leHRfY2hhcmdlICsgZ3JhY2VfcGVyaW9kX3NlY3NgIHRoZSBncmFjZSBwZXJpb2QgaGFzCmVsYXBzZWQuIFRoaXMgaXMgYSBwdXJlIHJlYWQ6IG5vIHN0b3JhZ2Ugd3JpdGVzIGFuZCBubyBldmVudHMuCgojIEVy" +
        "cm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRoZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LgAAAAAAEmlzX2luX2dyYWNlX3BlcmlvZAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAAAQAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAEJOdW1iZXIgb2YgbWFuZGF0ZXMgZXZlciBvcGVuZWQgYWdhaW5zdCBwbGFuIGBwbGFuX2lkYCAoZnJvbSAjMTM0KS4AAAAAABJwbGFuX21hbmRhdGVfY291bnQAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAE",
        "AAAAAAAAAbpQdXJlIHZpZXcgZnVuY3Rpb24gZm9yIHRoZSBwcm9yYXRlZCB1cGdyYWRlIGNyZWRpdC4KClJldHVybnMgdGhlIGFtb3VudCBjb2xsZWN0ZWQgZm9yIHRoZSB1bnVzZWQgcGFydCBvZiB0aGUgY3VycmVudApiaWxsaW5nIHBlcmlvZCB3aGVuIG1vdmluZyBmcm9tIGBvbGRfYW1vdW50YCB0byBgbmV3X2Ftb3VudGA6CmAobmV3X2Ftb3VudCAtIG9sZF9hbW91bnQpICogcmVtYWluaW5nIC8gb2xkX3BlcmlvZGAs" +
        "IHRydW5jYXRlZAp0b3dhcmRzIHplcm8uIEl0IHJlYWRzIG5vIHN0b3JhZ2UsIGVtaXRzIG5vIGV2ZW50cyBhbmQgcmVxdWlyZXMgbm8KYXV0aG9yaXphdGlvbiwgc28gYSBjbGllbnQgY2FuIGNvbXB1dGUgYSBxdW90ZSBvZmZsaW5lLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpBbW91bnRPdmVyZmxvd2BdIGlmIHRoZSBtdWx0aXBsaWNhdGlvbiBvdmVyZmxvd3MuAAAAAAATY2FsY3VsYXRlX3Byb3JhdGlvbgAAAAAF" +
        "AAAAAAAAAApvbGRfYW1vdW50AAAAAAALAAAAAAAAAApuZXdfYW1vdW50AAAAAAALAAAAAAAAAApvbGRfcGVyaW9kAAAAAAAGAAAAAAAAAAtuZXh0X2NoYXJnZQAAAAAGAAAAAAAAAANub3cAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAKdXaGVuIHRoZSBtYW5kYXRlJ3MgY3VycmVudCBydW4gb2YgZmFpbGVkIGNoYXJnZXMgd2FzIGZpcnN0IGZsYWdnZWQKYnkgYGZsYWdfZmFpbGVkX2NoYXJnZWAsIG9yIGBOb25lYCBpZiBpdHMgbGFzdCBjaGFyZ2UgYXR0ZW1wdCBoYXMKbm90IGJlZW4gZmxhZ2dlZCBhcyBmYWlsZWQgKCMyOTYpLgAAAAATZmlyc3RfZmFpbGVkX2NoYXJnZQAAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+gAAAAG",
        "AAAAAAAAAGlUaGUgbWFuZGF0ZSdzIHJvbGxpbmctd2luZG93IHNwZW5kaW5nIGxpbWl0ICgjNDgwKS4KCmBhbW91bnQgPT0gMGAgbWVhbnMgdGhlIG1hbmRhdGUgaGFzIG5vIHdpbmRvdyBsaW1pdC4AAAAAAAATbWFuZGF0ZV9zcGVuZF9saW1pdAAAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAB9AAAAAKU3BlbmRMaW1pdAAA",
        "AAAAAAAAAkNDaGFuZ2UgaG93IGxvbmcgYSBkaXNwdXRlIHdhaXRzIGZvciB0aGUgbWVyY2hhbnQgYmVmb3JlIGl0IGNhbiBiZQpmaW5hbGl6ZWQgKCM0ODMpLgoKVGhlIHRpbWVvdXQgaXMgY291bnRlZCBpbiBsZWRnZXJzIGFuZCBhcHBsaWVzIHRvIGRpc3B1dGVzIG9wZW5lZAphZnRlciB0aGUgY2hhbmdlOyBhbiBvcGVuIGRpc3B1dGUga2VlcHMgdGhlIGxlZGdlciBpdCB3YXMgZ2l2ZW4gd2hlbgppdCBvcGVuZWQuIGAw" +
        "YCBhbmQgdmFsdWVzIGFib3ZlIGBNQVhfRElTUFVURV9USU1FT1VUX0xFREdFUlNgIGFyZQpyZWZ1c2VkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBhZG1pbmAuCgojIEV2ZW50cwpFbWl0cyBbYERpc3B1dGVUaW1lb3V0Q2hhbmdlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RBZG1pbmBdIGlmIGBhZG1pbmAgZG9lcyBub3QgaG9sZCB0" +
        "aGUgcm9sZSwgb3IKW2BFcnJvcjo6SW52YWxpZERpc3B1dGVUaW1lb3V0YF0gaWYgYGxlZGdlcl9jb3VudGAgaXMgMCBvciBhYm92ZQpgTUFYX0RJU1BVVEVfVElNRU9VVF9MRURHRVJTYC4AAAAAE3NldF9kaXNwdXRlX3RpbWVvdXQAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAxsZWRnZXJfY291bnQAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAx9QYXVzZSBvciByZXN1bWUgdGhlIHdob2xlIHByb3RvY29sIGR1cmluZyBhbiBpbmNpZGVudCAoIzI4NSkuCkFkbWluIG9ubHkuCgpXaGlsZSBwYXVzZWQsIGBzdWJzY3JpYmVgLCBgc3Vic2NyaWJlX3dpdGhfaWRgLCBgc3Vic2NyaWJlX2F0YCwKYHN1YnNjcmliZV93aXRoX2RlcG9zaXRgLCBgY2hhcmdlYCBhbmQgYHVwZ3JhZGVgIGZhaWwgd2l0aApbYEVycm9yOjpQcm90b2NvbFBhdXNlZGBdIGJlZm9yZSB0" +
        "b3VjaGluZyBhbnkgc3RhdGUuIEV2ZXJ5dGhpbmcgdGhhdApsZXRzIGEgc3Vic2NyaWJlciBvciBtZXJjaGFudCBnZXQgb3V0IGtlZXBzIHdvcmtpbmc6IGV2ZXJ5IHZpZXcsCmBjYW5jZWxgLCBgY2FuY2VsX3BhZ2VgLCBgZW5kX21hbmRhdGVgLCBgZGVsZXRlX21hbmRhdGVgLApwZXItbWFuZGF0ZSBwYXVzaW5nLCBgcmVmdW5kYCwgYW5kIHRoZSB2YXVsdCdzIHdpdGhkcmF3YWxzICh0aGUgdmF1bHQKaXMgYSBzZXBhcmF0" +
        "ZSBjb250cmFjdCBhbmQgbmV2ZXIgcmVhZHMgdGhpcyBzd2l0Y2gpLiBBIG1hbmRhdGUgdGhhdApmYWxscyBkdWUgZHVyaW5nIHRoZSBwYXVzZSBpcyBub3QgbG9zdDogaXRzIGBuZXh0X2NoYXJnZWAgaXMKdW5jaGFuZ2VkLCBzbyBpdCBpcyBjaGFyZ2VhYmxlIGFzIHNvb24gYXMgdGhlIHByb3RvY29sIHJlc3VtZXMuCgpTZXR0aW5nIHRoZSBzd2l0Y2ggdG8gaXRzIGN1cnJlbnQgdmFsdWUgaXMgYSBuby1vcCBhbmQgZW1p" +
        "dHMgbm8KZXZlbnQ7IG90aGVyd2lzZSBbYFByb3RvY29sUGF1c2VDaGFuZ2VkYF0gaXMgcHVibGlzaGVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAABNzZXRfcHJvdG9jb2xfcGF1c2VkAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIBJZHMgb2YgdGhlIG1hbmRhdGVzIGBzdWJzY3JpYmVyYCBvcGVuZWQsIG9sZGVzdCBmaXJzdCwgc3RhcnRpbmcgYXQKcG9zaXRpb24gYHN0YXJ0YC4gUmV0dXJucyBhdCBtb3N0IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgaWRzLgAAABNzdWJzY3JpYmVyX21hbmRhdGVzAAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAAG",
        "AAAAAAAAAWFBY2NlcHQgYSBwZW5kaW5nIG1hbmRhdGUgb3duZXJzaGlwIHRyYW5zZmVyLiBGdXR1cmUgY2hhcmdlcyBhcmUgZGViaXRlZApmcm9tIHRoZSBuZXcgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2U7IHRoZSBtZXJjaGFudCBpbmRleCBhbmQgYWxsCmZyb3plbiBtYW5kYXRlIHRlcm1zIHJlbWFpbiB1bmNoYW5nZWQuIEFuIHVudXNlZCBvbmUtb2ZmIGNoYXJnZQphdXRob3JpemF0aW9uIGlzIHJldm9rZWQgKCM0" +
        "NzEpLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbmV3X3N1YnNjcmliZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlVXBkYXRlZGBdIGFuZCBbYE1hbmRhdGVUcmFuc2ZlcnJlZGBdLgAAAAAAABRhY2NlcHRfbWFuZGF0ZV9vd25lcgAAAAIAAAAAAAAADm5ld19zdWJzY3JpYmVyAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAn1DYW5jZWwgdGhlIG1hbmRhdGVzIG9mIGEgcGxhbiB0aGUgcmVnaXN0cnkgaXMgZGVsZXRpbmcgKCM0MjgpLgoKQ2FsbGVkIGJ5IHRoZSBwbGFuIHJlZ2lzdHJ5J3MgYGRlbGV0ZV9wbGFuYC4gU2NhbnMgdXAgdG8KW2BNQVhfUExBTl9DQU5DRUxfUEFHRWBdIG1hbmRhdGVzIGFuZCByZXR1cm5zIGhvdyBtYW55IGFyZSBzdGlsbCB0bwpiZSBzY2FubmVkOyBgY2FuY2VsX2RlbGV0ZWRfcGxhbl9wYWdlYCBkb2Vz" +
        "IHRoZSByZXN0LiBNaW5pbXVtCmNvbW1pdG1lbnRzIGRvIG5vdCBhcHBseTogdGhleSBiaW5kIHRoZSBzdWJzY3JpYmVyLCBub3QgdGhlCm1lcmNoYW50LiBXb3JrcyB3aGlsZSB0aGUgcHJvdG9jb2wgaXMgcGF1c2VkLCBsaWtlIGBjYW5jZWxgLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcGxhbiByZWdpc3RyeSBjb250cmFjdC4KCiMgRXZlbnRzCkVtaXRzIFtgTWFuZGF0ZUNhbmNlbGxlZGBd" +
        "IHBlciBjYW5jZWxsZWQgbWFuZGF0ZSwgYW5kCltgQ29tbWl0dGVkUmV2ZW51ZUNoYW5nZWRgXSBwZXIgdG9rZW4gd2hvc2UgcmV2ZW51ZSBkcm9wcyB0byAwLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIHJlZ2lzdHJ5IGlzIGNvbmZpZ3VyZWQuAAAAAAAAFGNhbmNlbF9wbGFuX21hbmRhdGVzAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhtZXJjaGFudAAAABMAAAAA" +
        "AAAABnRva2VucwAAAAAD6gAAABMAAAAAAAAABnBlcmlvZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAjxUb3RhbCBjb21taXR0ZWQgc3BlbmQgb2YgYHN1YnNjcmliZXJgIGluIGB0b2tlbmAgcGVyIGBwZXJpb2Rfc2Vjc2AsCm5vcm1hbGlzaW5nIG1hbmRhdGVzIHdpdGggZGlmZmVyZW50IGJpbGxpbmcgcGVyaW9kcyB0byB0aGUgcGVyaW9kIHRoZQpjYWxsZXIgYXNrcyBhYm91dC4gTW9udGhseSBhbmQgd2Vla2x5IG1hbmRhdGVzIHRoZXJlZm9yZSBhZGQgdXAgdG8gb25lCmZpZ3VyZSB0aGUgc3Vic2NyaWJlciBj" +
        "YW4gZnVuZCB0aGVpciB2YXVsdCBhZ2FpbnN0LgoKT25seSBtYW5kYXRlcyB0aGF0IGBjaGFyZ2VgIHdvdWxkIHRyZWF0IGFzIGFjdGl2ZSBhcmUgY291bnRlZDoKY2FuY2VsbGVkLCBjb21wbGV0ZWQsIGluZGVmaW5pdGVseSBwYXVzZWQgYW5kIG5vdC15ZXQtZHVlLXNjaGVkdWxlZAptYW5kYXRlcyBjb250cmlidXRlIG5vdGhpbmcuIEF0IG1vc3QgYE1BWF9QQUdFYCBtYW5kYXRlcyAodGhlIGZpcnN0CnBhZ2Ugb2YgdGhl" +
        "IHN1YnNjcmliZXIncyBpbmRleCkgYXJlIHJlYWQsIHNvIHRoZSBjYWxsIHN0YXlzIHdlbGwKaW5zaWRlIHRoZSBsZWRnZXIncyAxMDAtZW50cnkgZm9vdHByaW50IGxpbWl0LgAAABRjb21taXR0ZWRfcGVyX3BlcmlvZAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALcGVyaW9kX3NlY3MAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAXNbYGVzdGltYXRlZF9lbmRgXShTZWxmOjplc3RpbWF0ZWRfZW5kKSBleHByZXNzZWQgYXMgYSB0aW1lc3RhbXAsCmFuIGV4cGVjdGVkIGxlZGdlciBzZXF1ZW5jZSBhbmQgYSBwZXJpb2QgY291bnQgKCMyODcpLCBzbyBVSXMgbmVlZApubyBleHRyYSBtYXRoLiBSZXR1cm5zIGBOb25lYCBmb3IgYW4gb3Blbi1lbmRlZCBtYW5kYXRlLgoKVGhlIGxlZGdlciBmaWd1cmUgYXNzdW1lcyBbYFNFQ09ORFNfUEVSX0xF" +
        "REdFUmBdLXNlY29uZCBsZWRnZXJzIGFuZApzYXR1cmF0ZXMgYXQgYHUzMjo6TUFYYDsgaXQgaXMgYSBoaW50LCBub3QgYSBndWFyYW50ZWUuCgojIEVycm9ycwpTYW1lIGFzIFtgZXN0aW1hdGVkX2VuZGBdKFNlbGY6OmVzdGltYXRlZF9lbmQpLgAAAAAUZXN0aW1hdGVkX2VuZF9kZXRhaWwAAAABAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAPoAAAH0AAAAAxFc3RpbWF0ZWRFbmQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAMpHcmFjZSB3aW5kb3cgaW4gc2Vjb25kcyBmcm96ZW4gaW50byBgbWFuZGF0ZV9pZGAgd2hlbiBpdCB3YXMgb3BlbmVkCigjMzEyKS4gYDBgIG1lYW5zIHRoZSBwbGFuIGhhZCBubyBncmFjZSB3aW5kb3cgYXQgc2lnbi11cC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QuAAAAAAAUbWFuZGF0ZV9ncmFjZV9wZXJpb2QAAAAB" +
        "AAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAFxGcmVlIHRyaWFsIGxlbmd0aCBpbiBzZWNvbmRzIGZyb3plbiBpbnRvIHRoaXMgbWFuZGF0ZSBhdCBzaWduLXVwCigjMjE3KTsgYDBgIG1lYW5zIG5vIHRyaWFsLgAAABRtYW5kYXRlX3RyaWFsX3BlcmlvZAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAwhTZXQgb3IgcmV2b2tlIGEgb25lLXRpbWUgYXV0aG9yaXphdGlvbiBmb3IgYW4gYWRkaXRpb25hbCBjaGFyZ2UuCgpUaGUgY2FwIGlzIGNvbnN1bWVkIGJ5IG9uZSBzdWNjZXNzZnVsIGBjaGFyZ2VfZXh0cmFgOyBhIGZhaWxlZApzZXR0bGVtZW50IGxlYXZlcyBpdCBhdmFpbGFibGUuIFNldHRpbmcgdGhlIGNhcCB0byAwIHJldm9rZXMgaXQuClRoZSBleHRyYSBjaGFyZ2UgY291bnRzIHRvd2FyZCBgbWF4X2No" +
        "YXJnZXNgIGFuZCBgbWF4X3RvdGFsYCwgYnV0CmRvZXMgbm90IGFkdmFuY2UgdGhlIHJlY3VycmluZyBgbmV4dF9jaGFyZ2VgLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAuCgojIEV2ZW50cwpFbWl0cyBbYE1hbmRhdGVVcGRhdGVkYF0gYW5kIFtgRXh0cmFDaGFyZ2VDYXBDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok1hbmRhdGVOb3RGb3VuZGBdIGlmIHRo" +
        "ZSBtYW5kYXRlIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RTdWJzY3JpYmVyYF0gaWYgdGhlIGNhbGxlciBpcyBub3QgaXRzIHN1YnNjcmliZXIsCltgRXJyb3I6Ok1hbmRhdGVOb3RBY3RpdmVgXSBpZiBpdCBpcyBjYW5jZWxsZWQgb3IgY29tcGxldGVkLApbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGNhcGAgaXMgbmVnYXRpdmUsIG9yCltgRXJyb3I6OkV4dHJhQ2hhcmdlQWxyZWFkeVVzZWRgXSBpZiBhIG5l" +
        "dyBub24temVybyBjYXAgaXMgc2V0IGFmdGVyCnRoZSBhdXRob3JpemF0aW9uIGhhcyBiZWVuIGNvbnN1bWVkLgAAABRzZXRfZXh0cmFfY2hhcmdlX2NhcAAAAAMAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAAA2NhcAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAf5Fc3RpbWF0ZSB0aGUgWExNIHJlbnQsIGluIHN0cm9vcHMsIG9mIHRoZSBzdG9yYWdlIGEgUGF5ZmxvdwpvcGVyYXRpb24gY3JlYXRlcyAoIzQ4Nyk6IHB1Ymxpc2hpbmcgYSBwbGFuLCBvcGVuaW5nIGEgdmF1bHQKYmFsYW5jZSBvciBvcGVuaW5nIGEgbWFuZGF0ZS4KCkEgcHVyZSB2aWV3OiBpdCByZWFkcyBub3RoaW5nIGZyb20gc3RvcmFnZSwgd3JpdGVzIG5vdGhpbmcgYW5kCmNoYXJnZXMgbm8gYXV0aG9y" +
        "aXphdGlvbiwgc28gYSBVSSBjYW4gY2FsbCBpdCBiZWZvcmUgYSB1c2VyIHNpZ25zCmFuZCBzaG93IHRoZSBleHBlY3RlZCBjb3N0LiBJdCBjb3ZlcnMgdGhlIHJlbnQgb2YgdGhlIGVudHJpZXMgdGhlCm9wZXJhdGlvbiB3cml0ZXMgZm9yIHRoZWlyIDkwLWRheSBsaWZldGltZSwgYW5kIG5vdGhpbmcgZWxzZS4gU2VlCltgcGF5Zmxvd19jb21tb246OmVzdGltYXRlX3N0b3JhZ2VfY29zdGBdIGZvciB0aGUgbW9kZWwuCgoj" +
        "IEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4AAAAAABVlc3RpbWF0ZV9zdG9yYWdlX2Nvc3QAAAAAAAABAAAAAAAAAAlvcGVyYXRpb24AAAAAAAfQAAAAEFN0b3JhZ2VPcGVyYXRpb24AAAABAAAACw==",
        "AAAAAAAAAEhXaGV0aGVyIGBtYW5kYXRlX2lkYCBoYXMgYmVlbiBkZWxldGVkIGFuZCBwZXJtYW5lbnRseSB0b21ic3RvbmVkCigjMzY4KS4AAAAVaXNfbWFuZGF0ZV90b21ic3RvbmVkAAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAAB",
        "AAAAAAAAAH9OdW1iZXIgb2YgY3VycmVudGx5LW9wZW4gbWFuZGF0ZXMgYWdhaW5zdCBgcGxhbl9pZGA7IHRoZSBjb3VudCB0aGUKcGxhbidzIGBtYXhfc3Vic2NyaWJlcnNgIGNhcCBpcyBjaGVja2VkIGFnYWluc3QgKGZyb20gIzE1OCkuAAAAABVwbGFuX3N1YnNjcmliZXJfY291bnQAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAABA==",
        "AAAAAAAAAPRQcm9wb3NlIG1vdmluZyBhIG1hbmRhdGUgdG8gYG5ld19zdWJzY3JpYmVyYC4gVGhlIGN1cnJlbnQgc3Vic2NyaWJlcgpzdXBwbGllcyB0aGUgcG9zaXRpb24gZnJvbSBgc3Vic2NyaWJlcl9tYW5kYXRlc2A7IHRoaXMgbGV0cyB0cmFuc2ZlcnMKdXBkYXRlIG9sZCBpbmRleGVzIGluIGNvbnN0YW50IHRpbWUsIGluY2x1ZGluZyBtYW5kYXRlcyBjcmVhdGVkIGJlZm9yZQpyZXZlcnNlLXBvc2l0aW9uIG1ldGFk" +
        "YXRhIGV4aXN0ZWQuAAAAFXByb3Bvc2VfbWFuZGF0ZV9vd25lcgAAAAAAAAQAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAADm5ld19zdWJzY3JpYmVyAAAAAAATAAAAAAAAABNzdWJzY3JpYmVyX3Bvc2l0aW9uAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAD5Ib3cgbWFueSBtYW5kYXRlcyBoYXZlIGJlZW4gb3BlbmVkIGFnYWluc3QgYG1lcmNoYW50YCdzIHBsYW5zLgAAAAAAFm1lcmNoYW50X21hbmRhdGVfY291bnQAAAAAAAEAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAE",
        "AAAAAAAABABBbm5vdW5jZSBhIG1hbmRhdGUncyBuZXh0IGNoYXJnZSBiZWZvcmUgaXQgZmFsbHMgZHVlICgjNDM3KS4KCkEgY29udHJhY3QgY2Fubm90IHdha2UgaXRzZWxmIHVwLCBzbyBhIGtlZXBlciBvciBpbmRleGVyIGNhbGxzIHRoaXMKb25jZSB0aGUgcGxhbidzIHByZS1jaGFyZ2Ugbm90aWNlIHdpbmRvdyBoYXMgb3BlbmVkLCB0aGF0IGlzIGF0IG9yCmFmdGVyIGBuZXh0X2NoYXJnZSAtIHByZV9jaGFyZ2Vfbm90" +
        "aWNlX2xlZGdlcnMgKiBTRUNPTkRTX1BFUl9MRURHRVJgCmFuZCBiZWZvcmUgYG5leHRfY2hhcmdlYC4gSXQgZW1pdHMgW2BDaGFyZ2VVcGNvbWluZ2BdIGZvciB0aGUKYmFja2VuZCB0byBub3RpZnkgdGhlIHN1YnNjcmliZXIgYW5kIHJldHVybnMgdGhlIGR1ZSB0aW1lc3RhbXAuCkVhY2ggYmlsbGluZyBjeWNsZSBpcyBhbm5vdW5jZWQgb25jZTogYWZ0ZXIgYSBub3RpY2UsIGZ1cnRoZXIgY2FsbHMKZmFpbCB1bnRpbCBg" +
        "Y2hhcmdlYCBtb3ZlcyBgbmV4dF9jaGFyZ2VgIG9uLgoKUGVybWlzc2lvbmxlc3MsIGxpa2UgYGNoYXJnZWA6IGl0IG1vdmVzIG5vIG1vbmV5IGFuZCBvbmx5IHJlcG9ydHMKd2hhdCBhbnlvbmUgY2FuIHJlYWQuIEEgbWFuZGF0ZSB0aGF0IHdvdWxkIG5vdCBiZSBjaGFyZ2VkIGF0IGl0cwpkdWUgdGltZSAoY2FuY2VsbGVkLCBjb21wbGV0ZWQsIHBhdXNlZCBwYXN0IGl0LCBhdCBhIGNhcCwgb3Igb24gYQpwbGFuIHdob3Nl" +
        "IGNoYXJnZXMgYXJlIHBhdXNlZCkgaXMgbm90IGFubm91bmNlZC4KCiMgQXV0aApOb25lLgoKIyBFdmVudHMKRW1pdHMgW2BDaGFyZ2VVcGNvbWluZ2BdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNYW5kYXRlTm90Rm91bmRgXSBpZiB0aGUgbWFuZGF0ZSBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6TWFuZGF0ZU5vdEFjdGl2ZWBdIGlmIGl0IHdpbGwgbm90IGJlIGFjdGl2ZSB3aGVuIHRoZQpjaGFyZ2UgZmFsbHMg" +
        "ZHVlLCBbYEVycm9yOjpNYXhDaGFyZ2VzUmVhY2hlZGBdIGlmIGl0IHJlYWNoZWQgYSBjYXAsCltgRXJyb3I6OkNoYXJnZUFsAAAAFm5vdGlmeV91cGNvbWluZ19jaGFyZ2UAAAAAAAEAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAPVDb21taXR0ZWQgcmV2ZW51ZSBwZXIgcGVyaW9kIGZvciBgcGxhbl9pZGAgYW5kIGB0b2tlbmAsIG5vcm1hbGl6ZWQgdG8KdGhlIHBsYW4ncyBiaWxsaW5nIHBlcmlvZC4gVGhpcyBpcyB0aGUgc3VtIG9mIGFjdGl2ZSBtYW5kYXRlcycKcGVyLXBlcmlvZCBhbW91bnRzIHNldHRsZWQgaW4gYHRva2VuYC4gUmV0dXJucyAwIGlmIG5vIGFjdGl2ZQptYW5kYXRlcyB1c2UgdGhlIHRva2VuIG9yIHRoZSBwbGFuIGRv" +
        "ZXMgbm90IGV4aXN0LgAAAAAAABZwbGFuX2NvbW1pdHRlZF9yZXZlbnVlAAAAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAL",
        "AAAAAAAAAU5TZXQgaG93IG1hbnkgbWFuZGF0ZXMgb25lIGBjaGFyZ2VfYmF0Y2hgIG1heSB0YWtlICgjNDI0KS4KCiMgUm9sZQoqKm9wZXJhdG9yKiogKCM0MjQpLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgb3BlcmF0b3JgLgoKIyBFdmVudHMKRW1pdHMgW2BDaGFyZ2VCYXRjaExpbWl0Q2hhbmdlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RPcGVyYXRvcmBdIGlmIGBvcGVyYXRv" +
        "cmAgZG9lcyBub3QgaG9sZCB0aGUgcm9sZSwKb3IgW2BFcnJvcjo6SW52YWxpZEJhdGNoU2l6ZWBdIGlmIGBsaW1pdGAgaXMgMCBvciBhYm92ZQpgTUFYX0NIQVJHRV9CQVRDSGAuAAAAAAAWc2V0X2NoYXJnZV9iYXRjaF9saW1pdAAAAAAAAgAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA5VGdW5kIHRoZSB2YXVsdCBhbmQgb3BlbiBhIG1hbmRhdGUgaW4gb25lIHRyYW5zYWN0aW9uLCBzbyBhIG5ldwpzdWJzY3JpYmVyIHNpZ25zIG9uY2UgaW5zdGVhZCBvZiBzaWduaW5nIGEgZGVwb3NpdCBhbmQgdGhlbiBhCnN1YnNjcmliZSDigJQgdGhlIGdhcCBiZXR3ZWVuIHRoZSB0d28gaXMgd2hlcmUgc2lnbi11cHMgd2VyZSBsb3N0LgoKVGhlIHN1YnNjcmliZXIncyBvbmUgYHJlcXVpcmVfYXV0aGAgYXQg" +
        "dGhlIHRvcCBpcyB0aGUgb25seSBzaWduYXR1cmUKbmVlZGVkOiB0aGUgbmVzdGVkIGB2YXVsdC5kZXBvc2l0YCAoYW5kIHRoZSB0b2tlbiB0cmFuc2ZlciBpdCBtYWtlcykKcnVuIGFzIHN1Yi1pbnZvY2F0aW9ucyBvZiB0aGlzIHNhbWUgYXV0aG9yaXphdGlvbiwgYW5kIHRoZSBtYW5kYXRlCmlzIHRoZW4gY3JlYXRlZCB0aHJvdWdoIHRoZSBub3JtYWwgYHN1YnNjcmliZV9hdGAgcGF0aCAoc3RhcnQgPQpub3cpLCBzbyBp" +
        "dCBjYXJyaWVzIHRoZSBmdWxsLCBjdXJyZW50IG1hbmRhdGUgdGVybXMuCgpBdG9taWMgYnkgY29uc3RydWN0aW9uOiBpZiB0aGUgZGVwb3NpdCBmYWlscyB0aGUgd2hvbGUgaW52b2NhdGlvbgphYm9ydHMgYW5kIG5vIG1hbmRhdGUgaXMgY3JlYXRlZDsgaWYgbWFuZGF0ZSBjcmVhdGlvbiB0aGVuIGZhaWxzLAp0aGUgZGVwb3NpdCBpcyByb2xsZWQgYmFjayB3aXRoIGl0LgoKKE1lcmdlZCBmcm9tICMxMzQsIGV4dGVuZGVk" +
        "IHdpdGggYG1heF90b3RhbGAgZm9yIHBhcml0eSB3aXRoIHRoZQpjdXJyZW50IGBzdWJzY3JpYmVgLCB3aGljaCAjMTM0IHByZWRhdGVkLikKCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLgoKIyBFcnJvcnMKQXMgYHN1YnNjcmliZWAsIHBsdXMgYW55IGVycm9yIHRoZSB2YXVsdCdzIGBkZXBvc2l0YCBjYW4gcmV0dXJuLgAAAAAAABZzdWJzY3JpYmVfd2l0aF9kZXBvc2l0AAAAAAAH" +
        "AAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALbWF4X2NoYXJnZXMAAAAABAAAAAAAAAAJbWF4X3RvdGFsAAAAAAAACwAAAAAAAAAHZGVwb3NpdAAAAAALAAAAAAAAAAhyZWZlcnJlcgAAA+gAAAATAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAF9XaGV0aGVyIGBwYXVzZV9wcm90b2NvbGAgaXMgaW4gZm9yY2UgKCM0MjUpLiBgcHJvdG9jb2xfcGF1c2VkYApyZXBvcnRzIHRoZSBzZXBhcmF0ZSBmdWxsIHBhdXNlLgAAAAAXbWFuZGF0ZV9jcmVhdGlvbl9wYXVzZWQAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAbNDYW5jZWwgdGhlIG5leHQgcGFnZSBvZiBtYW5kYXRlcyBvbiBhbiBhbHJlYWR5IGRlbGV0ZWQgcGxhbiAoIzQyOCkKYW5kIHJldHVybiBob3cgbWFueSBhcmUgc3RpbGwgdG8gYmUgc2Nhbm5lZC4gQ2FsbCBpdCB1bnRpbCBpdApyZXR1cm5zIDAgd2hlbiBgZGVsZXRlX3BsYW5gIGNvdWxkIG5vdCBjb3ZlciB0aGVtIGFsbC4KClBlcm1pc3Npb25sZXNzOiBpdCBvbmx5IGZpbmlzaGVzIHdoYXQgdGhlIG1lcmNo" +
        "YW50IGF1dGhvcml6ZWQgYnkKZGVsZXRpbmcgdGhlIHBsYW4sIGFuZCBtb3ZlcyBubyBtb25leS4KCiMgQXV0aApOb25lLgoKIyBFdmVudHMKRW1pdHMgW2BNYW5kYXRlQ2FuY2VsbGVkYF0gcGVyIGNhbmNlbGxlZCBtYW5kYXRlLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90RGVsZXRlZGBdIGlmIHRoZSBwbGFuIHdhcyBub3QgZGVsZXRlZC4AAAAAGGNhbmNlbF9kZWxldGVkX3BsYW5fcGFnZQAAAAEAAAAA" +
        "AAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADhIb3cgbWFueSBtYW5kYXRlcyBgc3Vic2NyaWJlcmAgaGFzIG9wZW5lZCwgaW4gYW55IHN0YXRlLgAAABhzdWJzY3JpYmVyX21hbmRhdGVfY291bnQAAAABAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAAAQ=",
        "AAAAAAAAAL1Db21taXR0ZWQgYW1vdW50IHBlciBwZXJpb2QgZm9yIGBwbGFuX2lkYCBpbiBgdG9rZW5gLCBub3JtYWxpemVkIHRvCnRoYXQgcGxhbidzIGJpbGxpbmcgcGVyaW9kLiBBbGlhcyBvZiBgcGxhbl9jb21taXR0ZWRfcmV2ZW51ZWA7CnJldHVybnMgMCB3aGVuIHRoZXJlIGFyZSBubyBhY3RpdmUgbWFuZGF0ZXMgaW4gdGhhdCB0b2tlbi4AAAAAAAAZcGxhbl9jb21taXR0ZWRfcGVyX3BlcmlvZAAAAAAAAAIAAAAA" +
        "AAAAB3BsYW5faWQAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAK9XaGV0aGVyIFtgU3Vic2NyaXB0aW9uOjpub3RpZnlfdXBjb21pbmdfY2hhcmdlYF0gd291bGQgZW1pdCBhCm5vdGljZSBmb3IgYG1hbmRhdGVfaWRgIHJpZ2h0IG5vdyAoIzQzNykuIFJlYWRzIG9ubHksIHNvIGEga2VlcGVyCmNhbiBzY2FuIG1hbmRhdGVzIHdpdGhvdXQgc2ltdWxhdGluZyBlYWNoIGNhbGwuAAAAABpjYW5fbm90aWZ5X3VwY29taW5nX2NoYXJnZQAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAA" +
        "AAAABgAAAAEAAAAB",
        "AAAAAAAAANNNaW5pbXVtIGNvbW1pdHRlZCBiaWxsaW5nIHBlcmlvZHMgZnJvemVuIGludG8gYG1hbmRhdGVfaWRgIHdoZW4gaXQKd2FzIG9wZW5lZC4gRXhpc3RpbmcgbWFuZGF0ZXMgZnJvbSBiZWZvcmUgdGhpcyBzZXR0aW5nIGRlZmF1bHQgdG8gMC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6TWFuZGF0ZU5vdEZvdW5kYF0gaWYgdGhlIG1hbmRhdGUgZG9lcyBub3QgZXhpc3QuAAAAABptYW5kYXRlX21pbmltdW1f" +
        "Y29tbWl0bWVudAAAAAAAAQAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA9ZFeHRlbmQgdGhlIHN0b3JhZ2UgVFRMIG9mIGEgcGFnZSBvZiBgbWVyY2hhbnRgJ3Mgb3BlbiBtYW5kYXRlcyBpbgpvbmUgY2FsbCAoIzI4NCksIGluc3RlYWQgb2Ygb25lIHRyYW5zYWN0aW9uIHBlciBtYW5kYXRlLgoKV2Fsa3MgcG9zaXRpb25zIGBzdGFydCAuLiBzdGFydCArIG1pbihsaW1pdCwgTUFYX1BBR0UpYCBvZiB0aGUKbWVyY2hhbnQgaW5kZXggYW5kLCBmb3IgZXZlcnkgbWFuZGF0ZSB0aGF0IGlz" +
        "IHN0aWxsIGBBY3RpdmVgIG9yCmBQYXVzZWRgLCBidW1wcyB0aGUgbWFuZGF0ZSBlbnRyeSBhbmQgaXRzIGluZGV4IHNsb3QgdG8gdGhlCnN0YW5kYXJkIHBlcnNpc3RlbnQgVFRMLiBUaGUgaW5kZXggY291bnQgaXMgYnVtcGVkIHRvbywgc28gdGhlCmluZGV4IHN0YXlzIHJlYWRhYmxlLiBDYW5jZWxsZWQgYW5kIGNvbXBsZXRlZCBtYW5kYXRlcyBhcmUgc2tpcHBlZDoKdGhleSBjYW4gbm8gbG9uZ2VyIGJlIGNoYXJnZWQs" +
        "IHNvIGtlZXBpbmcgdGhlbSBhbGl2ZSBvbmx5IGNvc3RzIHJlbnQuCgpQZXJtaXNzaW9ubGVzczogZXh0ZW5kaW5nIGEgVFRMIGNoYW5nZXMgbm8gY29udHJhY3Qgc3RhdGUgdGhhdCBhbnkKcmVhZCBjYW4gb2JzZXJ2ZSwgYW5kIFNvcm9iYW4gbGV0cyBhbnlvbmUgZXh0ZW5kIGFueSBlbnRyeSBhbnl3YXkuCldvcmtzIHdoaWxlIHRoZSBwcm90b2NvbCBpcyBwYXVzZWQsIHNvIGEgbG9uZyBpbmNpZGVudCBjYW5ub3QgbGV0" +
        "Cm1hbmRhdGVzIGV4cGlyZS4gUmV0dXJucyB0aGUgbnVtYmVyIG9mIG1hbmRhdGVzIGV4dGVuZGVkLgoKQ29zdDogb25lIGNhbGwgcmVhZHMgYXQgbW9zdCAxIGNvdW50ICsgNTAgc2xvdHMgKyA1MCBtYW5kYXRlcwooMTAxIGVudHJpZXMsIHRoZSB0cmFuc2FjdGlvbiBmb290cHJpbnQgbGltaXQpIGFuZCB3cml0ZXMgbm9uZSwgc28gYQprZWVwZXIgY292ZXJpbmcgTiBvcGVuIG1hbmRhdGVzIG5lZWRzIGBjZWlsKE4gLyA1" +
        "MClgIHRyYW5zYWN0aW9ucwppbnN0ZWFkIG9mIE4uAAAAAAAcZXh0ZW5kX21lcmNoYW50X21hbmRhdGVzX3R0bAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAABA==",
        "AAAAAAAAAP1TdW1tYXJpZXMgb2YgdGhlIG1hbmRhdGVzIGBzdWJzY3JpYmVyYCBvcGVuZWQsIG9sZGVzdCBmaXJzdCwgc3RhcnRpbmcgYXQKcG9zaXRpb24gYHN0YXJ0YC4gUmV0dXJucyBhdCBtb3N0IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgc3VtbWFyaWVzLgpFYWNoIHN1bW1hcnkgY29udGFpbnMgdGhlIGtleSBmaWVsZHMgYSB3YWxsZXQgbmVlZHMgdG8gZGlzcGxheSBhCnN1YnNjcmlwdGlvbiB3aXRob3V0IGZldGNo" +
        "aW5nIHRoZSBmdWxsIG1hbmRhdGUuAAAAAAAAHHN1YnNjcmliZXJfbWFuZGF0ZV9zdW1tYXJpZXMAAAADAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAA5NYW5kYXRlU3VtbWFyeQAA",
        "AAAAAgAAANxBIFBheWZsb3cgb3BlcmF0aW9uIHdob3NlIGxlZGdlci1zdG9yYWdlIHJlbnQgY2FuIGJlIGVzdGltYXRlZCAoIzQ4NykuCgpFYWNoIHZhcmlhbnQgbmFtZXMgdGhlIGVudHJpZXMgYSBzdWNjZXNzZnVsIGNhbGwgY3JlYXRlcyBhbmQgdGhlbiBrZWVwcwphbGl2ZSBmb3IgW2BQRVJTSVNUX0JVTVBgXSBsZWRnZXJzICg5MCBkYXlzKS4gU2VlIFtgZXN0aW1hdGVfc3RvcmFnZV9jb3N0YF0uAAAAAAAAABBTdG9y" +
        "YWdlT3BlcmF0aW9uAAAAAwAAAAAAAAB1UHVibGlzaGluZyBhIHBsYW4gdGhyb3VnaCBgcGxhbi1yZWdpc3RyeWA6IHRoZSBgUGxhbmAgZW50cnkgYW5kIHRoZQptZXJjaGFudCBhbmQgdG9rZW4gaW5kZXggZW50cmllcyB3cml0dGVuIHdpdGggaXQuAAAAAAAABFBsYW4AAAAAAAAAbU9wZW5pbmcgYSB2YXVsdCBiYWxhbmNlIGZvciBvbmUgdG9rZW46IHRoZSBgQmFsYW5jZWAgZW50cnkgYW5kIHRoZQpwZXItdG9rZW4gY2Fw" +
        "IGFuZCBsaW1pdCBlbnRyaWVzIGJlc2lkZSBpdC4AAAAAAAAFVmF1bHQAAAAAAAAAAAAApE9wZW5pbmcgYSBtYW5kYXRlIHRocm91Z2ggYHN1YnNjcmlwdGlvbmA6IHRoZSBgTWFuZGF0ZWAgZW50cnksIGl0cwpzdWJzY3JpYmVyLCBtZXJjaGFudCBhbmQgcGxhbiBpbmRleCBzbG90cywgdGhlIHNlYXQgY291bnRlciBhbmQgdGhlCm1lcmNoYW50LXNsb3QgcG9zaXRpb24gZW50cnkuAAAAB01hbmRhdGUA",
        "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mgb25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAA" +
        "AAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRlcGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFudGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ",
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
    mandate_info : this.txFromJson<Result<MandateTerms, Error>>,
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
    dispute_charge : this.txFromJson<Result<null, Error>>,
    pause_protocol : this.txFromJson<Result<null, Error>>,
    attach_discount : this.txFromJson<Result<null, Error>>,
    dispute_timeout : this.txFromJson<number>,
    expire_past_due : this.txFromJson<Result<null, Error>>,
    mandate_dispute : this.txFromJson<Dispute | null>,
    next_mandate_id : this.txFromJson<Result<bigint, Error>>,
    protocol_paused : this.txFromJson<boolean>,
    remove_operator : this.txFromJson<Result<null, Error>>,
    resolve_dispute : this.txFromJson<Result<null, Error>>,
    set_max_charges : this.txFromJson<Result<null, Error>>,
    set_spend_limit : this.txFromJson<Result<null, Error>>,
    simulate_charge : this.txFromJson<Result<ChargeSimulation, Error>>,
    subscribe_batch : this.txFromJson<Result<Array<bigint>, Error>>,
    upgrade_history : this.txFromJson<Array<UpgradeRecord>>,
    upgrade_mandate : this.txFromJson<Result<bigint, Error>>,
    finalize_dispute : this.txFromJson<Result<null, Error>>,
    transfer_mandate : this.txFromJson<Result<null, Error>>,
    unpause_protocol : this.txFromJson<Result<null, Error>>,
    mandate_setup_fee : this.txFromJson<Result<bigint, Error>>,
    merchant_mandates : this.txFromJson<Array<bigint>>,
    subscribe_with_id : this.txFromJson<Result<bigint, Error>>,
    cancel_with_reason : this.txFromJson<Result<null, Error>>,
    charge_batch_limit : this.txFromJson<number>,
    flag_failed_charge : this.txFromJson<Result<boolean, Error>>,
    is_in_grace_period : this.txFromJson<Result<boolean, Error>>,
    plan_mandate_count : this.txFromJson<number>,
    calculate_proration : this.txFromJson<Result<bigint, Error>>,
    first_failed_charge : this.txFromJson<bigint | null>,
    mandate_spend_limit : this.txFromJson<SpendLimit>,
    set_dispute_timeout : this.txFromJson<Result<null, Error>>,
    set_protocol_paused : this.txFromJson<Result<null, Error>>,
    subscriber_mandates : this.txFromJson<Array<bigint>>,
    accept_mandate_owner : this.txFromJson<Result<null, Error>>,
    cancel_plan_mandates : this.txFromJson<Result<number, Error>>,
    committed_per_period : this.txFromJson<Result<bigint, Error>>,
    estimated_end_detail : this.txFromJson<Result<EstimatedEnd | null, Error>>,
    mandate_grace_period : this.txFromJson<Result<bigint, Error>>,
    mandate_trial_period : this.txFromJson<Result<bigint, Error>>,
    set_extra_charge_cap : this.txFromJson<Result<null, Error>>,
    estimate_storage_cost : this.txFromJson<bigint>,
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
   * Build a topics filter row for the "DisputeOpened" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  disputeOpenedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DisputeOpened", topicValues);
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
   * Build a topics filter row for the "DisputeResolved" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  disputeResolvedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DisputeResolved", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateExpiring" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateExpiringEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateExpiring", topicValues);
  }
  /**
   * Build a topics filter row for the "MandateUpgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateUpgradedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address; merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateUpgraded", topicValues);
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
   * Build a topics filter row for the "MandateActivated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mandateActivatedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MandateActivated", topicValues);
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
   * Build a topics filter row for the "SpendLimitChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spendLimitChangedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SpendLimitChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "SpendLimitReached" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spendLimitReachedEventFilter(topicValues?: { mandate_id?: bigint; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SpendLimitReached", topicValues);
  }
  /**
   * Build a topics filter row for the "GracePeriodStarted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  gracePeriodStartedEventFilter(topicValues?: { mandate_id?: bigint; merchant?: string | Address; subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("GracePeriodStarted", topicValues);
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
   * Build a topics filter row for the "DisputeTimeoutChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  disputeTimeoutChangedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DisputeTimeoutChanged", topicValues);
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