import {Error, ContractHealth, SpendLimit, ReserveUpdate, RecoveryConfig, UpgradeRecord, PendingRecovery, BalanceSnapshot, StorageOperation, CommittedVsFreeBalance, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * Admin address configured for this vault.
   */
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Debit a subscriber and pay `to`. Restricted to the subscription
   * contract, which is the direct caller and is therefore implicitly
   * authorized by the host when it invokes this function.
   *
   * # Auth
   * Requires authorization from the registered `subscription` contract.
   *
   * # Events
   * Emits [`Debit`].
   *
   * # Errors
   * Returns [`Error::SubscriptionNotSet`] if no subscription contract is set,
   * [`Error::InvalidAmount`] if `amount <= 0`, or [`Error::InsufficientBalance`]
   * if `amount` exceeds `user`'s unreserved balance. This entry point
   * is not tied to a mandate, so it can never draw on a reserve; use
   * [`Vault::debit_mandate`] for a mandate's own charge.
   */
  debit(args: { user: string | Address; token: string | Address; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Activate the emergency pause (#204). While paused, all debit
   * operations (`debit`, `debit_split`, `debit_split_mandate`,
   * `debit_multi_mandate`) are blocked, but subscriber withdrawals
   * (`withdraw`, `withdraw_to`, `withdraw_all`, `sweep_dust`) continue to work, and
   * admin controls are unaffected.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits [`PausedEvent`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::AlreadyPaused`] if the vault is already paused.
   *
   * # Role
   * **admin** (#424).
   */
  pause(args: { admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Read-only deployment identity and wiring information.
   */
  health(options?: MethodOptions): Promise<AssembledTransaction<ContractHealth>>;
  /**
   * Whether the vault is in emergency pause (#204). While paused,
   * debits are blocked but subscriber withdrawals stay allowed.
   */
  paused(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Total balance of `user` in `token` held in the vault, reserved or
   * not. See `unreserved_balance` for the part outside every reserve.
   */
  balance(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Move `amount` of `token` from the subscriber's wallet into the vault.
   *
   * # Auth
   * Requires authorization from `user`.
   *
   * # Events
   * Emits [`Deposit`].
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `amount <= 0`, [`Error::TokenNotAllowed`]
   * if the allowlist is enabled and `token` is not allowed,
   * [`Error::DepositCapExceeded`] if the deposit would exceed the
   * subscriber's cap, or [`Error::RateLimitExceeded`] if the
   * (user, token) pair has used its deposit/withdraw budget for this
   * window (#314).
   */
  deposit(args: { user: string | Address; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Deactivate the emergency pause (#204), re-enabling debit
   * operations.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits [`UnpausedEvent`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::NotPaused`] if the vault is not paused.
   *
   * # Role
   * **admin** (#424).
   */
  unpause(args: { admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * This contract's name and version, as `name\@semver`, for example
   * `payflow-vault\@1.0.0`. Both parts come from Cargo at compile
   * time (#423). [`ContractHealth::version`] stays the bare semver.
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Balances of `user` for each token in `tokens`, in the same order as
   * `tokens`. Missing entries are returned as 0. Fails with
   * `TooManyTokens` when `tokens` contains more than 20 entries (#38).
   */
  balances(args: { user: string | Address; tokens: Array<string | Address> }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<bigint>, Error>>>;
  /**
   * The operator `subscriber` designated for `deposit_for`, if any.
   */
  operator(args: { subscriber: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<string | null>>;
  /**
   * The reserve `user` earmarked for `mandate_id` in `token`. 0 when
   * none is set.
   */
  reserved(args: { user: string | Address; token: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Return uncommitted funds to the subscriber. Always available: the vault
   * never locks a balance, so a subscriber can exit at any time.
   *
   * Only the unreserved part of the balance can be withdrawn. A reserve
   * is the subscriber's own earmark (#295) and `set_reserve(.., 0)`
   * releases it at any time, so reserving never traps funds: it only
   * stops them leaving by accident while a mandate is counting on them.
   *
   * Within the cooldown that follows every deposit (#430), withdrawing
   * exactly the full balance always pays it out, with no fee: the
   * subscriber's reserves are released in the same call and the minimum
   * balance does not apply. Any other amount follows the usual rules.
   * The co-signer and rate-limit protections stay in force throughout.
   *
   * # Auth
   * Requires authorization from `user`. Above the large-withdrawal
   * threshold, a `user` with a co-signer also needs the co-signer's
   * authorization for this exact call (#433).
   *
   * # Events
   * Emits [`Withdraw`], preceded by [`CooldownWithdrawal`] for a full
   * withdrawal within the cooldown.
   *
   * # Errors
   */
  withdraw(args: { user: string | Address; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Whether `debit_mandate(user, token, mandate_id, _, amount)` would
   * succeed right now on balance and spend-limit grounds: the
   * unreserved balance plus the mandate's reserve covers `amount`, and
   * the subscriber's spend limit has room for it. Reads storage only.
   *
   * The subscription contract uses this to prove on chain that a due
   * charge would fail before flagging it (#296).
   */
  can_debit(args: { user: string | Address; token: string | Address; mandate_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * The most `debit_mandate` could take for `mandate_id` right now: the
   * unreserved balance plus the mandate's own reserve, limited by what
   * is left of the subscriber's spend limit. Never negative.
   *
   * The subscription contract sizes partial charges with this (#429).
   */
  debitable(args: { user: string | Address; token: string | Address; mandate_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Sweep a sub-threshold leftover balance back to the subscriber.
   *
   * After a mandate ends or a charge settles, a balance too small to
   * fund another period can sit stranded: withdrawing it takes the
   * same call as withdrawing a fortune, and a client automating
   * cleanup does not want to exit a vault that turned out to be
   * funded after all. This takes the whole unreserved balance in one
   * call, but only while it is at most `threshold` — the largest
   * amount the caller is willing to call dust, in the token's
   * smallest unit. Above that it refuses and moves nothing, so the
   * guard is checked against the balance at execution time, not the
   * balance the caller read earlier.
   *
   * Reserved funds are never swept: a reserve stays behind exactly
   * as with [`Vault::withdraw_all`], and the threshold applies to the
   * unreserved part only. The admin's minimum balance (#432) does
   * not apply, for the same reason it does not apply to
   * `withdraw_all`: this is a deliberate exit of what is left, and
   * a minimum would strand precisely the dust this exists to cl
   */
  sweep_dust(args: { user: string | Address; token: string | Address; threshold: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Whether `user` may deposit `token` into the vault. Returns `true`
   * when no allowlist restricts deposits, or when `token` is on the
   * active allowlist. This is a convenience view so callers do not
   * need to read both `allowlist_enabled` and `token_allowed`.
   */
  can_deposit(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Debit a subscriber once and pay two recipients from that debit.
   *
   * `charge` splits every settlement into a merchant share and a protocol
   * fee. Settling that with two `debit` calls repeated the authorization
   * check, the `Subscription` read and the balance read and write for the
   * same total. `debit_split` performs them once, then makes the same two
   * token transfers and emits one [`Debit`] per non-empty leg, with the
   * running balances two sequential `debit` calls would have reported:
   * the first event carries the balance after `amount_a`, the second the
   * balance after both legs.
   *
   * `amount_a` must be positive, like `debit`. `amount_b` may be zero: a
   * settlement with no protocol fee then has a single leg and emits a
   * single [`Debit`], exactly as one `debit` call would have.
   *
   * # Auth
   * Requires authorization from the registered `subscription` contract.
   *
   * # Events
   * Emits one [`Debit`] per non-empty leg.
   *
   * # Errors
   * Returns [`Error::SubscriptionNotSet`] if no subscription contract is
   * set, [`Error::InvalidAmount`] if `amount_a <= 0` or `
   */
  debit_split(args: { user: string | Address; token: string | Address; to_a: string | Address; amount_a: bigint; to_b: string | Address; amount_b: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The deposit cap for (user, token). Zero means unlimited.
   */
  deposit_cap(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Deposit `amount` of `token` from `operator`'s wallet into
   * `subscriber`'s vault balance (#431). Only the operator the
   * subscriber designated with [`Vault::set_operator`] may call this:
   * the operator is a per-subscriber setting, not a global role.
   *
   * Applies the same allowlist, deposit-cap and per-window operation
   * checks as `deposit`, all judged against the subscriber, so funding
   * on someone's behalf cannot bypass them. Restricting the payer to
   * the designated operator also stops a stranger from spending a
   * subscriber's deposit/withdraw operation budget (#314) with dust
   * deposits.
   *
   * # Auth
   * Requires authorization from `operator`. The subscriber does not
   * sign; they consented when they designated the operator.
   *
   * # Events
   * Emits [`DelegatedDeposit`].
   *
   * # Errors
   * Returns [`Error::NotOperator`] if `operator` is not `subscriber`'s
   * designated operator, [`Error::InvalidAmount`] if `amount <= 0`,
   * [`Error::TokenNotAllowed`] if the allowlist is enabled and `token`
   * is not allowed, [`Error::DepositCapExceeded`] if the deposit would
   * excee
   */
  deposit_for(args: { operator: string | Address; subscriber: string | Address; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The minimum balance a `withdraw` or `withdraw_to` must leave
   * behind (#432). 0 means no minimum.
   */
  min_balance(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Earmark `amount` of the subscriber's `token` balance for one
   * mandate (#295), replacing any reserve it already had. `0` releases
   * the reserve.
   *
   * While reserved, those funds can be spent only by `mandate_id`'s
   * own charges (through `debit_mandate` / `debit_split_mandate`, which
   * draw the reserve down first). Other mandates' debits, plain
   * `debit`/`debit_split`, `withdraw` and `withdraw_all` see only the
   * unreserved balance. The subscriber can release a reserve at any
   * time, so a reserve never traps funds.
   *
   * The vault does not know mandates: `mandate_id` is the subscription
   * contract's id, which that contract passes on every mandate debit.
   * Reserving for an id that is not the subscriber's own mandate only
   * ever withholds the subscriber's money from themselves.
   *
   * # Auth
   * Requires authorization from `user`.
   *
   * # Events
   * Emits [`ReserveSet`].
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `amount < 0`,
   * [`Error::ReserveExceedsBalance`] if the subscriber's total reserve
   * for `token` would exceed their balance, or
   * [`Error::ReserveCapEx
   */
  set_reserve(args: { user: string | Address; token: string | Address; mandate_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The user's stored spending limit. `amount == 0` means no limit.
   */
  spend_limit(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<SpendLimit>>;
  /**
   * Return uncommitted funds to a destination chosen by the subscriber.
   *
   * Identical to [`Vault::withdraw`] except that the tokens are sent to
   * `to` instead of the caller. Only `user` authorizes: `to` is a
   * destination, not a second signer, so funds can be swept to a
   * custody, hardware or treasury address without giving that address
   * authority over the vault.
   *
   * Only the unreserved part of the balance can be withdrawn, exactly as
   * with `withdraw`. A destination may be `user` itself, in which case
   * this behaves like `withdraw` but reports [`WithdrawTo`].
   *
   * # Auth
   * Requires authorization from `user`. `to` needs no authorization.
   * Above the large-withdrawal threshold, a `user` with a co-signer also
   * needs the co-signer's authorization for this exact call (#433).
   *
   * # Events
   * Emits [`WithdrawTo`].
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `amount <= 0`,
   * [`Error::InsufficientBalance`] if `amount` exceeds the user's
   * unreserved balance, [`Error::BelowMinBalance`] if the withdrawal
   * would leave less than [`Vault::min_balance`] (#432),
   */
  withdraw_to(args: { user: string | Address; token: string | Address; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * Designate the account allowed to deposit into `subscriber`'s vault
   * balance on their behalf with `deposit_for` (#431), for example a
   * custody wallet that tops the subscriber up. Each subscriber has at
   * most one operator; a new designation replaces the old one and
   * `None` removes it.
   *
   * An operator can only add funds. It cannot withdraw, reserve or
   * change limits, so designating one never puts the balance at risk.
   *
   * # Auth
   * Requires authorization from `subscriber`.
   *
   * # Events
   * Emits [`OperatorSet`].
   *
   * # Errors
   * Returns [`Error::InvalidAddress`] if `operator` is the subscriber
   * itself or this vault contract.
   */
  set_operator(args: { subscriber: string | Address; operator: string | Address | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Replace several mandate reserves while writing the aggregate
   * reserved total only once. Entries are validated before any write.
   *
   * Duplicate mandate IDs are rejected; callers should supply the final
   * desired amount for each mandate exactly once.
   *
   * # Auth
   * Requires authorization from `user`.
   *
   * # Events
   * Emits one [`ReserveSet`] per update, in input order.
   *
   * # Errors
   * Returns [`Error::EmptyReserveBatch`] for an empty batch,
   * [`Error::ReserveBatchTooLarge`] above [`MAX_RESERVE_UPDATES`],
   * [`Error::DuplicateReserve`] for repeated mandate IDs,
   * [`Error::InvalidAmount`] for a negative amount, or
   * [`Error::ReserveExceedsBalance`] if the resulting aggregate exceeds
   * the user's balance.
   */
  set_reserves(args: { user: string | Address; token: string | Address; updates: Array<ReserveUpdate> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Address of the subscription contract currently allowed to debit funds.
   */
  subscription(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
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
   * Withdraw the entire balance in one call.
   *
   * Exiting must not be a race: with `withdraw`, a charge that settles
   * between reading the balance and withdrawing makes the withdraw fail
   * with [`Error::InsufficientBalance`]. This takes whatever is there
   * instead, so a subscriber leaving the protocol cannot be thwarted by
   * a keeper.
   *
   * "Entire" means everything not reserved for a mandate (#295): a
   * reserve stays behind until the subscriber releases it with
   * `set_reserve(.., 0)`, after which this takes the rest.
   *
   * The admin's minimum balance (#432) does not apply here: it guards
   * partial withdrawals against leaving a cycle unfunded, while this is
   * the deliberate full exit the vault always guarantees.
   *
   * # Auth
   * Requires authorization from `user`. When the amount taken is above
   * the large-withdrawal threshold, a `user` with a co-signer also needs
   * the co-signer's authorization for this exact call (#433).
   *
   * # Events
   * Emits [`Withdraw`] for a non-empty balance, and nothing at all for an
   * empty one.
   *
   * # Errors
   * Never fails on the balance itself
   */
  withdraw_all(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Debit a subscriber on behalf of one mandate (#295).
   *
   * Identical to [`Vault::debit`], except that `mandate_id`'s own
   * reserve is spendable too and is drawn down first: the mandate can
   * spend its reserve plus the unreserved balance, while every other
   * mandate's reserve stays out of reach.
   *
   * # Auth
   * Requires authorization from the registered `subscription` contract.
   *
   * # Events
   * Emits [`Debit`].
   *
   * # Errors
   * As [`Vault::debit`], with [`Error::InsufficientBalance`] meaning
   * `amount` exceeds the unreserved balance plus this mandate's reserve.
   */
  debit_mandate(args: { user: string | Address; token: string | Address; mandate_id: bigint; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * Whether `token` is on the allowlist. When a non-empty allowlist
   * (#421) is configured it is authoritative; otherwise the legacy
   * per-token flag is read (absent means not allowed).
   */
  token_allowed(args: { token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Amount the subscriber would need to deposit for `periods` charges
   * of `charge_amount` each under `mandate_id`.
   *
   * The available amount includes the mandate's own reserve and
   * unreserved funds, but excludes reserves belonging to other mandates.
   * Pass the mandate's frozen per-charge amount. This view does not
   * change state or check the mandate's lifecycle or charge caps.
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `charge_amount` is not positive,
   * or [`Error::AmountOverflow`] if the target total overflows `i128`.
   */
  top_up_target(args: { user: string | Address; token: string | Address; mandate_id: bigint; charge_amount: bigint; periods: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Whether `vault` is trusted to credit balances in this vault (#485).
   */
  trusted_vault(args: { vault: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * The current token allowlist (#421). An empty list means every token
   * is allowed.
   */
  allowed_tokens(options?: MethodOptions): Promise<AssembledTransaction<Array<string>>>;
  /**
   * The balance `user` held in `token` at `ledger`, from the newest
   * snapshot taken at or before it (#481), or `None` when no snapshot
   * reaches that far back: snapshots were disabled, the pair had not
   * changed balance yet, or the snapshot has expired or been pruned.
   *
   * This is the balance as of that snapshot, not a reconstruction of
   * every movement since: between snapshots the balance may have
   * moved and come back. [`Vault::balance_snapshot_at`] also reports
   * the ledger the answer was actually taken at.
   */
  get_balance_at(args: { user: string | Address; token: string | Address; ledger: number }, options?: MethodOptions): Promise<AssembledTransaction<bigint | null>>;
  /**
   * Total reserved by `user` in `token` across every mandate.
   */
  reserved_total(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Cancel a pending social recovery during its delay (#506). Only the
   * current vault owner may cancel, so the owner can stop a recovery
   * they did not request while their key is still available.
   *
   * # Auth
   * Requires authorization from the current vault owner.
   *
   * # Events
   * Emits [`RecoveryCancelled`].
   *
   * # Errors
   * Returns [`Error::NoPendingRecovery`] if no recovery is pending.
   */
  cancel_recovery(options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The social-recovery configuration fixed at deployment, or `None`
   * when recovery is disabled (#506).
   */
  recovery_config(options?: MethodOptions): Promise<AssembledTransaction<RecoveryConfig | null>>;
  /**
   * The largest share of a subscriber's balance that may be reserved,
   * in basis points, as fixed when this vault was deployed (#348).
   */
  reserve_cap_bps(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Cap how much a subscriber may hold for one token.
   *
   * While the protocol is unaudited, the cost of a bug grows with the
   * amount of subscriber funds the vault can hold, so the admin can cap
   * the balance a subscriber may keep per token. The cap is per
   * (user, token): one subscriber's cap never affects another.
   *
   * A cap of 0 means unlimited, which is the default and what an
   * existing deployment runs with until an admin sets a cap.
   *
   * The cap only gates new deposits. A balance that is already above a
   * newly set cap can still be withdrawn, and can still be debited by the
   * subscription contract: the cap limits how much can be added, and
   * never traps funds.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits [`DepositCapSet`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured, or
   * [`Error::InvalidAmount`] if `amount < 0`.
   *
   * # Role
   * **admin** (#424).
   */
  set_deposit_cap(args: { user: string | Address; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set the minimum balance a subscriber must keep, per token, after a
   * `withdraw` or `withdraw_to` (#432), in the token's smallest unit.
   * The point is to leave at least one billing cycle covered. 0, the
   * default, disables the check (the historical behaviour).
   *
   * The minimum only blocks partial withdrawals. `withdraw_all` stays
   * the subscriber's guaranteed full exit, so the vault still never
   * locks funds; debits by the subscription contract are not affected
   * either.
   *
   * # Auth
   * Requires authorization from `admin`, which must be the configured
   * admin.
   *
   * # Events
   * Emits [`MinBalanceSet`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::InvalidAmount`] if `min < 0`.
   *
   * # Role
   * **admin** (#424).
   */
  set_min_balance(args: { admin: string | Address; min: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set or replace a per-period ceiling on total debits for
   * `(user, token)`, across all of the user's mandates in that token.
   * Only the user themself can set it, and it can only make charges
   * fail — it never moves funds and never blocks `withdraw`.
   *
   * `amount == 0` disables the limit and clears the window tracker.
   * When a new limit is set, the window tracker is cleared too, so the
   * new ceiling is judged on usage from this point on.
   */
  set_spend_limit(args: { user: string | Address; token: string | Address; amount: bigint; window_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
   * Ledger sequence at which `user`'s current exit window for `token`
   * closes (#430), or 0 when none is open.
   */
  cooldown_ends_at(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Length of the fee-free exit window after a deposit, in ledgers
   * (#430). 0 means there is none.
   */
  cooldown_ledgers(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The recovery request waiting for its delay, if any (#506).
   */
  pending_recovery(options?: MethodOptions): Promise<AssembledTransaction<PendingRecovery | null>>;
  /**
   * Point the vault at the subscription contract allowed to debit it.
   *
   * This is one-time fixed wiring (#212): the first successful call
   * records the only contract allowed to debit this vault, and every
   * later call fails with [`Error::SubscriptionAlreadySet`]. A vault
   * admin therefore cannot repoint debits at a contract they control to
   * drain subscriber balances.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::InvalidAddress`] if `subscription` is this vault contract,
   * or [`Error::SubscriptionAlreadySet`] if a subscription contract is
   * already configured.
   *
   * # Role
   * **admin** (#424).
   */
  set_subscription(args: { subscription: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Whether the token allowlist is enforced. True while a non-empty
   * allowlist (#421) is configured, or while the legacy per-token
   * allowlist switch is on. Off by default.
   */
  allowlist_enabled(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Complete a pending social recovery after its delay has elapsed
   * (#506). Transfers the vault owner role to the `new_owner` recorded
   * by [`Vault::initiate_recovery`] and clears any pending admin
   * handover, so an old proposal cannot resurface after the recovery.
   *
   * Permissionless once the delay has passed: the M-of-N signatures
   * were already checked when the recovery started, so anyone can
   * trigger completion.
   *
   * # Events
   * Emits [`RecoveryCompleted`].
   *
   * # Errors
   * Returns [`Error::NoPendingRecovery`] if no recovery is pending, or
   * [`Error::RecoveryDelayNotElapsed`] if the delay has not passed yet.
   */
  complete_recovery(options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Credit `user`'s balance in this vault for tokens sent by a trusted
   * peer vault (#485). Called by the source vault inside
   * [`Vault::transfer_between_vaults`]; requires the caller to be a
   * registered peer vault with the same admin/owner as this vault.
   *
   * The tokens are pulled from `from_vault` inside this call with
   * [`Vault::transfer_in`], which requires the source vault to have
   * pre-authorized its own nested token transfer (#212). The balance is
   * written only after the vault's token balance grows by exactly
   * `amount`, so a trusted contract cannot mint an unbacked balance that
   * could be withdrawn from other subscribers' deposits.
   *
   * # Auth
   * Requires authorization from `from_vault`, which must be a trusted
   * vault contract sharing this vault's admin. The source vault must
   * also pre-authorize the nested token transfer when it calls this
   * entry point.
   *
   * # Events
   * Emits no events; the source vault emits [`VaultTransfer`].
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `amount <= 0`,
   * [`Error::VaultOwnerMismatch`] if `from_vault` has a
   */
  credit_from_vault(args: { from_vault: string | Address; user: string | Address; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Start a social recovery of the vault owner role (#506).
   *
   * `signers` must contain at least the threshold of distinct recovery
   * addresses configured at deployment, and every one of them must
   * authorize this call. The request records `new_owner` and the Unix
   * timestamp after which [`Vault::complete_recovery`] may transfer
   * ownership. A new request replaces any pending one and restarts the
   * delay. The current owner can cancel during the delay with
   * [`Vault::cancel_recovery`].
   *
   * # Auth
   * Requires authorization from every address in `signers`.
   *
   * # Events
   * Emits [`RecoveryInitiated`].
   *
   * # Errors
   * Returns [`Error::RecoveryNotConfigured`] if no recovery addresses
   * were configured at deployment, [`Error::InvalidAddress`] if
   * `new_owner` is the current owner, this vault, or the zero address,
   * [`Error::InsufficientRecoverySignatures`] if `signers` has fewer
   * entries than the threshold, [`Error::DuplicateRecoverySigner`] if a
   * signer appears twice, or [`Error::NotRecoveryAddress`] if any
   * signer is not a configured recovery address.
   */
  initiate_recovery(args: { signers: Array<string | Address>; new_owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Add or remove one token from the allowlist. Removing a token blocks
   * new deposits of it; balances already held can still be withdrawn, so
   * allowlisting can never trap funds.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured.
   *
   * # Role
   * **admin** (#424).
   */
  set_token_allowed(args: { token: string | Address; allowed: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Register or unregister a peer vault contract that may call
   * `credit_from_vault` on this vault (#485). The destination vault
   * only accepts credits from peer vaults its own admin has trusted,
   * and registration enforces the same-owner rule: the peer's admin
   * must match this vault's admin.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::ZeroAddress`] if `vault` is the zero address,
   * [`Error::InvalidAddress`] if `vault` is this vault contract, or
   * [`Error::VaultOwnerMismatch`] if `vault` has a different admin.
   */
  set_trusted_vault(args: { vault: string | Address; trusted: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Minimum ledgers between balance snapshots of one (user, token)
   * pair (#481). 0 means snapshots are disabled.
   */
  snapshot_interval(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Release all per-mandate reserves held for `subscriber` in `token`
   * (#341), making their full vault balance withdrawable when a merchant
   * becomes unresponsive.
   *
   * Moves no tokens out of the vault — the admin still has no path to
   * user funds — and emits [`EmergencyWithdraw`] with the total released
   * reserve amount.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits [`EmergencyWithdraw`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured.
   *
   * # Role
   * **admin** (#424).
   */
  emergency_withdraw(args: { subscriber: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Replace the complete list of approved SEP-41 token addresses
   * (#421). Deposits and `deposit_for` reject any token not in the
   * list with [`Error::TokenNotAllowed`]. Withdrawals are never gated,
   * so removing a token cannot trap existing balances.
   *
   * An empty list removes the restriction: every token is allowed,
   * which is also the default before this entry point is called.
   *
   * # Auth
   * Requires authorization from `admin`, which must be the configured
   * admin.
   *
   * # Events
   * Emits [`TokenAllowlistUpdated`] with the new list.
   *
   * # Errors
   * Returns [`Error::ZeroAddress`] if `admin` or any token is the zero
   * address, [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::InvalidAddress`] if a token is this vault contract.
   *
   * # Role
   * **admin** (#424).
   */
  set_allowed_tokens(args: { admin: string | Address; tokens: Array<string | Address> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The part of `user`'s `token` balance not reserved for any mandate:
   * what `withdraw` and non-mandate debits can reach.
   */
  unreserved_balance(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * The newest balance snapshot of (user, token) taken at or before
   * `ledger` (#481), with the ledger it was taken at, or `None` when
   * there is none. See [`Vault::get_balance_at`].
   */
  balance_snapshot_at(args: { user: string | Address; token: string | Address; ledger: number }, options?: MethodOptions): Promise<AssembledTransaction<BalanceSnapshot | null>>;
  /**
   * Debit a subscriber once and pay multiple recipients from that debit.
   *
   * This generalizes [`Vault::debit_split_mandate`] to an arbitrary
   * number of recipients, so a single charge can settle the merchant
   * share, the protocol fee, a keeper tip and a referral share in one
   * cross-contract call. The subscription contract uses this to avoid
   * repeating the authorization check and balance read/write for each
   * leg.
   *
   * `legs` is a vector of `(to, amount)` pairs. The first amount must
   * be positive; subsequent amounts may be zero (they are skipped). The
   * sum of all amounts is checked against the subscriber's spendable
   * balance and spend limit exactly once.
   *
   * # Auth
   * Requires authorization from the registered `subscription` contract.
   *
   * # Events
   * Emits one [`Debit`] per non-zero leg, with balances reflecting the
   * running total after each leg (matching what sequential `debit`
   * calls would produce).
   *
   * # Errors
   * Returns [`Error::SubscriptionNotSet`] if no subscription contract is
   * set, [`Error::InvalidAmount`] if `legs` is empty, the first amount
   *
   */
  debit_multi_mandate(args: { user: string | Address; token: string | Address; mandate_id: bigint; legs: Array<[string | Address, bigint]> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * [`Vault::debit_split`] on behalf of one mandate (#295): the
   * mandate's own reserve is spendable too and is drawn down first.
   *
   * # Auth
   * Requires authorization from the registered `subscription` contract.
   *
   * # Events
   * Emits one [`Debit`] per non-empty leg.
   *
   * # Errors
   * As [`Vault::debit_split`], with [`Error::InsufficientBalance`]
   * meaning the total exceeds the unreserved balance plus this
   * mandate's reserve.
   */
  debit_split_mandate(args: { user: string | Address; token: string | Address; mandate_id: bigint; to_a: string | Address; amount_a: bigint; to_b: string | Address; amount_b: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The co-signer `subscriber` designated for large withdrawals, if any
   * (#433).
   */
  withdrawal_cosigner(args: { subscriber: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<string | null>>;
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
   * The balance below which a charge raises a [`LowBalance`] alert for
   * `(user, token)` (#472). 0 means no alert is set.
   */
  low_balance_threshold(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Turn the token allowlist on or off. Off by default, so a deployment
   * (testnet included) keeps accepting every SEP-41 token until the admin
   * opts in. Toggling it moves no funds: it only gates future deposits.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured.
   *
   * # Role
   * **admin** (#424).
   */
  set_allowlist_enabled(args: { enabled: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set how often balance snapshots are taken (#481): the minimum
   * ledgers between two snapshots of one (user, token) balance.
   * [`DEFAULT_SNAPSHOT_INTERVAL_LEDGERS`] (about a day) until the
   * admin sets one; `0` disables snapshots. Snapshots already taken
   * stay readable until they expire.
   *
   * A snapshot is taken when a balance is written — a deposit,
   * withdrawal or debit — and at least this many ledgers have passed
   * since that pair's last snapshot, so the first balance change
   * after snapshots are enabled is recorded at once and an idle
   * balance is not re-snapshotted. Read them back with
   * [`Vault::get_balance_at`].
   *
   * # Auth
   * Requires authorization from `admin`, which must be the configured
   * admin.
   *
   * # Events
   * Emits [`SnapshotIntervalSet`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::InvalidSnapshotInterval`] if `interval_ledgers` exceeds
   * [`MAX_SNAPSHOT_INTERVAL_LEDGERS`].
   *
   * # Role
   * **admin** (#424).
   */
  set_snapshot_interval(args: { admin: string | Address; interval_ledgers: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Designate `cosigner` as the second signer `subscriber`'s large
   * withdrawals need (#433).
   *
   * Once a co-signer is set, any `withdraw`, `withdraw_to`,
   * `withdraw_all` or `sweep_dust` that moves more than
   * [`large_withdrawal_threshold`](Self::large_withdrawal_threshold)
   * needs both the subscriber's and the co-signer's authorization of
   * that exact call. Withdrawals at or below the threshold, and
   * subscription charges, still need only their usual signer.
   *
   * Replacing an existing co-signer needs the current co-signer's
   * authorization too. Otherwise a stolen subscriber key could swap
   * the co-signer for one the attacker controls and then withdraw
   * everything, which is what the co-signer exists to prevent.
   *
   * # Auth
   * Requires authorization from `subscriber`, and from the current
   * co-signer when one is already set.
   *
   * # Events
   * Emits [`WithdrawalCosignerSet`].
   *
   * # Errors
   * Returns [`Error::InvalidAddress`] if `cosigner` is `subscriber`
   * itself or this vault, or [`Error::ZeroAddress`] if it is the zero
   * address (#236): none of them can provide a
   */
  set_withdrawal_cosigner(args: { subscriber: string | Address; cosigner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Move `user`'s funds from this vault contract to another vault
   * contract owned by the same admin, in one atomic call (#485).
   *
   * The owner authorizes once: this entry point debits the balance and
   * calls `credit_from_vault` on the destination, which pulls the tokens
   * from this vault and credits `user` only after verifying the exact
   * amount arrived (#212). If any step fails the whole invocation
   * reverts, so funds never leave without being credited. The
   * destination must trust this vault through
   * [`Vault::set_trusted_vault`].
   *
   * # Auth
   * Requires authorization from `user`. Above the large-withdrawal
   * threshold, a `user` with a co-signer also needs the co-signer's
   * authorization for this exact call (#433).
   *
   * # Events
   * Emits [`VaultTransfer`].
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `amount <= 0`,
   * [`Error::InsufficientBalance`] if `amount` exceeds the user's
   * unreserved balance, [`Error::BelowMinBalance`] if the transfer
   * would leave less than [`Vault::min_balance`],
   * [`Error::VaultOwnerMismatch`] if `to_vault` has a different ad
   */
  transfer_between_vaults(args: { user: string | Address; token: string | Address; to_vault: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * A subscriber's total committed balance (locked for active mandates)
   * versus the part that is freely withdrawable.
   *
   * `committed` is `reserved_total(user, token)`: the sum of every
   * per-mandate reserve still held. A mandate that was cancelled and had
   * its reserve released with `set_reserve(..., 0)` contributes `0`, so
   * inactive/cancelled mandates are excluded. `free` is
   * `balance.saturating_sub(committed)`, so it can never underflow even
   * if `committed` ever exceeds `balance` (defensive; `set_reserve`
   * keeps `reserved_total <= balance`).
   *
   * This is a read-only view: it changes no state and emits no events.
   */
  committed_vs_free_balance(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<CommittedVsFreeBalance>>;
  /**
   * Set the balance of `token` below which a charge raises a
   * [`LowBalance`] alert for `user` (#472).
   *
   * The alert is informational: it never blocks a charge or a
   * withdrawal and moves no funds. The vault cannot pull a top-up
   * itself, so a keeper or frontend watching for the event prompts the
   * subscriber to deposit. The balance compared is the full balance,
   * reserves included, as reported by `balance`.
   *
   * Calling it again replaces the threshold; 0 disables the alert.
   *
   * # Auth
   * Requires authorization from `user`.
   *
   * # Events
   * Emits [`LowBalanceThresholdSet`]. Setting a threshold above the
   * current balance raises no alert until the next charge.
   *
   * # Errors
   * Returns [`Error::InvalidAmount`] if `threshold < 0`.
   */
  set_low_balance_threshold(args: { user: string | Address; token: string | Address; threshold: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The amount above which a withdrawal needs the subscriber's
   * co-signer (#433). 0 means no threshold.
   */
  large_withdrawal_threshold(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Remove `subscriber`'s withdrawal co-signer (#433), after which
   * every withdrawal needs only the subscriber's signature again.
   *
   * # Auth
   * Requires authorization from both `subscriber` and the current
   * co-signer, so neither can drop the protection alone.
   *
   * # Events
   * Emits [`WithdrawalCosignerSet`] with `cosigner: None`.
   *
   * # Errors
   * Returns [`Error::CosignerNotSet`] if `subscriber` has no co-signer.
   */
  remove_withdrawal_cosigner(args: { subscriber: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set the amount above which a withdrawal needs the subscriber's
   * co-signer (#433). The amount is in each token's smallest unit and
   * applies to every token; 0 (the default) turns the requirement off.
   *
   * A withdrawal of exactly `threshold` needs only the subscriber. The
   * threshold only affects subscribers who designated a co-signer with
   * [`set_withdrawal_cosigner`](Self::set_withdrawal_cosigner): the
   * co-signer is opt-in, so raising or lowering the threshold never
   * traps the funds of a subscriber who has none.
   *
   * # Auth
   * Requires authorization from `admin`, which must be the configured
   * admin.
   *
   * # Events
   * Emits [`LargeWithdrawalThresholdSet`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured,
   * [`Error::NotAdmin`] if `admin` is not the configured admin, or
   * [`Error::InvalidAmount`] if `threshold < 0`.
   *
   * # Role
   * **admin** (#424).
   */
  set_large_withdrawal_threshold(args: { admin: string | Address; threshold: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec([
        "AAAABAAAACZFcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHZhdWx0IGNvbnRyYWN0LgAAAAAAAAAAAAVFcnJvcgAAAAAAAC4AAAAqVGhlIGNvbnRyYWN0IGhhcyBhbHJlYWR5IGJlZW4gaW5pdGlhbGl6ZWQuAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAADJAAAANFRoZSBjb250cmFjdCBoYXMgbm90IGJlZW4gaW5pdGlhbGl6ZWQgd2l0aCBhbiBhZG1pbi4AAAAOTm90SW5pdGlhbGl6ZWQAAAAAAMoAAABCQW4gYW1vdW50IHdh" +
        "cyB6ZXJvIG9yIG5lZ2F0aXZlLCBvciBhbiBpbnZhbGlkIHBhcmFtZXRlciB3YXMgZ2l2ZW4uAAAAAAANSW52YWxpZEFtb3VudAAAAAAAAMsAAABMVGhlIHVzZXIncyBzcGVuZGFibGUgdmF1bHQgYmFsYW5jZSBpcyBpbnN1ZmZpY2llbnQgZm9yIHRoZSByZXF1ZXN0ZWQgYW1vdW50LgAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAAMwAAAA1Tm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFkZHJlc3MgaGFzIGJlZW4gY29uZmln" +
        "dXJlZC4AAAAAAAASU3Vic2NyaXB0aW9uTm90U2V0AAAAAADNAAAAdlRoZSBhbGxvd2xpc3QgaXMgZW5hYmxlZCBhbmQgdGhpcyB0b2tlbiBpcyBub3Qgb24gaXQuIERlcG9zaXRzIG9mCnVubGlzdGVkIHRva2VucyBhcmUgcmVqZWN0ZWQ7IHdpdGhkcmF3YWxzIG5ldmVyIGFyZS4AAAAAAA9Ub2tlbk5vdEFsbG93ZWQAAAAAzgAAAMhUaGUgZGVwb3NpdCB3b3VsZCB0YWtlIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3Ig" +
        "dGhpcyB0b2tlbiBhYm92ZQp0aGUgY2FwIHRoZSBhZG1pbiBzZXQuIEEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCBzbyB0aGlzIGVycm9yIG9ubHkKZmlyZXMgd2hpbGUgYSBjYXAgaXMgaW4gZm9yY2UuIFdpdGhkcmF3YWxzIGFyZSBuZXZlciBibG9ja2VkLgAAABJEZXBvc2l0Q2FwRXhjZWVkZWQAAAAAAM8AAACTVGhlIHN1YnNjcmliZXIgaGFzIG5vdCBvcHRlZCBpbiB0byBhbGxvd2FuY2UgdG9wLXVwIGZvciB0aGlz" +
        "IG1hbmRhdGUuCkFsbG93YW5jZSBmYWxsYmFjayBpcyBkaXNhYmxlZCBieSBkZWZhdWx0IGFuZCBtdXN0IGJlIGVuYWJsZWQgcGVyIHN1YnNjcmliZXIuAAAAABNBbGxvd2FuY2VOb3RFbmFibGVkAAAAANAAAACfVGhlIHNob3J0ZmFsbCBjb3VsZCBub3QgYmUgY292ZXJlZCBieSB0aGUgU0VQLTQxIGFsbG93YW5jZSBncmFudGVkIHRvIHRoZSB2YXVsdCwKZWl0aGVyIGJlY2F1c2UgdGhlIGFsbG93YW5jZSBpcyB0b28gc21h" +
        "bGwgb3IgdGhlIHN1YnNjcmliZXIgbmV2ZXIgZ3JhbnRlZCBvbmUuAAAAABVBbGxvd2FuY2VJbnN1ZmZpY2llbnQAAAAAAADRAAAAWVRoZSBTRVAtNDEgYWxsb3dhbmNlIGdyYW50ZWQgdG8gdGhlIHZhdWx0IGhhcyBleHBpcmVkIChpdHMgZXhwaXJhdGlvbiBsZWRnZXIgaGFzIHBhc3NlZCkuAAAAAAAAEEFsbG93YW5jZUV4cGlyZWQAAADSAAAAzUFuIGFtb3VudCBjYWxjdWxhdGlvbiB3b3VsZCBvdmVyZmxvdyBgaTEyOGAu" +
        "IGBkZWJpdF9zcGxpdGAgcmVqZWN0cyBhCndyYXBwZWQgdG90YWwgcmF0aGVyIHRoYW4gdW5kZXItY2hhcmdpbmc7IGB0b3BfdXBfdGFyZ2V0YCByZWplY3RzIGEKd3JhcHBlZCBmdW5kaW5nIHRhcmdldCByYXRoZXIgdGhhbiByZXBvcnRpbmcgYW4gaW5jb3JyZWN0IHNob3J0ZmFsbC4AAAAAAAAOQW1vdW50T3ZlcmZsb3cAAAAAANMAAACBVGhlIGRlYml0IHdvdWxkIHRha2UgdGhlIHVzZXIgb3ZlciB0aGVpciBwZXItd2lu" +
        "ZG93IHNwZW5kIGxpbWl0LgpOZXcgdmFyaWFudHMgZ28gYXQgdGhlIGVuZCBzbyBleGlzdGluZyBjb2RlcyBrZWVwIHRoZWlyIG51bWJlcnMuAAAAAAAAElNwZW5kTGltaXRFeGNlZWRlZAAAAAAA1AAAAEFgc2V0X3NwZW5kX2xpbWl0YCB3YXMgZ2l2ZW4gYSBwb3NpdGl2ZSBhbW91bnQgd2l0aCBhIHplcm8gd2luZG93LgAAAAAAAA1JbnZhbGlkV2luZG93AAAAAAAA1QAAAHJgc2V0X3Jlc2VydmVgIHdvdWxkIGVhcm1hcmsg" +
        "bW9yZSB0aGFuIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IKdGhpcyB0b2tlbiBhY3Jvc3MgYWxsIG9mIHRoZWlyIG1hbmRhdGVzICgjMjk1KS4AAAAAABVSZXNlcnZlRXhjZWVkc0JhbGFuY2UAAAAAAADWAAAA11RoZSAodXNlciwgdG9rZW4pIHBhaXIgaGFzIHJlYWNoZWQgdGhlIHBlci13aW5kb3cgbGltaXQgb24KZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb25zICgjMzE0KS4gVGhlIGxpbWl0IGJvdW5kcyByYXBp" +
        "ZCBjeWNsaW5nIHRoYXQKcmVwZWF0ZWRseSByZXdyaXRlcyBiYWxhbmNlcyBhbmQgZW1pdHMgZXZlbnRzOyBpdCByZXNldHMgd2hlbiB0aGUKd2luZG93IHJvbGxzIG92ZXIuAAAAABFSYXRlTGltaXRFeGNlZWRlZAAAAAAAANcAAADHQSB0b2tlbiB0cmFuc2ZlciBkaWQgbm90IG1vdmUgZXhhY3RseSB0aGUgcmVxdWVzdGVkIGFtb3VudCwgc28gdGhlCnRva2VuIGlzIG5vdCBzYWZlIGZvciB0aGUgdmF1bHQncyBleGFjdC1h" +
        "bW91bnQgYWNjb3VudGluZyAoZm9yIGV4YW1wbGUKYSBmZWUtb24tdHJhbnNmZXIgdG9rZW4pLiBUaGUgd2hvbGUgb3BlcmF0aW9uIGlzIHJvbGxlZCBiYWNrLgAAAAAYVW5leHBlY3RlZFRyYW5zZmVyQW1vdW50AAAA2AAAATNBIHRyYW5zZmVyIGRlc3RpbmF0aW9uIGlzIHRoZSB6ZXJvL3Vuc2V0IGFkZHJlc3M6IHRoZSBhbGwtemVybyBjb250cmFjdApvciBhY2NvdW50IHN0cmtleS4gU2VuZGluZyBmdW5kcyB0aGVyZSB3" +
        "b3VsZCBidXJuIHRoZW0gKCMyMzYpLgoKRXZlcnkgZW50cnkgcG9pbnQgdGhhdCB0YWtlcyBhbiBgQWRkcmVzc2AgYW5kIHJldHVybnMgYSBgUmVzdWx0YApyZWZ1c2VzIHRoZSB6ZXJvIGFkZHJlc3NlcyB3aXRoIHRoaXMgKCM0NDIpLCBleGNlcHQKYHNldF90b2tlbl9hbGxvd2VkYCwgd2hpY2gga2VlcHMgaXRzIGBJbnZhbGlkQWRkcmVzc2AuAAAAAAtaZXJvQWRkcmVzcwAAAADZAAAA1FRoZSByZXNlcnZlIHdvdWxkIHRh" +
        "a2UgdGhlIHN1YnNjcmliZXIncyB0b3RhbCByZXNlcnZlIGFib3ZlIHRoZSBjYXAgdGhlCnZhdWx0IHdhcyBkZXBsb3llZCB3aXRoICgjMzQ4KS4gQSBtaW5pbXVtIGZyZWUgYmFsYW5jZSB0aGVyZWZvcmUgc3RheXMKd2l0aGRyYXdhYmxlIG5vIG1hdHRlciBob3cgbWFueSBtYW5kYXRlcyB0aGUgc3Vic2NyaWJlciByZXNlcnZlcyBmb3IuAAAAElJlc2VydmVDYXBFeGNlZWRlZAAAAAAA2gAAAH5gX19jb25zdHJ1Y3RvcmAg" +
        "d2FzIGdpdmVuIGEgcmVzZXJ2ZSBjYXAgYWJvdmUgMTAsMDAwIGJhc2lzIHBvaW50cwooMTAwJSBvZiB0aGUgYmFsYW5jZSksIHdoaWNoIGlzIG5vdCBhIG1lYW5pbmdmdWwgY2FwICgjMzQ4KS4AAAAAABFJbnZhbGlkUmVzZXJ2ZUNhcAAAAAAAANsAAABsYGFjY2VwdF9hZG1pbmAgd2FzIGNhbGxlZCB3aXRoIG5vIHBlbmRpbmcgYWRtaW4gaGFuZG92ZXIsIG9yIGFmdGVyIHRoZQpwcm9wb3NhbCB3YXMgYWxyZWFkeSBhY2Nl" +
        "cHRlZCAoIzIzOCkuAAAAFFBlbmRpbmdBZG1pbk5vdEZvdW5kAAAA3AAAAGlUaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIGFkbWluIHJvbGUgaXMgbm90IHRoZSBvbmUgdGhlIGN1cnJlbnQgYWRtaW4KcHJvcG9zZWQgaW4gYHByb3Bvc2VfYWRtaW5gICgjMjM4KS4AAAAAAAAPTm90UGVuZGluZ0FkbWluAAAAAN0AAABWQSBjb25maWd1cmVkIGFkZHJlc3MgaXMgdGhlIGNvbnRyYWN0IGl0c2VsZiBvciBvdGhlcndpc2UgaW52" +
        "YWxpZCBmb3IKdGhpcyByb2xlICgjMjgyKS4AAAAAAA5JbnZhbGlkQWRkcmVzcwAAAAAA3gAAAEBgYmFsYW5jZXNgIHdhcyBnaXZlbiBtb3JlIHRoYW4gMjAgdG9rZW5zIGluIGEgc2luZ2xlIGNhbGwgKCMzOCkuAAAADVRvb01hbnlUb2tlbnMAAAAAAADfAAAAKkEgYnVsayByZXNlcnZlIHVwZGF0ZSBjb250YWlucyBubyBlbnRyaWVzLgAAAAAAEUVtcHR5UmVzZXJ2ZUJhdGNoAAAAAAAA4AAAADRBIGJ1bGsgcmVzZXJ2ZSB1" +
        "cGRhdGUgZXhjZWVkcyBgTUFYX1JFU0VSVkVfVVBEQVRFU2AuAAAAFFJlc2VydmVCYXRjaFRvb0xhcmdlAAAA4QAAAD9BIGJ1bGsgcmVzZXJ2ZSB1cGRhdGUgY29udGFpbnMgdGhlIHNhbWUgbWFuZGF0ZSBtb3JlIHRoYW4gb25jZS4AAAAAEER1cGxpY2F0ZVJlc2VydmUAAADiAAAAxEEgYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gIHdvdWxkIGxlYXZlIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IKdGhlIHRva2Vu" +
        "IGJlbG93IHRoZSBhZG1pbi1jb25maWd1cmVkIG1pbmltdW0gKCM0MzIpLiBgd2l0aGRyYXdfYWxsYCwKdGhlIGRlbGliZXJhdGUgZnVsbCBleGl0LCBpcyBub3Qgc3ViamVjdCB0byB0aGUgbWluaW11bS4AAAAPQmVsb3dNaW5CYWxhbmNlAAAAAOMAAABfYGRlcG9zaXRfZm9yYCB3YXMgY2FsbGVkIGJ5IGFuIGFjY291bnQgdGhhdCBpcyBub3QgdGhlIHN1YnNjcmliZXIncwpkZXNpZ25hdGVkIG9wZXJhdG9yICgjNDMxKS4A" +
        "AAAAC05vdE9wZXJhdG9yAAAAAOQAAABOVGhlIGBhZG1pbmAgcGFzc2VkIHRvIGFuIGFkbWluIGVudHJ5IHBvaW50IGlzIG5vdCB0aGUgY29uZmlndXJlZAphZG1pbiAoIzQzMikuAAAAAAAITm90QWRtaW4AAADlAAAAVWByZW1vdmVfd2l0aGRyYXdhbF9jb3NpZ25lcmAgd2FzIGNhbGxlZCBmb3IgYSBzdWJzY3JpYmVyIHdobyBoYXMgbm8KY28tc2lnbmVyICgjNDMzKS4AAAAAAAAOQ29zaWduZXJOb3RTZXQAAAAAAOYAAABJ" +
        "YF9fY29uc3RydWN0b3JgIHdhcyBnaXZlbiBhIGNvb2xkb3duIGFib3ZlIGBNQVhfQ09PTERPV05fTEVER0VSU2AKKCM0MzApLgAAAAAAAA9JbnZhbGlkQ29vbGRvd24AAAAA5wAAAGJBIGNyb3NzLXZhdWx0IHRyYW5zZmVyIHdhcyBhdHRlbXB0ZWQgYmV0d2VlbiB2YXVsdHMgdGhhdCBkbyBub3Qgc2hhcmUKdGhlIHNhbWUgYWRtaW4vb3duZXIgKCM0ODUpLgAAAAAAElZhdWx0T3duZXJNaXNtYXRjaAAAAAAA6AAAAIFUaGUg" +
        "c291cmNlIHZhdWx0IG9mIGEgYGNyZWRpdF9mcm9tX3ZhdWx0YCBjYWxsIGlzIG5vdCByZWdpc3RlcmVkIGFzIGEKdHJ1c3RlZCBwZWVyIHZhdWx0IGJ5IHRoZSBkZXN0aW5hdGlvbiB2YXVsdCdzIGFkbWluICgjNDg1KS4AAAAAAAAPVmF1bHROb3RUcnVzdGVkAAAAAOkAAABbYHNldF9zbmFwc2hvdF9pbnRlcnZhbGAgd2FzIGdpdmVuIGFuIGludGVydmFsIGFib3ZlCmBNQVhfU05BUFNIT1RfSU5URVJWQUxfTEVER0VSU2Ag" +
        "KCM0ODEpLgAAAAAXSW52YWxpZFNuYXBzaG90SW50ZXJ2YWwAAAAA6gAAAGpBIGRlYml0IHdhcyBhdHRlbXB0ZWQgd2hpbGUgdGhlIHZhdWx0IGlzIGluIGVtZXJnZW5jeSBwYXVzZSAoIzIwNCkuCldpdGhkcmF3YWxzIHN0YXkgYWxsb3dlZCB3aGlsZSBwYXVzZWQuAAAAAAAGUGF1c2VkAAAAAADrAAAAPGBwYXVzZWAgd2FzIGNhbGxlZCB3aGlsZSB0aGUgdmF1bHQgaXMgYWxyZWFkeSBwYXVzZWQgKCMyMDQpLgAAAA1BbHJl" +
        "YWR5UGF1c2VkAAAAAAAA7AAAADpgdW5wYXVzZWAgd2FzIGNhbGxlZCB3aGlsZSB0aGUgdmF1bHQgaXMgbm90IHBhdXNlZCAoIzIwNCkuAAAAAAAJTm90UGF1c2VkAAAAAAAA7QAAAPVgX19jb25zdHJ1Y3RvcmAgd2FzIGdpdmVuIGEgc29jaWFsLXJlY292ZXJ5IGNvbmZpZ3VyYXRpb24gdGhhdCBjYW5ub3QKaG9sZDogYSB0aHJlc2hvbGQgb2YgMCBvciBhYm92ZSB0aGUgbnVtYmVyIG9mIHJlY292ZXJ5IGFkZHJlc3Nlcywg" +
        "YQp6ZXJvIGRlbGF5LCBhIGR1cGxpY2F0ZSBhZGRyZXNzLCBvciBhIHRocmVzaG9sZCBvciBkZWxheSBzZXQgd2hpbGUgbm8KcmVjb3ZlcnkgYWRkcmVzc2VzIHdlcmUgZ2l2ZW4gKCM1MDYpLgAAAAAAABVJbnZhbGlkUmVjb3ZlcnlDb25maWcAAAAAAADuAAAAgUEgcmVjb3ZlcnkgZW50cnkgcG9pbnQgd2FzIGNhbGxlZCBvbiBhIHZhdWx0IGRlcGxveWVkIHdpdGhvdXQgYW55CnJlY292ZXJ5IGFkZHJlc3Nlcywgd2hpY2gg" +
        "ZGlzYWJsZXMgdGhlIGZlYXR1cmUgZW50aXJlbHkgKCM1MDYpLgAAAAAAABVSZWNvdmVyeU5vdENvbmZpZ3VyZWQAAAAAAADvAAAAZEEgc2lnbmVyIG9mZmVyZWQgdG8gYGluaXRpYXRlX3JlY292ZXJ5YCBpcyBub3Qgb25lIG9mIHRoZSBhZGRyZXNzZXMKY29uZmlndXJlZCBhdCBkZXBsb3ltZW50ICgjNTA2KS4AAAASTm90UmVjb3ZlcnlBZGRyZXNzAAAAAADwAAAAWGBpbml0aWF0ZV9yZWNvdmVyeWAgd2FzIGdpdmVuIGZl" +
        "d2VyIHNpZ25lcnMgdGhhbiB0aGUgY29uZmlndXJlZApNLW9mLU4gdGhyZXNob2xkICgjNTA2KS4AAAAeSW5zdWZmaWNpZW50UmVjb3ZlcnlTaWduYXR1cmVzAAAAAADxAAAAhlRoZSBzYW1lIHJlY292ZXJ5IGFkZHJlc3MgYXBwZWFycyBtb3JlIHRoYW4gb25jZSBpbiBvbmUKYGluaXRpYXRlX3JlY292ZXJ5YCBjYWxsLCB3aGljaCB3b3VsZCBsZXQgTi0xIGtleXMgbWVldCBhbiBOCnRocmVzaG9sZCAoIzUwNikuAAAAAAAX" +
        "RHVwbGljYXRlUmVjb3ZlcnlTaWduZXIAAAAA8gAAAFRgY29tcGxldGVfcmVjb3ZlcnlgIG9yIGBjYW5jZWxfcmVjb3ZlcnlgIHdhcyBjYWxsZWQgd2l0aCBubyByZWNvdmVyeQpwZW5kaW5nICgjNTA2KS4AAAARTm9QZW5kaW5nUmVjb3ZlcnkAAAAAAADzAAAAgmBjb21wbGV0ZV9yZWNvdmVyeWAgd2FzIGNhbGxlZCBiZWZvcmUgdGhlIGNvbmZpZ3VyZWQgZGVsYXkgZWxhcHNlZCwKdGhlIHdpbmRvdyBpbiB3aGljaCB0aGUg" +
        "Y3VycmVudCBvd25lciBtYXkgc3RpbGwgY2FuY2VsICgjNTA2KS4AAAAAABdSZWNvdmVyeURlbGF5Tm90RWxhcHNlZAAAAAD0AAAAs2BzZXRfc3Vic2NyaXB0aW9uYCB3YXMgY2FsbGVkIGFmdGVyIHRoZSBzdWJzY3JpcHRpb24gY29udHJhY3Qgd2FzCmFscmVhZHkgY29uZmlndXJlZC4gVGhlIHBvaW50ZXIgaXMgZml4ZWQgb25jZSBzZXQgc28gdGhlIGFkbWluIGNhbm5vdApyZWRpcmVjdCBkZWJpdHMgdG8gYW5vdGhlciBj" +
        "b250cmFjdCAoIzIxMikuAAAAABZTdWJzY3JpcHRpb25BbHJlYWR5U2V0AAAAAAD1AAABAmBzd2VlcF9kdXN0YCB3YXMgY2FsbGVkIHdoaWxlIHRoZSBzdWJzY3JpYmVyJ3MgdW5yZXNlcnZlZCBiYWxhbmNlCmZvciB0aGUgdG9rZW4gaXMgYWJvdmUgdGhlIHRocmVzaG9sZCB0aGV5IGNhbGxlZCBkdXN0ICgjMjA2KS4gVGhlCnN3ZWVwIHJlZnVzZXMgcmF0aGVyIHRoYW4gdGFraW5nIGEgbWVhbmluZ2Z1bCBiYWxhbmNlLCBz" +
        "byBhIGNhbGxlcgpzd2VlcGluZyBsZWZ0b3ZlcnMgY2Fubm90IGFjY2lkZW50YWxseSBleGl0IGEgZnVuZGVkIHZhdWx0LgAAAAAAGUJhbGFuY2VBYm92ZUR1c3RUaHJlc2hvbGQAAAAAAAD2",
        "AAAAAQAAAMpBIHN1YnNjcmliZXIncyBvcHRpb25hbCBjZWlsaW5nIG9uIHRvdGFsIGRlYml0cyBwZXIgZml4ZWQgdGltZSB3aW5kb3csCmFjcm9zcyBhbGwgb2YgdGhlaXIgbWFuZGF0ZXMgZm9yIG9uZSB0b2tlbi4gU2V0IGJ5IHRoZSBzdWJzY3JpYmVyCnRoZW1zZWx2ZXM7IGl0IGNhbiBvbmx5IGV2ZXIgbWFrZSBjaGFyZ2VzIGZhaWwsIG5ldmVyIG1vdmUgZnVuZHMuAAAAAAAAAAAAClNwZW5kTGltaXQAAAAAAAIAAACC" +
        "TWF4aW11bSB0b3RhbCBkZWJpdCB3aXRoaW4gb25lIHdpbmRvdywgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KTm8gbGltaXQgaXMgc3RvcmVkIChhbmQgdGhlIGdldHRlciByZXBvcnRzIDApIHdoZW4gdGhpcyBpcyAwLgAAAAAABmFtb3VudAAAAAAACwAAADxXaW5kb3cgbGVuZ3RoIGluIHNlY29uZHMuIE1lYW5pbmdmdWwgb25seSB3aGVuIGBhbW91bnQgPiAwYC4AAAALd2luZG93X3NlY3MAAAAABg==",
        "AAAAAQAAADlPbmUgbWFuZGF0ZSdzIHJlcXVlc3RlZCByZXNlcnZlIGluIGEgYnVsayByZXNlcnZlIHVwZGF0ZS4AAAAAAAAAAAAADVJlc2VydmVVcGRhdGUAAAAAAAACAAAAL05ldyByZXNlcnZlZCBhbW91bnQ7IHplcm8gcmVsZWFzZXMgdGhlIHJlc2VydmUuAAAAAAZhbW91bnQAAAAAAAsAAAAoTWFuZGF0ZSB3aG9zZSByZXNlcnZlIGlzIGJlaW5nIHJlcGxhY2VkLgAAAAptYW5kYXRlX2lkAAAAAAAG",
        "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNlbWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUg" +
        "bmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==",
        "AAAAAQAAAMhPcHRpb25hbCBzb2NpYWwtcmVjb3ZlcnkgY29uZmlndXJhdGlvbiBmaXhlZCB3aGVuIHRoZSB2YXVsdCBpcyBkZXBsb3llZAooIzUwNikuIGB0aHJlc2hvbGRgIG9mIHRoZSBgYWRkcmVzc2VzYCBtdXN0IGF1dGhvcml6ZSBhIHJlY292ZXJ5LCBhbmQgdGhlCnJlY292ZXJ5IHRha2VzIGVmZmVjdCBvbmx5IGFmdGVyIGBkZWxheV9zZWNzYCBzZWNvbmRzLgAAAAAAAAAOUmVjb3ZlcnlDb25maWcAAAAAAAMAAAAt" +
        "QWRkcmVzc2VzIGFsbG93ZWQgdG8gc2lnbiBhIHJlY292ZXJ5IHJlcXVlc3QuAAAAAAAACWFkZHJlc3NlcwAAAAAAA+oAAAATAAAARFNlY29uZHMgYmV0d2VlbiBpbml0aWF0aW5nIGEgcmVjb3ZlcnkgYW5kIGJlaW5nIGFibGUgdG8gY29tcGxldGUgaXQuAAAACmRlbGF5X3NlY3MAAAAAAAYAAABFTnVtYmVyIG9mIGRpc3RpbmN0IHJlY292ZXJ5IGFkZHJlc3NlcyAoTSkgbmVlZGVkIHRvIHN0YXJ0IGEgcmVjb3ZlcnkuAAAA" +
        "AAAACXRocmVzaG9sZAAAAAAAAAQ=",
        "AAAAAQAAAQpPbmUgcmVjb3JkZWQgYmFsYW5jZSBmb3IgYSAodXNlciwgdG9rZW4pIHBhaXIgKCM0ODEpOiB0aGUgc3BlbmRhYmxlCmJhbGFuY2UgcmlnaHQgYWZ0ZXIgdGhlIHdyaXRlIHRoYXQgdG9vayB0aGUgc25hcHNob3QsIGFuZCB0aGUgbGVkZ2VyCnNlcXVlbmNlIGF0IHdoaWNoIGl0IHdhcyB0YWtlbi4gU25hcHNob3RzIGFyZSBhbiBhdWRpdCB0cmFpbCwgbm90CmFjY291bnRpbmc6IG5vdGhpbmcgaW4gdGhlIHZh" +
        "dWx0IHJlYWRzIHRoZW0gYmFjayB0byBtb3ZlIGZ1bmRzLgAAAAAAAAAAAA9CYWxhbmNlU25hcHNob3QAAAAAAgAAADlTcGVuZGFibGUgYmFsYW5jZSBhZnRlciB0aGUgd3JpdGUgdGhhdCB0b29rIHRoZSBzbmFwc2hvdC4AAAAAAAAHYmFsYW5jZQAAAAALAAAAMExlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgc25hcHNob3Qgd2FzIHRha2VuLgAAAAZsZWRnZXIAAAAAAAQ=",
        "AAAAAQAAAG9BIHJlY292ZXJ5IHJlcXVlc3QgdGhhdCBoYXMgY29sbGVjdGVkIGl0cyBNLW9mLU4gc2lnbmF0dXJlcyBhbmQgaXMgd2FpdGluZwpmb3IgaXRzIHRpbWUgZGVsYXkgdG8gZWxhcHNlICgjNTA2KS4AAAAAAAAAAA9QZW5kaW5nUmVjb3ZlcnkAAAAAAgAAAEBVbml4IHRpbWVzdGFtcCBpbiBzZWNvbmRzIGFmdGVyIHdoaWNoIHRoZSByZWNvdmVyeSBtYXkgY29tcGxldGUuAAAADWV4ZWN1dGVfYWZ0ZXIAAAAAAAAG" +
        "AAAAQUFkZHJlc3MgdGhhdCBiZWNvbWVzIHRoZSB2YXVsdCBvd25lciB3aGVuIHRoZSByZWNvdmVyeSBjb21wbGV0ZXMuAAAAAAAACW5ld19vd25lcgAAAAAAABM=",
        "AAAAAQAAAgpBIHN1YnNjcmliZXIncyBzcGxpdCBvZiB0aGVpciB2YXVsdCBiYWxhbmNlIGludG8gY29tbWl0dGVkIGFuZCBmcmVlIHBhcnRzLgoKYGNvbW1pdHRlZGAgaXMgdGhlIHRvdGFsIHJlc2VydmVkIGZvciBhY3RpdmUgbWFuZGF0ZXMg4oCUIHRoZSBzdW0gb2YgZXZlcnkKcGVyLW1hbmRhdGUgcmVzZXJ2ZSBmb3IgYCh1c2VyLCB0b2tlbilgLiBBIG1hbmRhdGUgdGhhdCB3YXMgY2FuY2VsbGVkIGFuZApoYWQgaXRz" +
        "IHJlc2VydmUgcmVsZWFzZWQgd2l0aCBgc2V0X3Jlc2VydmUoLi4uLCAwKWAgY29udHJpYnV0ZXMgYDBgLCBzbyBpdAppcyBleGNsdWRlZCBoZXJlLiBgZnJlZWAgaXMgdGhlIHBhcnQgbGVmdCB0byB3aXRoZHJhdywgY29tcHV0ZWQgd2l0aApzYXR1cmF0aW5nIHN1YnRyYWN0aW9uIHNvIGl0IGNhbiBuZXZlciB1bmRlcmZsb3cgZXZlbiBpZiBgY29tbWl0dGVkYCBldmVyCmV4Y2VlZHMgYGJhbGFuY2VgIChkZWZlbnNpdmU7" +
        "IGBzZXRfcmVzZXJ2ZWAga2VlcHMgYHJlc2VydmVkX3RvdGFsIDw9CmJhbGFuY2VgKS4AAAAAAAAAAAAWQ29tbWl0dGVkVnNGcmVlQmFsYW5jZQAAAAAAAgAAAEJCYWxhbmNlIGxvY2tlZCBmb3IgYWN0aXZlIG1hbmRhdGVzOiBgcmVzZXJ2ZWRfdG90YWwodXNlciwgdG9rZW4pYC4AAAAAAAljb21taXR0ZWQAAAAAAAALAAAAQUZyZWVseSB3aXRoZHJhd2FibGUgYmFsYW5jZTogYGJhbGFuY2Uuc2F0dXJhdGluZ19zdWIoY29t" +
        "bWl0dGVkKWAuAAAAAAAABGZyZWUAAAAL",
        "AAAABQAAAE1FbWl0dGVkIHdoZW4gdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBkZWJpdHMgYSBzdWJzY3JpYmVyIHRvIHBheSBhIG1lcmNoYW50LgAAAAAAAAAAAAAFRGViaXQAAAAAAAABAAAABWRlYml0AAAAAAAABgAAABBBY2NvdW50IGRlYml0ZWQuAAAABHVzZXIAAAATAAAAAQAAACxUb2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSBkZWJpdGVkIGFzc2V0LgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJ1JlY2lwaWVu" +
        "dCBhZGRyZXNzIHJlY2VpdmluZyB0aGUgdG9rZW5zLgAAAAACdG8AAAAAABMAAAABAAAAJEFtb3VudCB0cmFuc2ZlcnJlZCB0byB0aGUgcmVjaXBpZW50LgAAAAZhbW91bnQAAAAAAAsAAAAAAAAAPVJlbWFpbmluZyBzcGVuZGFibGUgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5U" +
        "X1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAADRFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGZ1bmRzIHRoZWlyIHZhdWx0IGJhbGFuY2UuAAAAAAAAAAdEZXBvc2l0AAAAAAEAAAAHZGVwb3NpdAAAAAAFAAAAIUFjY291bnQgdGhhdCBkZXBvc2l0ZWQgdGhlIGZ1bmRzLgAAAAAAAAR1c2VyAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRv" +
        "a2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAO1VwZGF0ZWQgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAC9FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIGJhY2sgb3V0LgAAAAAAAAAACFdpdGhkcmF3AAAAAQAAAAh3aXRoZHJhdwAAAAUAAAAgQWNjb3VudCB0aGF0IHdpdGhkcmV3IHRoZSBmdW5kcy4AAAAEdXNlcgAAABMAAAABAAAALlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgb2YgdGhlIHdpdGhkcmF3biBhc3NldC4AAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAG0Ftb3VudCBvZiB0b2tlbnMgd2l0" +
        "aGRyYXduLgAAAAAGYW1vdW50AAAAAAALAAAAAAAAAD1SZW1haW5pbmcgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAAAB2JhbGFuY2UAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAPVFbWl0dGVkIGFsb25nc2lkZSBgV2l0aGRyYXdgIHdoZW4gYSBzdWJzY3JpYmVyIHN3ZWVwcyBhIHN1Yi10aHJlc2hvbGQKbGVmdG92ZXIgYmFsYW5jZSBiYWNrIHRvIHRoZW1zZWx2ZXMgd2l0aCBgc3dlZXBfZHVzdGAgKCMyMDYpLiBUaGUKYFdpdGhkcmF3YCBjYXJyaWVzIHRoZSBtb3ZlbWVudCBmb3IgYmFsYW5jZSBpbmRleGVyczsgdGhpcyByZWNvcmRzIHRoZQp0aHJlc2hvbGQgdGhlIGNhbGxlciBhY2Nl" +
        "cHRlZCBhcyBkdXN0LgAAAAAAAAAAAAAJRHVzdFN3ZXB0AAAAAAAAAQAAAApkdXN0X3N3ZXB0AAAAAAAGAAAAHEFjY291bnQgdGhhdCBzd2VwdCB0aGUgZHVzdC4AAAAEdXNlcgAAABMAAAABAAAAKlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgb2YgdGhlIHN3ZXB0IGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAA1QW1vdW50IG9mIHRva2VucyBzd2VwdDogdGhlIHdob2xlIHVucmVzZXJ2ZWQgYmFsYW5jZS4AAAAAAAAG" +
        "YW1vdW50AAAAAAALAAAAAAAAADdUaHJlc2hvbGQgdGhlIGNhbGxlciBwYXNzZWQ7IGBhbW91bnRgIG5ldmVyIGV4Y2VlZHMgaXQuAAAAAAl0aHJlc2hvbGQAAAAAAAALAAAAAAAAAFlSZW1haW5pbmcgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbjogd2hhdGV2ZXIgc3RheXMKcmVzZXJ2ZWQgZm9yIG1hbmRhdGVzLgAAAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRo" +
        "aXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAgJFbWl0dGVkIGFmdGVyIGEgY2hhcmdlIHRoYXQgbGVhdmVzIGEgc3Vic2NyaWJlcidzIGJhbGFuY2UgYmVsb3cgdGhlCnRocmVzaG9sZCB0aGV5IHNldCAoIzQ3MiksIHNvIGEga2VlcGVyIG9yIGZyb250ZW5kIGNhbiBwcm9tcHQgYSBkZXBvc2l0LgoKRW1pdHRlZCBvbmNlIHBlciBjaGFyZ2UsIGFmdGVyIGl0cyBgRGViaXRgIGV2ZW50cywgYW5kIGFnYWluIG9uIGV2ZXJ5IGxhdGVyCmNoYXJnZSB0aGF0IHN0" +
        "aWxsIGxlYXZlcyB0aGUgYmFsYW5jZSBiZWxvdyB0aGUgdGhyZXNob2xkLiBXaXRoZHJhd2FscyBuZXZlcgplbWl0IGl0LgoKQ2FycmllcyBvbmx5IHRoZSBkZWZpY2l0LCB0byBsZWF2ZSByb29tIGZvciBhIGZ1bGwgYGNoYXJnZV9iYXRjaGAgdW5kZXIgdGhlCm5ldHdvcmsncyBwZXItdHJhbnNhY3Rpb24gZXZlbnQgbGltaXQuIFRoZSBiYWxhbmNlIGlzIGluIHRoZSBgRGViaXRgIGp1c3QKYmVmb3JlIGl0LCBhbmQgdGhl" +
        "IHRocmVzaG9sZCBpcyB0aGF0IGJhbGFuY2UgcGx1cyBgZGVmaWNpdGAuAAAAAAAAAAAACkxvd0JhbGFuY2UAAAAAAAEAAAALbG93X2JhbGFuY2UAAAAABAAAACBTdWJzY3JpYmVyIHdob3NlIGJhbGFuY2UgaXMgbG93LgAAAAR1c2VyAAAAEwAAAAEAAAAdVG9rZW4gdGhlIGJhbGFuY2UgaXMgaGVsZCBpbi4AAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAENEZXBvc2l0IG5lZWRlZCB0byByZWFjaCB0aGUgdGhyZXNob2xkIGFn" +
        "YWluOiBgdGhyZXNob2xkIC0gYmFsYW5jZWAuAAAAAAdkZWZpY2l0AAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAatFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmVsZWFzZXMgdGhlIHJlc2VydmUgZWFybWFya2VkCmZvciBvbmUgbWFuZGF0ZSAoIzI5NSkuIGBhbW91bnRgIGlzIHRoZSBtYW5kYXRlJ3MgbmV3IHJlc2VydmUgKDAgbWVhbnMKcmVsZWFzZWQpIGFuZCBgcmVzZXJ2ZWRfdG90YWxgIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwgcmVzZXJ2ZSBmb3IgdGhlCnRva2VuIGFmdGVyd2FyZHMs" +
        "IHNvIGFuIGluZGV4ZXIgY2FuIHRyYWNrIGJvdGggd2l0aG91dCBhIGNvbnRyYWN0IHJlYWQuCgpBIGRlYml0IHRoYXQgZHJhd3MgYSByZXNlcnZlIGRvd24gZG9lcyBub3QgZW1pdCB0aGlzIGV2ZW50OyBpdHMgYERlYml0YAphbHJlYWR5IHJlcG9ydHMgdGhlIG1vdmVtZW50LCBhbmQgYHJlc2VydmVkYCByZXR1cm5zIHRoZSByZW1haW5kZXIuAAAAAAAAAAAKUmVzZXJ2ZVNldAAAAAAAAQAAAAtyZXNlcnZlX3NldAAAAAAG" +
        "AAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSBpcyBlYXJtYXJrZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAJFRva2VuIHRoZSByZXNlcnZlIGlzIGRlbm9taW5hdGVkIGluLgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJU1hbmRhdGUgdGhlIHJlc2VydmUgaXMgZWFybWFya2VkIGZvci4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAA/TmV3IHJlc2VydmUgZm9yIHRoaXMgbWFuZGF0ZS4gMCBtZWFucyB0aGUgcmVzZXJ2" +
        "ZSB3YXMgcmVsZWFzZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAQ1RvdGFsIHJlc2VydmVkIGJ5IGB1c2VyYCBpbiBgdG9rZW5gIGFjcm9zcyBhbGwgbWFuZGF0ZXMgYWZ0ZXJ3YXJkcy4AAAAADnJlc2VydmVkX3RvdGFsAAAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAJdFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIG91dCB0byBhIGRlc3RpbmF0aW9uIG90aGVyIHRoYW4KdGhlbXNlbHZlcy4gVGhlIHN1YnNjcmliZXIgYXV0aG9yaXplcyB0aGUgY2FsbDsgdGhlIGRlc3RpbmF0aW9uIGRvZXMgbm90Cm5lZWQgdG8uAAAAAAAAAAAKV2l0aGRyYXdUbwAAAAAAAQAAAAt3aXRoZHJhd190bwAAAAAGAAAAIkFjY291bnQgd2hvc2UgYmFsYW5jZSB3YXMgZGViaXRl" +
        "ZC4AAAAAAAR1c2VyAAAAEwAAAAEAAAAhQWNjb3VudCB0aGF0IHJlY2VpdmVkIHRoZSB0b2tlbnMuAAAAAAAAAnRvAAAAAAATAAAAAQAAAC5Ub2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSB3aXRoZHJhd24gYXNzZXQuAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAABtBbW91bnQgb2YgdG9rZW5zIHdpdGhkcmF3bi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAA9UmVtYWluaW5nIHNwZW5kYWJsZSBiYWxhbmNlIG9mIHRoZSBz" +
        "dWJzY3JpYmVyIGZvciB0aGlzIHRva2VuLgAAAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAGxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIG9wZXJhdG9yCmFsbG93ZWQgdG8gYGRlcG9zaXRfZm9yYCB0aGVtICgjNDMxKS4AAAAAAAAAC09wZXJhdG9yU2V0AAAAAAEAAAAMb3BlcmF0b3Jfc2V0AAAAAwAAACJTdWJzY3JpYmVyIHdob3NlIG9wZXJhdG9yIGNoYW5nZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA3TmV3IG9wZXJhdG9y" +
        "LCBvciBgTm9uZWAgd2hlbiB0aGUgc3Vic2NyaWJlciByZW1vdmVkIGl0LgAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAIZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGFjdGl2YXRlcyB0aGUgZW1lcmdlbmN5IHBhdXNlICgjMjA0KS4gV2hpbGUgcGF1c2VkLApkZWJpdHMgYXJlIGJsb2NrZWQgYnV0IHN1YnNjcmliZXIgd2l0aGRyYXdhbHMgc3RheSBhbGxvd2VkLgAAAAAAAAAAAAtQYXVzZWRFdmVudAAAAAABAAAADHBhdXNlZF9ldmVudAAAAAIAAAAfQWRtaW4gdGhhdCBhY3RpdmF0ZWQgdGhlIHBhdXNlLgAAAAAFYWRtaW4AAAAAAAAT" +
        "AAAAAQAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAEZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNldHMgdGhlIHBlci10b2tlbiBkZXBvc2l0IGNhcCBvZiBhIHN1YnNjcmliZXIuAAAAAAAAAAAADURlcG9zaXRDYXBTZXQAAAAAAAABAAAAD2RlcG9zaXRfY2FwX3NldAAAAAAEAAAAJkFjY291bnQgd2hvc2UgZGVwb3NpdCBjYXAgd2FzIHVwZGF0ZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAKlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgc3ViamVjdCB0byB0aGUgY2FwLgAA" +
        "AAAABXRva2VuAAAAAAAAEwAAAAEAAAAiVGhlIG5ldyBjYXAuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAAAA2NhcAAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAGpFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIG1pbmltdW0gYmFsYW5jZSBhIGB3aXRoZHJhd2Agb3IKYHdpdGhkcmF3X3RvYCBtdXN0IGxlYXZlIGJlaGluZCAoIzQzMikuAAAAAAAAAAAADU1pbkJhbGFuY2VTZXQAAAAAAAABAAAAD21pbl9iYWxhbmNlX3NldAAAAAADAAAAH0FkbWluIHRoYXQgY2hhbmdlZCB0aGUgc2V0dGluZy4AAAAABWFkbWluAAAAAAAAEwAAAAEAAAA5TmV3IG1pbmltdW0s" +
        "IGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQuIDAgZGlzYWJsZXMgaXQuAAAAAAAAA21pbgAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAFJFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGRlYWN0aXZhdGVzIHRoZSBlbWVyZ2VuY3kgcGF1c2UgKCMyMDQpLCByZS1lbmFibGluZwpkZWJpdHMuAAAAAAAAAAAADVVucGF1c2VkRXZlbnQAAAAAAAABAAAADnVucGF1c2VkX2V2ZW50AAAAAAACAAAAIUFkbWluIHRoYXQgZGVhY3RpdmF0ZWQgdGhlIHBhdXNlLgAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNl" +
        "ZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAKFFbWl0dGVkIHdoZW4gYW4gb3duZXIgbW92ZXMgZnVuZHMgYmV0d2VlbiB0d28gdmF1bHQgY29udHJhY3RzIHRoYXQgc2hhcmUKdGhlIHNhbWUgYWRtaW4vb3duZXIgKCM0ODUpLiBUaGUgbW92ZSBpcyBvbmUgYXRvbWljIG9wZXJhdGlvbiBhdXRob3JpemVkCm9uY2UgYnkgYHVzZXJgLgAAAAAAAAAAAAANVmF1bHRUcmFuc2ZlcgAAAAAAAAEAAAAOdmF1bHRfdHJhbnNmZXIAAAAAAAgAAABFT3duZXIgd2hvc2Ug" +
        "YmFsYW5jZSBtb3ZlZDsgYWxzbyB0aGUgYWNjb3VudCB0aGF0IGF1dGhvcml6ZWQgdGhlIGNhbGwuAAAAAAAABHVzZXIAAAATAAAAAQAAADBUb2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSB0cmFuc2ZlcnJlZCBhc3NldC4AAAAFdG9rZW4AAAAAAAATAAAAAQAAACNWYXVsdCBjb250cmFjdCB0aGUgZnVuZHMgY2FtZSBmcm9tLgAAAAAKZnJvbV92YXVsdAAAAAAAEwAAAAEAAAA0VmF1bHQgY29udHJhY3QgdGhhdCByZWNl" +
        "aXZlZCBhbmQgY3JlZGl0ZWQgdGhlIGZ1bmRzLgAAAAh0b192YXVsdAAAABMAAAABAAAAF0Ftb3VudCBvZiB0b2tlbnMgbW92ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMFJlbWFpbmluZyBiYWxhbmNlIG9mIGB1c2VyYCBpbiB0aGUgc291cmNlIHZhdWx0LgAAAAxmcm9tX2JhbGFuY2UAAAALAAAAAAAAADNVcGRhdGVkIGJhbGFuY2Ugb2YgYHVzZXJgIGluIHRoZSBkZXN0aW5hdGlvbiB2YXVsdC4AAAAACnRvX2JhbGFu" +
        "Y2UAAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAJJFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdyb3RlLgAAAAAAAAAAABBDb250cmFjdFVwZ3JhZGVkAAAAAQAAABFjb250cmFjdF91cGdyYWRlZAAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAA" +
        "AAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAQ5FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyJ3MgZGVzaWduYXRlZCBvcGVyYXRvciAoZm9yIGV4YW1wbGUgYSBjdXN0b2R5CndhbGxldCkgZGVwb3NpdHMgaW50byB0aGUgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2Ugb24gdGhlaXIgYmVoYWxmCigjNDMxKS4gYG9wZXJhdG9yYCBpcyB0aGUgYWNjb3VudCB3aG9zZSB0b2tlbnMgbW92ZWQgYW5kIHdob3NlCmF1dGhvcml6YXRpb24gd2FzIHJlcXVpcmVkOyBg" +
        "c3Vic2NyaWJlcmAgb3ducyB0aGUgY3JlZGl0ZWQgYmFsYW5jZS4AAAAAAAAAAAAQRGVsZWdhdGVkRGVwb3NpdAAAAAEAAAARZGVsZWdhdGVkX2RlcG9zaXQAAAAAAAAGAAAALkRlc2lnbmF0ZWQgb3BlcmF0b3IgdGhhdCBwYWlkIGZvciB0aGUgZGVwb3NpdC4AAAAAAAhvcGVyYXRvcgAAABMAAAABAAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSB3YXMgY3JlZGl0ZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAu" +
        "VG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRva2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMVVwZGF0ZWQgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5U" +
        "X1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAHBFbWl0dGVkIHdoZW4gdGhlIHZhdWx0IGFkbWluIHJlbGVhc2VzIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBmb3IgYQpzdWJzY3JpYmVyIHZpYSBgZW1lcmdlbmN5X3dpdGhkcmF3YCAoIzM0MSkuAAAAAAAAABFFbWVyZ2VuY3lXaXRoZHJhdwAAAAAAAAEAAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAADAAAANFN1YnNjcmliZXIgd2hvc2UgcGVyLW1hbmRhdGUgcmVzZXJ2ZXMgd2VyZSByZWxlYXNlZC4AAAAK" +
        "c3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA7U3VtIG9mIHJlbGVhc2VkIHJlc2VydmVzIGFjcm9zcyBhbGwgbWFuZGF0ZXMgZm9yIHRoZSB0b2tlbi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAFhFbWl0dGVkIHdoZW4gdGhlIGN1cnJlbnQgdmF1bHQgb3duZXIgY2FuY2VscyBhIHBlbmRpbmcgcmVjb3ZlcnkgZHVyaW5nIGl0cwpkZWxheSAoIzUwNikuAAAAAAAAABFSZWNvdmVyeUNhbmNlbGxlZAAAAAAAAAEAAAAScmVjb3ZlcnlfY2FuY2VsbGVkAAAAAAACAAAAKk93bmVyIHRoYXQgY2FuY2VsbGVkIHRoZSBwZW5kaW5nIHJlY292ZXJ5LgAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAA5TGF5b3V0IHZlcnNp" +
        "b24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAG5FbWl0dGVkIHdoZW4gYSBwZW5kaW5nIHJlY292ZXJ5IGNvbXBsZXRlcyBpdHMgZGVsYXkgYW5kIG1vdmVzIHZhdWx0Cm93bmVyc2hpcCB0byB0aGUgcmVjb3ZlcmVkIGFkZHJlc3MgKCM1MDYpLgAAAAAAAAAAABFSZWNvdmVyeUNvbXBsZXRlZAAAAAAAAAEAAAAScmVjb3ZlcnlfY29tcGxldGVkAAAAAAADAAAAKlZhdWx0IG93bmVyIGJlZm9yZSB0aGUgcmVjb3ZlcnkgY29tcGxldGVkLgAAAAAACW9sZF9vd25l" +
        "cgAAAAAAABMAAAABAAAALU5ldyB2YXVsdCBvd25lciBhZnRlciB0aGUgcmVjb3ZlcnkgY29tcGxldGVkLgAAAAAAAAluZXdfb3duZXIAAAAAAAATAAAAAQAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAP9FbWl0dGVkIHdoZW4gdGhlIGNvbmZpZ3VyZWQgcmVjb3ZlcnkgYWRkcmVzc2VzIHN0YXJ0IHRyYW5zZmVycmluZyB2YXVsdApvd25lcnNoaXAgKCM1MDYpLiBUaGUgY2hhbmdlIGRvZXMgbm90IGhhcHBlbiB5ZXQ6IGBleGVjdXRlX2FmdGVyYCBpcyB0aGUKVW5peCB0aW1lc3RhbXAgYWZ0ZXIgd2hpY2ggYGNvbXBsZXRlX3JlY292ZXJ5YCBtYXkgYXBwbHkgaXQsIGFuZCB0aGUKY3VycmVudCBvd25lciBtYXkg" +
        "Y2FuY2VsIGluIHRoZSBtZWFudGltZS4AAAAAAAAAABFSZWNvdmVyeUluaXRpYXRlZAAAAAAAAAEAAAAScmVjb3ZlcnlfaW5pdGlhdGVkAAAAAAAEAAAANUN1cnJlbnQgdmF1bHQgb3duZXIgYXQgdGhlIHRpbWUgdGhlIHJlY292ZXJ5IHN0YXJ0ZWQuAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAABFQWRkcmVzcyB0aGF0IHdpbGwgYmVjb21lIHRoZSB2YXVsdCBvd25lciB3aGVuIHRoZSByZWNvdmVyeSBjb21wbGV0ZXMuAAAA" +
        "AAAACW5ld19vd25lcgAAAAAAABMAAAABAAAAQFVuaXggdGltZXN0YW1wIGluIHNlY29uZHMgYWZ0ZXIgd2hpY2ggdGhlIHJlY292ZXJ5IGNhbiBjb21wbGV0ZS4AAAANZXhlY3V0ZV9hZnRlcgAAAAAAAAYAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAH9FbWl0dGVkIGFsb25nc2lkZSBgV2l0aGRyYXdgIHdoZW4gYSBzdWJzY3JpYmVyIHRha2VzIHRoZWlyIGZ1bGwgYmFsYW5jZQpiYWNrIHdpdGhpbiB0aGUgY29vbGRvd24gdGhhdCBmb2xsb3dzIGEgZGVwb3NpdCAoIzQzMCkuAAAAAAAAAAASQ29vbGRvd25XaXRoZHJhd2FsAAAAAAABAAAAE2Nvb2xkb3duX3dpdGhkcmF3YWwAAAAABgAAACBBY2NvdW50IHRoYXQgd2l0aGRyZXcgdGhlIGZ1bmRzLgAAAAR1c2Vy" +
        "AAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgd2l0aGRyYXduIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAA1QW1vdW50IHJldHVybmVkOiB0aGUgZnVsbCBiYWxhbmNlLCB3aXRoIG5vIGZlZSB0YWtlbi4AAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAEFQYXJ0IG9mIGBhbW91bnRgIHRoYXQgd2FzIHJlc2VydmVkIGZvciBtYW5kYXRlcyBhbmQgZ290IHJlbGVhc2VkLgAAAAAAABFyZWxl" +
        "YXNlZF9yZXNlcnZlcwAAAAAAAAsAAAAAAAAAN0xlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgY29vbGRvd24gd291bGQgaGF2ZSBlbmRlZC4AAAAAEGNvb2xkb3duX2VuZHNfYXQAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAJtFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgaG93IG9mdGVuIGJhbGFuY2Ugc25hcHNob3RzIGFyZSB0YWtlbgooIzQ4MSkuIDAgZGlzYWJsZXMgc25hcHNob3RzOyBzbmFwc2hvdHMgYWxyZWFkeSB0YWtlbiBzdGF5IHJlYWRhYmxlCnVudGlsIHRoZXkgZXhwaXJlLgAAAAAAAAAAE1NuYXBzaG90SW50ZXJ2YWxTZXQAAAAAAQAAABVzbmFwc2hvdF9pbnRlcnZhbF9zZXQAAAAAAAADAAAAH0FkbWluIHRo" +
        "YXQgY2hhbmdlZCB0aGUgc2V0dGluZy4AAAAABWFkbWluAAAAAAAAEwAAAAEAAABDTmV3IG1pbmltdW0gbGVkZ2VycyBiZXR3ZWVuIHNuYXBzaG90cyBvZiBvbmUgKHVzZXIsIHRva2VuKSBiYWxhbmNlLgAAAAAQaW50ZXJ2YWxfbGVkZ2VycwAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAHhFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoZSB2YXVsdCdzIHRva2VuIGFsbG93bGlzdCAoIzQyMSkuIEFuCmVtcHR5IGB0b2tlbnNgIGxpc3QgbWVhbnMgZXZlcnkgdG9rZW4gaXMgYWxsb3dlZC4AAAAAAAAAFVRva2VuQWxsb3dsaXN0VXBkYXRlZAAAAAAAAAEAAAAXdG9rZW5fYWxsb3dsaXN0X3VwZGF0ZWQAAAAAAwAAACFBZG1pbiB0aGF0IHVwZGF0ZWQgdGhlIGFsbG93bGlzdC4AAAAAAAAF" +
        "YWRtaW4AAAAAAAATAAAAAQAAAERDb21wbGV0ZSBsaXN0IG9mIGFwcHJvdmVkIHRva2VuIGFkZHJlc3Nlcy4gRW1wdHkgYWxsb3dzIGV2ZXJ5IHRva2VuLgAAAAZ0b2tlbnMAAAAAA+oAAAATAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAHxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIGNvLXNpZ25lcgp3aG9zZSBzaWduYXR1cmUgdGhlaXIgbGFyZ2Ugd2l0aGRyYXdhbHMgbmVlZCAoIzQzMykuAAAAAAAAABVXaXRoZHJhd2FsQ29zaWduZXJTZXQAAAAAAAABAAAAF3dpdGhkcmF3YWxfY29zaWduZXJfc2V0AAAAAAMAAAAyU3Vic2NyaWJlciB3aG9zZSB3aXRoZHJhd2FscyB0aGUgY28t" +
        "c2lnbmVyIGd1YXJkcy4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAADpUaGUgbmV3IGNvLXNpZ25lcjsgYE5vbmVgIG1lYW5zIHRoZSBjby1zaWduZXIgd2FzIHJlbW92ZWQuAAAAAAAIY29zaWduZXIAAAPoAAAAEwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAH1FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmVtb3ZlcyB0aGUgYmFsYW5jZSBiZWxvdyB3aGljaAp0aGVpciBjaGFyZ2VzIHJhaXNlIGEgW2BMb3dCYWxhbmNlYF0gYWxlcnQgKCM0NzIpLgAAAAAAAAAAAAAWTG93QmFsYW5jZVRocmVzaG9sZFNldAAAAAAAAQAAABlsb3dfYmFsYW5jZV90aHJlc2hvbGRfc2V0AAAAAAAABAAAACNTdWJzY3JpYmVyIHdob3NlIHRocmVzaG9sZCBj" +
        "aGFuZ2VkLgAAAAAEdXNlcgAAABMAAAABAAAAH1Rva2VuIHRoZSB0aHJlc2hvbGQgYXBwbGllcyB0by4AAAAABXRva2VuAAAAAAAAEwAAAAEAAABCTmV3IHRocmVzaG9sZCwgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4gMCBkaXNhYmxlcyB0aGUgYWxlcnQuAAAAAAAJdGhyZXNob2xkAAAAAAAACwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAA" +
        "AAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAGtFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMKdGhlIHN1YnNjcmliZXIncyBjby1zaWduZXIgKCM0MzMpLgAAAAAAAAAAG0xhcmdlV2l0aGRyYXdhbFRocmVzaG9sZFNldAAAAAABAAAAHmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkX3NldAAAAAAAAwAAACFBZG1pbiB0aGF0IGNoYW5nZWQgdGhlIHRocmVzaG9sZC4AAAAAAAAF" +
        "YWRtaW4AAAAAAAATAAAAAQAAAD9UaGUgbmV3IHRocmVzaG9sZCBpbiBlYWNoIHRva2VuJ3Mgc21hbGxlc3QgdW5pdDsgMCBkaXNhYmxlcyBpdC4AAAAACXRocmVzaG9sZAAAAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAAAAAAAChBZG1pbiBhZGRyZXNzIGNvbmZpZ3VyZWQgZm9yIHRoaXMgdmF1bHQuAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAnZEZWJpdCBhIHN1YnNjcmliZXIgYW5kIHBheSBgdG9gLiBSZXN0cmljdGVkIHRvIHRoZSBzdWJzY3JpcHRpb24KY29udHJhY3QsIHdoaWNoIGlzIHRoZSBkaXJlY3QgY2FsbGVyIGFuZCBpcyB0aGVyZWZvcmUgaW1wbGljaXRseQphdXRob3JpemVkIGJ5IHRoZSBob3N0IHdoZW4gaXQgaW52b2tlcyB0aGlzIGZ1bmN0aW9uLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcmVnaXN0ZXJl" +
        "ZCBgc3Vic2NyaXB0aW9uYCBjb250cmFjdC4KCiMgRXZlbnRzCkVtaXRzIFtgRGViaXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGlzIHNldCwKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsIG9yIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXQppZiBgYW1vdW50YCBleGNlZWRzIGB1c2Vy" +
        "YCdzIHVucmVzZXJ2ZWQgYmFsYW5jZS4gVGhpcyBlbnRyeSBwb2ludAppcyBub3QgdGllZCB0byBhIG1hbmRhdGUsIHNvIGl0IGNhbiBuZXZlciBkcmF3IG9uIGEgcmVzZXJ2ZTsgdXNlCltgVmF1bHQ6OmRlYml0X21hbmRhdGVgXSBmb3IgYSBtYW5kYXRlJ3Mgb3duIGNoYXJnZS4AAAAAAAVkZWJpdAAAAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91" +
        "bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAldBY3RpdmF0ZSB0aGUgZW1lcmdlbmN5IHBhdXNlICgjMjA0KS4gV2hpbGUgcGF1c2VkLCBhbGwgZGViaXQKb3BlcmF0aW9ucyAoYGRlYml0YCwgYGRlYml0X3NwbGl0YCwgYGRlYml0X3NwbGl0X21hbmRhdGVgLApgZGViaXRfbXVsdGlfbWFuZGF0ZWApIGFyZSBibG9ja2VkLCBidXQgc3Vic2NyaWJlciB3aXRoZHJhd2FscwooYHdpdGhkcmF3YCwgYHdpdGhkcmF3X3RvYCwgYHdpdGhkcmF3X2FsbGAsIGBzd2Vl" +
        "cF9kdXN0YCkgY29udGludWUgdG8gd29yaywgYW5kCmFkbWluIGNvbnRyb2xzIGFyZSB1bmFmZmVjdGVkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBbYFBhdXNlZEV2ZW50YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5g" +
        "XSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6QWxyZWFkeVBhdXNlZGBdIGlmIHRoZSB2YXVsdCBpcyBhbHJlYWR5IHBhdXNlZC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAFcGF1c2UAAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAZoZWFsdGgAAAAAAAAAAAABAAAH0AAAAA5Db250cmFjdEhlYWx0aAAA",
        "AAAAAAAAAHlXaGV0aGVyIHRoZSB2YXVsdCBpcyBpbiBlbWVyZ2VuY3kgcGF1c2UgKCMyMDQpLiBXaGlsZSBwYXVzZWQsCmRlYml0cyBhcmUgYmxvY2tlZCBidXQgc3Vic2NyaWJlciB3aXRoZHJhd2FscyBzdGF5IGFsbG93ZWQuAAAAAAAABnBhdXNlZAAAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAINUb3RhbCBiYWxhbmNlIG9mIGB1c2VyYCBpbiBgdG9rZW5gIGhlbGQgaW4gdGhlIHZhdWx0LCByZXNlcnZlZCBvcgpub3QuIFNlZSBgdW5yZXNlcnZlZF9iYWxhbmNlYCBmb3IgdGhlIHBhcnQgb3V0c2lkZSBldmVyeSByZXNlcnZlLgAAAAAHYmFsYW5jZQAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAeVNb3ZlIGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSB0aGUgc3Vic2NyaWJlcidzIHdhbGxldCBpbnRvIHRoZSB2YXVsdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BEZXBvc2l0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLCBbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXQpp" +
        "ZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAgaXMgbm90IGFsbG93ZWQsCltgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkIGV4Y2VlZCB0aGUKc3Vic2NyaWJlcidzIGNhcCwgb3IgW2BFcnJvcjo6UmF0ZUxpbWl0RXhjZWVkZWRgXSBpZiB0aGUKKHVzZXIsIHRva2VuKSBwYWlyIGhhcyB1c2VkIGl0cyBkZXBvc2l0L3dpdGhkcmF3IGJ1ZGdldCBmb3IgdGhpcwp3" +
        "aW5kb3cgKCMzMTQpLgAAAAAAAAdkZXBvc2l0AAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAXBEZWFjdGl2YXRlIHRoZSBlbWVyZ2VuY3kgcGF1c2UgKCMyMDQpLCByZS1lbmFibGluZyBkZWJpdApvcGVyYXRpb25zLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBbYFVucGF1c2VkRXZlbnRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLApb" +
        "YEVycm9yOjpOb3RBZG1pbmBdIGlmIGBhZG1pbmAgaXMgbm90IHRoZSBjb25maWd1cmVkIGFkbWluLCBvcgpbYEVycm9yOjpOb3RQYXVzZWRgXSBpZiB0aGUgdmF1bHQgaXMgbm90IHBhdXNlZC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAd1bnBhdXNlAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAALxUaGlzIGNvbnRyYWN0J3MgbmFtZSBhbmQgdmVyc2lvbiwgYXMgYG5hbWVAc2VtdmVyYCwgZm9yIGV4YW1wbGUKYHBheWZsb3ctdmF1bHRAMS4wLjBgLiBCb3RoIHBhcnRzIGNvbWUgZnJvbSBDYXJnbyBhdCBjb21waWxlCnRpbWUgKCM0MjMpLiBbYENvbnRyYWN0SGVhbHRoOjp2ZXJzaW9uYF0gc3RheXMgdGhlIGJhcmUgc2VtdmVyLgAAAAd2ZXJzaW9uAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAL5CYWxhbmNlcyBvZiBgdXNlcmAgZm9yIGVhY2ggdG9rZW4gaW4gYHRva2Vuc2AsIGluIHRoZSBzYW1lIG9yZGVyIGFzCmB0b2tlbnNgLiBNaXNzaW5nIGVudHJpZXMgYXJlIHJldHVybmVkIGFzIDAuIEZhaWxzIHdpdGgKYFRvb01hbnlUb2tlbnNgIHdoZW4gYHRva2Vuc2AgY29udGFpbnMgbW9yZSB0aGFuIDIwIGVudHJpZXMgKCMzOCkuAAAAAAAIYmFsYW5jZXMAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAG" +
        "dG9rZW5zAAAAAAPqAAAAEwAAAAEAAAPpAAAD6gAAAAsAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAD9UaGUgb3BlcmF0b3IgYHN1YnNjcmliZXJgIGRlc2lnbmF0ZWQgZm9yIGBkZXBvc2l0X2ZvcmAsIGlmIGFueS4AAAAACG9wZXJhdG9yAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAE1UaGUgcmVzZXJ2ZSBgdXNlcmAgZWFybWFya2VkIGZvciBgbWFuZGF0ZV9pZGAgaW4gYHRva2VuYC4gMCB3aGVuCm5vbmUgaXMgc2V0LgAAAAAAAAhyZXNlcnZlZAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAACw==",
        "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gdGhlIHN1YnNjcmliZXIuIEFsd2F5cyBhdmFpbGFibGU6IHRoZSB2YXVsdApuZXZlciBsb2NrcyBhIGJhbGFuY2UsIHNvIGEgc3Vic2NyaWJlciBjYW4gZXhpdCBhdCBhbnkgdGltZS4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLiBBIHJlc2VydmUKaXMgdGhlIHN1YnNjcmliZXIncyBvd24gZWFybWFy" +
        "ayAoIzI5NSkgYW5kIGBzZXRfcmVzZXJ2ZSguLiwgMClgCnJlbGVhc2VzIGl0IGF0IGFueSB0aW1lLCBzbyByZXNlcnZpbmcgbmV2ZXIgdHJhcHMgZnVuZHM6IGl0IG9ubHkKc3RvcHMgdGhlbSBsZWF2aW5nIGJ5IGFjY2lkZW50IHdoaWxlIGEgbWFuZGF0ZSBpcyBjb3VudGluZyBvbiB0aGVtLgoKV2l0aGluIHRoZSBjb29sZG93biB0aGF0IGZvbGxvd3MgZXZlcnkgZGVwb3NpdCAoIzQzMCksIHdpdGhkcmF3aW5nCmV4YWN0" +
        "bHkgdGhlIGZ1bGwgYmFsYW5jZSBhbHdheXMgcGF5cyBpdCBvdXQsIHdpdGggbm8gZmVlOiB0aGUKc3Vic2NyaWJlcidzIHJlc2VydmVzIGFyZSByZWxlYXNlZCBpbiB0aGUgc2FtZSBjYWxsIGFuZCB0aGUgbWluaW11bQpiYWxhbmNlIGRvZXMgbm90IGFwcGx5LiBBbnkgb3RoZXIgYW1vdW50IGZvbGxvd3MgdGhlIHVzdWFsIHJ1bGVzLgpUaGUgY28tc2lnbmVyIGFuZCByYXRlLWxpbWl0IHByb3RlY3Rpb25zIHN0YXkgaW4g" +
        "Zm9yY2UgdGhyb3VnaG91dC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLiBBYm92ZSB0aGUgbGFyZ2Utd2l0aGRyYXdhbAp0aHJlc2hvbGQsIGEgYHVzZXJgIHdpdGggYSBjby1zaWduZXIgYWxzbyBuZWVkcyB0aGUgY28tc2lnbmVyJ3MKYXV0aG9yaXphdGlvbiBmb3IgdGhpcyBleGFjdCBjYWxsICgjNDMzKS4KCiMgRXZlbnRzCkVtaXRzIFtgV2l0aGRyYXdgXSwgcHJlY2VkZWQgYnkgW2BD" +
        "b29sZG93bldpdGhkcmF3YWxgXSBmb3IgYSBmdWxsCndpdGhkcmF3YWwgd2l0aGluIHRoZSBjb29sZG93bi4KCiMgRXJyb3JzAAAACHdpdGhkcmF3AAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAW9XaGV0aGVyIGBkZWJpdF9tYW5kYXRlKHVzZXIsIHRva2VuLCBtYW5kYXRlX2lkLCBfLCBhbW91bnQpYCB3b3VsZApzdWNjZWVkIHJpZ2h0IG5vdyBvbiBiYWxhbmNlIGFuZCBzcGVuZC1saW1pdCBncm91bmRzOiB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhlIG1hbmRhdGUncyByZXNlcnZlIGNvdmVycyBgYW1vdW50YCwgYW5kCnRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQgaGFzIHJvb20gZm9y" +
        "IGl0LiBSZWFkcyBzdG9yYWdlIG9ubHkuCgpUaGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IHVzZXMgdGhpcyB0byBwcm92ZSBvbiBjaGFpbiB0aGF0IGEgZHVlCmNoYXJnZSB3b3VsZCBmYWlsIGJlZm9yZSBmbGFnZ2luZyBpdCAoIzI5NikuAAAAAAljYW5fZGViaXQAAAAAAAAEAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAB" +
        "AAAAAQ==",
        "AAAAAAAAAQJUaGUgbW9zdCBgZGViaXRfbWFuZGF0ZWAgY291bGQgdGFrZSBmb3IgYG1hbmRhdGVfaWRgIHJpZ2h0IG5vdzogdGhlCnVucmVzZXJ2ZWQgYmFsYW5jZSBwbHVzIHRoZSBtYW5kYXRlJ3Mgb3duIHJlc2VydmUsIGxpbWl0ZWQgYnkgd2hhdAppcyBsZWZ0IG9mIHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQuIE5ldmVyIG5lZ2F0aXZlLgoKVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBzaXplcyBwYXJ0aWFs" +
        "IGNoYXJnZXMgd2l0aCB0aGlzICgjNDI5KS4AAAAAAAlkZWJpdGFibGUAAAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAAs=",
        "AAAAAAAABABTd2VlcCBhIHN1Yi10aHJlc2hvbGQgbGVmdG92ZXIgYmFsYW5jZSBiYWNrIHRvIHRoZSBzdWJzY3JpYmVyLgoKQWZ0ZXIgYSBtYW5kYXRlIGVuZHMgb3IgYSBjaGFyZ2Ugc2V0dGxlcywgYSBiYWxhbmNlIHRvbyBzbWFsbCB0bwpmdW5kIGFub3RoZXIgcGVyaW9kIGNhbiBzaXQgc3RyYW5kZWQ6IHdpdGhkcmF3aW5nIGl0IHRha2VzIHRoZQpzYW1lIGNhbGwgYXMgd2l0aGRyYXdpbmcgYSBmb3J0dW5lLCBhbmQg" +
        "YSBjbGllbnQgYXV0b21hdGluZwpjbGVhbnVwIGRvZXMgbm90IHdhbnQgdG8gZXhpdCBhIHZhdWx0IHRoYXQgdHVybmVkIG91dCB0byBiZQpmdW5kZWQgYWZ0ZXIgYWxsLiBUaGlzIHRha2VzIHRoZSB3aG9sZSB1bnJlc2VydmVkIGJhbGFuY2UgaW4gb25lCmNhbGwsIGJ1dCBvbmx5IHdoaWxlIGl0IGlzIGF0IG1vc3QgYHRocmVzaG9sZGAg4oCUIHRoZSBsYXJnZXN0CmFtb3VudCB0aGUgY2FsbGVyIGlzIHdpbGxpbmcgdG8g" +
        "Y2FsbCBkdXN0LCBpbiB0aGUgdG9rZW4ncwpzbWFsbGVzdCB1bml0LiBBYm92ZSB0aGF0IGl0IHJlZnVzZXMgYW5kIG1vdmVzIG5vdGhpbmcsIHNvIHRoZQpndWFyZCBpcyBjaGVja2VkIGFnYWluc3QgdGhlIGJhbGFuY2UgYXQgZXhlY3V0aW9uIHRpbWUsIG5vdCB0aGUKYmFsYW5jZSB0aGUgY2FsbGVyIHJlYWQgZWFybGllci4KClJlc2VydmVkIGZ1bmRzIGFyZSBuZXZlciBzd2VwdDogYSByZXNlcnZlIHN0YXlzIGJlaGlu" +
        "ZCBleGFjdGx5CmFzIHdpdGggW2BWYXVsdDo6d2l0aGRyYXdfYWxsYF0sIGFuZCB0aGUgdGhyZXNob2xkIGFwcGxpZXMgdG8gdGhlCnVucmVzZXJ2ZWQgcGFydCBvbmx5LiBUaGUgYWRtaW4ncyBtaW5pbXVtIGJhbGFuY2UgKCM0MzIpIGRvZXMKbm90IGFwcGx5LCBmb3IgdGhlIHNhbWUgcmVhc29uIGl0IGRvZXMgbm90IGFwcGx5IHRvCmB3aXRoZHJhd19hbGxgOiB0aGlzIGlzIGEgZGVsaWJlcmF0ZSBleGl0IG9mIHdoYXQg" +
        "aXMgbGVmdCwgYW5kCmEgbWluaW11bSB3b3VsZCBzdHJhbmQgcHJlY2lzZWx5IHRoZSBkdXN0IHRoaXMgZXhpc3RzIHRvIGNsAAAACnN3ZWVwX2R1c3QAAAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAPtXaGV0aGVyIGB1c2VyYCBtYXkgZGVwb3NpdCBgdG9rZW5gIGludG8gdGhlIHZhdWx0LiBSZXR1cm5zIGB0cnVlYAp3aGVuIG5vIGFsbG93bGlzdCByZXN0cmljdHMgZGVwb3NpdHMsIG9yIHdoZW4gYHRva2VuYCBpcyBvbiB0aGUKYWN0aXZlIGFsbG93bGlzdC4gVGhpcyBpcyBhIGNvbnZlbmllbmNlIHZpZXcgc28gY2FsbGVycyBkbyBub3QKbmVlZCB0byByZWFkIGJvdGggYGFsbG93bGlzdF9lbmFibGVkYCBh" +
        "bmQgYHRva2VuX2FsbG93ZWRgLgAAAAALY2FuX2RlcG9zaXQAAAAAAgAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAB",
        "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IHR3byByZWNpcGllbnRzIGZyb20gdGhhdCBkZWJpdC4KCmBjaGFyZ2VgIHNwbGl0cyBldmVyeSBzZXR0bGVtZW50IGludG8gYSBtZXJjaGFudCBzaGFyZSBhbmQgYSBwcm90b2NvbApmZWUuIFNldHRsaW5nIHRoYXQgd2l0aCB0d28gYGRlYml0YCBjYWxscyByZXBlYXRlZCB0aGUgYXV0aG9yaXphdGlvbgpjaGVjaywgdGhlIGBTdWJzY3JpcHRpb25gIHJl" +
        "YWQgYW5kIHRoZSBiYWxhbmNlIHJlYWQgYW5kIHdyaXRlIGZvciB0aGUKc2FtZSB0b3RhbC4gYGRlYml0X3NwbGl0YCBwZXJmb3JtcyB0aGVtIG9uY2UsIHRoZW4gbWFrZXMgdGhlIHNhbWUgdHdvCnRva2VuIHRyYW5zZmVycyBhbmQgZW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZywgd2l0aCB0aGUKcnVubmluZyBiYWxhbmNlcyB0d28gc2VxdWVudGlhbCBgZGViaXRgIGNhbGxzIHdvdWxkIGhhdmUgcmVw" +
        "b3J0ZWQ6CnRoZSBmaXJzdCBldmVudCBjYXJyaWVzIHRoZSBiYWxhbmNlIGFmdGVyIGBhbW91bnRfYWAsIHRoZSBzZWNvbmQgdGhlCmJhbGFuY2UgYWZ0ZXIgYm90aCBsZWdzLgoKYGFtb3VudF9hYCBtdXN0IGJlIHBvc2l0aXZlLCBsaWtlIGBkZWJpdGAuIGBhbW91bnRfYmAgbWF5IGJlIHplcm86IGEKc2V0dGxlbWVudCB3aXRoIG5vIHByb3RvY29sIGZlZSB0aGVuIGhhcyBhIHNpbmdsZSBsZWcgYW5kIGVtaXRzIGEKc2lu" +
        "Z2xlIFtgRGViaXRgXSwgZXhhY3RseSBhcyBvbmUgYGRlYml0YCBjYWxsIHdvdWxkIGhhdmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2Ny" +
        "aXB0aW9uIGNvbnRyYWN0IGlzCnNldCwgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnRfYSA8PSAwYCBvciBgAAAAC2RlYml0X3NwbGl0AAAAAAYAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABHRvX2EAAAATAAAAAAAAAAhhbW91bnRfYQAAAAsAAAAAAAAABHRvX2IAAAATAAAAAAAAAAhhbW91bnRfYgAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADhUaGUgZGVwb3NpdCBjYXAgZm9yICh1c2VyLCB0b2tlbikuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAtkZXBvc2l0X2NhcAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAABABEZXBvc2l0IGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSBgb3BlcmF0b3JgJ3Mgd2FsbGV0IGludG8KYHN1YnNjcmliZXJgJ3MgdmF1bHQgYmFsYW5jZSAoIzQzMSkuIE9ubHkgdGhlIG9wZXJhdG9yIHRoZQpzdWJzY3JpYmVyIGRlc2lnbmF0ZWQgd2l0aCBbYFZhdWx0OjpzZXRfb3BlcmF0b3JgXSBtYXkgY2FsbCB0aGlzOgp0aGUgb3BlcmF0b3IgaXMgYSBwZXItc3Vic2NyaWJlciBzZXR0aW5nLCBub3QgYSBn" +
        "bG9iYWwgcm9sZS4KCkFwcGxpZXMgdGhlIHNhbWUgYWxsb3dsaXN0LCBkZXBvc2l0LWNhcCBhbmQgcGVyLXdpbmRvdyBvcGVyYXRpb24KY2hlY2tzIGFzIGBkZXBvc2l0YCwgYWxsIGp1ZGdlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyLCBzbyBmdW5kaW5nCm9uIHNvbWVvbmUncyBiZWhhbGYgY2Fubm90IGJ5cGFzcyB0aGVtLiBSZXN0cmljdGluZyB0aGUgcGF5ZXIgdG8KdGhlIGRlc2lnbmF0ZWQgb3BlcmF0b3IgYWxzbyBz" +
        "dG9wcyBhIHN0cmFuZ2VyIGZyb20gc3BlbmRpbmcgYQpzdWJzY3JpYmVyJ3MgZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb24gYnVkZ2V0ICgjMzE0KSB3aXRoIGR1c3QKZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBvcGVyYXRvcmAuIFRoZSBzdWJzY3JpYmVyIGRvZXMgbm90CnNpZ247IHRoZXkgY29uc2VudGVkIHdoZW4gdGhleSBkZXNpZ25hdGVkIHRoZSBvcGVyYXRvci4KCiMgRXZl" +
        "bnRzCkVtaXRzIFtgRGVsZWdhdGVkRGVwb3NpdGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RPcGVyYXRvcmBdIGlmIGBvcGVyYXRvcmAgaXMgbm90IGBzdWJzY3JpYmVyYCdzCmRlc2lnbmF0ZWQgb3BlcmF0b3IsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLApbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXSBpZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAK" +
        "aXMgbm90IGFsbG93ZWQsIFtgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkCmV4Y2VlAAAAC2RlcG9zaXRfZm9yAAAAAAQAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAF9UaGUgbWluaW11bSBiYWxhbmNlIGEgYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gIG11c3QgbGVhdmUKYmVoaW5kICgjNDMyKS4gMCBtZWFucyBubyBtaW5pbXVtLgAAAAALbWluX2JhbGFuY2UAAAAAAAAAAAEAAAAL",
        "AAAAAAAABABFYXJtYXJrIGBhbW91bnRgIG9mIHRoZSBzdWJzY3JpYmVyJ3MgYHRva2VuYCBiYWxhbmNlIGZvciBvbmUKbWFuZGF0ZSAoIzI5NSksIHJlcGxhY2luZyBhbnkgcmVzZXJ2ZSBpdCBhbHJlYWR5IGhhZC4gYDBgIHJlbGVhc2VzCnRoZSByZXNlcnZlLgoKV2hpbGUgcmVzZXJ2ZWQsIHRob3NlIGZ1bmRzIGNhbiBiZSBzcGVudCBvbmx5IGJ5IGBtYW5kYXRlX2lkYCdzCm93biBjaGFyZ2VzICh0aHJvdWdoIGBkZWJp" +
        "dF9tYW5kYXRlYCAvIGBkZWJpdF9zcGxpdF9tYW5kYXRlYCwgd2hpY2gKZHJhdyB0aGUgcmVzZXJ2ZSBkb3duIGZpcnN0KS4gT3RoZXIgbWFuZGF0ZXMnIGRlYml0cywgcGxhaW4KYGRlYml0YC9gZGViaXRfc3BsaXRgLCBgd2l0aGRyYXdgIGFuZCBgd2l0aGRyYXdfYWxsYCBzZWUgb25seSB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlLiBUaGUgc3Vic2NyaWJlciBjYW4gcmVsZWFzZSBhIHJlc2VydmUgYXQgYW55CnRpbWUsIHNv" +
        "IGEgcmVzZXJ2ZSBuZXZlciB0cmFwcyBmdW5kcy4KClRoZSB2YXVsdCBkb2VzIG5vdCBrbm93IG1hbmRhdGVzOiBgbWFuZGF0ZV9pZGAgaXMgdGhlIHN1YnNjcmlwdGlvbgpjb250cmFjdCdzIGlkLCB3aGljaCB0aGF0IGNvbnRyYWN0IHBhc3NlcyBvbiBldmVyeSBtYW5kYXRlIGRlYml0LgpSZXNlcnZpbmcgZm9yIGFuIGlkIHRoYXQgaXMgbm90IHRoZSBzdWJzY3JpYmVyJ3Mgb3duIG1hbmRhdGUgb25seQpldmVyIHdpdGho" +
        "b2xkcyB0aGUgc3Vic2NyaWJlcidzIG1vbmV5IGZyb20gdGhlbXNlbHZlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BSZXNlcnZlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDwgMGAsCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwg" +
        "cmVzZXJ2ZQpmb3IgYHRva2VuYCB3b3VsZCBleGNlZWQgdGhlaXIgYmFsYW5jZSwgb3IKW2BFcnJvcjo6UmVzZXJ2ZUNhcEV4AAAAC3NldF9yZXNlcnZlAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAD9UaGUgdXNlcidzIHN0b3JlZCBzcGVuZGluZyBsaW1pdC4gYGFtb3VudCA9PSAwYCBtZWFucyBubyBsaW1pdC4AAAAAC3NwZW5kX2xpbWl0AAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAH0AAAAApTcGVuZExpbWl0AAA=",
        "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gYSBkZXN0aW5hdGlvbiBjaG9zZW4gYnkgdGhlIHN1YnNjcmliZXIuCgpJZGVudGljYWwgdG8gW2BWYXVsdDo6d2l0aGRyYXdgXSBleGNlcHQgdGhhdCB0aGUgdG9rZW5zIGFyZSBzZW50IHRvCmB0b2AgaW5zdGVhZCBvZiB0aGUgY2FsbGVyLiBPbmx5IGB1c2VyYCBhdXRob3JpemVzOiBgdG9gIGlzIGEKZGVzdGluYXRpb24sIG5vdCBhIHNlY29uZCBzaWduZXIs" +
        "IHNvIGZ1bmRzIGNhbiBiZSBzd2VwdCB0byBhCmN1c3RvZHksIGhhcmR3YXJlIG9yIHRyZWFzdXJ5IGFkZHJlc3Mgd2l0aG91dCBnaXZpbmcgdGhhdCBhZGRyZXNzCmF1dGhvcml0eSBvdmVyIHRoZSB2YXVsdC4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLCBleGFjdGx5IGFzCndpdGggYHdpdGhkcmF3YC4gQSBkZXN0aW5hdGlvbiBtYXkgYmUgYHVzZXJgIGl0c2Vs" +
        "ZiwgaW4gd2hpY2ggY2FzZQp0aGlzIGJlaGF2ZXMgbGlrZSBgd2l0aGRyYXdgIGJ1dCByZXBvcnRzIFtgV2l0aGRyYXdUb2BdLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgdXNlcmAuIGB0b2AgbmVlZHMgbm8gYXV0aG9yaXphdGlvbi4KQWJvdmUgdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28KbmVlZHMgdGhlIGNvLXNpZ25lcidzIGF1" +
        "dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3VG9gXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsCltgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXSBpZiBgYW1vdW50YCBleGNlZWRzIHRoZSB1c2VyJ3MKdW5yZXNlcnZlZCBiYWxhbmNlLCBbYEVycm9yOjpCZWxvd01pbkJhbGFuY2Vg" +
        "XSBpZiB0aGUgd2l0aGRyYXdhbAp3b3VsZCBsZWF2ZSBsZXNzIHRoYW4gW2BWYXVsdDo6bWluX2JhbGFuY2VgXSAoIzQzMiksAAAAC3dpdGhkcmF3X3RvAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMgb25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVz" +
        "cyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3IuAAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJ" +
        "bmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAldEZXNpZ25hdGUgdGhlIGFjY291bnQgYWxsb3dlZCB0byBkZXBvc2l0IGludG8gYHN1YnNjcmliZXJgJ3MgdmF1bHQKYmFsYW5jZSBvbiB0aGVpciBiZWhhbGYgd2l0aCBgZGVwb3NpdF9mb3JgICgjNDMxKSwgZm9yIGV4YW1wbGUgYQpjdXN0b2R5IHdhbGxldCB0aGF0IHRvcHMgdGhlIHN1YnNjcmliZXIgdXAuIEVhY2ggc3Vic2NyaWJlciBoYXMgYXQKbW9zdCBvbmUgb3BlcmF0b3I7IGEgbmV3IGRlc2lnbmF0" +
        "aW9uIHJlcGxhY2VzIHRoZSBvbGQgb25lIGFuZApgTm9uZWAgcmVtb3ZlcyBpdC4KCkFuIG9wZXJhdG9yIGNhbiBvbmx5IGFkZCBmdW5kcy4gSXQgY2Fubm90IHdpdGhkcmF3LCByZXNlcnZlIG9yCmNoYW5nZSBsaW1pdHMsIHNvIGRlc2lnbmF0aW5nIG9uZSBuZXZlciBwdXRzIHRoZSBiYWxhbmNlIGF0IHJpc2suCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVt" +
        "aXRzIFtgT3BlcmF0b3JTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgb3BlcmF0b3JgIGlzIHRoZSBzdWJzY3JpYmVyCml0c2VsZiBvciB0aGlzIHZhdWx0IGNvbnRyYWN0LgAAAAAMc2V0X29wZXJhdG9yAAAAAgAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAp9SZXBsYWNlIHNldmVyYWwgbWFuZGF0ZSByZXNlcnZlcyB3aGlsZSB3cml0aW5nIHRoZSBhZ2dyZWdhdGUKcmVzZXJ2ZWQgdG90YWwgb25seSBvbmNlLiBFbnRyaWVzIGFyZSB2YWxpZGF0ZWQgYmVmb3JlIGFueSB3cml0ZS4KCkR1cGxpY2F0ZSBtYW5kYXRlIElEcyBhcmUgcmVqZWN0ZWQ7IGNhbGxlcnMgc2hvdWxkIHN1cHBseSB0aGUgZmluYWwKZGVzaXJlZCBhbW91bnQgZm9yIGVhY2ggbWFuZGF0ZSBleGFj" +
        "dGx5IG9uY2UuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGB1c2VyYC4KCiMgRXZlbnRzCkVtaXRzIG9uZSBbYFJlc2VydmVTZXRgXSBwZXIgdXBkYXRlLCBpbiBpbnB1dCBvcmRlci4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6RW1wdHlSZXNlcnZlQmF0Y2hgXSBmb3IgYW4gZW1wdHkgYmF0Y2gsCltgRXJyb3I6OlJlc2VydmVCYXRjaFRvb0xhcmdlYF0gYWJvdmUgW2BNQVhfUkVTRVJWRV9VUERB" +
        "VEVTYF0sCltgRXJyb3I6OkR1cGxpY2F0ZVJlc2VydmVgXSBmb3IgcmVwZWF0ZWQgbWFuZGF0ZSBJRHMsCltgRXJyb3I6OkludmFsaWRBbW91bnRgXSBmb3IgYSBuZWdhdGl2ZSBhbW91bnQsIG9yCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSByZXN1bHRpbmcgYWdncmVnYXRlIGV4Y2VlZHMKdGhlIHVzZXIncyBiYWxhbmNlLgAAAAAMc2V0X3Jlc2VydmVzAAAAAwAAAAAAAAAEdXNlcgAAABMAAAAA" +
        "AAAABXRva2VuAAAAAAAAEwAAAAAAAAAHdXBkYXRlcwAAAAPqAAAH0AAAAA1SZXNlcnZlVXBkYXRlAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEZBZGRyZXNzIG9mIHRoZSBzdWJzY3JpcHRpb24gY29udHJhY3QgY3VycmVudGx5IGFsbG93ZWQgdG8gZGViaXQgZnVuZHMuAAAAAAAMc3Vic2NyaXB0aW9uAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAARFSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRoZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZv" +
        "ciB0cmFuc3BhcmVuY3kuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAMdXBncmFkZV93YXNtAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABXaXRoZHJhdyB0aGUgZW50aXJlIGJhbGFuY2UgaW4gb25lIGNhbGwuCgpFeGl0aW5nIG11c3Qgbm90IGJlIGEgcmFjZTogd2l0aCBgd2l0aGRyYXdgLCBhIGNoYXJnZSB0aGF0IHNldHRsZXMKYmV0d2VlbiByZWFkaW5nIHRoZSBiYWxhbmNlIGFuZCB3aXRoZHJhd2luZyBtYWtlcyB0aGUgd2l0aGRyYXcgZmFpbAp3aXRoIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXS4gVGhpcyB0YWtlcyB3aGF0ZXZl" +
        "ciBpcyB0aGVyZQppbnN0ZWFkLCBzbyBhIHN1YnNjcmliZXIgbGVhdmluZyB0aGUgcHJvdG9jb2wgY2Fubm90IGJlIHRod2FydGVkIGJ5CmEga2VlcGVyLgoKIkVudGlyZSIgbWVhbnMgZXZlcnl0aGluZyBub3QgcmVzZXJ2ZWQgZm9yIGEgbWFuZGF0ZSAoIzI5NSk6IGEKcmVzZXJ2ZSBzdGF5cyBiZWhpbmQgdW50aWwgdGhlIHN1YnNjcmliZXIgcmVsZWFzZXMgaXQgd2l0aApgc2V0X3Jlc2VydmUoLi4sIDApYCwgYWZ0ZXIg" +
        "d2hpY2ggdGhpcyB0YWtlcyB0aGUgcmVzdC4KClRoZSBhZG1pbidzIG1pbmltdW0gYmFsYW5jZSAoIzQzMikgZG9lcyBub3QgYXBwbHkgaGVyZTogaXQgZ3VhcmRzCnBhcnRpYWwgd2l0aGRyYXdhbHMgYWdhaW5zdCBsZWF2aW5nIGEgY3ljbGUgdW5mdW5kZWQsIHdoaWxlIHRoaXMgaXMKdGhlIGRlbGliZXJhdGUgZnVsbCBleGl0IHRoZSB2YXVsdCBhbHdheXMgZ3VhcmFudGVlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3Jp" +
        "emF0aW9uIGZyb20gYHVzZXJgLiBXaGVuIHRoZSBhbW91bnQgdGFrZW4gaXMgYWJvdmUKdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28gbmVlZHMKdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YF0gZm9yIGEgbm9uLWVtcHR5IGJhbGFuY2UsIGFuZCBub3Ro" +
        "aW5nIGF0IGFsbCBmb3IgYW4KZW1wdHkgb25lLgoKIyBFcnJvcnMKTmV2ZXIgZmFpbHMgb24gdGhlIGJhbGFuY2UgaXRzZWxmAAAADHdpdGhkcmF3X2FsbAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABSdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpgcmVzZXJ2ZV9jYXBfYnBzYCBpcyBm" +
        "aXhlZCBoZXJlLCBpbiBiYXNpcyBwb2ludHMgb2YgYSBzdWJzY3JpYmVyJ3MKYmFsYW5jZTogdGhlIGxhcmdlc3Qgc2hhcmUgdGhhdCBtYXkgYmUgZWFybWFya2VkIGFzIHJlc2VydmVzIGFjcm9zcwphbGwgb2YgdGhlaXIgbWFuZGF0ZXMgKCMzNDgpLiBgOV8wMDBgIGtlZXBzIDEwJSBmcmVlLCBgMGAgZm9yYmlkcwpyZXNlcnZlcyBlbnRpcmVseSBhbmQgYDEwXzAwMGAgYWxsb3dzIHJlc2VydmluZyB0aGUgd2hvbGUgYmFs" +
        "YW5jZS4KCmBjb29sZG93bl9sZWRnZXJzYCBpcyBhbHNvIGZpeGVkIGhlcmU6IGhvdyBtYW55IGxlZGdlcnMgYWZ0ZXIgZWFjaApkZXBvc2l0IGEgc3Vic2NyaWJlciBtYXkgdGFrZSB0aGVpciBmdWxsIGJhbGFuY2UgYmFjaywgcmVzZXJ2ZXMKaW5jbHVkZWQgKCM0MzApLiBbYERFRkFVTFRfQ09PTERPV05fTEVER0VSU2BdIGlzIDI0IGhvdXJzIGFuZCBgMGAKdHVybnMgdGhlIHdpbmRvdyBvZmYuCgpgcmVjb3ZlcnlfYWRk" +
        "cmVzc2VzYCwgYHJlY292ZXJ5X3RocmVzaG9sZGAgYW5kIGByZWNvdmVyeV9kZWxheV9zZWNzYApjb25maWd1cmUgb3B0aW9uYWwgc29jaWFsIHJlY292ZXJ5IG9mIHRoZSBvd25lciByb2xlICgjNTA2KS4gQW4KZW1wdHkgYWRkcmVzcyBsaXN0IGRpc2FibGVzIHJlY292ZXJ5IGFuZCByZXF1aXJlcyBib3RoIHRoZQp0aHJlc2hvbGQgYW5kIGRlbGF5IHRvIGJlIDAuIE90aGVyd2lzZSBhdCBsZWFzdCBgcmVjb3ZlcnlfdGhy" +
        "ZXNob2xkYApvZiB0aGUgZGlzdGluY3QgYWRkcmVzc2VzIG11c3QgYXV0aG9yaXplIGEgcmVjb3ZlcnksIGFuZCB0aGUKcmVjAAAADV9fY29uc3RydWN0b3IAAAAAAAAGAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAD3Jlc2VydmVfY2FwX2JwcwAAAAAEAAAAAAAAABBjb29sZG93bl9sZWRnZXJzAAAABAAAAAAAAAAScmVjb3ZlcnlfYWRkcmVzc2VzAAAAAAPqAAAAEwAAAAAAAAAScmVjb3ZlcnlfdGhyZXNob2xkAAAAAAAE" +
        "AAAAAAAAABNyZWNvdmVyeV9kZWxheV9zZWNzAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAhJEZWJpdCBhIHN1YnNjcmliZXIgb24gYmVoYWxmIG9mIG9uZSBtYW5kYXRlICgjMjk1KS4KCklkZW50aWNhbCB0byBbYFZhdWx0OjpkZWJpdGBdLCBleGNlcHQgdGhhdCBgbWFuZGF0ZV9pZGAncyBvd24KcmVzZXJ2ZSBpcyBzcGVuZGFibGUgdG9vIGFuZCBpcyBkcmF3biBkb3duIGZpcnN0OiB0aGUgbWFuZGF0ZSBjYW4Kc3BlbmQgaXRzIHJlc2VydmUgcGx1cyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlLCB3aGls" +
        "ZSBldmVyeSBvdGhlcgptYW5kYXRlJ3MgcmVzZXJ2ZSBzdGF5cyBvdXQgb2YgcmVhY2guCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgW2BEZWJpdGBdLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gbWVhbmluZwpgYW1vdW50YCBl" +
        "eGNlZWRzIHRoZSB1bnJlc2VydmVkIGJhbGFuY2UgcGx1cyB0aGlzIG1hbmRhdGUncyByZXNlcnZlLgAAAAAADWRlYml0X21hbmRhdGUAAAAAAAAFAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAflQcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2FkbWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBo" +
        "b3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEgbGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25m" +
        "aWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAADXByb3Bvc2VfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAALFXaGV0aGVyIGB0b2tlbmAgaXMgb24gdGhlIGFsbG93bGlzdC4gV2hlbiBhIG5vbi1lbXB0eSBhbGxvd2xpc3QKKCM0MjEpIGlzIGNvbmZpZ3VyZWQgaXQgaXMgYXV0aG9yaXRhdGl2ZTsgb3RoZXJ3aXNlIHRoZSBsZWdhY3kKcGVyLXRva2VuIGZsYWcgaXMgcmVhZCAoYWJzZW50IG1lYW5zIG5vdCBhbGxvd2VkKS4AAAAAAAANdG9rZW5fYWxsb3dlZAAAAAAAAAEAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAB",
        "AAAAAAAAAf9BbW91bnQgdGhlIHN1YnNjcmliZXIgd291bGQgbmVlZCB0byBkZXBvc2l0IGZvciBgcGVyaW9kc2AgY2hhcmdlcwpvZiBgY2hhcmdlX2Ftb3VudGAgZWFjaCB1bmRlciBgbWFuZGF0ZV9pZGAuCgpUaGUgYXZhaWxhYmxlIGFtb3VudCBpbmNsdWRlcyB0aGUgbWFuZGF0ZSdzIG93biByZXNlcnZlIGFuZAp1bnJlc2VydmVkIGZ1bmRzLCBidXQgZXhjbHVkZXMgcmVzZXJ2ZXMgYmVsb25naW5nIHRvIG90aGVyIG1h" +
        "bmRhdGVzLgpQYXNzIHRoZSBtYW5kYXRlJ3MgZnJvemVuIHBlci1jaGFyZ2UgYW1vdW50LiBUaGlzIHZpZXcgZG9lcyBub3QKY2hhbmdlIHN0YXRlIG9yIGNoZWNrIHRoZSBtYW5kYXRlJ3MgbGlmZWN5Y2xlIG9yIGNoYXJnZSBjYXBzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGNoYXJnZV9hbW91bnRgIGlzIG5vdCBwb3NpdGl2ZSwKb3IgW2BFcnJvcjo6QW1vdW50T3ZlcmZsb3dg" +
        "XSBpZiB0aGUgdGFyZ2V0IHRvdGFsIG92ZXJmbG93cyBgaTEyOGAuAAAAAA10b3BfdXBfdGFyZ2V0AAAAAAAABQAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAANY2hhcmdlX2Ftb3VudAAAAAAAAAsAAAAAAAAAB3BlcmlvZHMAAAAABAAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAENXaGV0aGVyIGB2YXVsdGAgaXMgdHJ1c3RlZCB0byBjcmVkaXQgYmFsYW5jZXMgaW4gdGhpcyB2YXVsdCAoIzQ4NSkuAAAAAA10cnVzdGVkX3ZhdWx0AAAAAAAAAQAAAAAAAAAFdmF1bHQAAAAAAAATAAAAAQAAAAE=",
        "AAAAAAAAAE9UaGUgY3VycmVudCB0b2tlbiBhbGxvd2xpc3QgKCM0MjEpLiBBbiBlbXB0eSBsaXN0IG1lYW5zIGV2ZXJ5IHRva2VuCmlzIGFsbG93ZWQuAAAAAA5hbGxvd2VkX3Rva2VucwAAAAAAAAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAfBUaGUgYmFsYW5jZSBgdXNlcmAgaGVsZCBpbiBgdG9rZW5gIGF0IGBsZWRnZXJgLCBmcm9tIHRoZSBuZXdlc3QKc25hcHNob3QgdGFrZW4gYXQgb3IgYmVmb3JlIGl0ICgjNDgxKSwgb3IgYE5vbmVgIHdoZW4gbm8gc25hcHNob3QKcmVhY2hlcyB0aGF0IGZhciBiYWNrOiBzbmFwc2hvdHMgd2VyZSBkaXNhYmxlZCwgdGhlIHBhaXIgaGFkIG5vdApjaGFuZ2VkIGJhbGFuY2UgeWV0LCBvciB0aGUgc25hcHNob3Qg" +
        "aGFzIGV4cGlyZWQgb3IgYmVlbiBwcnVuZWQuCgpUaGlzIGlzIHRoZSBiYWxhbmNlIGFzIG9mIHRoYXQgc25hcHNob3QsIG5vdCBhIHJlY29uc3RydWN0aW9uIG9mCmV2ZXJ5IG1vdmVtZW50IHNpbmNlOiBiZXR3ZWVuIHNuYXBzaG90cyB0aGUgYmFsYW5jZSBtYXkgaGF2ZQptb3ZlZCBhbmQgY29tZSBiYWNrLiBbYFZhdWx0OjpiYWxhbmNlX3NuYXBzaG90X2F0YF0gYWxzbyByZXBvcnRzCnRoZSBsZWRnZXIgdGhlIGFuc3dl" +
        "ciB3YXMgYWN0dWFsbHkgdGFrZW4gYXQuAAAADmdldF9iYWxhbmNlX2F0AAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZsZWRnZXIAAAAAAAQAAAABAAAD6AAAAAs=",
        "AAAAAAAAADlUb3RhbCByZXNlcnZlZCBieSBgdXNlcmAgaW4gYHRva2VuYCBhY3Jvc3MgZXZlcnkgbWFuZGF0ZS4AAAAAAAAOcmVzZXJ2ZWRfdG90YWwAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==",
        "AAAAAAAAAWpDYW5jZWwgYSBwZW5kaW5nIHNvY2lhbCByZWNvdmVyeSBkdXJpbmcgaXRzIGRlbGF5ICgjNTA2KS4gT25seSB0aGUKY3VycmVudCB2YXVsdCBvd25lciBtYXkgY2FuY2VsLCBzbyB0aGUgb3duZXIgY2FuIHN0b3AgYSByZWNvdmVyeQp0aGV5IGRpZCBub3QgcmVxdWVzdCB3aGlsZSB0aGVpciBrZXkgaXMgc3RpbGwgYXZhaWxhYmxlLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3Vy" +
        "cmVudCB2YXVsdCBvd25lci4KCiMgRXZlbnRzCkVtaXRzIFtgUmVjb3ZlcnlDYW5jZWxsZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm9QZW5kaW5nUmVjb3ZlcnlgXSBpZiBubyByZWNvdmVyeSBpcyBwZW5kaW5nLgAAAAAAD2NhbmNlbF9yZWNvdmVyeQAAAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAGJUaGUgc29jaWFsLXJlY292ZXJ5IGNvbmZpZ3VyYXRpb24gZml4ZWQgYXQgZGVwbG95bWVudCwgb3IgYE5vbmVgCndoZW4gcmVjb3ZlcnkgaXMgZGlzYWJsZWQgKCM1MDYpLgAAAAAAD3JlY292ZXJ5X2NvbmZpZwAAAAAAAAAAAQAAA+gAAAfQAAAADlJlY292ZXJ5Q29uZmlnAAA=",
        "AAAAAAAAAIBUaGUgbGFyZ2VzdCBzaGFyZSBvZiBhIHN1YnNjcmliZXIncyBiYWxhbmNlIHRoYXQgbWF5IGJlIHJlc2VydmVkLAppbiBiYXNpcyBwb2ludHMsIGFzIGZpeGVkIHdoZW4gdGhpcyB2YXVsdCB3YXMgZGVwbG95ZWQgKCMzNDgpLgAAAA9yZXNlcnZlX2NhcF9icHMAAAAAAAAAAAEAAAAE",
        "AAAAAAAAA21DYXAgaG93IG11Y2ggYSBzdWJzY3JpYmVyIG1heSBob2xkIGZvciBvbmUgdG9rZW4uCgpXaGlsZSB0aGUgcHJvdG9jb2wgaXMgdW5hdWRpdGVkLCB0aGUgY29zdCBvZiBhIGJ1ZyBncm93cyB3aXRoIHRoZQphbW91bnQgb2Ygc3Vic2NyaWJlciBmdW5kcyB0aGUgdmF1bHQgY2FuIGhvbGQsIHNvIHRoZSBhZG1pbiBjYW4gY2FwCnRoZSBiYWxhbmNlIGEgc3Vic2NyaWJlciBtYXkga2VlcCBwZXIgdG9rZW4uIFRo" +
        "ZSBjYXAgaXMgcGVyCih1c2VyLCB0b2tlbik6IG9uZSBzdWJzY3JpYmVyJ3MgY2FwIG5ldmVyIGFmZmVjdHMgYW5vdGhlci4KCkEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCB3aGljaCBpcyB0aGUgZGVmYXVsdCBhbmQgd2hhdCBhbgpleGlzdGluZyBkZXBsb3ltZW50IHJ1bnMgd2l0aCB1bnRpbCBhbiBhZG1pbiBzZXRzIGEgY2FwLgoKVGhlIGNhcCBvbmx5IGdhdGVzIG5ldyBkZXBvc2l0cy4gQSBiYWxhbmNlIHRoYXQg" +
        "aXMgYWxyZWFkeSBhYm92ZSBhCm5ld2x5IHNldCBjYXAgY2FuIHN0aWxsIGJlIHdpdGhkcmF3biwgYW5kIGNhbiBzdGlsbCBiZSBkZWJpdGVkIGJ5IHRoZQpzdWJzY3JpcHRpb24gY29udHJhY3Q6IHRoZSBjYXAgbGltaXRzIGhvdyBtdWNoIGNhbiBiZSBhZGRlZCwgYW5kCm5ldmVyIHRyYXBzIGZ1bmRzLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpF" +
        "bWl0cyBbYERlcG9zaXRDYXBTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLCBvcgpbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGFtb3VudCA8IDBgLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAAD3NldF9kZXBvc2l0X2NhcAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91" +
        "bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAwVTZXQgdGhlIG1pbmltdW0gYmFsYW5jZSBhIHN1YnNjcmliZXIgbXVzdCBrZWVwLCBwZXIgdG9rZW4sIGFmdGVyIGEKYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gICgjNDMyKSwgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KVGhlIHBvaW50IGlzIHRvIGxlYXZlIGF0IGxlYXN0IG9uZSBiaWxsaW5nIGN5Y2xlIGNvdmVyZWQuIDAsIHRoZQpkZWZhdWx0LCBkaXNhYmxlcyB0aGUgY2hlY2sgKHRoZSBo" +
        "aXN0b3JpY2FsIGJlaGF2aW91cikuCgpUaGUgbWluaW11bSBvbmx5IGJsb2NrcyBwYXJ0aWFsIHdpdGhkcmF3YWxzLiBgd2l0aGRyYXdfYWxsYCBzdGF5cwp0aGUgc3Vic2NyaWJlcidzIGd1YXJhbnRlZWQgZnVsbCBleGl0LCBzbyB0aGUgdmF1bHQgc3RpbGwgbmV2ZXIKbG9ja3MgZnVuZHM7IGRlYml0cyBieSB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFyZSBub3QgYWZmZWN0ZWQKZWl0aGVyLgoKIyBBdXRoClJlcXVp" +
        "cmVzIGF1dGhvcml6YXRpb24gZnJvbSBgYWRtaW5gLCB3aGljaCBtdXN0IGJlIHRoZSBjb25maWd1cmVkCmFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BNaW5CYWxhbmNlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BF" +
        "cnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBtaW4gPCAwYC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAAAA9zZXRfbWluX2JhbGFuY2UAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAANtaW4AAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAatTZXQgb3IgcmVwbGFjZSBhIHBlci1wZXJpb2QgY2VpbGluZyBvbiB0b3RhbCBkZWJpdHMgZm9yCmAodXNlciwgdG9rZW4pYCwgYWNyb3NzIGFsbCBvZiB0aGUgdXNlcidzIG1hbmRhdGVzIGluIHRoYXQgdG9rZW4uCk9ubHkgdGhlIHVzZXIgdGhlbXNlbGYgY2FuIHNldCBpdCwgYW5kIGl0IGNhbiBvbmx5IG1ha2UgY2hhcmdlcwpmYWlsIOKAlCBpdCBuZXZlciBtb3ZlcyBmdW5kcyBhbmQgbmV2ZXIgYmxvY2tz" +
        "IGB3aXRoZHJhd2AuCgpgYW1vdW50ID09IDBgIGRpc2FibGVzIHRoZSBsaW1pdCBhbmQgY2xlYXJzIHRoZSB3aW5kb3cgdHJhY2tlci4KV2hlbiBhIG5ldyBsaW1pdCBpcyBzZXQsIHRoZSB3aW5kb3cgdHJhY2tlciBpcyBjbGVhcmVkIHRvbywgc28gdGhlCm5ldyBjZWlsaW5nIGlzIGp1ZGdlZCBvbiB1c2FnZSBmcm9tIHRoaXMgcG9pbnQgb24uAAAAAA9zZXRfc3BlbmRfbGltaXQAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAA" +
        "AAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAt3aW5kb3dfc2VjcwAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5kIHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dh" +
        "c21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA",
        "AAAAAAAAAGhMZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggYHVzZXJgJ3MgY3VycmVudCBleGl0IHdpbmRvdyBmb3IgYHRva2VuYApjbG9zZXMgKCM0MzApLCBvciAwIHdoZW4gbm9uZSBpcyBvcGVuLgAAABBjb29sZG93bl9lbmRzX2F0AAAAAgAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAE",
        "AAAAAAAAAF1MZW5ndGggb2YgdGhlIGZlZS1mcmVlIGV4aXQgd2luZG93IGFmdGVyIGEgZGVwb3NpdCwgaW4gbGVkZ2VycwooIzQzMCkuIDAgbWVhbnMgdGhlcmUgaXMgbm9uZS4AAAAAAAAQY29vbGRvd25fbGVkZ2VycwAAAAAAAAABAAAABA==",
        "AAAAAAAAADpUaGUgcmVjb3ZlcnkgcmVxdWVzdCB3YWl0aW5nIGZvciBpdHMgZGVsYXksIGlmIGFueSAoIzUwNikuAAAAAAAQcGVuZGluZ19yZWNvdmVyeQAAAAAAAAABAAAD6AAAB9AAAAAPUGVuZGluZ1JlY292ZXJ5AA==",
        "AAAAAAAAArJQb2ludCB0aGUgdmF1bHQgYXQgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBhbGxvd2VkIHRvIGRlYml0IGl0LgoKVGhpcyBpcyBvbmUtdGltZSBmaXhlZCB3aXJpbmcgKCMyMTIpOiB0aGUgZmlyc3Qgc3VjY2Vzc2Z1bCBjYWxsCnJlY29yZHMgdGhlIG9ubHkgY29udHJhY3QgYWxsb3dlZCB0byBkZWJpdCB0aGlzIHZhdWx0LCBhbmQgZXZlcnkKbGF0ZXIgY2FsbCBmYWlscyB3aXRoIFtgRXJyb3I6OlN1YnNj" +
        "cmlwdGlvbkFscmVhZHlTZXRgXS4gQSB2YXVsdAphZG1pbiB0aGVyZWZvcmUgY2Fubm90IHJlcG9pbnQgZGViaXRzIGF0IGEgY29udHJhY3QgdGhleSBjb250cm9sIHRvCmRyYWluIHN1YnNjcmliZXIgYmFsYW5jZXMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSBjb250cmFjdCBhZG1pbi4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5p" +
        "dGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLApbYEVycm9yOjpJbnZhbGlkQWRkcmVzc2BdIGlmIGBzdWJzY3JpcHRpb25gIGlzIHRoaXMgdmF1bHQgY29udHJhY3QsCm9yIFtgRXJyb3I6OlN1YnNjcmlwdGlvbkFscmVhZHlTZXRgXSBpZiBhIHN1YnNjcmlwdGlvbiBjb250cmFjdCBpcwphbHJlYWR5IGNvbmZpZ3VyZWQuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAABBzZXRfc3Vic2NyaXB0aW9u" +
        "AAAAAQAAAAAAAAAMc3Vic2NyaXB0aW9uAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAKVXaGV0aGVyIHRoZSB0b2tlbiBhbGxvd2xpc3QgaXMgZW5mb3JjZWQuIFRydWUgd2hpbGUgYSBub24tZW1wdHkKYWxsb3dsaXN0ICgjNDIxKSBpcyBjb25maWd1cmVkLCBvciB3aGlsZSB0aGUgbGVnYWN5IHBlci10b2tlbgphbGxvd2xpc3Qgc3dpdGNoIGlzIG9uLiBPZmYgYnkgZGVmYXVsdC4AAAAAAAARYWxsb3dsaXN0X2VuYWJsZWQAAAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAktDb21wbGV0ZSBhIHBlbmRpbmcgc29jaWFsIHJlY292ZXJ5IGFmdGVyIGl0cyBkZWxheSBoYXMgZWxhcHNlZAooIzUwNikuIFRyYW5zZmVycyB0aGUgdmF1bHQgb3duZXIgcm9sZSB0byB0aGUgYG5ld19vd25lcmAgcmVjb3JkZWQKYnkgW2BWYXVsdDo6aW5pdGlhdGVfcmVjb3ZlcnlgXSBhbmQgY2xlYXJzIGFueSBwZW5kaW5nIGFkbWluCmhhbmRvdmVyLCBzbyBhbiBvbGQgcHJvcG9zYWwgY2Fubm90IHJlc3Vy" +
        "ZmFjZSBhZnRlciB0aGUgcmVjb3ZlcnkuCgpQZXJtaXNzaW9ubGVzcyBvbmNlIHRoZSBkZWxheSBoYXMgcGFzc2VkOiB0aGUgTS1vZi1OIHNpZ25hdHVyZXMKd2VyZSBhbHJlYWR5IGNoZWNrZWQgd2hlbiB0aGUgcmVjb3Zlcnkgc3RhcnRlZCwgc28gYW55b25lIGNhbgp0cmlnZ2VyIGNvbXBsZXRpb24uCgojIEV2ZW50cwpFbWl0cyBbYFJlY292ZXJ5Q29tcGxldGVkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5v" +
        "UGVuZGluZ1JlY292ZXJ5YF0gaWYgbm8gcmVjb3ZlcnkgaXMgcGVuZGluZywgb3IKW2BFcnJvcjo6UmVjb3ZlcnlEZWxheU5vdEVsYXBzZWRgXSBpZiB0aGUgZGVsYXkgaGFzIG5vdCBwYXNzZWQgeWV0LgAAAAARY29tcGxldGVfcmVjb3ZlcnkAAAAAAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABDcmVkaXQgYHVzZXJgJ3MgYmFsYW5jZSBpbiB0aGlzIHZhdWx0IGZvciB0b2tlbnMgc2VudCBieSBhIHRydXN0ZWQKcGVlciB2YXVsdCAoIzQ4NSkuIENhbGxlZCBieSB0aGUgc291cmNlIHZhdWx0IGluc2lkZQpbYFZhdWx0Ojp0cmFuc2Zlcl9iZXR3ZWVuX3ZhdWx0c2BdOyByZXF1aXJlcyB0aGUgY2FsbGVyIHRvIGJlIGEKcmVnaXN0ZXJlZCBwZWVyIHZhdWx0IHdpdGggdGhlIHNhbWUgYWRtaW4vb3duZXIg" +
        "YXMgdGhpcyB2YXVsdC4KClRoZSB0b2tlbnMgYXJlIHB1bGxlZCBmcm9tIGBmcm9tX3ZhdWx0YCBpbnNpZGUgdGhpcyBjYWxsIHdpdGgKW2BWYXVsdDo6dHJhbnNmZXJfaW5gXSwgd2hpY2ggcmVxdWlyZXMgdGhlIHNvdXJjZSB2YXVsdCB0byBoYXZlCnByZS1hdXRob3JpemVkIGl0cyBvd24gbmVzdGVkIHRva2VuIHRyYW5zZmVyICgjMjEyKS4gVGhlIGJhbGFuY2UgaXMKd3JpdHRlbiBvbmx5IGFmdGVyIHRoZSB2YXVsdCdz" +
        "IHRva2VuIGJhbGFuY2UgZ3Jvd3MgYnkgZXhhY3RseQpgYW1vdW50YCwgc28gYSB0cnVzdGVkIGNvbnRyYWN0IGNhbm5vdCBtaW50IGFuIHVuYmFja2VkIGJhbGFuY2UgdGhhdApjb3VsZCBiZSB3aXRoZHJhd24gZnJvbSBvdGhlciBzdWJzY3JpYmVycycgZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBmcm9tX3ZhdWx0YCwgd2hpY2ggbXVzdCBiZSBhIHRydXN0ZWQKdmF1bHQgY29udHJh" +
        "Y3Qgc2hhcmluZyB0aGlzIHZhdWx0J3MgYWRtaW4uIFRoZSBzb3VyY2UgdmF1bHQgbXVzdAphbHNvIHByZS1hdXRob3JpemUgdGhlIG5lc3RlZCB0b2tlbiB0cmFuc2ZlciB3aGVuIGl0IGNhbGxzIHRoaXMKZW50cnkgcG9pbnQuCgojIEV2ZW50cwpFbWl0cyBubyBldmVudHM7IHRoZSBzb3VyY2UgdmF1bHQgZW1pdHMgW2BWYXVsdFRyYW5zZmVyYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRg" +
        "XSBpZiBgYW1vdW50IDw9IDBgLApbYEVycm9yOjpWYXVsdE93bmVyTWlzbWF0Y2hgXSBpZiBgZnJvbV92YXVsdGAgaGFzIGEgAAAAEWNyZWRpdF9mcm9tX3ZhdWx0AAAAAAAABAAAAAAAAAAKZnJvbV92YXVsdAAAAAAAEwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAA/dTdGFydCBhIHNvY2lhbCByZWNvdmVyeSBvZiB0aGUgdmF1bHQgb3duZXIgcm9sZSAoIzUwNikuCgpgc2lnbmVyc2AgbXVzdCBjb250YWluIGF0IGxlYXN0IHRoZSB0aHJlc2hvbGQgb2YgZGlzdGluY3QgcmVjb3ZlcnkKYWRkcmVzc2VzIGNvbmZpZ3VyZWQgYXQgZGVwbG95bWVudCwgYW5kIGV2ZXJ5IG9uZSBvZiB0aGVtIG11c3QKYXV0aG9yaXplIHRoaXMgY2FsbC4gVGhlIHJlcXVlc3QgcmVjb3JkcyBgbmV3" +
        "X293bmVyYCBhbmQgdGhlIFVuaXgKdGltZXN0YW1wIGFmdGVyIHdoaWNoIFtgVmF1bHQ6OmNvbXBsZXRlX3JlY292ZXJ5YF0gbWF5IHRyYW5zZmVyCm93bmVyc2hpcC4gQSBuZXcgcmVxdWVzdCByZXBsYWNlcyBhbnkgcGVuZGluZyBvbmUgYW5kIHJlc3RhcnRzIHRoZQpkZWxheS4gVGhlIGN1cnJlbnQgb3duZXIgY2FuIGNhbmNlbCBkdXJpbmcgdGhlIGRlbGF5IHdpdGgKW2BWYXVsdDo6Y2FuY2VsX3JlY292ZXJ5YF0uCgoj" +
        "IEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGV2ZXJ5IGFkZHJlc3MgaW4gYHNpZ25lcnNgLgoKIyBFdmVudHMKRW1pdHMgW2BSZWNvdmVyeUluaXRpYXRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpSZWNvdmVyeU5vdENvbmZpZ3VyZWRgXSBpZiBubyByZWNvdmVyeSBhZGRyZXNzZXMKd2VyZSBjb25maWd1cmVkIGF0IGRlcGxveW1lbnQsIFtgRXJyb3I6OkludmFsaWRBZGRyZXNzYF0gaWYKYG5l" +
        "d19vd25lcmAgaXMgdGhlIGN1cnJlbnQgb3duZXIsIHRoaXMgdmF1bHQsIG9yIHRoZSB6ZXJvIGFkZHJlc3MsCltgRXJyb3I6Okluc3VmZmljaWVudFJlY292ZXJ5U2lnbmF0dXJlc2BdIGlmIGBzaWduZXJzYCBoYXMgZmV3ZXIKZW50cmllcyB0aGFuIHRoZSB0aHJlc2hvbGQsIFtgRXJyb3I6OkR1cGxpY2F0ZVJlY292ZXJ5U2lnbmVyYF0gaWYgYQpzaWduZXIgYXBwZWFycyB0d2ljZSwgb3IgW2BFcnJvcjo6Tm90UmVjb3Zl" +
        "cnlBZGRyZXNzYF0gaWYgYW55CnNpZ25lciBpcyBub3QgYSBjb25maWd1cmVkIHJlY292ZXJ5IGFkZHJlc3MuAAAAABFpbml0aWF0ZV9yZWNvdmVyeQAAAAAAAAIAAAAAAAAAB3NpZ25lcnMAAAAD6gAAABMAAAAAAAAACW5ld19vd25lcgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAV9BZGQgb3IgcmVtb3ZlIG9uZSB0b2tlbiBmcm9tIHRoZSBhbGxvd2xpc3QuIFJlbW92aW5nIGEgdG9rZW4gYmxvY2tzCm5ldyBkZXBvc2l0cyBvZiBpdDsgYmFsYW5jZXMgYWxyZWFkeSBoZWxkIGNhbiBzdGlsbCBiZSB3aXRoZHJhd24sIHNvCmFsbG93bGlzdGluZyBjYW4gbmV2ZXIgdHJhcCBmdW5kcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBF" +
        "dmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZpZ3VyZWQuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAEXNldF90b2tlbl9hbGxvd2VkAAAAAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAdhbGxvd2VkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAjZSZWdpc3RlciBvciB1bnJlZ2lzdGVyIGEgcGVlciB2YXVsdCBjb250cmFjdCB0aGF0IG1heSBjYWxsCmBjcmVkaXRfZnJvbV92YXVsdGAgb24gdGhpcyB2YXVsdCAoIzQ4NSkuIFRoZSBkZXN0aW5hdGlvbiB2YXVsdApvbmx5IGFjY2VwdHMgY3JlZGl0cyBmcm9tIHBlZXIgdmF1bHRzIGl0cyBvd24gYWRtaW4gaGFzIHRydXN0ZWQsCmFuZCByZWdpc3RyYXRpb24gZW5mb3JjZXMgdGhlIHNhbWUtb3duZXIgcnVs" +
        "ZTogdGhlIHBlZXIncyBhZG1pbgptdXN0IG1hdGNoIHRoaXMgdmF1bHQncyBhZG1pbi4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpaZXJvQWRkcmVzc2BdIGlmIGB2YXVsdGAgaXMgdGhlIHplcm8gYWRkcmVzcywKW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgdmF1" +
        "bHRgIGlzIHRoaXMgdmF1bHQgY29udHJhY3QsIG9yCltgRXJyb3I6OlZhdWx0T3duZXJNaXNtYXRjaGBdIGlmIGB2YXVsdGAgaGFzIGEgZGlmZmVyZW50IGFkbWluLgAAAAAAEXNldF90cnVzdGVkX3ZhdWx0AAAAAAAAAgAAAAAAAAAFdmF1bHQAAAAAAAATAAAAAAAAAAd0cnVzdGVkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAGtNaW5pbXVtIGxlZGdlcnMgYmV0d2VlbiBiYWxhbmNlIHNuYXBzaG90cyBvZiBvbmUgKHVzZXIsIHRva2VuKQpwYWlyICgjNDgxKS4gMCBtZWFucyBzbmFwc2hvdHMgYXJlIGRpc2FibGVkLgAAAAARc25hcHNob3RfaW50ZXJ2YWwAAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAfhSZWxlYXNlIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBoZWxkIGZvciBgc3Vic2NyaWJlcmAgaW4gYHRva2VuYAooIzM0MSksIG1ha2luZyB0aGVpciBmdWxsIHZhdWx0IGJhbGFuY2Ugd2l0aGRyYXdhYmxlIHdoZW4gYSBtZXJjaGFudApiZWNvbWVzIHVucmVzcG9uc2l2ZS4KCk1vdmVzIG5vIHRva2VucyBvdXQgb2YgdGhlIHZhdWx0IOKAlCB0aGUgYWRtaW4gc3RpbGwgaGFzIG5vIHBhdGggdG8KdXNlciBm" +
        "dW5kcyDigJQgYW5kIGVtaXRzIFtgRW1lcmdlbmN5V2l0aGRyYXdgXSB3aXRoIHRoZSB0b3RhbCByZWxlYXNlZApyZXNlcnZlIGFtb3VudC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BFbWVyZ2VuY3lXaXRoZHJhd2BdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZp" +
        "Z3VyZWQuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAACAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAx1SZXBsYWNlIHRoZSBjb21wbGV0ZSBsaXN0IG9mIGFwcHJvdmVkIFNFUC00MSB0b2tlbiBhZGRyZXNzZXMKKCM0MjEpLiBEZXBvc2l0cyBhbmQgYGRlcG9zaXRfZm9yYCByZWplY3QgYW55IHRva2VuIG5vdCBpbiB0aGUKbGlzdCB3aXRoIFtgRXJyb3I6OlRva2VuTm90QWxsb3dlZGBdLiBXaXRoZHJhd2FscyBhcmUgbmV2ZXIgZ2F0ZWQsCnNvIHJlbW92aW5nIGEgdG9rZW4gY2Fubm90IHRyYXAgZXhpc3Rpbmcg" +
        "YmFsYW5jZXMuCgpBbiBlbXB0eSBsaXN0IHJlbW92ZXMgdGhlIHJlc3RyaWN0aW9uOiBldmVyeSB0b2tlbiBpcyBhbGxvd2VkLAp3aGljaCBpcyBhbHNvIHRoZSBkZWZhdWx0IGJlZm9yZSB0aGlzIGVudHJ5IHBvaW50IGlzIGNhbGxlZC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYCwgd2hpY2ggbXVzdCBiZSB0aGUgY29uZmlndXJlZAphZG1pbi4KCiMgRXZlbnRzCkVtaXRzIFtgVG9rZW5B" +
        "bGxvd2xpc3RVcGRhdGVkYF0gd2l0aCB0aGUgbmV3IGxpc3QuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Olplcm9BZGRyZXNzYF0gaWYgYGFkbWluYCBvciBhbnkgdG9rZW4gaXMgdGhlIHplcm8KYWRkcmVzcywgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLApbYEVycm9yOjpOb3RBZG1pbmBdIGlmIGBhZG1pbmAgaXMgbm90IHRoZSBjb25maWd1cmVkIGFkbWluLCBvcgpb" +
        "YEVycm9yOjpJbnZhbGlkQWRkcmVzc2BdIGlmIGEgdG9rZW4gaXMgdGhpcyB2YXVsdCBjb250cmFjdC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAAABJzZXRfYWxsb3dlZF90b2tlbnMAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAGdG9rZW5zAAAAAAPqAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAHRUaGUgcGFydCBvZiBgdXNlcmAncyBgdG9rZW5gIGJhbGFuY2Ugbm90IHJlc2VydmVkIGZvciBhbnkgbWFuZGF0ZToKd2hhdCBgd2l0aGRyYXdgIGFuZCBub24tbWFuZGF0ZSBkZWJpdHMgY2FuIHJlYWNoLgAAABJ1bnJlc2VydmVkX2JhbGFuY2UAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==",
        "AAAAAAAAAK5UaGUgbmV3ZXN0IGJhbGFuY2Ugc25hcHNob3Qgb2YgKHVzZXIsIHRva2VuKSB0YWtlbiBhdCBvciBiZWZvcmUKYGxlZGdlcmAgKCM0ODEpLCB3aXRoIHRoZSBsZWRnZXIgaXQgd2FzIHRha2VuIGF0LCBvciBgTm9uZWAgd2hlbgp0aGVyZSBpcyBub25lLiBTZWUgW2BWYXVsdDo6Z2V0X2JhbGFuY2VfYXRgXS4AAAAAABNiYWxhbmNlX3NuYXBzaG90X2F0AAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tl" +
        "bgAAAAAAABMAAAAAAAAABmxlZGdlcgAAAAAABAAAAAEAAAPoAAAH0AAAAA9CYWxhbmNlU25hcHNob3QA",
        "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IG11bHRpcGxlIHJlY2lwaWVudHMgZnJvbSB0aGF0IGRlYml0LgoKVGhpcyBnZW5lcmFsaXplcyBbYFZhdWx0OjpkZWJpdF9zcGxpdF9tYW5kYXRlYF0gdG8gYW4gYXJiaXRyYXJ5Cm51bWJlciBvZiByZWNpcGllbnRzLCBzbyBhIHNpbmdsZSBjaGFyZ2UgY2FuIHNldHRsZSB0aGUgbWVyY2hhbnQKc2hhcmUsIHRoZSBwcm90b2NvbCBmZWUsIGEga2VlcGVy" +
        "IHRpcCBhbmQgYSByZWZlcnJhbCBzaGFyZSBpbiBvbmUKY3Jvc3MtY29udHJhY3QgY2FsbC4gVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCB1c2VzIHRoaXMgdG8gYXZvaWQKcmVwZWF0aW5nIHRoZSBhdXRob3JpemF0aW9uIGNoZWNrIGFuZCBiYWxhbmNlIHJlYWQvd3JpdGUgZm9yIGVhY2gKbGVnLgoKYGxlZ3NgIGlzIGEgdmVjdG9yIG9mIGAodG8sIGFtb3VudClgIHBhaXJzLiBUaGUgZmlyc3QgYW1vdW50IG11c3QKYmUg" +
        "cG9zaXRpdmU7IHN1YnNlcXVlbnQgYW1vdW50cyBtYXkgYmUgemVybyAodGhleSBhcmUgc2tpcHBlZCkuIFRoZQpzdW0gb2YgYWxsIGFtb3VudHMgaXMgY2hlY2tlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmRhYmxlCmJhbGFuY2UgYW5kIHNwZW5kIGxpbWl0IGV4YWN0bHkgb25jZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJh" +
        "Y3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBlciBub24temVybyBsZWcsIHdpdGggYmFsYW5jZXMgcmVmbGVjdGluZyB0aGUKcnVubmluZyB0b3RhbCBhZnRlciBlYWNoIGxlZyAobWF0Y2hpbmcgd2hhdCBzZXF1ZW50aWFsIGBkZWJpdGAKY2FsbHMgd291bGQgcHJvZHVjZSkuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlN1YnNjcmlwdGlvbk5vdFNldGBdIGlmIG5vIHN1YnNjcmlwdGlvbiBjb250cmFj" +
        "dCBpcwpzZXQsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgbGVnc2AgaXMgZW1wdHksIHRoZSBmaXJzdCBhbW91bnQKAAAAE2RlYml0X211bHRpX21hbmRhdGUAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEbGVncwAAA+oAAAPtAAAAAgAAABMAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAY9bYFZhdWx0OjpkZWJpdF9zcGxpdGBdIG9uIGJlaGFsZiBvZiBvbmUgbWFuZGF0ZSAoIzI5NSk6IHRoZQptYW5kYXRlJ3Mgb3duIHJlc2VydmUgaXMgc3BlbmRhYmxlIHRvbyBhbmQgaXMgZHJhd24gZG93biBmaXJzdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJhY3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBl" +
        "ciBub24tZW1wdHkgbGVnLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRfc3BsaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0KbWVhbmluZyB0aGUgdG90YWwgZXhjZWVkcyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhpcwptYW5kYXRlJ3MgcmVzZXJ2ZS4AAAAAE2RlYml0X3NwbGl0X21hbmRhdGUAAAAABwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAK" +
        "bWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEdG9fYQAAABMAAAAAAAAACGFtb3VudF9hAAAACwAAAAAAAAAEdG9fYgAAABMAAAAAAAAACGFtb3VudF9iAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAEtUaGUgY28tc2lnbmVyIGBzdWJzY3JpYmVyYCBkZXNpZ25hdGVkIGZvciBsYXJnZSB3aXRoZHJhd2FscywgaWYgYW55CigjNDMzKS4AAAAAE3dpdGhkcmF3YWxfY29zaWduZXIAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAf5Fc3RpbWF0ZSB0aGUgWExNIHJlbnQsIGluIHN0cm9vcHMsIG9mIHRoZSBzdG9yYWdlIGEgUGF5ZmxvdwpvcGVyYXRpb24gY3JlYXRlcyAoIzQ4Nyk6IHB1Ymxpc2hpbmcgYSBwbGFuLCBvcGVuaW5nIGEgdmF1bHQKYmFsYW5jZSBvciBvcGVuaW5nIGEgbWFuZGF0ZS4KCkEgcHVyZSB2aWV3OiBpdCByZWFkcyBub3RoaW5nIGZyb20gc3RvcmFnZSwgd3JpdGVzIG5vdGhpbmcgYW5kCmNoYXJnZXMgbm8gYXV0aG9y" +
        "aXphdGlvbiwgc28gYSBVSSBjYW4gY2FsbCBpdCBiZWZvcmUgYSB1c2VyIHNpZ25zCmFuZCBzaG93IHRoZSBleHBlY3RlZCBjb3N0LiBJdCBjb3ZlcnMgdGhlIHJlbnQgb2YgdGhlIGVudHJpZXMgdGhlCm9wZXJhdGlvbiB3cml0ZXMgZm9yIHRoZWlyIDkwLWRheSBsaWZldGltZSwgYW5kIG5vdGhpbmcgZWxzZS4gU2VlCltgcGF5Zmxvd19jb21tb246OmVzdGltYXRlX3N0b3JhZ2VfY29zdGBdIGZvciB0aGUgbW9kZWwuCgoj" +
        "IEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4AAAAAABVlc3RpbWF0ZV9zdG9yYWdlX2Nvc3QAAAAAAAABAAAAAAAAAAlvcGVyYXRpb24AAAAAAAfQAAAAEFN0b3JhZ2VPcGVyYXRpb24AAAABAAAACw==",
        "AAAAAAAAAHNUaGUgYmFsYW5jZSBiZWxvdyB3aGljaCBhIGNoYXJnZSByYWlzZXMgYSBbYExvd0JhbGFuY2VgXSBhbGVydCBmb3IKYCh1c2VyLCB0b2tlbilgICgjNDcyKS4gMCBtZWFucyBubyBhbGVydCBpcyBzZXQuAAAAABVsb3dfYmFsYW5jZV90aHJlc2hvbGQAAAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAYFUdXJuIHRoZSB0b2tlbiBhbGxvd2xpc3Qgb24gb3Igb2ZmLiBPZmYgYnkgZGVmYXVsdCwgc28gYSBkZXBsb3ltZW50Cih0ZXN0bmV0IGluY2x1ZGVkKSBrZWVwcyBhY2NlcHRpbmcgZXZlcnkgU0VQLTQxIHRva2VuIHVudGlsIHRoZSBhZG1pbgpvcHRzIGluLiBUb2dnbGluZyBpdCBtb3ZlcyBubyBmdW5kczogaXQgb25seSBnYXRlcyBmdXR1cmUgZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXph" +
        "dGlvbiBmcm9tIHRoZSBjb250cmFjdCBhZG1pbi4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAAFXNldF9hbGxvd2xpc3RfZW5hYmxlZAAAAAAAAAEAAAAAAAAAB2VuYWJsZWQAAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA95TZXQgaG93IG9mdGVuIGJhbGFuY2Ugc25hcHNob3RzIGFyZSB0YWtlbiAoIzQ4MSk6IHRoZSBtaW5pbXVtCmxlZGdlcnMgYmV0d2VlbiB0d28gc25hcHNob3RzIG9mIG9uZSAodXNlciwgdG9rZW4pIGJhbGFuY2UuCltgREVGQVVMVF9TTkFQU0hPVF9JTlRFUlZBTF9MRURHRVJTYF0gKGFib3V0IGEgZGF5KSB1bnRpbCB0aGUKYWRtaW4gc2V0cyBvbmU7IGAwYCBkaXNhYmxlcyBzbmFwc2hvdHMuIFNuYXBzaG90" +
        "cyBhbHJlYWR5IHRha2VuCnN0YXkgcmVhZGFibGUgdW50aWwgdGhleSBleHBpcmUuCgpBIHNuYXBzaG90IGlzIHRha2VuIHdoZW4gYSBiYWxhbmNlIGlzIHdyaXR0ZW4g4oCUIGEgZGVwb3NpdCwKd2l0aGRyYXdhbCBvciBkZWJpdCDigJQgYW5kIGF0IGxlYXN0IHRoaXMgbWFueSBsZWRnZXJzIGhhdmUgcGFzc2VkCnNpbmNlIHRoYXQgcGFpcidzIGxhc3Qgc25hcHNob3QsIHNvIHRoZSBmaXJzdCBiYWxhbmNlIGNoYW5nZQph" +
        "ZnRlciBzbmFwc2hvdHMgYXJlIGVuYWJsZWQgaXMgcmVjb3JkZWQgYXQgb25jZSBhbmQgYW4gaWRsZQpiYWxhbmNlIGlzIG5vdCByZS1zbmFwc2hvdHRlZC4gUmVhZCB0aGVtIGJhY2sgd2l0aApbYFZhdWx0OjpnZXRfYmFsYW5jZV9hdGBdLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgYWRtaW5gLCB3aGljaCBtdXN0IGJlIHRoZSBjb25maWd1cmVkCmFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BTbmFw" +
        "c2hvdEludGVydmFsU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZFNuYXBzaG90SW50ZXJ2YWxgXSBpZiBgaW50ZXJ2YWxfbGVkZ2Vyc2AgZXhjZWVkcwpbYE1BWF9TTkFQU0hPVF9JTlRFUlZB" +
        "TF9MRURHRVJTYF0uCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAABVzZXRfc25hcHNob3RfaW50ZXJ2YWwAAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAEGludGVydmFsX2xlZGdlcnMAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABEZXNpZ25hdGUgYGNvc2lnbmVyYCBhcyB0aGUgc2Vjb25kIHNpZ25lciBgc3Vic2NyaWJlcmAncyBsYXJnZQp3aXRoZHJhd2FscyBuZWVkICgjNDMzKS4KCk9uY2UgYSBjby1zaWduZXIgaXMgc2V0LCBhbnkgYHdpdGhkcmF3YCwgYHdpdGhkcmF3X3RvYCwKYHdpdGhkcmF3X2FsbGAgb3IgYHN3ZWVwX2R1c3RgIHRoYXQgbW92ZXMgbW9yZSB0aGFuCltgbGFyZ2Vfd2l0aGRyYXdhbF90aHJlc2hvbGRgXShTZWxm" +
        "OjpsYXJnZV93aXRoZHJhd2FsX3RocmVzaG9sZCkKbmVlZHMgYm90aCB0aGUgc3Vic2NyaWJlcidzIGFuZCB0aGUgY28tc2lnbmVyJ3MgYXV0aG9yaXphdGlvbiBvZgp0aGF0IGV4YWN0IGNhbGwuIFdpdGhkcmF3YWxzIGF0IG9yIGJlbG93IHRoZSB0aHJlc2hvbGQsIGFuZApzdWJzY3JpcHRpb24gY2hhcmdlcywgc3RpbGwgbmVlZCBvbmx5IHRoZWlyIHVzdWFsIHNpZ25lci4KClJlcGxhY2luZyBhbiBleGlzdGluZyBjby1z" +
        "aWduZXIgbmVlZHMgdGhlIGN1cnJlbnQgY28tc2lnbmVyJ3MKYXV0aG9yaXphdGlvbiB0b28uIE90aGVyd2lzZSBhIHN0b2xlbiBzdWJzY3JpYmVyIGtleSBjb3VsZCBzd2FwCnRoZSBjby1zaWduZXIgZm9yIG9uZSB0aGUgYXR0YWNrZXIgY29udHJvbHMgYW5kIHRoZW4gd2l0aGRyYXcKZXZlcnl0aGluZywgd2hpY2ggaXMgd2hhdCB0aGUgY28tc2lnbmVyIGV4aXN0cyB0byBwcmV2ZW50LgoKIyBBdXRoClJlcXVpcmVzIGF1" +
        "dGhvcml6YXRpb24gZnJvbSBgc3Vic2NyaWJlcmAsIGFuZCBmcm9tIHRoZSBjdXJyZW50CmNvLXNpZ25lciB3aGVuIG9uZSBpcyBhbHJlYWR5IHNldC4KCiMgRXZlbnRzCkVtaXRzIFtgV2l0aGRyYXdhbENvc2lnbmVyU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBZGRyZXNzYF0gaWYgYGNvc2lnbmVyYCBpcyBgc3Vic2NyaWJlcmAKaXRzZWxmIG9yIHRoaXMgdmF1bHQsIG9yIFtgRXJyb3I6Olpl" +
        "cm9BZGRyZXNzYF0gaWYgaXQgaXMgdGhlIHplcm8KYWRkcmVzcyAoIzIzNik6IG5vbmUgb2YgdGhlbSBjYW4gcHJvdmlkZSBhAAAAF3NldF93aXRoZHJhd2FsX2Nvc2lnbmVyAAAAAAIAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACGNvc2lnbmVyAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAABABNb3ZlIGB1c2VyYCdzIGZ1bmRzIGZyb20gdGhpcyB2YXVsdCBjb250cmFjdCB0byBhbm90aGVyIHZhdWx0CmNvbnRyYWN0IG93bmVkIGJ5IHRoZSBzYW1lIGFkbWluLCBpbiBvbmUgYXRvbWljIGNhbGwgKCM0ODUpLgoKVGhlIG93bmVyIGF1dGhvcml6ZXMgb25jZTogdGhpcyBlbnRyeSBwb2ludCBkZWJpdHMgdGhlIGJhbGFuY2UgYW5kCmNhbGxzIGBjcmVkaXRfZnJvbV92YXVsdGAgb24gdGhlIGRlc3RpbmF0" +
        "aW9uLCB3aGljaCBwdWxscyB0aGUgdG9rZW5zCmZyb20gdGhpcyB2YXVsdCBhbmQgY3JlZGl0cyBgdXNlcmAgb25seSBhZnRlciB2ZXJpZnlpbmcgdGhlIGV4YWN0CmFtb3VudCBhcnJpdmVkICgjMjEyKS4gSWYgYW55IHN0ZXAgZmFpbHMgdGhlIHdob2xlIGludm9jYXRpb24KcmV2ZXJ0cywgc28gZnVuZHMgbmV2ZXIgbGVhdmUgd2l0aG91dCBiZWluZyBjcmVkaXRlZC4gVGhlCmRlc3RpbmF0aW9uIG11c3QgdHJ1c3QgdGhp" +
        "cyB2YXVsdCB0aHJvdWdoCltgVmF1bHQ6OnNldF90cnVzdGVkX3ZhdWx0YF0uCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGB1c2VyYC4gQWJvdmUgdGhlIGxhcmdlLXdpdGhkcmF3YWwKdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28gbmVlZHMgdGhlIGNvLXNpZ25lcidzCmF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBb" +
        "YFZhdWx0VHJhbnNmZXJgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsCltgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXSBpZiBgYW1vdW50YCBleGNlZWRzIHRoZSB1c2VyJ3MKdW5yZXNlcnZlZCBiYWxhbmNlLCBbYEVycm9yOjpCZWxvd01pbkJhbGFuY2VgXSBpZiB0aGUgdHJhbnNmZXIKd291bGQgbGVhdmUgbGVzcyB0aGFuIFtgVmF1bHQ6Om1pbl9i" +
        "YWxhbmNlYF0sCltgRXJyb3I6OlZhdWx0T3duZXJNaXNtYXRjaGBdIGlmIGB0b192YXVsdGAgaGFzIGEgZGlmZmVyZW50IGFkAAAAF3RyYW5zZmVyX2JldHdlZW5fdmF1bHRzAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHRvX3ZhdWx0AAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAllBIHN1YnNjcmliZXIncyB0b3RhbCBjb21taXR0ZWQgYmFsYW5jZSAobG9ja2VkIGZvciBhY3RpdmUgbWFuZGF0ZXMpCnZlcnN1cyB0aGUgcGFydCB0aGF0IGlzIGZyZWVseSB3aXRoZHJhd2FibGUuCgpgY29tbWl0dGVkYCBpcyBgcmVzZXJ2ZWRfdG90YWwodXNlciwgdG9rZW4pYDogdGhlIHN1bSBvZiBldmVyeQpwZXItbWFuZGF0ZSByZXNlcnZlIHN0aWxsIGhlbGQuIEEgbWFuZGF0ZSB0aGF0IHdhcyBjYW5j" +
        "ZWxsZWQgYW5kIGhhZAppdHMgcmVzZXJ2ZSByZWxlYXNlZCB3aXRoIGBzZXRfcmVzZXJ2ZSguLi4sIDApYCBjb250cmlidXRlcyBgMGAsIHNvCmluYWN0aXZlL2NhbmNlbGxlZCBtYW5kYXRlcyBhcmUgZXhjbHVkZWQuIGBmcmVlYCBpcwpgYmFsYW5jZS5zYXR1cmF0aW5nX3N1Yihjb21taXR0ZWQpYCwgc28gaXQgY2FuIG5ldmVyIHVuZGVyZmxvdyBldmVuCmlmIGBjb21taXR0ZWRgIGV2ZXIgZXhjZWVkcyBgYmFsYW5jZWAg" +
        "KGRlZmVuc2l2ZTsgYHNldF9yZXNlcnZlYAprZWVwcyBgcmVzZXJ2ZWRfdG90YWwgPD0gYmFsYW5jZWApLgoKVGhpcyBpcyBhIHJlYWQtb25seSB2aWV3OiBpdCBjaGFuZ2VzIG5vIHN0YXRlIGFuZCBlbWl0cyBubyBldmVudHMuAAAAAAAAGWNvbW1pdHRlZF92c19mcmVlX2JhbGFuY2UAAAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAB9AAAAAWQ29tbWl0dGVkVnNGcmVlQmFsYW5jZQAA",
        "AAAAAAAAArZTZXQgdGhlIGJhbGFuY2Ugb2YgYHRva2VuYCBiZWxvdyB3aGljaCBhIGNoYXJnZSByYWlzZXMgYQpbYExvd0JhbGFuY2VgXSBhbGVydCBmb3IgYHVzZXJgICgjNDcyKS4KClRoZSBhbGVydCBpcyBpbmZvcm1hdGlvbmFsOiBpdCBuZXZlciBibG9ja3MgYSBjaGFyZ2Ugb3IgYQp3aXRoZHJhd2FsIGFuZCBtb3ZlcyBubyBmdW5kcy4gVGhlIHZhdWx0IGNhbm5vdCBwdWxsIGEgdG9wLXVwCml0c2VsZiwgc28gYSBr" +
        "ZWVwZXIgb3IgZnJvbnRlbmQgd2F0Y2hpbmcgZm9yIHRoZSBldmVudCBwcm9tcHRzIHRoZQpzdWJzY3JpYmVyIHRvIGRlcG9zaXQuIFRoZSBiYWxhbmNlIGNvbXBhcmVkIGlzIHRoZSBmdWxsIGJhbGFuY2UsCnJlc2VydmVzIGluY2x1ZGVkLCBhcyByZXBvcnRlZCBieSBgYmFsYW5jZWAuCgpDYWxsaW5nIGl0IGFnYWluIHJlcGxhY2VzIHRoZSB0aHJlc2hvbGQ7IDAgZGlzYWJsZXMgdGhlIGFsZXJ0LgoKIyBBdXRoClJlcXVp" +
        "cmVzIGF1dGhvcml6YXRpb24gZnJvbSBgdXNlcmAuCgojIEV2ZW50cwpFbWl0cyBbYExvd0JhbGFuY2VUaHJlc2hvbGRTZXRgXS4gU2V0dGluZyBhIHRocmVzaG9sZCBhYm92ZSB0aGUKY3VycmVudCBiYWxhbmNlIHJhaXNlcyBubyBhbGVydCB1bnRpbCB0aGUgbmV4dCBjaGFyZ2UuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgdGhyZXNob2xkIDwgMGAuAAAAAAAZc2V0X2xvd19iYWxh" +
        "bmNlX3RocmVzaG9sZAAAAAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAGJUaGUgYW1vdW50IGFib3ZlIHdoaWNoIGEgd2l0aGRyYXdhbCBuZWVkcyB0aGUgc3Vic2NyaWJlcidzCmNvLXNpZ25lciAoIzQzMykuIDAgbWVhbnMgbm8gdGhyZXNob2xkLgAAAAAAGmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAYZSZW1vdmUgYHN1YnNjcmliZXJgJ3Mgd2l0aGRyYXdhbCBjby1zaWduZXIgKCM0MzMpLCBhZnRlciB3aGljaApldmVyeSB3aXRoZHJhd2FsIG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIncyBzaWduYXR1cmUgYWdhaW4uCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGJvdGggYHN1YnNjcmliZXJgIGFuZCB0aGUgY3VycmVudApjby1zaWduZXIsIHNvIG5laXRoZXIgY2FuIGRyb3AgdGhlIHBy" +
        "b3RlY3Rpb24gYWxvbmUuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YWxDb3NpZ25lclNldGBdIHdpdGggYGNvc2lnbmVyOiBOb25lYC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Q29zaWduZXJOb3RTZXRgXSBpZiBgc3Vic2NyaWJlcmAgaGFzIG5vIGNvLXNpZ25lci4AAAAAABpyZW1vdmVfd2l0aGRyYXdhbF9jb3NpZ25lcgAAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAF" +
        "RXJyb3IAAAA=",
        "AAAAAAAAA0dTZXQgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMgdGhlIHN1YnNjcmliZXIncwpjby1zaWduZXIgKCM0MzMpLiBUaGUgYW1vdW50IGlzIGluIGVhY2ggdG9rZW4ncyBzbWFsbGVzdCB1bml0IGFuZAphcHBsaWVzIHRvIGV2ZXJ5IHRva2VuOyAwICh0aGUgZGVmYXVsdCkgdHVybnMgdGhlIHJlcXVpcmVtZW50IG9mZi4KCkEgd2l0aGRyYXdhbCBvZiBleGFjdGx5IGB0aHJlc2hvbGRg" +
        "IG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIuIFRoZQp0aHJlc2hvbGQgb25seSBhZmZlY3RzIHN1YnNjcmliZXJzIHdobyBkZXNpZ25hdGVkIGEgY28tc2lnbmVyIHdpdGgKW2BzZXRfd2l0aGRyYXdhbF9jb3NpZ25lcmBdKFNlbGY6OnNldF93aXRoZHJhd2FsX2Nvc2lnbmVyKTogdGhlCmNvLXNpZ25lciBpcyBvcHQtaW4sIHNvIHJhaXNpbmcgb3IgbG93ZXJpbmcgdGhlIHRocmVzaG9sZCBuZXZlcgp0cmFwcyB0aGUgZnVu" +
        "ZHMgb2YgYSBzdWJzY3JpYmVyIHdobyBoYXMgbm9uZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYCwgd2hpY2ggbXVzdCBiZSB0aGUgY29uZmlndXJlZAphZG1pbi4KCiMgRXZlbnRzCkVtaXRzIFtgTGFyZ2VXaXRoZHJhd2FsVGhyZXNob2xkU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJv" +
        "cjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGB0aHJlc2hvbGQgPCAwYC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAec2V0X2xhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAgAAANxBIFBheWZsb3cgb3BlcmF0aW9uIHdob3NlIGxlZGdlci1zdG9yYWdlIHJlbnQgY2FuIGJlIGVzdGltYXRlZCAoIzQ4NykuCgpFYWNoIHZhcmlhbnQgbmFtZXMgdGhlIGVudHJpZXMgYSBzdWNjZXNzZnVsIGNhbGwgY3JlYXRlcyBhbmQgdGhlbiBrZWVwcwphbGl2ZSBmb3IgW2BQRVJTSVNUX0JVTVBgXSBsZWRnZXJzICg5MCBkYXlzKS4gU2VlIFtgZXN0aW1hdGVfc3RvcmFnZV9jb3N0YF0uAAAAAAAAABBTdG9y" +
        "YWdlT3BlcmF0aW9uAAAAAwAAAAAAAAB1UHVibGlzaGluZyBhIHBsYW4gdGhyb3VnaCBgcGxhbi1yZWdpc3RyeWA6IHRoZSBgUGxhbmAgZW50cnkgYW5kIHRoZQptZXJjaGFudCBhbmQgdG9rZW4gaW5kZXggZW50cmllcyB3cml0dGVuIHdpdGggaXQuAAAAAAAABFBsYW4AAAAAAAAAbU9wZW5pbmcgYSB2YXVsdCBiYWxhbmNlIGZvciBvbmUgdG9rZW46IHRoZSBgQmFsYW5jZWAgZW50cnkgYW5kIHRoZQpwZXItdG9rZW4gY2Fw" +
        "IGFuZCBsaW1pdCBlbnRyaWVzIGJlc2lkZSBpdC4AAAAAAAAFVmF1bHQAAAAAAAAAAAAApE9wZW5pbmcgYSBtYW5kYXRlIHRocm91Z2ggYHN1YnNjcmlwdGlvbmA6IHRoZSBgTWFuZGF0ZWAgZW50cnksIGl0cwpzdWJzY3JpYmVyLCBtZXJjaGFudCBhbmQgcGxhbiBpbmRleCBzbG90cywgdGhlIHNlYXQgY291bnRlciBhbmQgdGhlCm1lcmNoYW50LXNsb3QgcG9zaXRpb24gZW50cnkuAAAAB01hbmRhdGUA",
        "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mgb25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAA" +
        "AAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRlcGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFudGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ",
      ]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; reserve_cap_bps: number; cooldown_ledgers: number; recovery_addresses: Array<string | Address>; recovery_threshold: number; recovery_delay_secs: bigint }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, Error>>,
    debit : this.txFromJson<Result<null, Error>>,
    pause : this.txFromJson<Result<null, Error>>,
    health : this.txFromJson<ContractHealth>,
    paused : this.txFromJson<boolean>,
    balance : this.txFromJson<bigint>,
    deposit : this.txFromJson<Result<null, Error>>,
    unpause : this.txFromJson<Result<null, Error>>,
    version : this.txFromJson<string>,
    balances : this.txFromJson<Result<Array<bigint>, Error>>,
    operator : this.txFromJson<string | null>,
    reserved : this.txFromJson<bigint>,
    withdraw : this.txFromJson<Result<null, Error>>,
    can_debit : this.txFromJson<boolean>,
    debitable : this.txFromJson<bigint>,
    sweep_dust : this.txFromJson<Result<bigint, Error>>,
    can_deposit : this.txFromJson<boolean>,
    debit_split : this.txFromJson<Result<null, Error>>,
    deposit_cap : this.txFromJson<bigint>,
    deposit_for : this.txFromJson<Result<null, Error>>,
    min_balance : this.txFromJson<bigint>,
    set_reserve : this.txFromJson<Result<null, Error>>,
    spend_limit : this.txFromJson<SpendLimit>,
    withdraw_to : this.txFromJson<Result<null, Error>>,
    accept_admin : this.txFromJson<Result<null, Error>>,
    set_operator : this.txFromJson<Result<null, Error>>,
    set_reserves : this.txFromJson<Result<null, Error>>,
    subscription : this.txFromJson<Result<string, Error>>,
    upgrade_wasm : this.txFromJson<Result<null, Error>>,
    withdraw_all : this.txFromJson<Result<bigint, Error>>,
    debit_mandate : this.txFromJson<Result<null, Error>>,
    propose_admin : this.txFromJson<Result<null, Error>>,
    token_allowed : this.txFromJson<boolean>,
    top_up_target : this.txFromJson<Result<bigint, Error>>,
    trusted_vault : this.txFromJson<boolean>,
    allowed_tokens : this.txFromJson<Array<string>>,
    get_balance_at : this.txFromJson<bigint | null>,
    reserved_total : this.txFromJson<bigint>,
    cancel_recovery : this.txFromJson<Result<null, Error>>,
    recovery_config : this.txFromJson<RecoveryConfig | null>,
    reserve_cap_bps : this.txFromJson<number>,
    set_deposit_cap : this.txFromJson<Result<null, Error>>,
    set_min_balance : this.txFromJson<Result<null, Error>>,
    set_spend_limit : this.txFromJson<Result<null, Error>>,
    upgrade_history : this.txFromJson<Array<UpgradeRecord>>,
    cooldown_ends_at : this.txFromJson<number>,
    cooldown_ledgers : this.txFromJson<number>,
    pending_recovery : this.txFromJson<PendingRecovery | null>,
    set_subscription : this.txFromJson<Result<null, Error>>,
    allowlist_enabled : this.txFromJson<boolean>,
    complete_recovery : this.txFromJson<Result<null, Error>>,
    credit_from_vault : this.txFromJson<Result<bigint, Error>>,
    initiate_recovery : this.txFromJson<Result<null, Error>>,
    set_token_allowed : this.txFromJson<Result<null, Error>>,
    set_trusted_vault : this.txFromJson<Result<null, Error>>,
    snapshot_interval : this.txFromJson<number>,
    emergency_withdraw : this.txFromJson<Result<bigint, Error>>,
    set_allowed_tokens : this.txFromJson<Result<null, Error>>,
    unreserved_balance : this.txFromJson<bigint>,
    balance_snapshot_at : this.txFromJson<BalanceSnapshot | null>,
    debit_multi_mandate : this.txFromJson<Result<null, Error>>,
    debit_split_mandate : this.txFromJson<Result<null, Error>>,
    withdrawal_cosigner : this.txFromJson<string | null>,
    estimate_storage_cost : this.txFromJson<bigint>,
    low_balance_threshold : this.txFromJson<bigint>,
    set_allowlist_enabled : this.txFromJson<Result<null, Error>>,
    set_snapshot_interval : this.txFromJson<Result<null, Error>>,
    set_withdrawal_cosigner : this.txFromJson<Result<null, Error>>,
    transfer_between_vaults : this.txFromJson<Result<null, Error>>,
    committed_vs_free_balance : this.txFromJson<CommittedVsFreeBalance>,
    set_low_balance_threshold : this.txFromJson<Result<null, Error>>,
    large_withdrawal_threshold : this.txFromJson<bigint>,
    remove_withdrawal_cosigner : this.txFromJson<Result<null, Error>>,
    set_large_withdrawal_threshold : this.txFromJson<Result<null, Error>>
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
   * Build a topics filter row for the "Debit" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  debitEventFilter(topicValues?: { user?: string | Address; token?: string | Address; to?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Debit", topicValues);
  }
  /**
   * Build a topics filter row for the "Deposit" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  depositEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Deposit", topicValues);
  }
  /**
   * Build a topics filter row for the "Withdraw" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  withdrawEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Withdraw", topicValues);
  }
  /**
   * Build a topics filter row for the "DustSwept" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  dustSweptEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DustSwept", topicValues);
  }
  /**
   * Build a topics filter row for the "LowBalance" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  lowBalanceEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("LowBalance", topicValues);
  }
  /**
   * Build a topics filter row for the "ReserveSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  reserveSetEventFilter(topicValues?: { user?: string | Address; token?: string | Address; mandate_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("ReserveSet", topicValues);
  }
  /**
   * Build a topics filter row for the "WithdrawTo" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  withdrawToEventFilter(topicValues?: { user?: string | Address; to?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("WithdrawTo", topicValues);
  }
  /**
   * Build a topics filter row for the "OperatorSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  operatorSetEventFilter(topicValues?: { subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("OperatorSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PausedEvent" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  pausedEventEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("PausedEvent", topicValues);
  }
  /**
   * Build a topics filter row for the "DepositCapSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  depositCapSetEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DepositCapSet", topicValues);
  }
  /**
   * Build a topics filter row for the "MinBalanceSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  minBalanceSetEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MinBalanceSet", topicValues);
  }
  /**
   * Build a topics filter row for the "UnpausedEvent" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  unpausedEventEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("UnpausedEvent", topicValues);
  }
  /**
   * Build a topics filter row for the "VaultTransfer" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  vaultTransferEventFilter(topicValues?: { user?: string | Address; token?: string | Address; from_vault?: string | Address; to_vault?: string | Address }): string[] {
    return this.spec.eventTopicFilter("VaultTransfer", topicValues);
  }
  /**
   * Build a topics filter row for the "ContractUpgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  contractUpgradedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ContractUpgraded", topicValues);
  }
  /**
   * Build a topics filter row for the "DelegatedDeposit" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  delegatedDepositEventFilter(topicValues?: { operator?: string | Address; subscriber?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("DelegatedDeposit", topicValues);
  }
  /**
   * Build a topics filter row for the "EmergencyWithdraw" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  emergencyWithdrawEventFilter(topicValues?: { subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("EmergencyWithdraw", topicValues);
  }
  /**
   * Build a topics filter row for the "RecoveryCancelled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  recoveryCancelledEventFilter(topicValues?: { owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("RecoveryCancelled", topicValues);
  }
  /**
   * Build a topics filter row for the "RecoveryCompleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  recoveryCompletedEventFilter(topicValues?: { old_owner?: string | Address; new_owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("RecoveryCompleted", topicValues);
  }
  /**
   * Build a topics filter row for the "RecoveryInitiated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  recoveryInitiatedEventFilter(topicValues?: { owner?: string | Address; new_owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("RecoveryInitiated", topicValues);
  }
  /**
   * Build a topics filter row for the "CooldownWithdrawal" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  cooldownWithdrawalEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("CooldownWithdrawal", topicValues);
  }
  /**
   * Build a topics filter row for the "SnapshotIntervalSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  snapshotIntervalSetEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SnapshotIntervalSet", topicValues);
  }
  /**
   * Build a topics filter row for the "TokenAllowlistUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  tokenAllowlistUpdatedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("TokenAllowlistUpdated", topicValues);
  }
  /**
   * Build a topics filter row for the "WithdrawalCosignerSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  withdrawalCosignerSetEventFilter(topicValues?: { subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("WithdrawalCosignerSet", topicValues);
  }
  /**
   * Build a topics filter row for the "LowBalanceThresholdSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  lowBalanceThresholdSetEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("LowBalanceThresholdSet", topicValues);
  }
  /**
   * Build a topics filter row for the "LargeWithdrawalThresholdSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  largeWithdrawalThresholdSetEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("LargeWithdrawalThresholdSet", topicValues);
  }
}