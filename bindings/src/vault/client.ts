import {Error, ContractHealth, SpendLimit, ReserveUpdate, UpgradeRecord, ContractEvent} from './types.js';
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
   * Read-only deployment identity and wiring information.
   */
  health(options?: MethodOptions): Promise<AssembledTransaction<ContractHealth>>;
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
   * Whether `user` may deposit `token` into the vault. Returns `true`
   * when the allowlist is disabled, or when it is enabled and `token`
   * is explicitly allowed. This is a convenience view so callers do not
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
   * Whether `token` is on the allowlist. Only meaningful while the
   * allowlist is enabled; absent means not allowed.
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
   * Total reserved by `user` in `token` across every mandate.
   */
  reserved_total(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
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
   * Point the vault at the subscription contract allowed to debit it.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured, or
   * [`Error::InvalidAddress`] if `subscription` is this vault contract.
   *
   * # Role
   * **admin** (#424).
   */
  set_subscription(args: { subscription: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Whether the token allowlist is enforced. Off unless the admin turned it
   * on.
   */
  allowlist_enabled(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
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
   * The part of `user`'s `token` balance not reserved for any mandate:
   * what `withdraw` and non-mandate debits can reach.
   */
  unreserved_balance(args: { user: string | Address; token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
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
   * Designate `cosigner` as the second signer `subscriber`'s large
   * withdrawals need (#433).
   *
   * Once a co-signer is set, any `withdraw`, `withdraw_to` or
   * `withdraw_all` that moves more than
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
   * address (#236): none of them can provide an independent
   */
  set_withdrawal_cosigner(args: { subscriber: string | Address; cosigner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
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
      new Spec(["AAAABAAAACZFcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHZhdWx0IGNvbnRyYWN0LgAAAAAAAAAAAAVFcnJvcgAAAAAAAB8AAAAqVGhlIGNvbnRyYWN0IGhhcyBhbHJlYWR5IGJlZW4gaW5pdGlhbGl6ZWQuAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAu5AAAANFRoZSBjb250cmFjdCBoYXMgbm90IGJlZW4gaW5pdGlhbGl6ZWQgd2l0aCBhbiBhZG1pbi4AAAAOTm90SW5pdGlhbGl6ZWQAAAAAC7oAAABCQW4gYW1vdW50IHdhcyB6ZXJvIG9yIG5lZ2F0aXZlLCBvciBhbiBpbnZhbGlkIHBhcmFtZXRlciB3YXMgZ2l2ZW4uAAAAAAANSW52YWxpZEFtb3VudAAAAAAAC7sAAABMVGhlIHVzZXIncyBzcGVuZGFibGUgdmF1bHQgYmFsYW5jZSBpcyBpbnN1ZmZpY2llbnQgZm9yIHRoZSByZXF1ZXN0ZWQgYW1vdW50LgAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAC7wAAAA1Tm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFkZHJlc3MgaGFzIGJlZW4gY29uZmlndXJlZC4AAAAAAAASU3Vic2NyaXB0aW9uTm90U2V0AAAAAAu9AAAAdlRoZSBhbGxvd2xpc3QgaXMgZW5hYmxlZCBhbmQgdGhpcyB0b2tlbiBpcyBub3Qgb24gaXQuIERlcG9zaXRzIG9mCnVubGlzdGVkIHRva2VucyBhcmUgcmVqZWN0ZWQ7IHdpdGhkcmF3YWxzIG5ldmVyIGFyZS4AAAAAAA9Ub2tlbk5vdEFsbG93ZWQAAAALvgAAAMhUaGUgZGVwb3NpdCB3b3VsZCB0YWtlIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IgdGhpcyB0b2tlbiBhYm92ZQp0aGUgY2FwIHRoZSBhZG1pbiBzZXQuIEEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCBzbyB0aGlzIGVycm9yIG9ubHkKZmlyZXMgd2hpbGUgYSBjYXAgaXMgaW4gZm9yY2UuIFdpdGhkcmF3YWxzIGFyZSBuZXZlciBibG9ja2VkLgAAABJEZXBvc2l0Q2FwRXhjZWVkZWQAAAAAC78AAACTVGhlIHN1YnNjcmliZXIgaGFzIG5vdCBvcHRlZCBpbiB0byBhbGxvd2FuY2UgdG9wLXVwIGZvciB0aGlzIG1hbmRhdGUuCkFsbG93YW5jZSBmYWxsYmFjayBpcyBkaXNhYmxlZCBieSBkZWZhdWx0IGFuZCBtdXN0IGJlIGVuYWJsZWQgcGVyIHN1YnNjcmliZXIuAAAAABNBbGxvd2FuY2VOb3RFbmFibGVkAAAAC8AAAACfVGhlIHNob3J0ZmFsbCBjb3VsZCBub3QgYmUgY292ZXJlZCBieSB0aGUgU0VQLTQxIGFsbG93YW5jZSBncmFudGVkIHRvIHRoZSB2YXVsdCwKZWl0aGVyIGJlY2F1c2UgdGhlIGFsbG93YW5jZSBpcyB0b28gc21hbGwgb3IgdGhlIHN1YnNjcmliZXIgbmV2ZXIgZ3JhbnRlZCBvbmUuAAAAABVBbGxvd2FuY2VJbnN1ZmZpY2llbnQAAAAAAAvBAAAAWVRoZSBTRVAtNDEgYWxsb3dhbmNlIGdyYW50ZWQgdG8gdGhlIHZhdWx0IGhhcyBleHBpcmVkIChpdHMgZXhwaXJhdGlvbiBsZWRnZXIgaGFzIHBhc3NlZCkuAAAAAAAAEEFsbG93YW5jZUV4cGlyZWQAAAvCAAAAzUFuIGFtb3VudCBjYWxjdWxhdGlvbiB3b3VsZCBvdmVyZmxvdyBgaTEyOGAuIGBkZWJpdF9zcGxpdGAgcmVqZWN0cyBhCndyYXBwZWQgdG90YWwgcmF0aGVyIHRoYW4gdW5kZXItY2hhcmdpbmc7IGB0b3BfdXBfdGFyZ2V0YCByZWplY3RzIGEKd3JhcHBlZCBmdW5kaW5nIHRhcmdldCByYXRoZXIgdGhhbiByZXBvcnRpbmcgYW4gaW5jb3JyZWN0IHNob3J0ZmFsbC4AAAAAAAAOQW1vdW50T3ZlcmZsb3cAAAAAC8MAAACBVGhlIGRlYml0IHdvdWxkIHRha2UgdGhlIHVzZXIgb3ZlciB0aGVpciBwZXItd2luZG93IHNwZW5kIGxpbWl0LgpOZXcgdmFyaWFudHMgZ28gYXQgdGhlIGVuZCBzbyBleGlzdGluZyBjb2RlcyBrZWVwIHRoZWlyIG51bWJlcnMuAAAAAAAAElNwZW5kTGltaXRFeGNlZWRlZAAAAAALxAAAAEFgc2V0X3NwZW5kX2xpbWl0YCB3YXMgZ2l2ZW4gYSBwb3NpdGl2ZSBhbW91bnQgd2l0aCBhIHplcm8gd2luZG93LgAAAAAAAA1JbnZhbGlkV2luZG93AAAAAAALxQAAAHJgc2V0X3Jlc2VydmVgIHdvdWxkIGVhcm1hcmsgbW9yZSB0aGFuIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IKdGhpcyB0b2tlbiBhY3Jvc3MgYWxsIG9mIHRoZWlyIG1hbmRhdGVzICgjMjk1KS4AAAAAABVSZXNlcnZlRXhjZWVkc0JhbGFuY2UAAAAAAAvGAAAA11RoZSAodXNlciwgdG9rZW4pIHBhaXIgaGFzIHJlYWNoZWQgdGhlIHBlci13aW5kb3cgbGltaXQgb24KZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb25zICgjMzE0KS4gVGhlIGxpbWl0IGJvdW5kcyByYXBpZCBjeWNsaW5nIHRoYXQKcmVwZWF0ZWRseSByZXdyaXRlcyBiYWxhbmNlcyBhbmQgZW1pdHMgZXZlbnRzOyBpdCByZXNldHMgd2hlbiB0aGUKd2luZG93IHJvbGxzIG92ZXIuAAAAABFSYXRlTGltaXRFeGNlZWRlZAAAAAAAC8cAAADHQSB0b2tlbiB0cmFuc2ZlciBkaWQgbm90IG1vdmUgZXhhY3RseSB0aGUgcmVxdWVzdGVkIGFtb3VudCwgc28gdGhlCnRva2VuIGlzIG5vdCBzYWZlIGZvciB0aGUgdmF1bHQncyBleGFjdC1hbW91bnQgYWNjb3VudGluZyAoZm9yIGV4YW1wbGUKYSBmZWUtb24tdHJhbnNmZXIgdG9rZW4pLiBUaGUgd2hvbGUgb3BlcmF0aW9uIGlzIHJvbGxlZCBiYWNrLgAAAAAYVW5leHBlY3RlZFRyYW5zZmVyQW1vdW50AAALyAAAATNBIHRyYW5zZmVyIGRlc3RpbmF0aW9uIGlzIHRoZSB6ZXJvL3Vuc2V0IGFkZHJlc3M6IHRoZSBhbGwtemVybyBjb250cmFjdApvciBhY2NvdW50IHN0cmtleS4gU2VuZGluZyBmdW5kcyB0aGVyZSB3b3VsZCBidXJuIHRoZW0gKCMyMzYpLgoKRXZlcnkgZW50cnkgcG9pbnQgdGhhdCB0YWtlcyBhbiBgQWRkcmVzc2AgYW5kIHJldHVybnMgYSBgUmVzdWx0YApyZWZ1c2VzIHRoZSB6ZXJvIGFkZHJlc3NlcyB3aXRoIHRoaXMgKCM0NDIpLCBleGNlcHQKYHNldF90b2tlbl9hbGxvd2VkYCwgd2hpY2gga2VlcHMgaXRzIGBJbnZhbGlkQWRkcmVzc2AuAAAAAAtaZXJvQWRkcmVzcwAAAAvJAAAA1FRoZSByZXNlcnZlIHdvdWxkIHRha2UgdGhlIHN1YnNjcmliZXIncyB0b3RhbCByZXNlcnZlIGFib3ZlIHRoZSBjYXAgdGhlCnZhdWx0IHdhcyBkZXBsb3llZCB3aXRoICgjMzQ4KS4gQSBtaW5pbXVtIGZyZWUgYmFsYW5jZSB0aGVyZWZvcmUgc3RheXMKd2l0aGRyYXdhYmxlIG5vIG1hdHRlciBob3cgbWFueSBtYW5kYXRlcyB0aGUgc3Vic2NyaWJlciByZXNlcnZlcyBmb3IuAAAAElJlc2VydmVDYXBFeGNlZWRlZAAAAAALygAAAH5gX19jb25zdHJ1Y3RvcmAgd2FzIGdpdmVuIGEgcmVzZXJ2ZSBjYXAgYWJvdmUgMTAsMDAwIGJhc2lzIHBvaW50cwooMTAwJSBvZiB0aGUgYmFsYW5jZSksIHdoaWNoIGlzIG5vdCBhIG1lYW5pbmdmdWwgY2FwICgjMzQ4KS4AAAAAABFJbnZhbGlkUmVzZXJ2ZUNhcAAAAAAAC8sAAABsYGFjY2VwdF9hZG1pbmAgd2FzIGNhbGxlZCB3aXRoIG5vIHBlbmRpbmcgYWRtaW4gaGFuZG92ZXIsIG9yIGFmdGVyIHRoZQpwcm9wb3NhbCB3YXMgYWxyZWFkeSBhY2NlcHRlZCAoIzIzOCkuAAAAFFBlbmRpbmdBZG1pbk5vdEZvdW5kAAALzAAAAGlUaGUgYWRkcmVzcyBhY2NlcHRpbmcgdGhlIGFkbWluIHJvbGUgaXMgbm90IHRoZSBvbmUgdGhlIGN1cnJlbnQgYWRtaW4KcHJvcG9zZWQgaW4gYHByb3Bvc2VfYWRtaW5gICgjMjM4KS4AAAAAAAAPTm90UGVuZGluZ0FkbWluAAAAC80AAABWQSBjb25maWd1cmVkIGFkZHJlc3MgaXMgdGhlIGNvbnRyYWN0IGl0c2VsZiBvciBvdGhlcndpc2UgaW52YWxpZCBmb3IKdGhpcyByb2xlICgjMjgyKS4AAAAAAA5JbnZhbGlkQWRkcmVzcwAAAAALzgAAAEBgYmFsYW5jZXNgIHdhcyBnaXZlbiBtb3JlIHRoYW4gMjAgdG9rZW5zIGluIGEgc2luZ2xlIGNhbGwgKCMzOCkuAAAADVRvb01hbnlUb2tlbnMAAAAAAAvPAAAAKkEgYnVsayByZXNlcnZlIHVwZGF0ZSBjb250YWlucyBubyBlbnRyaWVzLgAAAAAAEUVtcHR5UmVzZXJ2ZUJhdGNoAAAAAAAL0AAAADRBIGJ1bGsgcmVzZXJ2ZSB1cGRhdGUgZXhjZWVkcyBgTUFYX1JFU0VSVkVfVVBEQVRFU2AuAAAAFFJlc2VydmVCYXRjaFRvb0xhcmdlAAAL0QAAAD9BIGJ1bGsgcmVzZXJ2ZSB1cGRhdGUgY29udGFpbnMgdGhlIHNhbWUgbWFuZGF0ZSBtb3JlIHRoYW4gb25jZS4AAAAAEER1cGxpY2F0ZVJlc2VydmUAAAvSAAAAxEEgYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gIHdvdWxkIGxlYXZlIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IKdGhlIHRva2VuIGJlbG93IHRoZSBhZG1pbi1jb25maWd1cmVkIG1pbmltdW0gKCM0MzIpLiBgd2l0aGRyYXdfYWxsYCwKdGhlIGRlbGliZXJhdGUgZnVsbCBleGl0LCBpcyBub3Qgc3ViamVjdCB0byB0aGUgbWluaW11bS4AAAAPQmVsb3dNaW5CYWxhbmNlAAAAC9MAAABfYGRlcG9zaXRfZm9yYCB3YXMgY2FsbGVkIGJ5IGFuIGFjY291bnQgdGhhdCBpcyBub3QgdGhlIHN1YnNjcmliZXIncwpkZXNpZ25hdGVkIG9wZXJhdG9yICgjNDMxKS4AAAAAC05vdE9wZXJhdG9yAAAAC9QAAABOVGhlIGBhZG1pbmAgcGFzc2VkIHRvIGFuIGFkbWluIGVudHJ5IHBvaW50IGlzIG5vdCB0aGUgY29uZmlndXJlZAphZG1pbiAoIzQzMikuAAAAAAAITm90QWRtaW4AAAvVAAAAVWByZW1vdmVfd2l0aGRyYXdhbF9jb3NpZ25lcmAgd2FzIGNhbGxlZCBmb3IgYSBzdWJzY3JpYmVyIHdobyBoYXMgbm8KY28tc2lnbmVyICgjNDMzKS4AAAAAAAAOQ29zaWduZXJOb3RTZXQAAAAAC9YAAABJYF9fY29uc3RydWN0b3JgIHdhcyBnaXZlbiBhIGNvb2xkb3duIGFib3ZlIGBNQVhfQ09PTERPV05fTEVER0VSU2AKKCM0MzApLgAAAAAAAA9JbnZhbGlkQ29vbGRvd24AAAAL1w==", "AAAAAQAAAMpBIHN1YnNjcmliZXIncyBvcHRpb25hbCBjZWlsaW5nIG9uIHRvdGFsIGRlYml0cyBwZXIgZml4ZWQgdGltZSB3aW5kb3csCmFjcm9zcyBhbGwgb2YgdGhlaXIgbWFuZGF0ZXMgZm9yIG9uZSB0b2tlbi4gU2V0IGJ5IHRoZSBzdWJzY3JpYmVyCnRoZW1zZWx2ZXM7IGl0IGNhbiBvbmx5IGV2ZXIgbWFrZSBjaGFyZ2VzIGZhaWwsIG5ldmVyIG1vdmUgZnVuZHMuAAAAAAAAAAAAClNwZW5kTGltaXQAAAAAAAIAAACCTWF4aW11bSB0b3RhbCBkZWJpdCB3aXRoaW4gb25lIHdpbmRvdywgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KTm8gbGltaXQgaXMgc3RvcmVkIChhbmQgdGhlIGdldHRlciByZXBvcnRzIDApIHdoZW4gdGhpcyBpcyAwLgAAAAAABmFtb3VudAAAAAAACwAAADxXaW5kb3cgbGVuZ3RoIGluIHNlY29uZHMuIE1lYW5pbmdmdWwgb25seSB3aGVuIGBhbW91bnQgPiAwYC4AAAALd2luZG93X3NlY3MAAAAABg==", "AAAAAQAAADlPbmUgbWFuZGF0ZSdzIHJlcXVlc3RlZCByZXNlcnZlIGluIGEgYnVsayByZXNlcnZlIHVwZGF0ZS4AAAAAAAAAAAAADVJlc2VydmVVcGRhdGUAAAAAAAACAAAAL05ldyByZXNlcnZlZCBhbW91bnQ7IHplcm8gcmVsZWFzZXMgdGhlIHJlc2VydmUuAAAAAAZhbW91bnQAAAAAAAsAAAAoTWFuZGF0ZSB3aG9zZSByZXNlcnZlIGlzIGJlaW5nIHJlcGxhY2VkLgAAAAptYW5kYXRlX2lkAAAAAAAG", "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNlbWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUgbmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==", "AAAABQAAAE1FbWl0dGVkIHdoZW4gdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBkZWJpdHMgYSBzdWJzY3JpYmVyIHRvIHBheSBhIG1lcmNoYW50LgAAAAAAAAAAAAAFRGViaXQAAAAAAAABAAAABWRlYml0AAAAAAAABQAAABBBY2NvdW50IGRlYml0ZWQuAAAABHVzZXIAAAATAAAAAQAAACxUb2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSBkZWJpdGVkIGFzc2V0LgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJ1JlY2lwaWVudCBhZGRyZXNzIHJlY2VpdmluZyB0aGUgdG9rZW5zLgAAAAACdG8AAAAAABMAAAABAAAAJEFtb3VudCB0cmFuc2ZlcnJlZCB0byB0aGUgcmVjaXBpZW50LgAAAAZhbW91bnQAAAAAAAsAAAAAAAAAPVJlbWFpbmluZyBzcGVuZGFibGUgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAAAI=", "AAAABQAAADRFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGZ1bmRzIHRoZWlyIHZhdWx0IGJhbGFuY2UuAAAAAAAAAAdEZXBvc2l0AAAAAAEAAAAHZGVwb3NpdAAAAAAEAAAAIUFjY291bnQgdGhhdCBkZXBvc2l0ZWQgdGhlIGZ1bmRzLgAAAAAAAAR1c2VyAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRva2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAO1VwZGF0ZWQgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAAg==", "AAAABQAAAC9FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIGJhY2sgb3V0LgAAAAAAAAAACFdpdGhkcmF3AAAAAQAAAAh3aXRoZHJhdwAAAAQAAAAgQWNjb3VudCB0aGF0IHdpdGhkcmV3IHRoZSBmdW5kcy4AAAAEdXNlcgAAABMAAAABAAAALlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgb2YgdGhlIHdpdGhkcmF3biBhc3NldC4AAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAG0Ftb3VudCBvZiB0b2tlbnMgd2l0aGRyYXduLgAAAAAGYW1vdW50AAAAAAALAAAAAAAAAD1SZW1haW5pbmcgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAAAB2JhbGFuY2UAAAAACwAAAAAAAAAC", "AAAABQAAAatFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmVsZWFzZXMgdGhlIHJlc2VydmUgZWFybWFya2VkCmZvciBvbmUgbWFuZGF0ZSAoIzI5NSkuIGBhbW91bnRgIGlzIHRoZSBtYW5kYXRlJ3MgbmV3IHJlc2VydmUgKDAgbWVhbnMKcmVsZWFzZWQpIGFuZCBgcmVzZXJ2ZWRfdG90YWxgIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwgcmVzZXJ2ZSBmb3IgdGhlCnRva2VuIGFmdGVyd2FyZHMsIHNvIGFuIGluZGV4ZXIgY2FuIHRyYWNrIGJvdGggd2l0aG91dCBhIGNvbnRyYWN0IHJlYWQuCgpBIGRlYml0IHRoYXQgZHJhd3MgYSByZXNlcnZlIGRvd24gZG9lcyBub3QgZW1pdCB0aGlzIGV2ZW50OyBpdHMgYERlYml0YAphbHJlYWR5IHJlcG9ydHMgdGhlIG1vdmVtZW50LCBhbmQgYHJlc2VydmVkYCByZXR1cm5zIHRoZSByZW1haW5kZXIuAAAAAAAAAAAKUmVzZXJ2ZVNldAAAAAAAAQAAAAtyZXNlcnZlX3NldAAAAAAFAAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSBpcyBlYXJtYXJrZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAJFRva2VuIHRoZSByZXNlcnZlIGlzIGRlbm9taW5hdGVkIGluLgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJU1hbmRhdGUgdGhlIHJlc2VydmUgaXMgZWFybWFya2VkIGZvci4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAA/TmV3IHJlc2VydmUgZm9yIHRoaXMgbWFuZGF0ZS4gMCBtZWFucyB0aGUgcmVzZXJ2ZSB3YXMgcmVsZWFzZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAQ1RvdGFsIHJlc2VydmVkIGJ5IGB1c2VyYCBpbiBgdG9rZW5gIGFjcm9zcyBhbGwgbWFuZGF0ZXMgYWZ0ZXJ3YXJkcy4AAAAADnJlc2VydmVkX3RvdGFsAAAAAAALAAAAAAAAAAI=", "AAAABQAAAJdFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIG91dCB0byBhIGRlc3RpbmF0aW9uIG90aGVyIHRoYW4KdGhlbXNlbHZlcy4gVGhlIHN1YnNjcmliZXIgYXV0aG9yaXplcyB0aGUgY2FsbDsgdGhlIGRlc3RpbmF0aW9uIGRvZXMgbm90Cm5lZWQgdG8uAAAAAAAAAAAKV2l0aGRyYXdUbwAAAAAAAQAAAAt3aXRoZHJhd190bwAAAAAFAAAAIkFjY291bnQgd2hvc2UgYmFsYW5jZSB3YXMgZGViaXRlZC4AAAAAAAR1c2VyAAAAEwAAAAEAAAAhQWNjb3VudCB0aGF0IHJlY2VpdmVkIHRoZSB0b2tlbnMuAAAAAAAAAnRvAAAAAAATAAAAAQAAAC5Ub2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSB3aXRoZHJhd24gYXNzZXQuAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAABtBbW91bnQgb2YgdG9rZW5zIHdpdGhkcmF3bi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAA9UmVtYWluaW5nIHNwZW5kYWJsZSBiYWxhbmNlIG9mIHRoZSBzdWJzY3JpYmVyIGZvciB0aGlzIHRva2VuLgAAAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAAg==", "AAAABQAAAGxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIG9wZXJhdG9yCmFsbG93ZWQgdG8gYGRlcG9zaXRfZm9yYCB0aGVtICgjNDMxKS4AAAAAAAAAC09wZXJhdG9yU2V0AAAAAAEAAAAMb3BlcmF0b3Jfc2V0AAAAAgAAACJTdWJzY3JpYmVyIHdob3NlIG9wZXJhdG9yIGNoYW5nZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA3TmV3IG9wZXJhdG9yLCBvciBgTm9uZWAgd2hlbiB0aGUgc3Vic2NyaWJlciByZW1vdmVkIGl0LgAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAAAAAAC", "AAAABQAAAEZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNldHMgdGhlIHBlci10b2tlbiBkZXBvc2l0IGNhcCBvZiBhIHN1YnNjcmliZXIuAAAAAAAAAAAADURlcG9zaXRDYXBTZXQAAAAAAAABAAAAD2RlcG9zaXRfY2FwX3NldAAAAAADAAAAJkFjY291bnQgd2hvc2UgZGVwb3NpdCBjYXAgd2FzIHVwZGF0ZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAKlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgc3ViamVjdCB0byB0aGUgY2FwLgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAiVGhlIG5ldyBjYXAuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAAAA2NhcAAAAAALAAAAAAAAAAI=", "AAAABQAAAGpFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIG1pbmltdW0gYmFsYW5jZSBhIGB3aXRoZHJhd2Agb3IKYHdpdGhkcmF3X3RvYCBtdXN0IGxlYXZlIGJlaGluZCAoIzQzMikuAAAAAAAAAAAADU1pbkJhbGFuY2VTZXQAAAAAAAABAAAAD21pbl9iYWxhbmNlX3NldAAAAAACAAAAH0FkbWluIHRoYXQgY2hhbmdlZCB0aGUgc2V0dGluZy4AAAAABWFkbWluAAAAAAAAEwAAAAEAAAA5TmV3IG1pbmltdW0sIGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQuIDAgZGlzYWJsZXMgaXQuAAAAAAAAA21pbgAAAAALAAAAAAAAAAI=", "AAAABQAAAJJFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdyb3RlLgAAAAAAAAAAABBDb250cmFjdFVwZ3JhZGVkAAAAAQAAABFjb250cmFjdF91cGdyYWRlZAAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAC", "AAAABQAAAQ5FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyJ3MgZGVzaWduYXRlZCBvcGVyYXRvciAoZm9yIGV4YW1wbGUgYSBjdXN0b2R5CndhbGxldCkgZGVwb3NpdHMgaW50byB0aGUgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2Ugb24gdGhlaXIgYmVoYWxmCigjNDMxKS4gYG9wZXJhdG9yYCBpcyB0aGUgYWNjb3VudCB3aG9zZSB0b2tlbnMgbW92ZWQgYW5kIHdob3NlCmF1dGhvcml6YXRpb24gd2FzIHJlcXVpcmVkOyBgc3Vic2NyaWJlcmAgb3ducyB0aGUgY3JlZGl0ZWQgYmFsYW5jZS4AAAAAAAAAAAAQRGVsZWdhdGVkRGVwb3NpdAAAAAEAAAARZGVsZWdhdGVkX2RlcG9zaXQAAAAAAAAFAAAALkRlc2lnbmF0ZWQgb3BlcmF0b3IgdGhhdCBwYWlkIGZvciB0aGUgZGVwb3NpdC4AAAAAAAhvcGVyYXRvcgAAABMAAAABAAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSB3YXMgY3JlZGl0ZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRva2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMVVwZGF0ZWQgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAAAI=", "AAAABQAAAHBFbWl0dGVkIHdoZW4gdGhlIHZhdWx0IGFkbWluIHJlbGVhc2VzIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBmb3IgYQpzdWJzY3JpYmVyIHZpYSBgZW1lcmdlbmN5X3dpdGhkcmF3YCAoIzM0MSkuAAAAAAAAABFFbWVyZ2VuY3lXaXRoZHJhdwAAAAAAAAEAAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAACAAAANFN1YnNjcmliZXIgd2hvc2UgcGVyLW1hbmRhdGUgcmVzZXJ2ZXMgd2VyZSByZWxlYXNlZC4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA7U3VtIG9mIHJlbGVhc2VkIHJlc2VydmVzIGFjcm9zcyBhbGwgbWFuZGF0ZXMgZm9yIHRoZSB0b2tlbi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAAC", "AAAABQAAAH9FbWl0dGVkIGFsb25nc2lkZSBgV2l0aGRyYXdgIHdoZW4gYSBzdWJzY3JpYmVyIHRha2VzIHRoZWlyIGZ1bGwgYmFsYW5jZQpiYWNrIHdpdGhpbiB0aGUgY29vbGRvd24gdGhhdCBmb2xsb3dzIGEgZGVwb3NpdCAoIzQzMCkuAAAAAAAAAAASQ29vbGRvd25XaXRoZHJhd2FsAAAAAAABAAAAE2Nvb2xkb3duX3dpdGhkcmF3YWwAAAAABQAAACBBY2NvdW50IHRoYXQgd2l0aGRyZXcgdGhlIGZ1bmRzLgAAAAR1c2VyAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgd2l0aGRyYXduIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAA1QW1vdW50IHJldHVybmVkOiB0aGUgZnVsbCBiYWxhbmNlLCB3aXRoIG5vIGZlZSB0YWtlbi4AAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAEFQYXJ0IG9mIGBhbW91bnRgIHRoYXQgd2FzIHJlc2VydmVkIGZvciBtYW5kYXRlcyBhbmQgZ290IHJlbGVhc2VkLgAAAAAAABFyZWxlYXNlZF9yZXNlcnZlcwAAAAAAAAsAAAAAAAAAN0xlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgY29vbGRvd24gd291bGQgaGF2ZSBlbmRlZC4AAAAAEGNvb2xkb3duX2VuZHNfYXQAAAAEAAAAAAAAAAI=", "AAAABQAAAHxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIGNvLXNpZ25lcgp3aG9zZSBzaWduYXR1cmUgdGhlaXIgbGFyZ2Ugd2l0aGRyYXdhbHMgbmVlZCAoIzQzMykuAAAAAAAAABVXaXRoZHJhd2FsQ29zaWduZXJTZXQAAAAAAAABAAAAF3dpdGhkcmF3YWxfY29zaWduZXJfc2V0AAAAAAIAAAAyU3Vic2NyaWJlciB3aG9zZSB3aXRoZHJhd2FscyB0aGUgY28tc2lnbmVyIGd1YXJkcy4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAADpUaGUgbmV3IGNvLXNpZ25lcjsgYE5vbmVgIG1lYW5zIHRoZSBjby1zaWduZXIgd2FzIHJlbW92ZWQuAAAAAAAIY29zaWduZXIAAAPoAAAAEwAAAAAAAAAC", "AAAABQAAAGtFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMKdGhlIHN1YnNjcmliZXIncyBjby1zaWduZXIgKCM0MzMpLgAAAAAAAAAAG0xhcmdlV2l0aGRyYXdhbFRocmVzaG9sZFNldAAAAAABAAAAHmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkX3NldAAAAAAAAgAAACFBZG1pbiB0aGF0IGNoYW5nZWQgdGhlIHRocmVzaG9sZC4AAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAD9UaGUgbmV3IHRocmVzaG9sZCBpbiBlYWNoIHRva2VuJ3Mgc21hbGxlc3QgdW5pdDsgMCBkaXNhYmxlcyBpdC4AAAAACXRocmVzaG9sZAAAAAAAAAsAAAAAAAAAAg==", "AAAAAAAAAChBZG1pbiBhZGRyZXNzIGNvbmZpZ3VyZWQgZm9yIHRoaXMgdmF1bHQuAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAnZEZWJpdCBhIHN1YnNjcmliZXIgYW5kIHBheSBgdG9gLiBSZXN0cmljdGVkIHRvIHRoZSBzdWJzY3JpcHRpb24KY29udHJhY3QsIHdoaWNoIGlzIHRoZSBkaXJlY3QgY2FsbGVyIGFuZCBpcyB0aGVyZWZvcmUgaW1wbGljaXRseQphdXRob3JpemVkIGJ5IHRoZSBob3N0IHdoZW4gaXQgaW52b2tlcyB0aGlzIGZ1bmN0aW9uLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcmVnaXN0ZXJlZCBgc3Vic2NyaXB0aW9uYCBjb250cmFjdC4KCiMgRXZlbnRzCkVtaXRzIFtgRGViaXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGlzIHNldCwKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsIG9yIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXQppZiBgYW1vdW50YCBleGNlZWRzIGB1c2VyYCdzIHVucmVzZXJ2ZWQgYmFsYW5jZS4gVGhpcyBlbnRyeSBwb2ludAppcyBub3QgdGllZCB0byBhIG1hbmRhdGUsIHNvIGl0IGNhbiBuZXZlciBkcmF3IG9uIGEgcmVzZXJ2ZTsgdXNlCltgVmF1bHQ6OmRlYml0X21hbmRhdGVgXSBmb3IgYSBtYW5kYXRlJ3Mgb3duIGNoYXJnZS4AAAAAAAVkZWJpdAAAAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAZoZWFsdGgAAAAAAAAAAAABAAAH0AAAAA5Db250cmFjdEhlYWx0aAAA", "AAAAAAAAAINUb3RhbCBiYWxhbmNlIG9mIGB1c2VyYCBpbiBgdG9rZW5gIGhlbGQgaW4gdGhlIHZhdWx0LCByZXNlcnZlZCBvcgpub3QuIFNlZSBgdW5yZXNlcnZlZF9iYWxhbmNlYCBmb3IgdGhlIHBhcnQgb3V0c2lkZSBldmVyeSByZXNlcnZlLgAAAAAHYmFsYW5jZQAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=", "AAAAAAAAAeVNb3ZlIGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSB0aGUgc3Vic2NyaWJlcidzIHdhbGxldCBpbnRvIHRoZSB2YXVsdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BEZXBvc2l0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLCBbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXQppZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAgaXMgbm90IGFsbG93ZWQsCltgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkIGV4Y2VlZCB0aGUKc3Vic2NyaWJlcidzIGNhcCwgb3IgW2BFcnJvcjo6UmF0ZUxpbWl0RXhjZWVkZWRgXSBpZiB0aGUKKHVzZXIsIHRva2VuKSBwYWlyIGhhcyB1c2VkIGl0cyBkZXBvc2l0L3dpdGhkcmF3IGJ1ZGdldCBmb3IgdGhpcwp3aW5kb3cgKCMzMTQpLgAAAAAAAAdkZXBvc2l0AAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAACVUaGUgdmVyc2lvbiBvZiB0aGlzIGNvbnRyYWN0J3MgY3JhdGUuAAAAAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAQ", "AAAAAAAAAL5CYWxhbmNlcyBvZiBgdXNlcmAgZm9yIGVhY2ggdG9rZW4gaW4gYHRva2Vuc2AsIGluIHRoZSBzYW1lIG9yZGVyIGFzCmB0b2tlbnNgLiBNaXNzaW5nIGVudHJpZXMgYXJlIHJldHVybmVkIGFzIDAuIEZhaWxzIHdpdGgKYFRvb01hbnlUb2tlbnNgIHdoZW4gYHRva2Vuc2AgY29udGFpbnMgbW9yZSB0aGFuIDIwIGVudHJpZXMgKCMzOCkuAAAAAAAIYmFsYW5jZXMAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAGdG9rZW5zAAAAAAPqAAAAEwAAAAEAAAPpAAAD6gAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAD9UaGUgb3BlcmF0b3IgYHN1YnNjcmliZXJgIGRlc2lnbmF0ZWQgZm9yIGBkZXBvc2l0X2ZvcmAsIGlmIGFueS4AAAAACG9wZXJhdG9yAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==", "AAAAAAAAAE1UaGUgcmVzZXJ2ZSBgdXNlcmAgZWFybWFya2VkIGZvciBgbWFuZGF0ZV9pZGAgaW4gYHRva2VuYC4gMCB3aGVuCm5vbmUgaXMgc2V0LgAAAAAAAAhyZXNlcnZlZAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAACw==", "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gdGhlIHN1YnNjcmliZXIuIEFsd2F5cyBhdmFpbGFibGU6IHRoZSB2YXVsdApuZXZlciBsb2NrcyBhIGJhbGFuY2UsIHNvIGEgc3Vic2NyaWJlciBjYW4gZXhpdCBhdCBhbnkgdGltZS4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLiBBIHJlc2VydmUKaXMgdGhlIHN1YnNjcmliZXIncyBvd24gZWFybWFyayAoIzI5NSkgYW5kIGBzZXRfcmVzZXJ2ZSguLiwgMClgCnJlbGVhc2VzIGl0IGF0IGFueSB0aW1lLCBzbyByZXNlcnZpbmcgbmV2ZXIgdHJhcHMgZnVuZHM6IGl0IG9ubHkKc3RvcHMgdGhlbSBsZWF2aW5nIGJ5IGFjY2lkZW50IHdoaWxlIGEgbWFuZGF0ZSBpcyBjb3VudGluZyBvbiB0aGVtLgoKV2l0aGluIHRoZSBjb29sZG93biB0aGF0IGZvbGxvd3MgZXZlcnkgZGVwb3NpdCAoIzQzMCksIHdpdGhkcmF3aW5nCmV4YWN0bHkgdGhlIGZ1bGwgYmFsYW5jZSBhbHdheXMgcGF5cyBpdCBvdXQsIHdpdGggbm8gZmVlOiB0aGUKc3Vic2NyaWJlcidzIHJlc2VydmVzIGFyZSByZWxlYXNlZCBpbiB0aGUgc2FtZSBjYWxsIGFuZCB0aGUgbWluaW11bQpiYWxhbmNlIGRvZXMgbm90IGFwcGx5LiBBbnkgb3RoZXIgYW1vdW50IGZvbGxvd3MgdGhlIHVzdWFsIHJ1bGVzLgpUaGUgY28tc2lnbmVyIGFuZCByYXRlLWxpbWl0IHByb3RlY3Rpb25zIHN0YXkgaW4gZm9yY2UgdGhyb3VnaG91dC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLiBBYm92ZSB0aGUgbGFyZ2Utd2l0aGRyYXdhbAp0aHJlc2hvbGQsIGEgYHVzZXJgIHdpdGggYSBjby1zaWduZXIgYWxzbyBuZWVkcyB0aGUgY28tc2lnbmVyJ3MKYXV0aG9yaXphdGlvbiBmb3IgdGhpcyBleGFjdCBjYWxsICgjNDMzKS4KCiMgRXZlbnRzCkVtaXRzIFtgV2l0aGRyYXdgXSwgcHJlY2VkZWQgYnkgW2BDb29sZG93bldpdGhkcmF3YWxgXSBmb3IgYSBmdWxsCndpdGhkcmF3YWwgd2l0aGluIHRoZSBjb29sZG93bi4KCiMgRXJyb3JzAAAACHdpdGhkcmF3AAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAW9XaGV0aGVyIGBkZWJpdF9tYW5kYXRlKHVzZXIsIHRva2VuLCBtYW5kYXRlX2lkLCBfLCBhbW91bnQpYCB3b3VsZApzdWNjZWVkIHJpZ2h0IG5vdyBvbiBiYWxhbmNlIGFuZCBzcGVuZC1saW1pdCBncm91bmRzOiB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhlIG1hbmRhdGUncyByZXNlcnZlIGNvdmVycyBgYW1vdW50YCwgYW5kCnRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQgaGFzIHJvb20gZm9yIGl0LiBSZWFkcyBzdG9yYWdlIG9ubHkuCgpUaGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IHVzZXMgdGhpcyB0byBwcm92ZSBvbiBjaGFpbiB0aGF0IGEgZHVlCmNoYXJnZSB3b3VsZCBmYWlsIGJlZm9yZSBmbGFnZ2luZyBpdCAoIzI5NikuAAAAAAljYW5fZGViaXQAAAAAAAAEAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAAAQ==", "AAAAAAAAAQJUaGUgbW9zdCBgZGViaXRfbWFuZGF0ZWAgY291bGQgdGFrZSBmb3IgYG1hbmRhdGVfaWRgIHJpZ2h0IG5vdzogdGhlCnVucmVzZXJ2ZWQgYmFsYW5jZSBwbHVzIHRoZSBtYW5kYXRlJ3Mgb3duIHJlc2VydmUsIGxpbWl0ZWQgYnkgd2hhdAppcyBsZWZ0IG9mIHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQuIE5ldmVyIG5lZ2F0aXZlLgoKVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBzaXplcyBwYXJ0aWFsIGNoYXJnZXMgd2l0aCB0aGlzICgjNDI5KS4AAAAAAAlkZWJpdGFibGUAAAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAAs=", "AAAAAAAAAQJXaGV0aGVyIGB1c2VyYCBtYXkgZGVwb3NpdCBgdG9rZW5gIGludG8gdGhlIHZhdWx0LiBSZXR1cm5zIGB0cnVlYAp3aGVuIHRoZSBhbGxvd2xpc3QgaXMgZGlzYWJsZWQsIG9yIHdoZW4gaXQgaXMgZW5hYmxlZCBhbmQgYHRva2VuYAppcyBleHBsaWNpdGx5IGFsbG93ZWQuIFRoaXMgaXMgYSBjb252ZW5pZW5jZSB2aWV3IHNvIGNhbGxlcnMgZG8gbm90Cm5lZWQgdG8gcmVhZCBib3RoIGBhbGxvd2xpc3RfZW5hYmxlZGAgYW5kIGB0b2tlbl9hbGxvd2VkYC4AAAAAAAtjYW5fZGVwb3NpdAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAE=", "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IHR3byByZWNpcGllbnRzIGZyb20gdGhhdCBkZWJpdC4KCmBjaGFyZ2VgIHNwbGl0cyBldmVyeSBzZXR0bGVtZW50IGludG8gYSBtZXJjaGFudCBzaGFyZSBhbmQgYSBwcm90b2NvbApmZWUuIFNldHRsaW5nIHRoYXQgd2l0aCB0d28gYGRlYml0YCBjYWxscyByZXBlYXRlZCB0aGUgYXV0aG9yaXphdGlvbgpjaGVjaywgdGhlIGBTdWJzY3JpcHRpb25gIHJlYWQgYW5kIHRoZSBiYWxhbmNlIHJlYWQgYW5kIHdyaXRlIGZvciB0aGUKc2FtZSB0b3RhbC4gYGRlYml0X3NwbGl0YCBwZXJmb3JtcyB0aGVtIG9uY2UsIHRoZW4gbWFrZXMgdGhlIHNhbWUgdHdvCnRva2VuIHRyYW5zZmVycyBhbmQgZW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZywgd2l0aCB0aGUKcnVubmluZyBiYWxhbmNlcyB0d28gc2VxdWVudGlhbCBgZGViaXRgIGNhbGxzIHdvdWxkIGhhdmUgcmVwb3J0ZWQ6CnRoZSBmaXJzdCBldmVudCBjYXJyaWVzIHRoZSBiYWxhbmNlIGFmdGVyIGBhbW91bnRfYWAsIHRoZSBzZWNvbmQgdGhlCmJhbGFuY2UgYWZ0ZXIgYm90aCBsZWdzLgoKYGFtb3VudF9hYCBtdXN0IGJlIHBvc2l0aXZlLCBsaWtlIGBkZWJpdGAuIGBhbW91bnRfYmAgbWF5IGJlIHplcm86IGEKc2V0dGxlbWVudCB3aXRoIG5vIHByb3RvY29sIGZlZSB0aGVuIGhhcyBhIHNpbmdsZSBsZWcgYW5kIGVtaXRzIGEKc2luZ2xlIFtgRGViaXRgXSwgZXhhY3RseSBhcyBvbmUgYGRlYml0YCBjYWxsIHdvdWxkIGhhdmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGlzCnNldCwgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnRfYSA8PSAwYCBvciBgAAAAC2RlYml0X3NwbGl0AAAAAAYAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABHRvX2EAAAATAAAAAAAAAAhhbW91bnRfYQAAAAsAAAAAAAAABHRvX2IAAAATAAAAAAAAAAhhbW91bnRfYgAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAADhUaGUgZGVwb3NpdCBjYXAgZm9yICh1c2VyLCB0b2tlbikuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAtkZXBvc2l0X2NhcAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=", "AAAAAAAABABEZXBvc2l0IGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSBgb3BlcmF0b3JgJ3Mgd2FsbGV0IGludG8KYHN1YnNjcmliZXJgJ3MgdmF1bHQgYmFsYW5jZSAoIzQzMSkuIE9ubHkgdGhlIG9wZXJhdG9yIHRoZQpzdWJzY3JpYmVyIGRlc2lnbmF0ZWQgd2l0aCBbYFZhdWx0OjpzZXRfb3BlcmF0b3JgXSBtYXkgY2FsbCB0aGlzOgp0aGUgb3BlcmF0b3IgaXMgYSBwZXItc3Vic2NyaWJlciBzZXR0aW5nLCBub3QgYSBnbG9iYWwgcm9sZS4KCkFwcGxpZXMgdGhlIHNhbWUgYWxsb3dsaXN0LCBkZXBvc2l0LWNhcCBhbmQgcGVyLXdpbmRvdyBvcGVyYXRpb24KY2hlY2tzIGFzIGBkZXBvc2l0YCwgYWxsIGp1ZGdlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyLCBzbyBmdW5kaW5nCm9uIHNvbWVvbmUncyBiZWhhbGYgY2Fubm90IGJ5cGFzcyB0aGVtLiBSZXN0cmljdGluZyB0aGUgcGF5ZXIgdG8KdGhlIGRlc2lnbmF0ZWQgb3BlcmF0b3IgYWxzbyBzdG9wcyBhIHN0cmFuZ2VyIGZyb20gc3BlbmRpbmcgYQpzdWJzY3JpYmVyJ3MgZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb24gYnVkZ2V0ICgjMzE0KSB3aXRoIGR1c3QKZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBvcGVyYXRvcmAuIFRoZSBzdWJzY3JpYmVyIGRvZXMgbm90CnNpZ247IHRoZXkgY29uc2VudGVkIHdoZW4gdGhleSBkZXNpZ25hdGVkIHRoZSBvcGVyYXRvci4KCiMgRXZlbnRzCkVtaXRzIFtgRGVsZWdhdGVkRGVwb3NpdGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RPcGVyYXRvcmBdIGlmIGBvcGVyYXRvcmAgaXMgbm90IGBzdWJzY3JpYmVyYCdzCmRlc2lnbmF0ZWQgb3BlcmF0b3IsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLApbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXSBpZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAKaXMgbm90IGFsbG93ZWQsIFtgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkCmV4Y2VlAAAAC2RlcG9zaXRfZm9yAAAAAAQAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAF9UaGUgbWluaW11bSBiYWxhbmNlIGEgYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gIG11c3QgbGVhdmUKYmVoaW5kICgjNDMyKS4gMCBtZWFucyBubyBtaW5pbXVtLgAAAAALbWluX2JhbGFuY2UAAAAAAAAAAAEAAAAL", "AAAAAAAABABFYXJtYXJrIGBhbW91bnRgIG9mIHRoZSBzdWJzY3JpYmVyJ3MgYHRva2VuYCBiYWxhbmNlIGZvciBvbmUKbWFuZGF0ZSAoIzI5NSksIHJlcGxhY2luZyBhbnkgcmVzZXJ2ZSBpdCBhbHJlYWR5IGhhZC4gYDBgIHJlbGVhc2VzCnRoZSByZXNlcnZlLgoKV2hpbGUgcmVzZXJ2ZWQsIHRob3NlIGZ1bmRzIGNhbiBiZSBzcGVudCBvbmx5IGJ5IGBtYW5kYXRlX2lkYCdzCm93biBjaGFyZ2VzICh0aHJvdWdoIGBkZWJpdF9tYW5kYXRlYCAvIGBkZWJpdF9zcGxpdF9tYW5kYXRlYCwgd2hpY2gKZHJhdyB0aGUgcmVzZXJ2ZSBkb3duIGZpcnN0KS4gT3RoZXIgbWFuZGF0ZXMnIGRlYml0cywgcGxhaW4KYGRlYml0YC9gZGViaXRfc3BsaXRgLCBgd2l0aGRyYXdgIGFuZCBgd2l0aGRyYXdfYWxsYCBzZWUgb25seSB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlLiBUaGUgc3Vic2NyaWJlciBjYW4gcmVsZWFzZSBhIHJlc2VydmUgYXQgYW55CnRpbWUsIHNvIGEgcmVzZXJ2ZSBuZXZlciB0cmFwcyBmdW5kcy4KClRoZSB2YXVsdCBkb2VzIG5vdCBrbm93IG1hbmRhdGVzOiBgbWFuZGF0ZV9pZGAgaXMgdGhlIHN1YnNjcmlwdGlvbgpjb250cmFjdCdzIGlkLCB3aGljaCB0aGF0IGNvbnRyYWN0IHBhc3NlcyBvbiBldmVyeSBtYW5kYXRlIGRlYml0LgpSZXNlcnZpbmcgZm9yIGFuIGlkIHRoYXQgaXMgbm90IHRoZSBzdWJzY3JpYmVyJ3Mgb3duIG1hbmRhdGUgb25seQpldmVyIHdpdGhob2xkcyB0aGUgc3Vic2NyaWJlcidzIG1vbmV5IGZyb20gdGhlbXNlbHZlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BSZXNlcnZlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDwgMGAsCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwgcmVzZXJ2ZQpmb3IgYHRva2VuYCB3b3VsZCBleGNlZWQgdGhlaXIgYmFsYW5jZSwgb3IKW2BFcnJvcjo6UmVzZXJ2ZUNhcEV4AAAAC3NldF9yZXNlcnZlAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAD9UaGUgdXNlcidzIHN0b3JlZCBzcGVuZGluZyBsaW1pdC4gYGFtb3VudCA9PSAwYCBtZWFucyBubyBsaW1pdC4AAAAAC3NwZW5kX2xpbWl0AAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAH0AAAAApTcGVuZExpbWl0AAA=", "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gYSBkZXN0aW5hdGlvbiBjaG9zZW4gYnkgdGhlIHN1YnNjcmliZXIuCgpJZGVudGljYWwgdG8gW2BWYXVsdDo6d2l0aGRyYXdgXSBleGNlcHQgdGhhdCB0aGUgdG9rZW5zIGFyZSBzZW50IHRvCmB0b2AgaW5zdGVhZCBvZiB0aGUgY2FsbGVyLiBPbmx5IGB1c2VyYCBhdXRob3JpemVzOiBgdG9gIGlzIGEKZGVzdGluYXRpb24sIG5vdCBhIHNlY29uZCBzaWduZXIsIHNvIGZ1bmRzIGNhbiBiZSBzd2VwdCB0byBhCmN1c3RvZHksIGhhcmR3YXJlIG9yIHRyZWFzdXJ5IGFkZHJlc3Mgd2l0aG91dCBnaXZpbmcgdGhhdCBhZGRyZXNzCmF1dGhvcml0eSBvdmVyIHRoZSB2YXVsdC4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLCBleGFjdGx5IGFzCndpdGggYHdpdGhkcmF3YC4gQSBkZXN0aW5hdGlvbiBtYXkgYmUgYHVzZXJgIGl0c2VsZiwgaW4gd2hpY2ggY2FzZQp0aGlzIGJlaGF2ZXMgbGlrZSBgd2l0aGRyYXdgIGJ1dCByZXBvcnRzIFtgV2l0aGRyYXdUb2BdLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgdXNlcmAuIGB0b2AgbmVlZHMgbm8gYXV0aG9yaXphdGlvbi4KQWJvdmUgdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28KbmVlZHMgdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3VG9gXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsCltgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXSBpZiBgYW1vdW50YCBleGNlZWRzIHRoZSB1c2VyJ3MKdW5yZXNlcnZlZCBiYWxhbmNlLCBbYEVycm9yOjpCZWxvd01pbkJhbGFuY2VgXSBpZiB0aGUgd2l0aGRyYXdhbAp3b3VsZCBsZWF2ZSBsZXNzIHRoYW4gW2BWYXVsdDo6bWluX2JhbGFuY2VgXSAoIzQzMiksAAAAC3dpdGhkcmF3X3RvAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMgb25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVzcyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3IuAAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAldEZXNpZ25hdGUgdGhlIGFjY291bnQgYWxsb3dlZCB0byBkZXBvc2l0IGludG8gYHN1YnNjcmliZXJgJ3MgdmF1bHQKYmFsYW5jZSBvbiB0aGVpciBiZWhhbGYgd2l0aCBgZGVwb3NpdF9mb3JgICgjNDMxKSwgZm9yIGV4YW1wbGUgYQpjdXN0b2R5IHdhbGxldCB0aGF0IHRvcHMgdGhlIHN1YnNjcmliZXIgdXAuIEVhY2ggc3Vic2NyaWJlciBoYXMgYXQKbW9zdCBvbmUgb3BlcmF0b3I7IGEgbmV3IGRlc2lnbmF0aW9uIHJlcGxhY2VzIHRoZSBvbGQgb25lIGFuZApgTm9uZWAgcmVtb3ZlcyBpdC4KCkFuIG9wZXJhdG9yIGNhbiBvbmx5IGFkZCBmdW5kcy4gSXQgY2Fubm90IHdpdGhkcmF3LCByZXNlcnZlIG9yCmNoYW5nZSBsaW1pdHMsIHNvIGRlc2lnbmF0aW5nIG9uZSBuZXZlciBwdXRzIHRoZSBiYWxhbmNlIGF0IHJpc2suCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgT3BlcmF0b3JTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgb3BlcmF0b3JgIGlzIHRoZSBzdWJzY3JpYmVyCml0c2VsZiBvciB0aGlzIHZhdWx0IGNvbnRyYWN0LgAAAAAMc2V0X29wZXJhdG9yAAAAAgAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAp9SZXBsYWNlIHNldmVyYWwgbWFuZGF0ZSByZXNlcnZlcyB3aGlsZSB3cml0aW5nIHRoZSBhZ2dyZWdhdGUKcmVzZXJ2ZWQgdG90YWwgb25seSBvbmNlLiBFbnRyaWVzIGFyZSB2YWxpZGF0ZWQgYmVmb3JlIGFueSB3cml0ZS4KCkR1cGxpY2F0ZSBtYW5kYXRlIElEcyBhcmUgcmVqZWN0ZWQ7IGNhbGxlcnMgc2hvdWxkIHN1cHBseSB0aGUgZmluYWwKZGVzaXJlZCBhbW91bnQgZm9yIGVhY2ggbWFuZGF0ZSBleGFjdGx5IG9uY2UuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGB1c2VyYC4KCiMgRXZlbnRzCkVtaXRzIG9uZSBbYFJlc2VydmVTZXRgXSBwZXIgdXBkYXRlLCBpbiBpbnB1dCBvcmRlci4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6RW1wdHlSZXNlcnZlQmF0Y2hgXSBmb3IgYW4gZW1wdHkgYmF0Y2gsCltgRXJyb3I6OlJlc2VydmVCYXRjaFRvb0xhcmdlYF0gYWJvdmUgW2BNQVhfUkVTRVJWRV9VUERBVEVTYF0sCltgRXJyb3I6OkR1cGxpY2F0ZVJlc2VydmVgXSBmb3IgcmVwZWF0ZWQgbWFuZGF0ZSBJRHMsCltgRXJyb3I6OkludmFsaWRBbW91bnRgXSBmb3IgYSBuZWdhdGl2ZSBhbW91bnQsIG9yCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSByZXN1bHRpbmcgYWdncmVnYXRlIGV4Y2VlZHMKdGhlIHVzZXIncyBiYWxhbmNlLgAAAAAMc2V0X3Jlc2VydmVzAAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAHdXBkYXRlcwAAAAPqAAAH0AAAAA1SZXNlcnZlVXBkYXRlAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAEZBZGRyZXNzIG9mIHRoZSBzdWJzY3JpcHRpb24gY29udHJhY3QgY3VycmVudGx5IGFsbG93ZWQgdG8gZGViaXQgZnVuZHMuAAAAAAAMc3Vic2NyaXB0aW9uAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAPdSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRoZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZvciB0cmFuc3BhcmVuY3kuAAAAAAx1cGdyYWRlX3dhc20AAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAABABXaXRoZHJhdyB0aGUgZW50aXJlIGJhbGFuY2UgaW4gb25lIGNhbGwuCgpFeGl0aW5nIG11c3Qgbm90IGJlIGEgcmFjZTogd2l0aCBgd2l0aGRyYXdgLCBhIGNoYXJnZSB0aGF0IHNldHRsZXMKYmV0d2VlbiByZWFkaW5nIHRoZSBiYWxhbmNlIGFuZCB3aXRoZHJhd2luZyBtYWtlcyB0aGUgd2l0aGRyYXcgZmFpbAp3aXRoIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXS4gVGhpcyB0YWtlcyB3aGF0ZXZlciBpcyB0aGVyZQppbnN0ZWFkLCBzbyBhIHN1YnNjcmliZXIgbGVhdmluZyB0aGUgcHJvdG9jb2wgY2Fubm90IGJlIHRod2FydGVkIGJ5CmEga2VlcGVyLgoKIkVudGlyZSIgbWVhbnMgZXZlcnl0aGluZyBub3QgcmVzZXJ2ZWQgZm9yIGEgbWFuZGF0ZSAoIzI5NSk6IGEKcmVzZXJ2ZSBzdGF5cyBiZWhpbmQgdW50aWwgdGhlIHN1YnNjcmliZXIgcmVsZWFzZXMgaXQgd2l0aApgc2V0X3Jlc2VydmUoLi4sIDApYCwgYWZ0ZXIgd2hpY2ggdGhpcyB0YWtlcyB0aGUgcmVzdC4KClRoZSBhZG1pbidzIG1pbmltdW0gYmFsYW5jZSAoIzQzMikgZG9lcyBub3QgYXBwbHkgaGVyZTogaXQgZ3VhcmRzCnBhcnRpYWwgd2l0aGRyYXdhbHMgYWdhaW5zdCBsZWF2aW5nIGEgY3ljbGUgdW5mdW5kZWQsIHdoaWxlIHRoaXMgaXMKdGhlIGRlbGliZXJhdGUgZnVsbCBleGl0IHRoZSB2YXVsdCBhbHdheXMgZ3VhcmFudGVlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLiBXaGVuIHRoZSBhbW91bnQgdGFrZW4gaXMgYWJvdmUKdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28gbmVlZHMKdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YF0gZm9yIGEgbm9uLWVtcHR5IGJhbGFuY2UsIGFuZCBub3RoaW5nIGF0IGFsbCBmb3IgYW4KZW1wdHkgb25lLgoKIyBFcnJvcnMKTmV2ZXIgZmFpbHMgb24gdGhlIGJhbGFuY2UgaXRzZWxmAAAADHdpdGhkcmF3X2FsbAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAA11SdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpgcmVzZXJ2ZV9jYXBfYnBzYCBpcyBmaXhlZCBoZXJlLCBpbiBiYXNpcyBwb2ludHMgb2YgYSBzdWJzY3JpYmVyJ3MKYmFsYW5jZTogdGhlIGxhcmdlc3Qgc2hhcmUgdGhhdCBtYXkgYmUgZWFybWFya2VkIGFzIHJlc2VydmVzIGFjcm9zcwphbGwgb2YgdGhlaXIgbWFuZGF0ZXMgKCMzNDgpLiBgOV8wMDBgIGtlZXBzIDEwJSBmcmVlLCBgMGAgZm9yYmlkcwpyZXNlcnZlcyBlbnRpcmVseSBhbmQgYDEwXzAwMGAgYWxsb3dzIHJlc2VydmluZyB0aGUgd2hvbGUgYmFsYW5jZS4KCmBjb29sZG93bl9sZWRnZXJzYCBpcyBhbHNvIGZpeGVkIGhlcmU6IGhvdyBtYW55IGxlZGdlcnMgYWZ0ZXIgZWFjaApkZXBvc2l0IGEgc3Vic2NyaWJlciBtYXkgdGFrZSB0aGVpciBmdWxsIGJhbGFuY2UgYmFjaywgcmVzZXJ2ZXMKaW5jbHVkZWQgKCM0MzApLiBbYERFRkFVTFRfQ09PTERPV05fTEVER0VSU2BdIGlzIDI0IGhvdXJzIGFuZCBgMGAKdHVybnMgdGhlIHdpbmRvdyBvZmYuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRSZXNlcnZlQ2FwYF0gaWYgYHJlc2VydmVfY2FwX2JwcyA+IDEwXzAwMGAsCm9yIFtgRXJyb3I6OkludmFsaWRDb29sZG93bmBdIGlmIGBjb29sZG93bl9sZWRnZXJzYCBleGNlZWRzCltgTUFYX0NPT0xET1dOX0xFREdFUlNgXS4AAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAPcmVzZXJ2ZV9jYXBfYnBzAAAAAAQAAAAAAAAAEGNvb2xkb3duX2xlZGdlcnMAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAhJEZWJpdCBhIHN1YnNjcmliZXIgb24gYmVoYWxmIG9mIG9uZSBtYW5kYXRlICgjMjk1KS4KCklkZW50aWNhbCB0byBbYFZhdWx0OjpkZWJpdGBdLCBleGNlcHQgdGhhdCBgbWFuZGF0ZV9pZGAncyBvd24KcmVzZXJ2ZSBpcyBzcGVuZGFibGUgdG9vIGFuZCBpcyBkcmF3biBkb3duIGZpcnN0OiB0aGUgbWFuZGF0ZSBjYW4Kc3BlbmQgaXRzIHJlc2VydmUgcGx1cyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlLCB3aGlsZSBldmVyeSBvdGhlcgptYW5kYXRlJ3MgcmVzZXJ2ZSBzdGF5cyBvdXQgb2YgcmVhY2guCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgW2BEZWJpdGBdLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gbWVhbmluZwpgYW1vdW50YCBleGNlZWRzIHRoZSB1bnJlc2VydmVkIGJhbGFuY2UgcGx1cyB0aGlzIG1hbmRhdGUncyByZXNlcnZlLgAAAAAADWRlYml0X21hbmRhdGUAAAAAAAAFAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAd9Qcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2FkbWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBob3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEgbGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgAAAAANcHJvcG9zZV9hZG1pbgAAAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAG5XaGV0aGVyIGB0b2tlbmAgaXMgb24gdGhlIGFsbG93bGlzdC4gT25seSBtZWFuaW5nZnVsIHdoaWxlIHRoZQphbGxvd2xpc3QgaXMgZW5hYmxlZDsgYWJzZW50IG1lYW5zIG5vdCBhbGxvd2VkLgAAAAAADXRva2VuX2FsbG93ZWQAAAAAAAABAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAAQ==", "AAAAAAAAAf9BbW91bnQgdGhlIHN1YnNjcmliZXIgd291bGQgbmVlZCB0byBkZXBvc2l0IGZvciBgcGVyaW9kc2AgY2hhcmdlcwpvZiBgY2hhcmdlX2Ftb3VudGAgZWFjaCB1bmRlciBgbWFuZGF0ZV9pZGAuCgpUaGUgYXZhaWxhYmxlIGFtb3VudCBpbmNsdWRlcyB0aGUgbWFuZGF0ZSdzIG93biByZXNlcnZlIGFuZAp1bnJlc2VydmVkIGZ1bmRzLCBidXQgZXhjbHVkZXMgcmVzZXJ2ZXMgYmVsb25naW5nIHRvIG90aGVyIG1hbmRhdGVzLgpQYXNzIHRoZSBtYW5kYXRlJ3MgZnJvemVuIHBlci1jaGFyZ2UgYW1vdW50LiBUaGlzIHZpZXcgZG9lcyBub3QKY2hhbmdlIHN0YXRlIG9yIGNoZWNrIHRoZSBtYW5kYXRlJ3MgbGlmZWN5Y2xlIG9yIGNoYXJnZSBjYXBzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGNoYXJnZV9hbW91bnRgIGlzIG5vdCBwb3NpdGl2ZSwKb3IgW2BFcnJvcjo6QW1vdW50T3ZlcmZsb3dgXSBpZiB0aGUgdGFyZ2V0IHRvdGFsIG92ZXJmbG93cyBgaTEyOGAuAAAAAA10b3BfdXBfdGFyZ2V0AAAAAAAABQAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAANY2hhcmdlX2Ftb3VudAAAAAAAAAsAAAAAAAAAB3BlcmlvZHMAAAAABAAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAADlUb3RhbCByZXNlcnZlZCBieSBgdXNlcmAgaW4gYHRva2VuYCBhY3Jvc3MgZXZlcnkgbWFuZGF0ZS4AAAAAAAAOcmVzZXJ2ZWRfdG90YWwAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==", "AAAAAAAAAIBUaGUgbGFyZ2VzdCBzaGFyZSBvZiBhIHN1YnNjcmliZXIncyBiYWxhbmNlIHRoYXQgbWF5IGJlIHJlc2VydmVkLAppbiBiYXNpcyBwb2ludHMsIGFzIGZpeGVkIHdoZW4gdGhpcyB2YXVsdCB3YXMgZGVwbG95ZWQgKCMzNDgpLgAAAA9yZXNlcnZlX2NhcF9icHMAAAAAAAAAAAEAAAAE", "AAAAAAAAA1NDYXAgaG93IG11Y2ggYSBzdWJzY3JpYmVyIG1heSBob2xkIGZvciBvbmUgdG9rZW4uCgpXaGlsZSB0aGUgcHJvdG9jb2wgaXMgdW5hdWRpdGVkLCB0aGUgY29zdCBvZiBhIGJ1ZyBncm93cyB3aXRoIHRoZQphbW91bnQgb2Ygc3Vic2NyaWJlciBmdW5kcyB0aGUgdmF1bHQgY2FuIGhvbGQsIHNvIHRoZSBhZG1pbiBjYW4gY2FwCnRoZSBiYWxhbmNlIGEgc3Vic2NyaWJlciBtYXkga2VlcCBwZXIgdG9rZW4uIFRoZSBjYXAgaXMgcGVyCih1c2VyLCB0b2tlbik6IG9uZSBzdWJzY3JpYmVyJ3MgY2FwIG5ldmVyIGFmZmVjdHMgYW5vdGhlci4KCkEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCB3aGljaCBpcyB0aGUgZGVmYXVsdCBhbmQgd2hhdCBhbgpleGlzdGluZyBkZXBsb3ltZW50IHJ1bnMgd2l0aCB1bnRpbCBhbiBhZG1pbiBzZXRzIGEgY2FwLgoKVGhlIGNhcCBvbmx5IGdhdGVzIG5ldyBkZXBvc2l0cy4gQSBiYWxhbmNlIHRoYXQgaXMgYWxyZWFkeSBhYm92ZSBhCm5ld2x5IHNldCBjYXAgY2FuIHN0aWxsIGJlIHdpdGhkcmF3biwgYW5kIGNhbiBzdGlsbCBiZSBkZWJpdGVkIGJ5IHRoZQpzdWJzY3JpcHRpb24gY29udHJhY3Q6IHRoZSBjYXAgbGltaXRzIGhvdyBtdWNoIGNhbiBiZSBhZGRlZCwgYW5kCm5ldmVyIHRyYXBzIGZ1bmRzLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBbYERlcG9zaXRDYXBTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLCBvcgpbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGFtb3VudCA8IDBgLgAAAAAPc2V0X2RlcG9zaXRfY2FwAAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAutTZXQgdGhlIG1pbmltdW0gYmFsYW5jZSBhIHN1YnNjcmliZXIgbXVzdCBrZWVwLCBwZXIgdG9rZW4sIGFmdGVyIGEKYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gICgjNDMyKSwgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KVGhlIHBvaW50IGlzIHRvIGxlYXZlIGF0IGxlYXN0IG9uZSBiaWxsaW5nIGN5Y2xlIGNvdmVyZWQuIDAsIHRoZQpkZWZhdWx0LCBkaXNhYmxlcyB0aGUgY2hlY2sgKHRoZSBoaXN0b3JpY2FsIGJlaGF2aW91cikuCgpUaGUgbWluaW11bSBvbmx5IGJsb2NrcyBwYXJ0aWFsIHdpdGhkcmF3YWxzLiBgd2l0aGRyYXdfYWxsYCBzdGF5cwp0aGUgc3Vic2NyaWJlcidzIGd1YXJhbnRlZWQgZnVsbCBleGl0LCBzbyB0aGUgdmF1bHQgc3RpbGwgbmV2ZXIKbG9ja3MgZnVuZHM7IGRlYml0cyBieSB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFyZSBub3QgYWZmZWN0ZWQKZWl0aGVyLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgYWRtaW5gLCB3aGljaCBtdXN0IGJlIHRoZSBjb25maWd1cmVkCmFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BNaW5CYWxhbmNlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBtaW4gPCAwYC4AAAAAD3NldF9taW5fYmFsYW5jZQAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAA21pbgAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAatTZXQgb3IgcmVwbGFjZSBhIHBlci1wZXJpb2QgY2VpbGluZyBvbiB0b3RhbCBkZWJpdHMgZm9yCmAodXNlciwgdG9rZW4pYCwgYWNyb3NzIGFsbCBvZiB0aGUgdXNlcidzIG1hbmRhdGVzIGluIHRoYXQgdG9rZW4uCk9ubHkgdGhlIHVzZXIgdGhlbXNlbGYgY2FuIHNldCBpdCwgYW5kIGl0IGNhbiBvbmx5IG1ha2UgY2hhcmdlcwpmYWlsIOKAlCBpdCBuZXZlciBtb3ZlcyBmdW5kcyBhbmQgbmV2ZXIgYmxvY2tzIGB3aXRoZHJhd2AuCgpgYW1vdW50ID09IDBgIGRpc2FibGVzIHRoZSBsaW1pdCBhbmQgY2xlYXJzIHRoZSB3aW5kb3cgdHJhY2tlci4KV2hlbiBhIG5ldyBsaW1pdCBpcyBzZXQsIHRoZSB3aW5kb3cgdHJhY2tlciBpcyBjbGVhcmVkIHRvbywgc28gdGhlCm5ldyBjZWlsaW5nIGlzIGp1ZGdlZCBvbiB1c2FnZSBmcm9tIHRoaXMgcG9pbnQgb24uAAAAAA9zZXRfc3BlbmRfbGltaXQAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAt3aW5kb3dfc2VjcwAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5kIHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dhc21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA", "AAAAAAAAAGhMZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggYHVzZXJgJ3MgY3VycmVudCBleGl0IHdpbmRvdyBmb3IgYHRva2VuYApjbG9zZXMgKCM0MzApLCBvciAwIHdoZW4gbm9uZSBpcyBvcGVuLgAAABBjb29sZG93bl9lbmRzX2F0AAAAAgAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAE", "AAAAAAAAAF1MZW5ndGggb2YgdGhlIGZlZS1mcmVlIGV4aXQgd2luZG93IGFmdGVyIGEgZGVwb3NpdCwgaW4gbGVkZ2VycwooIzQzMCkuIDAgbWVhbnMgdGhlcmUgaXMgbm9uZS4AAAAAAAAQY29vbGRvd25fbGVkZ2VycwAAAAAAAAABAAAABA==", "AAAAAAAAASJQb2ludCB0aGUgdmF1bHQgYXQgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBhbGxvd2VkIHRvIGRlYml0IGl0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBubyBldmVudHMuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwgb3IKW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgc3Vic2NyaXB0aW9uYCBpcyB0aGlzIHZhdWx0IGNvbnRyYWN0LgAAAAAAEHNldF9zdWJzY3JpcHRpb24AAAABAAAAAAAAAAxzdWJzY3JpcHRpb24AAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAEtXaGV0aGVyIHRoZSB0b2tlbiBhbGxvd2xpc3QgaXMgZW5mb3JjZWQuIE9mZiB1bmxlc3MgdGhlIGFkbWluIHR1cm5lZCBpdApvbi4AAAAAEWFsbG93bGlzdF9lbmFibGVkAAAAAAAAAAAAAAEAAAAB", "AAAAAAAAAUVBZGQgb3IgcmVtb3ZlIG9uZSB0b2tlbiBmcm9tIHRoZSBhbGxvd2xpc3QuIFJlbW92aW5nIGEgdG9rZW4gYmxvY2tzCm5ldyBkZXBvc2l0cyBvZiBpdDsgYmFsYW5jZXMgYWxyZWFkeSBoZWxkIGNhbiBzdGlsbCBiZSB3aXRoZHJhd24sIHNvCmFsbG93bGlzdGluZyBjYW4gbmV2ZXIgdHJhcCBmdW5kcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZpZ3VyZWQuAAAAAAAAEXNldF90b2tlbl9hbGxvd2VkAAAAAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAdhbGxvd2VkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAd5SZWxlYXNlIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBoZWxkIGZvciBgc3Vic2NyaWJlcmAgaW4gYHRva2VuYAooIzM0MSksIG1ha2luZyB0aGVpciBmdWxsIHZhdWx0IGJhbGFuY2Ugd2l0aGRyYXdhYmxlIHdoZW4gYSBtZXJjaGFudApiZWNvbWVzIHVucmVzcG9uc2l2ZS4KCk1vdmVzIG5vIHRva2VucyBvdXQgb2YgdGhlIHZhdWx0IOKAlCB0aGUgYWRtaW4gc3RpbGwgaGFzIG5vIHBhdGggdG8KdXNlciBmdW5kcyDigJQgYW5kIGVtaXRzIFtgRW1lcmdlbmN5V2l0aGRyYXdgXSB3aXRoIHRoZSB0b3RhbCByZWxlYXNlZApyZXNlcnZlIGFtb3VudC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BFbWVyZ2VuY3lXaXRoZHJhd2BdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZpZ3VyZWQuAAAAAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAACAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAHRUaGUgcGFydCBvZiBgdXNlcmAncyBgdG9rZW5gIGJhbGFuY2Ugbm90IHJlc2VydmVkIGZvciBhbnkgbWFuZGF0ZToKd2hhdCBgd2l0aGRyYXdgIGFuZCBub24tbWFuZGF0ZSBkZWJpdHMgY2FuIHJlYWNoLgAAABJ1bnJlc2VydmVkX2JhbGFuY2UAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==", "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IG11bHRpcGxlIHJlY2lwaWVudHMgZnJvbSB0aGF0IGRlYml0LgoKVGhpcyBnZW5lcmFsaXplcyBbYFZhdWx0OjpkZWJpdF9zcGxpdF9tYW5kYXRlYF0gdG8gYW4gYXJiaXRyYXJ5Cm51bWJlciBvZiByZWNpcGllbnRzLCBzbyBhIHNpbmdsZSBjaGFyZ2UgY2FuIHNldHRsZSB0aGUgbWVyY2hhbnQKc2hhcmUsIHRoZSBwcm90b2NvbCBmZWUsIGEga2VlcGVyIHRpcCBhbmQgYSByZWZlcnJhbCBzaGFyZSBpbiBvbmUKY3Jvc3MtY29udHJhY3QgY2FsbC4gVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCB1c2VzIHRoaXMgdG8gYXZvaWQKcmVwZWF0aW5nIHRoZSBhdXRob3JpemF0aW9uIGNoZWNrIGFuZCBiYWxhbmNlIHJlYWQvd3JpdGUgZm9yIGVhY2gKbGVnLgoKYGxlZ3NgIGlzIGEgdmVjdG9yIG9mIGAodG8sIGFtb3VudClgIHBhaXJzLiBUaGUgZmlyc3QgYW1vdW50IG11c3QKYmUgcG9zaXRpdmU7IHN1YnNlcXVlbnQgYW1vdW50cyBtYXkgYmUgemVybyAodGhleSBhcmUgc2tpcHBlZCkuIFRoZQpzdW0gb2YgYWxsIGFtb3VudHMgaXMgY2hlY2tlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmRhYmxlCmJhbGFuY2UgYW5kIHNwZW5kIGxpbWl0IGV4YWN0bHkgb25jZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJhY3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBlciBub24temVybyBsZWcsIHdpdGggYmFsYW5jZXMgcmVmbGVjdGluZyB0aGUKcnVubmluZyB0b3RhbCBhZnRlciBlYWNoIGxlZyAobWF0Y2hpbmcgd2hhdCBzZXF1ZW50aWFsIGBkZWJpdGAKY2FsbHMgd291bGQgcHJvZHVjZSkuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlN1YnNjcmlwdGlvbk5vdFNldGBdIGlmIG5vIHN1YnNjcmlwdGlvbiBjb250cmFjdCBpcwpzZXQsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgbGVnc2AgaXMgZW1wdHksIHRoZSBmaXJzdCBhbW91bnQKAAAAE2RlYml0X211bHRpX21hbmRhdGUAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEbGVncwAAA+oAAAPtAAAAAgAAABMAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAY9bYFZhdWx0OjpkZWJpdF9zcGxpdGBdIG9uIGJlaGFsZiBvZiBvbmUgbWFuZGF0ZSAoIzI5NSk6IHRoZQptYW5kYXRlJ3Mgb3duIHJlc2VydmUgaXMgc3BlbmRhYmxlIHRvbyBhbmQgaXMgZHJhd24gZG93biBmaXJzdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJhY3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBlciBub24tZW1wdHkgbGVnLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRfc3BsaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0KbWVhbmluZyB0aGUgdG90YWwgZXhjZWVkcyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhpcwptYW5kYXRlJ3MgcmVzZXJ2ZS4AAAAAE2RlYml0X3NwbGl0X21hbmRhdGUAAAAABwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEdG9fYQAAABMAAAAAAAAACGFtb3VudF9hAAAACwAAAAAAAAAEdG9fYgAAABMAAAAAAAAACGFtb3VudF9iAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAEtUaGUgY28tc2lnbmVyIGBzdWJzY3JpYmVyYCBkZXNpZ25hdGVkIGZvciBsYXJnZSB3aXRoZHJhd2FscywgaWYgYW55CigjNDMzKS4AAAAAE3dpdGhkcmF3YWxfY29zaWduZXIAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==", "AAAAAAAAAWdUdXJuIHRoZSB0b2tlbiBhbGxvd2xpc3Qgb24gb3Igb2ZmLiBPZmYgYnkgZGVmYXVsdCwgc28gYSBkZXBsb3ltZW50Cih0ZXN0bmV0IGluY2x1ZGVkKSBrZWVwcyBhY2NlcHRpbmcgZXZlcnkgU0VQLTQxIHRva2VuIHVudGlsIHRoZSBhZG1pbgpvcHRzIGluLiBUb2dnbGluZyBpdCBtb3ZlcyBubyBmdW5kczogaXQgb25seSBnYXRlcyBmdXR1cmUgZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSBjb250cmFjdCBhZG1pbi4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgAAAAAVc2V0X2FsbG93bGlzdF9lbmFibGVkAAAAAAAAAQAAAAAAAAAHZW5hYmxlZAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAABABEZXNpZ25hdGUgYGNvc2lnbmVyYCBhcyB0aGUgc2Vjb25kIHNpZ25lciBgc3Vic2NyaWJlcmAncyBsYXJnZQp3aXRoZHJhd2FscyBuZWVkICgjNDMzKS4KCk9uY2UgYSBjby1zaWduZXIgaXMgc2V0LCBhbnkgYHdpdGhkcmF3YCwgYHdpdGhkcmF3X3RvYCBvcgpgd2l0aGRyYXdfYWxsYCB0aGF0IG1vdmVzIG1vcmUgdGhhbgpbYGxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkYF0oU2VsZjo6bGFyZ2Vfd2l0aGRyYXdhbF90aHJlc2hvbGQpCm5lZWRzIGJvdGggdGhlIHN1YnNjcmliZXIncyBhbmQgdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gb2YKdGhhdCBleGFjdCBjYWxsLiBXaXRoZHJhd2FscyBhdCBvciBiZWxvdyB0aGUgdGhyZXNob2xkLCBhbmQKc3Vic2NyaXB0aW9uIGNoYXJnZXMsIHN0aWxsIG5lZWQgb25seSB0aGVpciB1c3VhbCBzaWduZXIuCgpSZXBsYWNpbmcgYW4gZXhpc3RpbmcgY28tc2lnbmVyIG5lZWRzIHRoZSBjdXJyZW50IGNvLXNpZ25lcidzCmF1dGhvcml6YXRpb24gdG9vLiBPdGhlcndpc2UgYSBzdG9sZW4gc3Vic2NyaWJlciBrZXkgY291bGQgc3dhcAp0aGUgY28tc2lnbmVyIGZvciBvbmUgdGhlIGF0dGFja2VyIGNvbnRyb2xzIGFuZCB0aGVuIHdpdGhkcmF3CmV2ZXJ5dGhpbmcsIHdoaWNoIGlzIHdoYXQgdGhlIGNvLXNpZ25lciBleGlzdHMgdG8gcHJldmVudC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLCBhbmQgZnJvbSB0aGUgY3VycmVudApjby1zaWduZXIgd2hlbiBvbmUgaXMgYWxyZWFkeSBzZXQuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YWxDb3NpZ25lclNldGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQWRkcmVzc2BdIGlmIGBjb3NpZ25lcmAgaXMgYHN1YnNjcmliZXJgCml0c2VsZiBvciB0aGlzIHZhdWx0LCBvciBbYEVycm9yOjpaZXJvQWRkcmVzc2BdIGlmIGl0IGlzIHRoZSB6ZXJvCmFkZHJlc3MgKCMyMzYpOiBub25lIG9mIHRoZW0gY2FuIHByb3ZpZGUgYW4gaW5kZXBlbmRlbnQgAAAAF3NldF93aXRoZHJhd2FsX2Nvc2lnbmVyAAAAAAIAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACGNvc2lnbmVyAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAGJUaGUgYW1vdW50IGFib3ZlIHdoaWNoIGEgd2l0aGRyYXdhbCBuZWVkcyB0aGUgc3Vic2NyaWJlcidzCmNvLXNpZ25lciAoIzQzMykuIDAgbWVhbnMgbm8gdGhyZXNob2xkLgAAAAAAGmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAAAAAAAAQAAAAs=", "AAAAAAAAAYZSZW1vdmUgYHN1YnNjcmliZXJgJ3Mgd2l0aGRyYXdhbCBjby1zaWduZXIgKCM0MzMpLCBhZnRlciB3aGljaApldmVyeSB3aXRoZHJhd2FsIG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIncyBzaWduYXR1cmUgYWdhaW4uCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGJvdGggYHN1YnNjcmliZXJgIGFuZCB0aGUgY3VycmVudApjby1zaWduZXIsIHNvIG5laXRoZXIgY2FuIGRyb3AgdGhlIHByb3RlY3Rpb24gYWxvbmUuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YWxDb3NpZ25lclNldGBdIHdpdGggYGNvc2lnbmVyOiBOb25lYC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Q29zaWduZXJOb3RTZXRgXSBpZiBgc3Vic2NyaWJlcmAgaGFzIG5vIGNvLXNpZ25lci4AAAAAABpyZW1vdmVfd2l0aGRyYXdhbF9jb3NpZ25lcgAAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAy1TZXQgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMgdGhlIHN1YnNjcmliZXIncwpjby1zaWduZXIgKCM0MzMpLiBUaGUgYW1vdW50IGlzIGluIGVhY2ggdG9rZW4ncyBzbWFsbGVzdCB1bml0IGFuZAphcHBsaWVzIHRvIGV2ZXJ5IHRva2VuOyAwICh0aGUgZGVmYXVsdCkgdHVybnMgdGhlIHJlcXVpcmVtZW50IG9mZi4KCkEgd2l0aGRyYXdhbCBvZiBleGFjdGx5IGB0aHJlc2hvbGRgIG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIuIFRoZQp0aHJlc2hvbGQgb25seSBhZmZlY3RzIHN1YnNjcmliZXJzIHdobyBkZXNpZ25hdGVkIGEgY28tc2lnbmVyIHdpdGgKW2BzZXRfd2l0aGRyYXdhbF9jb3NpZ25lcmBdKFNlbGY6OnNldF93aXRoZHJhd2FsX2Nvc2lnbmVyKTogdGhlCmNvLXNpZ25lciBpcyBvcHQtaW4sIHNvIHJhaXNpbmcgb3IgbG93ZXJpbmcgdGhlIHRocmVzaG9sZCBuZXZlcgp0cmFwcyB0aGUgZnVuZHMgb2YgYSBzdWJzY3JpYmVyIHdobyBoYXMgbm9uZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYCwgd2hpY2ggbXVzdCBiZSB0aGUgY29uZmlndXJlZAphZG1pbi4KCiMgRXZlbnRzCkVtaXRzIFtgTGFyZ2VXaXRoZHJhd2FsVGhyZXNob2xkU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGB0aHJlc2hvbGQgPCAwYC4AAAAAAAAec2V0X2xhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mgb25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAAAAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRlcGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFudGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ"]),
      new Spec(["AAAABAAAACZFcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHZhdWx0IGNvbnRyYWN0LgAAAAAAAAAAAAVFcnJvcgAAAAAAAB8AAAAqVGhlIGNvbnRyYWN0IGhhcyBhbHJlYWR5IGJlZW4gaW5pdGlhbGl6ZWQuAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAu5AAAANFRoZSBjb250cmFjdCBoYXMgbm90IGJlZW4gaW5pdGlhbGl6ZWQgd2l0aCBhbiBhZG1pbi4AAAAOTm90SW5pdGlhbGl6ZWQAAAAAC7oAAABCQW4gYW1vdW50IHdhcyB6ZXJvIG9yIG5lZ2F0aXZlLCBvciBhbiBpbnZhbGlkIHBhcmFtZXRlciB3YXMgZ2l2ZW4uAAAAAAANSW52YWxpZEFtb3VudAAAAAAAC7sAAABMVGhlIHVzZXIncyBzcGVuZGFibGUgdmF1bHQgYmFsYW5jZSBpcyBpbnN1ZmZpY2llbnQgZm9yIHRoZSByZXF1ZXN0ZWQgYW1vdW50LgAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAC7wAAAA1Tm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFkZHJlc3MgaGFzIGJlZW4gY29uZmlndXJlZC4AAAAAAAASU3Vic2NyaXB0aW9uTm90U2V0AAAAAAu9AAAAdlRoZSBhbGxvd2xpc3QgaXMgZW5hYmxlZCBhbmQgdGhpcyB0b2tlbiBpcyBub3Qgb24gaXQuIERlcG9zaXRzIG9mCnVubGlzdGVkIHRva2VucyBhcmUgcmVqZWN0ZWQ7IHdpdGhkcmF3YWxzIG5ldmVyIGFyZS4AAAAAAA9Ub2tlbk5vdEFsbG93ZWQAAAALvgAAAMhUaGUgZGVwb3NpdCB3b3VsZCB0YWtlIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IgdGhpcyB0b2tlbiBhYm92ZQp0aGUgY2FwIHRoZSBhZG1pbiBzZXQuIEEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCBzbyB0aGlzIGVycm9yIG9ubHkKZmlyZXMgd2hpbGUgYSBjYXAgaXMgaW4gZm9yY2UuIFdpdGhkcmF3YWxzIGFyZSBuZXZlciBibG9ja2VkLgAAABJEZXBvc2l0Q2FwRXhjZWVkZWQAAAAAC78AAACTVGhlIHN1YnNjcmliZXIgaGFzIG5vdCBvcHRlZCBpbiB0byBhbGxvd2FuY2UgdG9wLXVwIGZvciB0aGlzIG1hbmRhdGUuCkFsbG93YW5jZSBmYWxsYmFjayBpcyBkaXNhYmxlZCBieSBkZWZhdWx0IGFuZCBtdXN0IGJlIGVuYWJsZWQgcGVyIHN1YnNjcmliZXIuAAAAABNBbGxvd2FuY2VOb3RFbmFibGVkAAAAC8AAAACfVGhlIHNob3J0ZmFsbCBjb3VsZCBub3QgYmUgY292ZXJlZCBieSB0aGUgU0VQLTQxIGFsbG93YW5jZSBncmFudGVkIHRvIHRoZSB2YXVsdCwKZWl0aGVyIGJlY2F1c2UgdGhlIGFsbG93YW5jZSBpcyB0b28gc21hbGwgb3IgdGhlIHN1YnNjcmliZXIgbmV2ZXIgZ3JhbnRlZCBvbmUuAAAAABVBbGxvd2FuY2VJbnN1ZmZpY2llbnQAAAAAAAvBAAAAWVRoZSBTRVAtNDEgYWxsb3dhbmNlIGdyYW50ZWQgdG8gdGhlIHZhdWx0IGhhcyBleHBpcmVkIChpdHMgZXhwaXJhdGlvbiBsZWRnZXIgaGFzIHBhc3NlZCkuAAAAAAAAEEFsbG93YW5jZUV4cGlyZWQAAAvCAAAAzUFuIGFtb3VudCBjYWxjdWxhdGlvbiB3b3VsZCBvdmVyZmxvdyBgaTEyOGAuIGBkZWJpdF9zcGxpdGAgcmVqZWN0cyBhCndyYXBwZWQgdG90YWwgcmF0aGVyIHRoYW4gdW5kZXItY2hhcmdpbmc7IGB0b3BfdXBfdGFyZ2V0YCByZWplY3RzIGEKd3JhcHBlZCBmdW5kaW5nIHRhcmdldCByYXRoZXIgdGhhbiByZXBvcnRpbmcgYW4gaW5jb3JyZWN0IHNob3J0ZmFsbC4AAAAAAAAOQW1vdW50T3ZlcmZsb3cAAAAAC8MAAACBVGhlIGRlYml0IHdvdWxkIHRha2UgdGhlIHVzZXIgb3ZlciB0aGVpciBwZXItd2luZG93IHNwZW5kIGxpbWl0LgpOZXcgdmFyaWFudHMgZ28gYXQgdGhlIGVuZCBzbyBleGlzdGluZyBjb2RlcyBrZWVwIHRoZWlyIG51bWJlcnMuAAAAAAAAElNwZW5kTGltaXRFeGNlZWRlZAAAAAALxAAAAEFgc2V0X3NwZW5kX2xpbWl0YCB3YXMgZ2l2ZW4gYSBwb3NpdGl2ZSBhbW91bnQgd2l0aCBhIHplcm8gd2luZG93LgAAAAAAAA1JbnZhbGlkV2luZG93AAAAAAALxQAAAHJgc2V0X3Jlc2VydmVgIHdvdWxkIGVhcm1hcmsgbW9yZSB0aGFuIHRoZSBzdWJzY3JpYmVyJ3MgYmFsYW5jZSBmb3IKdGhpcyB0b2tlbiBhY3Jvc3MgYWxsIG9mIHRoZWlyIG1hbmRhdGVzICgjMjk1KS4AAAAAABVSZXNlcnZlRXhjZWVkc0JhbGFuY2UAAAAAAAvGAAAA11RoZSAodXNlciwgdG9rZW4pIHBhaXIgaGFzIHJlYWNoZWQgdGhlIHBlci13aW5kb3cgbGltaXQgb24KZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb25zICgjMzE0KS4gVGhlIGxpbWl0IGJvdW5kcyByYXBpZCBjeWNsaW5nIHRoYXQKcmVwZWF0ZWRseSByZXdyaXRlcyBiYWxhbmNlcyBhbmQgZW1pdHMgZXZlbnRzOyBpdCByZXNldHMgd2hlbiB0aGUKd2luZG93IHJvbGxzIG92ZXIuAAAAABFSYXRlTGltaXRFeGNlZWRlZAAAAAAAC8cAAADHQSB0b2tlbiB0cmFuc2ZlciBkaWQgbm90IG1vdmUgZXhhY3RseSB0aGUgcmVxdWVzdGVkIGFtb3VudCwgc28gdGhlCnRva2VuIGlzIG5vdCBzYWZlIGZvciB0aGUgdmF1bHQncyBleGFjdC1hbW91bnQgYWNjb3VudGluZyAoZm9yIGV4YW1wbGUKYSBmZWUtb24tdHJhbnNmZXIgdG9rZW4pLiBUaGUgd2hvbGUgb3BlcmF0aW9uIGlzIHJvbGxlZCBiYWNrLgAAAAAYVW5leHBlY3RlZFRyYW5zZmVyQW1vdW50AAALyAAAAIZBIHRyYW5zZmVyIGRlc3RpbmF0aW9uIGlzIHRoZSB6ZXJvL3Vuc2V0IGFkZHJlc3M6IHRoZSBhbGwtemVybyBjb250cmFjdApvciBhY2NvdW50IHN0cmtleS4gU2VuZGluZyBmdW5kcyB0aGVyZSB3b3VsZCBidXJuIHRoZW0gKCMyMzYpLgAAAAAAC1plcm9BZGRyZXNzAAAAC8kAAADUVGhlIHJlc2VydmUgd291bGQgdGFrZSB0aGUgc3Vic2NyaWJlcidzIHRvdGFsIHJlc2VydmUgYWJvdmUgdGhlIGNhcCB0aGUKdmF1bHQgd2FzIGRlcGxveWVkIHdpdGggKCMzNDgpLiBBIG1pbmltdW0gZnJlZSBiYWxhbmNlIHRoZXJlZm9yZSBzdGF5cwp3aXRoZHJhd2FibGUgbm8gbWF0dGVyIGhvdyBtYW55IG1hbmRhdGVzIHRoZSBzdWJzY3JpYmVyIHJlc2VydmVzIGZvci4AAAASUmVzZXJ2ZUNhcEV4Y2VlZGVkAAAAAAvKAAAAfmBfX2NvbnN0cnVjdG9yYCB3YXMgZ2l2ZW4gYSByZXNlcnZlIGNhcCBhYm92ZSAxMCwwMDAgYmFzaXMgcG9pbnRzCigxMDAlIG9mIHRoZSBiYWxhbmNlKSwgd2hpY2ggaXMgbm90IGEgbWVhbmluZ2Z1bCBjYXAgKCMzNDgpLgAAAAAAEUludmFsaWRSZXNlcnZlQ2FwAAAAAAALywAAAGxgYWNjZXB0X2FkbWluYCB3YXMgY2FsbGVkIHdpdGggbm8gcGVuZGluZyBhZG1pbiBoYW5kb3Zlciwgb3IgYWZ0ZXIgdGhlCnByb3Bvc2FsIHdhcyBhbHJlYWR5IGFjY2VwdGVkICgjMjM4KS4AAAAUUGVuZGluZ0FkbWluTm90Rm91bmQAAAvMAAAAaVRoZSBhZGRyZXNzIGFjY2VwdGluZyB0aGUgYWRtaW4gcm9sZSBpcyBub3QgdGhlIG9uZSB0aGUgY3VycmVudCBhZG1pbgpwcm9wb3NlZCBpbiBgcHJvcG9zZV9hZG1pbmAgKCMyMzgpLgAAAAAAAA9Ob3RQZW5kaW5nQWRtaW4AAAALzQAAAFZBIGNvbmZpZ3VyZWQgYWRkcmVzcyBpcyB0aGUgY29udHJhY3QgaXRzZWxmIG9yIG90aGVyd2lzZSBpbnZhbGlkIGZvcgp0aGlzIHJvbGUgKCMyODIpLgAAAAAADkludmFsaWRBZGRyZXNzAAAAAAvOAAAAQGBiYWxhbmNlc2Agd2FzIGdpdmVuIG1vcmUgdGhhbiAyMCB0b2tlbnMgaW4gYSBzaW5nbGUgY2FsbCAoIzM4KS4AAAANVG9vTWFueVRva2VucwAAAAAAC88AAAAqQSBidWxrIHJlc2VydmUgdXBkYXRlIGNvbnRhaW5zIG5vIGVudHJpZXMuAAAAAAARRW1wdHlSZXNlcnZlQmF0Y2gAAAAAAAvQAAAANEEgYnVsayByZXNlcnZlIHVwZGF0ZSBleGNlZWRzIGBNQVhfUkVTRVJWRV9VUERBVEVTYC4AAAAUUmVzZXJ2ZUJhdGNoVG9vTGFyZ2UAAAvRAAAAP0EgYnVsayByZXNlcnZlIHVwZGF0ZSBjb250YWlucyB0aGUgc2FtZSBtYW5kYXRlIG1vcmUgdGhhbiBvbmNlLgAAAAAQRHVwbGljYXRlUmVzZXJ2ZQAAC9IAAADEQSBgd2l0aGRyYXdgIG9yIGB3aXRoZHJhd190b2Agd291bGQgbGVhdmUgdGhlIHN1YnNjcmliZXIncyBiYWxhbmNlIGZvcgp0aGUgdG9rZW4gYmVsb3cgdGhlIGFkbWluLWNvbmZpZ3VyZWQgbWluaW11bSAoIzQzMikuIGB3aXRoZHJhd19hbGxgLAp0aGUgZGVsaWJlcmF0ZSBmdWxsIGV4aXQsIGlzIG5vdCBzdWJqZWN0IHRvIHRoZSBtaW5pbXVtLgAAAA9CZWxvd01pbkJhbGFuY2UAAAAL0wAAAF9gZGVwb3NpdF9mb3JgIHdhcyBjYWxsZWQgYnkgYW4gYWNjb3VudCB0aGF0IGlzIG5vdCB0aGUgc3Vic2NyaWJlcidzCmRlc2lnbmF0ZWQgb3BlcmF0b3IgKCM0MzEpLgAAAAALTm90T3BlcmF0b3IAAAAL1AAAAE5UaGUgYGFkbWluYCBwYXNzZWQgdG8gYW4gYWRtaW4gZW50cnkgcG9pbnQgaXMgbm90IHRoZSBjb25maWd1cmVkCmFkbWluICgjNDMyKS4AAAAAAAhOb3RBZG1pbgAAC9UAAABVYHJlbW92ZV93aXRoZHJhd2FsX2Nvc2lnbmVyYCB3YXMgY2FsbGVkIGZvciBhIHN1YnNjcmliZXIgd2hvIGhhcyBubwpjby1zaWduZXIgKCM0MzMpLgAAAAAAAA5Db3NpZ25lck5vdFNldAAAAAAL1gAAAElgX19jb25zdHJ1Y3RvcmAgd2FzIGdpdmVuIGEgY29vbGRvd24gYWJvdmUgYE1BWF9DT09MRE9XTl9MRURHRVJTYAooIzQzMCkuAAAAAAAAD0ludmFsaWRDb29sZG93bgAAAAvX", "AAAAAQAAAMpBIHN1YnNjcmliZXIncyBvcHRpb25hbCBjZWlsaW5nIG9uIHRvdGFsIGRlYml0cyBwZXIgZml4ZWQgdGltZSB3aW5kb3csCmFjcm9zcyBhbGwgb2YgdGhlaXIgbWFuZGF0ZXMgZm9yIG9uZSB0b2tlbi4gU2V0IGJ5IHRoZSBzdWJzY3JpYmVyCnRoZW1zZWx2ZXM7IGl0IGNhbiBvbmx5IGV2ZXIgbWFrZSBjaGFyZ2VzIGZhaWwsIG5ldmVyIG1vdmUgZnVuZHMuAAAAAAAAAAAAClNwZW5kTGltaXQAAAAAAAIAAACCTWF4aW11bSB0b3RhbCBkZWJpdCB3aXRoaW4gb25lIHdpbmRvdywgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KTm8gbGltaXQgaXMgc3RvcmVkIChhbmQgdGhlIGdldHRlciByZXBvcnRzIDApIHdoZW4gdGhpcyBpcyAwLgAAAAAABmFtb3VudAAAAAAACwAAADxXaW5kb3cgbGVuZ3RoIGluIHNlY29uZHMuIE1lYW5pbmdmdWwgb25seSB3aGVuIGBhbW91bnQgPiAwYC4AAAALd2luZG93X3NlY3MAAAAABg==", "AAAAAQAAADlPbmUgbWFuZGF0ZSdzIHJlcXVlc3RlZCByZXNlcnZlIGluIGEgYnVsayByZXNlcnZlIHVwZGF0ZS4AAAAAAAAAAAAADVJlc2VydmVVcGRhdGUAAAAAAAACAAAAL05ldyByZXNlcnZlZCBhbW91bnQ7IHplcm8gcmVsZWFzZXMgdGhlIHJlc2VydmUuAAAAAAZhbW91bnQAAAAAAAsAAAAoTWFuZGF0ZSB3aG9zZSByZXNlcnZlIGlzIGJlaW5nIHJlcGxhY2VkLgAAAAptYW5kYXRlX2lkAAAAAAAG", "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNlbWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUgbmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==", "AAAABQAAAE1FbWl0dGVkIHdoZW4gdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBkZWJpdHMgYSBzdWJzY3JpYmVyIHRvIHBheSBhIG1lcmNoYW50LgAAAAAAAAAAAAAFRGViaXQAAAAAAAABAAAABWRlYml0AAAAAAAABQAAABBBY2NvdW50IGRlYml0ZWQuAAAABHVzZXIAAAATAAAAAQAAACxUb2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSBkZWJpdGVkIGFzc2V0LgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJ1JlY2lwaWVudCBhZGRyZXNzIHJlY2VpdmluZyB0aGUgdG9rZW5zLgAAAAACdG8AAAAAABMAAAABAAAAJEFtb3VudCB0cmFuc2ZlcnJlZCB0byB0aGUgcmVjaXBpZW50LgAAAAZhbW91bnQAAAAAAAsAAAAAAAAAPVJlbWFpbmluZyBzcGVuZGFibGUgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAAAI=", "AAAABQAAADRFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGZ1bmRzIHRoZWlyIHZhdWx0IGJhbGFuY2UuAAAAAAAAAAdEZXBvc2l0AAAAAAEAAAAHZGVwb3NpdAAAAAAEAAAAIUFjY291bnQgdGhhdCBkZXBvc2l0ZWQgdGhlIGZ1bmRzLgAAAAAAAAR1c2VyAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRva2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAO1VwZGF0ZWQgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAAg==", "AAAABQAAAC9FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIGJhY2sgb3V0LgAAAAAAAAAACFdpdGhkcmF3AAAAAQAAAAh3aXRoZHJhdwAAAAQAAAAgQWNjb3VudCB0aGF0IHdpdGhkcmV3IHRoZSBmdW5kcy4AAAAEdXNlcgAAABMAAAABAAAALlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgb2YgdGhlIHdpdGhkcmF3biBhc3NldC4AAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAG0Ftb3VudCBvZiB0b2tlbnMgd2l0aGRyYXduLgAAAAAGYW1vdW50AAAAAAALAAAAAAAAAD1SZW1haW5pbmcgc3BlbmRhYmxlIGJhbGFuY2Ugb2YgdGhlIHN1YnNjcmliZXIgZm9yIHRoaXMgdG9rZW4uAAAAAAAAB2JhbGFuY2UAAAAACwAAAAAAAAAC", "AAAABQAAAatFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHNldHMsIGNoYW5nZXMgb3IgcmVsZWFzZXMgdGhlIHJlc2VydmUgZWFybWFya2VkCmZvciBvbmUgbWFuZGF0ZSAoIzI5NSkuIGBhbW91bnRgIGlzIHRoZSBtYW5kYXRlJ3MgbmV3IHJlc2VydmUgKDAgbWVhbnMKcmVsZWFzZWQpIGFuZCBgcmVzZXJ2ZWRfdG90YWxgIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwgcmVzZXJ2ZSBmb3IgdGhlCnRva2VuIGFmdGVyd2FyZHMsIHNvIGFuIGluZGV4ZXIgY2FuIHRyYWNrIGJvdGggd2l0aG91dCBhIGNvbnRyYWN0IHJlYWQuCgpBIGRlYml0IHRoYXQgZHJhd3MgYSByZXNlcnZlIGRvd24gZG9lcyBub3QgZW1pdCB0aGlzIGV2ZW50OyBpdHMgYERlYml0YAphbHJlYWR5IHJlcG9ydHMgdGhlIG1vdmVtZW50LCBhbmQgYHJlc2VydmVkYCByZXR1cm5zIHRoZSByZW1haW5kZXIuAAAAAAAAAAAKUmVzZXJ2ZVNldAAAAAAAAQAAAAtyZXNlcnZlX3NldAAAAAAFAAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSBpcyBlYXJtYXJrZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAJFRva2VuIHRoZSByZXNlcnZlIGlzIGRlbm9taW5hdGVkIGluLgAAAAV0b2tlbgAAAAAAABMAAAABAAAAJU1hbmRhdGUgdGhlIHJlc2VydmUgaXMgZWFybWFya2VkIGZvci4AAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAEAAAA/TmV3IHJlc2VydmUgZm9yIHRoaXMgbWFuZGF0ZS4gMCBtZWFucyB0aGUgcmVzZXJ2ZSB3YXMgcmVsZWFzZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAQ1RvdGFsIHJlc2VydmVkIGJ5IGB1c2VyYCBpbiBgdG9rZW5gIGFjcm9zcyBhbGwgbWFuZGF0ZXMgYWZ0ZXJ3YXJkcy4AAAAADnJlc2VydmVkX3RvdGFsAAAAAAALAAAAAAAAAAI=", "AAAABQAAAJdFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIHB1bGxzIGZ1bmRzIG91dCB0byBhIGRlc3RpbmF0aW9uIG90aGVyIHRoYW4KdGhlbXNlbHZlcy4gVGhlIHN1YnNjcmliZXIgYXV0aG9yaXplcyB0aGUgY2FsbDsgdGhlIGRlc3RpbmF0aW9uIGRvZXMgbm90Cm5lZWQgdG8uAAAAAAAAAAAKV2l0aGRyYXdUbwAAAAAAAQAAAAt3aXRoZHJhd190bwAAAAAFAAAAIkFjY291bnQgd2hvc2UgYmFsYW5jZSB3YXMgZGViaXRlZC4AAAAAAAR1c2VyAAAAEwAAAAEAAAAhQWNjb3VudCB0aGF0IHJlY2VpdmVkIHRoZSB0b2tlbnMuAAAAAAAAAnRvAAAAAAATAAAAAQAAAC5Ub2tlbiBjb250cmFjdCBhZGRyZXNzIG9mIHRoZSB3aXRoZHJhd24gYXNzZXQuAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAABtBbW91bnQgb2YgdG9rZW5zIHdpdGhkcmF3bi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAA9UmVtYWluaW5nIHNwZW5kYWJsZSBiYWxhbmNlIG9mIHRoZSBzdWJzY3JpYmVyIGZvciB0aGlzIHRva2VuLgAAAAAAAAdiYWxhbmNlAAAAAAsAAAAAAAAAAg==", "AAAABQAAAGxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIG9wZXJhdG9yCmFsbG93ZWQgdG8gYGRlcG9zaXRfZm9yYCB0aGVtICgjNDMxKS4AAAAAAAAAC09wZXJhdG9yU2V0AAAAAAEAAAAMb3BlcmF0b3Jfc2V0AAAAAgAAACJTdWJzY3JpYmVyIHdob3NlIG9wZXJhdG9yIGNoYW5nZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA3TmV3IG9wZXJhdG9yLCBvciBgTm9uZWAgd2hlbiB0aGUgc3Vic2NyaWJlciByZW1vdmVkIGl0LgAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAAAAAAC", "AAAABQAAAEZFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHNldHMgdGhlIHBlci10b2tlbiBkZXBvc2l0IGNhcCBvZiBhIHN1YnNjcmliZXIuAAAAAAAAAAAADURlcG9zaXRDYXBTZXQAAAAAAAABAAAAD2RlcG9zaXRfY2FwX3NldAAAAAADAAAAJkFjY291bnQgd2hvc2UgZGVwb3NpdCBjYXAgd2FzIHVwZGF0ZWQuAAAAAAAEdXNlcgAAABMAAAABAAAAKlRva2VuIGNvbnRyYWN0IGFkZHJlc3Mgc3ViamVjdCB0byB0aGUgY2FwLgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAiVGhlIG5ldyBjYXAuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAAAA2NhcAAAAAALAAAAAAAAAAI=", "AAAABQAAAGpFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIG1pbmltdW0gYmFsYW5jZSBhIGB3aXRoZHJhd2Agb3IKYHdpdGhkcmF3X3RvYCBtdXN0IGxlYXZlIGJlaGluZCAoIzQzMikuAAAAAAAAAAAADU1pbkJhbGFuY2VTZXQAAAAAAAABAAAAD21pbl9iYWxhbmNlX3NldAAAAAACAAAAH0FkbWluIHRoYXQgY2hhbmdlZCB0aGUgc2V0dGluZy4AAAAABWFkbWluAAAAAAAAEwAAAAEAAAA5TmV3IG1pbmltdW0sIGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQuIDAgZGlzYWJsZXMgaXQuAAAAAAAAA21pbgAAAAALAAAAAAAAAAI=", "AAAABQAAAJJFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdyb3RlLgAAAAAAAAAAABBDb250cmFjdFVwZ3JhZGVkAAAAAQAAABFjb250cmFjdF91cGdyYWRlZAAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAC", "AAAABQAAAQ5FbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyJ3MgZGVzaWduYXRlZCBvcGVyYXRvciAoZm9yIGV4YW1wbGUgYSBjdXN0b2R5CndhbGxldCkgZGVwb3NpdHMgaW50byB0aGUgc3Vic2NyaWJlcidzIHZhdWx0IGJhbGFuY2Ugb24gdGhlaXIgYmVoYWxmCigjNDMxKS4gYG9wZXJhdG9yYCBpcyB0aGUgYWNjb3VudCB3aG9zZSB0b2tlbnMgbW92ZWQgYW5kIHdob3NlCmF1dGhvcml6YXRpb24gd2FzIHJlcXVpcmVkOyBgc3Vic2NyaWJlcmAgb3ducyB0aGUgY3JlZGl0ZWQgYmFsYW5jZS4AAAAAAAAAAAAQRGVsZWdhdGVkRGVwb3NpdAAAAAEAAAARZGVsZWdhdGVkX2RlcG9zaXQAAAAAAAAFAAAALkRlc2lnbmF0ZWQgb3BlcmF0b3IgdGhhdCBwYWlkIGZvciB0aGUgZGVwb3NpdC4AAAAAAAhvcGVyYXRvcgAAABMAAAABAAAAJlN1YnNjcmliZXIgd2hvc2UgYmFsYW5jZSB3YXMgY3JlZGl0ZWQuAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgZGVwb3NpdGVkIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAbQW1vdW50IG9mIHRva2VucyBkZXBvc2l0ZWQuAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAMVVwZGF0ZWQgYmFsYW5jZSBvZiB0aGUgc3Vic2NyaWJlciBmb3IgdGhpcyB0b2tlbi4AAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAAAI=", "AAAABQAAAHBFbWl0dGVkIHdoZW4gdGhlIHZhdWx0IGFkbWluIHJlbGVhc2VzIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBmb3IgYQpzdWJzY3JpYmVyIHZpYSBgZW1lcmdlbmN5X3dpdGhkcmF3YCAoIzM0MSkuAAAAAAAAABFFbWVyZ2VuY3lXaXRoZHJhdwAAAAAAAAEAAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAACAAAANFN1YnNjcmliZXIgd2hvc2UgcGVyLW1hbmRhdGUgcmVzZXJ2ZXMgd2VyZSByZWxlYXNlZC4AAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAA7U3VtIG9mIHJlbGVhc2VkIHJlc2VydmVzIGFjcm9zcyBhbGwgbWFuZGF0ZXMgZm9yIHRoZSB0b2tlbi4AAAAABmFtb3VudAAAAAAACwAAAAAAAAAC", "AAAABQAAAH9FbWl0dGVkIGFsb25nc2lkZSBgV2l0aGRyYXdgIHdoZW4gYSBzdWJzY3JpYmVyIHRha2VzIHRoZWlyIGZ1bGwgYmFsYW5jZQpiYWNrIHdpdGhpbiB0aGUgY29vbGRvd24gdGhhdCBmb2xsb3dzIGEgZGVwb3NpdCAoIzQzMCkuAAAAAAAAAAASQ29vbGRvd25XaXRoZHJhd2FsAAAAAAABAAAAE2Nvb2xkb3duX3dpdGhkcmF3YWwAAAAABQAAACBBY2NvdW50IHRoYXQgd2l0aGRyZXcgdGhlIGZ1bmRzLgAAAAR1c2VyAAAAEwAAAAEAAAAuVG9rZW4gY29udHJhY3QgYWRkcmVzcyBvZiB0aGUgd2l0aGRyYXduIGFzc2V0LgAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAA1QW1vdW50IHJldHVybmVkOiB0aGUgZnVsbCBiYWxhbmNlLCB3aXRoIG5vIGZlZSB0YWtlbi4AAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAEFQYXJ0IG9mIGBhbW91bnRgIHRoYXQgd2FzIHJlc2VydmVkIGZvciBtYW5kYXRlcyBhbmQgZ290IHJlbGVhc2VkLgAAAAAAABFyZWxlYXNlZF9yZXNlcnZlcwAAAAAAAAsAAAAAAAAAN0xlZGdlciBzZXF1ZW5jZSBhdCB3aGljaCB0aGUgY29vbGRvd24gd291bGQgaGF2ZSBlbmRlZC4AAAAAEGNvb2xkb3duX2VuZHNfYXQAAAAEAAAAAAAAAAI=", "AAAABQAAAHxFbWl0dGVkIHdoZW4gYSBzdWJzY3JpYmVyIGRlc2lnbmF0ZXMsIHJlcGxhY2VzIG9yIHJlbW92ZXMgdGhlIGNvLXNpZ25lcgp3aG9zZSBzaWduYXR1cmUgdGhlaXIgbGFyZ2Ugd2l0aGRyYXdhbHMgbmVlZCAoIzQzMykuAAAAAAAAABVXaXRoZHJhd2FsQ29zaWduZXJTZXQAAAAAAAABAAAAF3dpdGhkcmF3YWxfY29zaWduZXJfc2V0AAAAAAIAAAAyU3Vic2NyaWJlciB3aG9zZSB3aXRoZHJhd2FscyB0aGUgY28tc2lnbmVyIGd1YXJkcy4AAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAQAAADpUaGUgbmV3IGNvLXNpZ25lcjsgYE5vbmVgIG1lYW5zIHRoZSBjby1zaWduZXIgd2FzIHJlbW92ZWQuAAAAAAAIY29zaWduZXIAAAPoAAAAEwAAAAAAAAAC", "AAAABQAAAGtFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNoYW5nZXMgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMKdGhlIHN1YnNjcmliZXIncyBjby1zaWduZXIgKCM0MzMpLgAAAAAAAAAAG0xhcmdlV2l0aGRyYXdhbFRocmVzaG9sZFNldAAAAAABAAAAHmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkX3NldAAAAAAAAgAAACFBZG1pbiB0aGF0IGNoYW5nZWQgdGhlIHRocmVzaG9sZC4AAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAD9UaGUgbmV3IHRocmVzaG9sZCBpbiBlYWNoIHRva2VuJ3Mgc21hbGxlc3QgdW5pdDsgMCBkaXNhYmxlcyBpdC4AAAAACXRocmVzaG9sZAAAAAAAAAsAAAAAAAAAAg==", "AAAAAAAAAChBZG1pbiBhZGRyZXNzIGNvbmZpZ3VyZWQgZm9yIHRoaXMgdmF1bHQuAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAnZEZWJpdCBhIHN1YnNjcmliZXIgYW5kIHBheSBgdG9gLiBSZXN0cmljdGVkIHRvIHRoZSBzdWJzY3JpcHRpb24KY29udHJhY3QsIHdoaWNoIGlzIHRoZSBkaXJlY3QgY2FsbGVyIGFuZCBpcyB0aGVyZWZvcmUgaW1wbGljaXRseQphdXRob3JpemVkIGJ5IHRoZSBob3N0IHdoZW4gaXQgaW52b2tlcyB0aGlzIGZ1bmN0aW9uLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcmVnaXN0ZXJlZCBgc3Vic2NyaXB0aW9uYCBjb250cmFjdC4KCiMgRXZlbnRzCkVtaXRzIFtgRGViaXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGlzIHNldCwKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsIG9yIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXQppZiBgYW1vdW50YCBleGNlZWRzIGB1c2VyYCdzIHVucmVzZXJ2ZWQgYmFsYW5jZS4gVGhpcyBlbnRyeSBwb2ludAppcyBub3QgdGllZCB0byBhIG1hbmRhdGUsIHNvIGl0IGNhbiBuZXZlciBkcmF3IG9uIGEgcmVzZXJ2ZTsgdXNlCltgVmF1bHQ6OmRlYml0X21hbmRhdGVgXSBmb3IgYSBtYW5kYXRlJ3Mgb3duIGNoYXJnZS4AAAAAAAVkZWJpdAAAAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAZoZWFsdGgAAAAAAAAAAAABAAAH0AAAAA5Db250cmFjdEhlYWx0aAAA", "AAAAAAAAAINUb3RhbCBiYWxhbmNlIG9mIGB1c2VyYCBpbiBgdG9rZW5gIGhlbGQgaW4gdGhlIHZhdWx0LCByZXNlcnZlZCBvcgpub3QuIFNlZSBgdW5yZXNlcnZlZF9iYWxhbmNlYCBmb3IgdGhlIHBhcnQgb3V0c2lkZSBldmVyeSByZXNlcnZlLgAAAAAHYmFsYW5jZQAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=", "AAAAAAAAAeVNb3ZlIGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSB0aGUgc3Vic2NyaWJlcidzIHdhbGxldCBpbnRvIHRoZSB2YXVsdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BEZXBvc2l0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLCBbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXQppZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAgaXMgbm90IGFsbG93ZWQsCltgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkIGV4Y2VlZCB0aGUKc3Vic2NyaWJlcidzIGNhcCwgb3IgW2BFcnJvcjo6UmF0ZUxpbWl0RXhjZWVkZWRgXSBpZiB0aGUKKHVzZXIsIHRva2VuKSBwYWlyIGhhcyB1c2VkIGl0cyBkZXBvc2l0L3dpdGhkcmF3IGJ1ZGdldCBmb3IgdGhpcwp3aW5kb3cgKCMzMTQpLgAAAAAAAAdkZXBvc2l0AAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAALxUaGlzIGNvbnRyYWN0J3MgbmFtZSBhbmQgdmVyc2lvbiwgYXMgYG5hbWVAc2VtdmVyYCwgZm9yIGV4YW1wbGUKYHBheWZsb3ctdmF1bHRAMS4wLjBgLiBCb3RoIHBhcnRzIGNvbWUgZnJvbSBDYXJnbyBhdCBjb21waWxlCnRpbWUgKCM0MjMpLiBbYENvbnRyYWN0SGVhbHRoOjp2ZXJzaW9uYF0gc3RheXMgdGhlIGJhcmUgc2VtdmVyLgAAAAd2ZXJzaW9uAAAAAAAAAAABAAAAEA==", "AAAAAAAAAL5CYWxhbmNlcyBvZiBgdXNlcmAgZm9yIGVhY2ggdG9rZW4gaW4gYHRva2Vuc2AsIGluIHRoZSBzYW1lIG9yZGVyIGFzCmB0b2tlbnNgLiBNaXNzaW5nIGVudHJpZXMgYXJlIHJldHVybmVkIGFzIDAuIEZhaWxzIHdpdGgKYFRvb01hbnlUb2tlbnNgIHdoZW4gYHRva2Vuc2AgY29udGFpbnMgbW9yZSB0aGFuIDIwIGVudHJpZXMgKCMzOCkuAAAAAAAIYmFsYW5jZXMAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAGdG9rZW5zAAAAAAPqAAAAEwAAAAEAAAPpAAAD6gAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAD9UaGUgb3BlcmF0b3IgYHN1YnNjcmliZXJgIGRlc2lnbmF0ZWQgZm9yIGBkZXBvc2l0X2ZvcmAsIGlmIGFueS4AAAAACG9wZXJhdG9yAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==", "AAAAAAAAAE1UaGUgcmVzZXJ2ZSBgdXNlcmAgZWFybWFya2VkIGZvciBgbWFuZGF0ZV9pZGAgaW4gYHRva2VuYC4gMCB3aGVuCm5vbmUgaXMgc2V0LgAAAAAAAAhyZXNlcnZlZAAAAAMAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAABAAAACw==", "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gdGhlIHN1YnNjcmliZXIuIEFsd2F5cyBhdmFpbGFibGU6IHRoZSB2YXVsdApuZXZlciBsb2NrcyBhIGJhbGFuY2UsIHNvIGEgc3Vic2NyaWJlciBjYW4gZXhpdCBhdCBhbnkgdGltZS4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLiBBIHJlc2VydmUKaXMgdGhlIHN1YnNjcmliZXIncyBvd24gZWFybWFyayAoIzI5NSkgYW5kIGBzZXRfcmVzZXJ2ZSguLiwgMClgCnJlbGVhc2VzIGl0IGF0IGFueSB0aW1lLCBzbyByZXNlcnZpbmcgbmV2ZXIgdHJhcHMgZnVuZHM6IGl0IG9ubHkKc3RvcHMgdGhlbSBsZWF2aW5nIGJ5IGFjY2lkZW50IHdoaWxlIGEgbWFuZGF0ZSBpcyBjb3VudGluZyBvbiB0aGVtLgoKV2l0aGluIHRoZSBjb29sZG93biB0aGF0IGZvbGxvd3MgZXZlcnkgZGVwb3NpdCAoIzQzMCksIHdpdGhkcmF3aW5nCmV4YWN0bHkgdGhlIGZ1bGwgYmFsYW5jZSBhbHdheXMgcGF5cyBpdCBvdXQsIHdpdGggbm8gZmVlOiB0aGUKc3Vic2NyaWJlcidzIHJlc2VydmVzIGFyZSByZWxlYXNlZCBpbiB0aGUgc2FtZSBjYWxsIGFuZCB0aGUgbWluaW11bQpiYWxhbmNlIGRvZXMgbm90IGFwcGx5LiBBbnkgb3RoZXIgYW1vdW50IGZvbGxvd3MgdGhlIHVzdWFsIHJ1bGVzLgpUaGUgY28tc2lnbmVyIGFuZCByYXRlLWxpbWl0IHByb3RlY3Rpb25zIHN0YXkgaW4gZm9yY2UgdGhyb3VnaG91dC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLiBBYm92ZSB0aGUgbGFyZ2Utd2l0aGRyYXdhbAp0aHJlc2hvbGQsIGEgYHVzZXJgIHdpdGggYSBjby1zaWduZXIgYWxzbyBuZWVkcyB0aGUgY28tc2lnbmVyJ3MKYXV0aG9yaXphdGlvbiBmb3IgdGhpcyBleGFjdCBjYWxsICgjNDMzKS4KCiMgRXZlbnRzCkVtaXRzIFtgV2l0aGRyYXdgXSwgcHJlY2VkZWQgYnkgW2BDb29sZG93bldpdGhkcmF3YWxgXSBmb3IgYSBmdWxsCndpdGhkcmF3YWwgd2l0aGluIHRoZSBjb29sZG93bi4KCiMgRXJyb3JzAAAACHdpdGhkcmF3AAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAW9XaGV0aGVyIGBkZWJpdF9tYW5kYXRlKHVzZXIsIHRva2VuLCBtYW5kYXRlX2lkLCBfLCBhbW91bnQpYCB3b3VsZApzdWNjZWVkIHJpZ2h0IG5vdyBvbiBiYWxhbmNlIGFuZCBzcGVuZC1saW1pdCBncm91bmRzOiB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhlIG1hbmRhdGUncyByZXNlcnZlIGNvdmVycyBgYW1vdW50YCwgYW5kCnRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQgaGFzIHJvb20gZm9yIGl0LiBSZWFkcyBzdG9yYWdlIG9ubHkuCgpUaGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IHVzZXMgdGhpcyB0byBwcm92ZSBvbiBjaGFpbiB0aGF0IGEgZHVlCmNoYXJnZSB3b3VsZCBmYWlsIGJlZm9yZSBmbGFnZ2luZyBpdCAoIzI5NikuAAAAAAljYW5fZGViaXQAAAAAAAAEAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAAAQ==", "AAAAAAAAAQJUaGUgbW9zdCBgZGViaXRfbWFuZGF0ZWAgY291bGQgdGFrZSBmb3IgYG1hbmRhdGVfaWRgIHJpZ2h0IG5vdzogdGhlCnVucmVzZXJ2ZWQgYmFsYW5jZSBwbHVzIHRoZSBtYW5kYXRlJ3Mgb3duIHJlc2VydmUsIGxpbWl0ZWQgYnkgd2hhdAppcyBsZWZ0IG9mIHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmQgbGltaXQuIE5ldmVyIG5lZ2F0aXZlLgoKVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBzaXplcyBwYXJ0aWFsIGNoYXJnZXMgd2l0aCB0aGlzICgjNDI5KS4AAAAAAAlkZWJpdGFibGUAAAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAQAAAAs=", "AAAAAAAAAQJXaGV0aGVyIGB1c2VyYCBtYXkgZGVwb3NpdCBgdG9rZW5gIGludG8gdGhlIHZhdWx0LiBSZXR1cm5zIGB0cnVlYAp3aGVuIHRoZSBhbGxvd2xpc3QgaXMgZGlzYWJsZWQsIG9yIHdoZW4gaXQgaXMgZW5hYmxlZCBhbmQgYHRva2VuYAppcyBleHBsaWNpdGx5IGFsbG93ZWQuIFRoaXMgaXMgYSBjb252ZW5pZW5jZSB2aWV3IHNvIGNhbGxlcnMgZG8gbm90Cm5lZWQgdG8gcmVhZCBib3RoIGBhbGxvd2xpc3RfZW5hYmxlZGAgYW5kIGB0b2tlbl9hbGxvd2VkYC4AAAAAAAtjYW5fZGVwb3NpdAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAE=", "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IHR3byByZWNpcGllbnRzIGZyb20gdGhhdCBkZWJpdC4KCmBjaGFyZ2VgIHNwbGl0cyBldmVyeSBzZXR0bGVtZW50IGludG8gYSBtZXJjaGFudCBzaGFyZSBhbmQgYSBwcm90b2NvbApmZWUuIFNldHRsaW5nIHRoYXQgd2l0aCB0d28gYGRlYml0YCBjYWxscyByZXBlYXRlZCB0aGUgYXV0aG9yaXphdGlvbgpjaGVjaywgdGhlIGBTdWJzY3JpcHRpb25gIHJlYWQgYW5kIHRoZSBiYWxhbmNlIHJlYWQgYW5kIHdyaXRlIGZvciB0aGUKc2FtZSB0b3RhbC4gYGRlYml0X3NwbGl0YCBwZXJmb3JtcyB0aGVtIG9uY2UsIHRoZW4gbWFrZXMgdGhlIHNhbWUgdHdvCnRva2VuIHRyYW5zZmVycyBhbmQgZW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZywgd2l0aCB0aGUKcnVubmluZyBiYWxhbmNlcyB0d28gc2VxdWVudGlhbCBgZGViaXRgIGNhbGxzIHdvdWxkIGhhdmUgcmVwb3J0ZWQ6CnRoZSBmaXJzdCBldmVudCBjYXJyaWVzIHRoZSBiYWxhbmNlIGFmdGVyIGBhbW91bnRfYWAsIHRoZSBzZWNvbmQgdGhlCmJhbGFuY2UgYWZ0ZXIgYm90aCBsZWdzLgoKYGFtb3VudF9hYCBtdXN0IGJlIHBvc2l0aXZlLCBsaWtlIGBkZWJpdGAuIGBhbW91bnRfYmAgbWF5IGJlIHplcm86IGEKc2V0dGxlbWVudCB3aXRoIG5vIHByb3RvY29sIGZlZSB0aGVuIGhhcyBhIHNpbmdsZSBsZWcgYW5kIGVtaXRzIGEKc2luZ2xlIFtgRGViaXRgXSwgZXhhY3RseSBhcyBvbmUgYGRlYml0YCBjYWxsIHdvdWxkIGhhdmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgb25lIFtgRGViaXRgXSBwZXIgbm9uLWVtcHR5IGxlZy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6U3Vic2NyaXB0aW9uTm90U2V0YF0gaWYgbm8gc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGlzCnNldCwgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnRfYSA8PSAwYCBvciBgAAAAC2RlYml0X3NwbGl0AAAAAAYAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABHRvX2EAAAATAAAAAAAAAAhhbW91bnRfYQAAAAsAAAAAAAAABHRvX2IAAAATAAAAAAAAAAhhbW91bnRfYgAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAADhUaGUgZGVwb3NpdCBjYXAgZm9yICh1c2VyLCB0b2tlbikuIFplcm8gbWVhbnMgdW5saW1pdGVkLgAAAAtkZXBvc2l0X2NhcAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=", "AAAAAAAABABEZXBvc2l0IGBhbW91bnRgIG9mIGB0b2tlbmAgZnJvbSBgb3BlcmF0b3JgJ3Mgd2FsbGV0IGludG8KYHN1YnNjcmliZXJgJ3MgdmF1bHQgYmFsYW5jZSAoIzQzMSkuIE9ubHkgdGhlIG9wZXJhdG9yIHRoZQpzdWJzY3JpYmVyIGRlc2lnbmF0ZWQgd2l0aCBbYFZhdWx0OjpzZXRfb3BlcmF0b3JgXSBtYXkgY2FsbCB0aGlzOgp0aGUgb3BlcmF0b3IgaXMgYSBwZXItc3Vic2NyaWJlciBzZXR0aW5nLCBub3QgYSBnbG9iYWwgcm9sZS4KCkFwcGxpZXMgdGhlIHNhbWUgYWxsb3dsaXN0LCBkZXBvc2l0LWNhcCBhbmQgcGVyLXdpbmRvdyBvcGVyYXRpb24KY2hlY2tzIGFzIGBkZXBvc2l0YCwgYWxsIGp1ZGdlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyLCBzbyBmdW5kaW5nCm9uIHNvbWVvbmUncyBiZWhhbGYgY2Fubm90IGJ5cGFzcyB0aGVtLiBSZXN0cmljdGluZyB0aGUgcGF5ZXIgdG8KdGhlIGRlc2lnbmF0ZWQgb3BlcmF0b3IgYWxzbyBzdG9wcyBhIHN0cmFuZ2VyIGZyb20gc3BlbmRpbmcgYQpzdWJzY3JpYmVyJ3MgZGVwb3NpdC93aXRoZHJhdyBvcGVyYXRpb24gYnVkZ2V0ICgjMzE0KSB3aXRoIGR1c3QKZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBvcGVyYXRvcmAuIFRoZSBzdWJzY3JpYmVyIGRvZXMgbm90CnNpZ247IHRoZXkgY29uc2VudGVkIHdoZW4gdGhleSBkZXNpZ25hdGVkIHRoZSBvcGVyYXRvci4KCiMgRXZlbnRzCkVtaXRzIFtgRGVsZWdhdGVkRGVwb3NpdGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RPcGVyYXRvcmBdIGlmIGBvcGVyYXRvcmAgaXMgbm90IGBzdWJzY3JpYmVyYCdzCmRlc2lnbmF0ZWQgb3BlcmF0b3IsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDw9IDBgLApbYEVycm9yOjpUb2tlbk5vdEFsbG93ZWRgXSBpZiB0aGUgYWxsb3dsaXN0IGlzIGVuYWJsZWQgYW5kIGB0b2tlbmAKaXMgbm90IGFsbG93ZWQsIFtgRXJyb3I6OkRlcG9zaXRDYXBFeGNlZWRlZGBdIGlmIHRoZSBkZXBvc2l0IHdvdWxkCmV4Y2VlAAAAC2RlcG9zaXRfZm9yAAAAAAQAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAF9UaGUgbWluaW11bSBiYWxhbmNlIGEgYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gIG11c3QgbGVhdmUKYmVoaW5kICgjNDMyKS4gMCBtZWFucyBubyBtaW5pbXVtLgAAAAALbWluX2JhbGFuY2UAAAAAAAAAAAEAAAAL", "AAAAAAAABABFYXJtYXJrIGBhbW91bnRgIG9mIHRoZSBzdWJzY3JpYmVyJ3MgYHRva2VuYCBiYWxhbmNlIGZvciBvbmUKbWFuZGF0ZSAoIzI5NSksIHJlcGxhY2luZyBhbnkgcmVzZXJ2ZSBpdCBhbHJlYWR5IGhhZC4gYDBgIHJlbGVhc2VzCnRoZSByZXNlcnZlLgoKV2hpbGUgcmVzZXJ2ZWQsIHRob3NlIGZ1bmRzIGNhbiBiZSBzcGVudCBvbmx5IGJ5IGBtYW5kYXRlX2lkYCdzCm93biBjaGFyZ2VzICh0aHJvdWdoIGBkZWJpdF9tYW5kYXRlYCAvIGBkZWJpdF9zcGxpdF9tYW5kYXRlYCwgd2hpY2gKZHJhdyB0aGUgcmVzZXJ2ZSBkb3duIGZpcnN0KS4gT3RoZXIgbWFuZGF0ZXMnIGRlYml0cywgcGxhaW4KYGRlYml0YC9gZGViaXRfc3BsaXRgLCBgd2l0aGRyYXdgIGFuZCBgd2l0aGRyYXdfYWxsYCBzZWUgb25seSB0aGUKdW5yZXNlcnZlZCBiYWxhbmNlLiBUaGUgc3Vic2NyaWJlciBjYW4gcmVsZWFzZSBhIHJlc2VydmUgYXQgYW55CnRpbWUsIHNvIGEgcmVzZXJ2ZSBuZXZlciB0cmFwcyBmdW5kcy4KClRoZSB2YXVsdCBkb2VzIG5vdCBrbm93IG1hbmRhdGVzOiBgbWFuZGF0ZV9pZGAgaXMgdGhlIHN1YnNjcmlwdGlvbgpjb250cmFjdCdzIGlkLCB3aGljaCB0aGF0IGNvbnRyYWN0IHBhc3NlcyBvbiBldmVyeSBtYW5kYXRlIGRlYml0LgpSZXNlcnZpbmcgZm9yIGFuIGlkIHRoYXQgaXMgbm90IHRoZSBzdWJzY3JpYmVyJ3Mgb3duIG1hbmRhdGUgb25seQpldmVyIHdpdGhob2xkcyB0aGUgc3Vic2NyaWJlcidzIG1vbmV5IGZyb20gdGhlbXNlbHZlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLgoKIyBFdmVudHMKRW1pdHMgW2BSZXNlcnZlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgYW1vdW50IDwgMGAsCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSBzdWJzY3JpYmVyJ3MgdG90YWwgcmVzZXJ2ZQpmb3IgYHRva2VuYCB3b3VsZCBleGNlZWQgdGhlaXIgYmFsYW5jZSwgb3IKW2BFcnJvcjo6UmVzZXJ2ZUNhcEV4AAAAC3NldF9yZXNlcnZlAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1hbmRhdGVfaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAD9UaGUgdXNlcidzIHN0b3JlZCBzcGVuZGluZyBsaW1pdC4gYGFtb3VudCA9PSAwYCBtZWFucyBubyBsaW1pdC4AAAAAC3NwZW5kX2xpbWl0AAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAH0AAAAApTcGVuZExpbWl0AAA=", "AAAAAAAABABSZXR1cm4gdW5jb21taXR0ZWQgZnVuZHMgdG8gYSBkZXN0aW5hdGlvbiBjaG9zZW4gYnkgdGhlIHN1YnNjcmliZXIuCgpJZGVudGljYWwgdG8gW2BWYXVsdDo6d2l0aGRyYXdgXSBleGNlcHQgdGhhdCB0aGUgdG9rZW5zIGFyZSBzZW50IHRvCmB0b2AgaW5zdGVhZCBvZiB0aGUgY2FsbGVyLiBPbmx5IGB1c2VyYCBhdXRob3JpemVzOiBgdG9gIGlzIGEKZGVzdGluYXRpb24sIG5vdCBhIHNlY29uZCBzaWduZXIsIHNvIGZ1bmRzIGNhbiBiZSBzd2VwdCB0byBhCmN1c3RvZHksIGhhcmR3YXJlIG9yIHRyZWFzdXJ5IGFkZHJlc3Mgd2l0aG91dCBnaXZpbmcgdGhhdCBhZGRyZXNzCmF1dGhvcml0eSBvdmVyIHRoZSB2YXVsdC4KCk9ubHkgdGhlIHVucmVzZXJ2ZWQgcGFydCBvZiB0aGUgYmFsYW5jZSBjYW4gYmUgd2l0aGRyYXduLCBleGFjdGx5IGFzCndpdGggYHdpdGhkcmF3YC4gQSBkZXN0aW5hdGlvbiBtYXkgYmUgYHVzZXJgIGl0c2VsZiwgaW4gd2hpY2ggY2FzZQp0aGlzIGJlaGF2ZXMgbGlrZSBgd2l0aGRyYXdgIGJ1dCByZXBvcnRzIFtgV2l0aGRyYXdUb2BdLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgdXNlcmAuIGB0b2AgbmVlZHMgbm8gYXV0aG9yaXphdGlvbi4KQWJvdmUgdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28KbmVlZHMgdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3VG9gXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBhbW91bnQgPD0gMGAsCltgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXSBpZiBgYW1vdW50YCBleGNlZWRzIHRoZSB1c2VyJ3MKdW5yZXNlcnZlZCBiYWxhbmNlLCBbYEVycm9yOjpCZWxvd01pbkJhbGFuY2VgXSBpZiB0aGUgd2l0aGRyYXdhbAp3b3VsZCBsZWF2ZSBsZXNzIHRoYW4gW2BWYXVsdDo6bWluX2JhbGFuY2VgXSAoIzQzMiksAAAAC3dpdGhkcmF3X3RvAAAAAAQAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMgb25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVzcyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3IuAAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAldEZXNpZ25hdGUgdGhlIGFjY291bnQgYWxsb3dlZCB0byBkZXBvc2l0IGludG8gYHN1YnNjcmliZXJgJ3MgdmF1bHQKYmFsYW5jZSBvbiB0aGVpciBiZWhhbGYgd2l0aCBgZGVwb3NpdF9mb3JgICgjNDMxKSwgZm9yIGV4YW1wbGUgYQpjdXN0b2R5IHdhbGxldCB0aGF0IHRvcHMgdGhlIHN1YnNjcmliZXIgdXAuIEVhY2ggc3Vic2NyaWJlciBoYXMgYXQKbW9zdCBvbmUgb3BlcmF0b3I7IGEgbmV3IGRlc2lnbmF0aW9uIHJlcGxhY2VzIHRoZSBvbGQgb25lIGFuZApgTm9uZWAgcmVtb3ZlcyBpdC4KCkFuIG9wZXJhdG9yIGNhbiBvbmx5IGFkZCBmdW5kcy4gSXQgY2Fubm90IHdpdGhkcmF3LCByZXNlcnZlIG9yCmNoYW5nZSBsaW1pdHMsIHNvIGRlc2lnbmF0aW5nIG9uZSBuZXZlciBwdXRzIHRoZSBiYWxhbmNlIGF0IHJpc2suCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBzdWJzY3JpYmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgT3BlcmF0b3JTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgb3BlcmF0b3JgIGlzIHRoZSBzdWJzY3JpYmVyCml0c2VsZiBvciB0aGlzIHZhdWx0IGNvbnRyYWN0LgAAAAAMc2V0X29wZXJhdG9yAAAAAgAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAAAAAAIb3BlcmF0b3IAAAPoAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAp9SZXBsYWNlIHNldmVyYWwgbWFuZGF0ZSByZXNlcnZlcyB3aGlsZSB3cml0aW5nIHRoZSBhZ2dyZWdhdGUKcmVzZXJ2ZWQgdG90YWwgb25seSBvbmNlLiBFbnRyaWVzIGFyZSB2YWxpZGF0ZWQgYmVmb3JlIGFueSB3cml0ZS4KCkR1cGxpY2F0ZSBtYW5kYXRlIElEcyBhcmUgcmVqZWN0ZWQ7IGNhbGxlcnMgc2hvdWxkIHN1cHBseSB0aGUgZmluYWwKZGVzaXJlZCBhbW91bnQgZm9yIGVhY2ggbWFuZGF0ZSBleGFjdGx5IG9uY2UuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGB1c2VyYC4KCiMgRXZlbnRzCkVtaXRzIG9uZSBbYFJlc2VydmVTZXRgXSBwZXIgdXBkYXRlLCBpbiBpbnB1dCBvcmRlci4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6RW1wdHlSZXNlcnZlQmF0Y2hgXSBmb3IgYW4gZW1wdHkgYmF0Y2gsCltgRXJyb3I6OlJlc2VydmVCYXRjaFRvb0xhcmdlYF0gYWJvdmUgW2BNQVhfUkVTRVJWRV9VUERBVEVTYF0sCltgRXJyb3I6OkR1cGxpY2F0ZVJlc2VydmVgXSBmb3IgcmVwZWF0ZWQgbWFuZGF0ZSBJRHMsCltgRXJyb3I6OkludmFsaWRBbW91bnRgXSBmb3IgYSBuZWdhdGl2ZSBhbW91bnQsIG9yCltgRXJyb3I6OlJlc2VydmVFeGNlZWRzQmFsYW5jZWBdIGlmIHRoZSByZXN1bHRpbmcgYWdncmVnYXRlIGV4Y2VlZHMKdGhlIHVzZXIncyBiYWxhbmNlLgAAAAAMc2V0X3Jlc2VydmVzAAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAHdXBkYXRlcwAAAAPqAAAH0AAAAA1SZXNlcnZlVXBkYXRlAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAEZBZGRyZXNzIG9mIHRoZSBzdWJzY3JpcHRpb24gY29udHJhY3QgY3VycmVudGx5IGFsbG93ZWQgdG8gZGViaXQgZnVuZHMuAAAAAAAMc3Vic2NyaXB0aW9uAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAARFSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRoZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZvciB0cmFuc3BhcmVuY3kuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAMdXBncmFkZV93YXNtAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAABABXaXRoZHJhdyB0aGUgZW50aXJlIGJhbGFuY2UgaW4gb25lIGNhbGwuCgpFeGl0aW5nIG11c3Qgbm90IGJlIGEgcmFjZTogd2l0aCBgd2l0aGRyYXdgLCBhIGNoYXJnZSB0aGF0IHNldHRsZXMKYmV0d2VlbiByZWFkaW5nIHRoZSBiYWxhbmNlIGFuZCB3aXRoZHJhd2luZyBtYWtlcyB0aGUgd2l0aGRyYXcgZmFpbAp3aXRoIFtgRXJyb3I6Okluc3VmZmljaWVudEJhbGFuY2VgXS4gVGhpcyB0YWtlcyB3aGF0ZXZlciBpcyB0aGVyZQppbnN0ZWFkLCBzbyBhIHN1YnNjcmliZXIgbGVhdmluZyB0aGUgcHJvdG9jb2wgY2Fubm90IGJlIHRod2FydGVkIGJ5CmEga2VlcGVyLgoKIkVudGlyZSIgbWVhbnMgZXZlcnl0aGluZyBub3QgcmVzZXJ2ZWQgZm9yIGEgbWFuZGF0ZSAoIzI5NSk6IGEKcmVzZXJ2ZSBzdGF5cyBiZWhpbmQgdW50aWwgdGhlIHN1YnNjcmliZXIgcmVsZWFzZXMgaXQgd2l0aApgc2V0X3Jlc2VydmUoLi4sIDApYCwgYWZ0ZXIgd2hpY2ggdGhpcyB0YWtlcyB0aGUgcmVzdC4KClRoZSBhZG1pbidzIG1pbmltdW0gYmFsYW5jZSAoIzQzMikgZG9lcyBub3QgYXBwbHkgaGVyZTogaXQgZ3VhcmRzCnBhcnRpYWwgd2l0aGRyYXdhbHMgYWdhaW5zdCBsZWF2aW5nIGEgY3ljbGUgdW5mdW5kZWQsIHdoaWxlIHRoaXMgaXMKdGhlIGRlbGliZXJhdGUgZnVsbCBleGl0IHRoZSB2YXVsdCBhbHdheXMgZ3VhcmFudGVlcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHVzZXJgLiBXaGVuIHRoZSBhbW91bnQgdGFrZW4gaXMgYWJvdmUKdGhlIGxhcmdlLXdpdGhkcmF3YWwgdGhyZXNob2xkLCBhIGB1c2VyYCB3aXRoIGEgY28tc2lnbmVyIGFsc28gbmVlZHMKdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gZm9yIHRoaXMgZXhhY3QgY2FsbCAoIzQzMykuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YF0gZm9yIGEgbm9uLWVtcHR5IGJhbGFuY2UsIGFuZCBub3RoaW5nIGF0IGFsbCBmb3IgYW4KZW1wdHkgb25lLgoKIyBFcnJvcnMKTmV2ZXIgZmFpbHMgb24gdGhlIGJhbGFuY2UgaXRzZWxmAAAADHdpdGhkcmF3X2FsbAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAA11SdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpgcmVzZXJ2ZV9jYXBfYnBzYCBpcyBmaXhlZCBoZXJlLCBpbiBiYXNpcyBwb2ludHMgb2YgYSBzdWJzY3JpYmVyJ3MKYmFsYW5jZTogdGhlIGxhcmdlc3Qgc2hhcmUgdGhhdCBtYXkgYmUgZWFybWFya2VkIGFzIHJlc2VydmVzIGFjcm9zcwphbGwgb2YgdGhlaXIgbWFuZGF0ZXMgKCMzNDgpLiBgOV8wMDBgIGtlZXBzIDEwJSBmcmVlLCBgMGAgZm9yYmlkcwpyZXNlcnZlcyBlbnRpcmVseSBhbmQgYDEwXzAwMGAgYWxsb3dzIHJlc2VydmluZyB0aGUgd2hvbGUgYmFsYW5jZS4KCmBjb29sZG93bl9sZWRnZXJzYCBpcyBhbHNvIGZpeGVkIGhlcmU6IGhvdyBtYW55IGxlZGdlcnMgYWZ0ZXIgZWFjaApkZXBvc2l0IGEgc3Vic2NyaWJlciBtYXkgdGFrZSB0aGVpciBmdWxsIGJhbGFuY2UgYmFjaywgcmVzZXJ2ZXMKaW5jbHVkZWQgKCM0MzApLiBbYERFRkFVTFRfQ09PTERPV05fTEVER0VSU2BdIGlzIDI0IGhvdXJzIGFuZCBgMGAKdHVybnMgdGhlIHdpbmRvdyBvZmYuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OkludmFsaWRSZXNlcnZlQ2FwYF0gaWYgYHJlc2VydmVfY2FwX2JwcyA+IDEwXzAwMGAsCm9yIFtgRXJyb3I6OkludmFsaWRDb29sZG93bmBdIGlmIGBjb29sZG93bl9sZWRnZXJzYCBleGNlZWRzCltgTUFYX0NPT0xET1dOX0xFREdFUlNgXS4AAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAPcmVzZXJ2ZV9jYXBfYnBzAAAAAAQAAAAAAAAAEGNvb2xkb3duX2xlZGdlcnMAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAhJEZWJpdCBhIHN1YnNjcmliZXIgb24gYmVoYWxmIG9mIG9uZSBtYW5kYXRlICgjMjk1KS4KCklkZW50aWNhbCB0byBbYFZhdWx0OjpkZWJpdGBdLCBleGNlcHQgdGhhdCBgbWFuZGF0ZV9pZGAncyBvd24KcmVzZXJ2ZSBpcyBzcGVuZGFibGUgdG9vIGFuZCBpcyBkcmF3biBkb3duIGZpcnN0OiB0aGUgbWFuZGF0ZSBjYW4Kc3BlbmQgaXRzIHJlc2VydmUgcGx1cyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlLCB3aGlsZSBldmVyeSBvdGhlcgptYW5kYXRlJ3MgcmVzZXJ2ZSBzdGF5cyBvdXQgb2YgcmVhY2guCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSByZWdpc3RlcmVkIGBzdWJzY3JpcHRpb25gIGNvbnRyYWN0LgoKIyBFdmVudHMKRW1pdHMgW2BEZWJpdGBdLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gbWVhbmluZwpgYW1vdW50YCBleGNlZWRzIHRoZSB1bnJlc2VydmVkIGJhbGFuY2UgcGx1cyB0aGlzIG1hbmRhdGUncyByZXNlcnZlLgAAAAAADWRlYml0X21hbmRhdGUAAAAAAAAFAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAptYW5kYXRlX2lkAAAAAAAGAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAflQcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2FkbWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBob3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEgbGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAADXByb3Bvc2VfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAG5XaGV0aGVyIGB0b2tlbmAgaXMgb24gdGhlIGFsbG93bGlzdC4gT25seSBtZWFuaW5nZnVsIHdoaWxlIHRoZQphbGxvd2xpc3QgaXMgZW5hYmxlZDsgYWJzZW50IG1lYW5zIG5vdCBhbGxvd2VkLgAAAAAADXRva2VuX2FsbG93ZWQAAAAAAAABAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAAQ==", "AAAAAAAAAf9BbW91bnQgdGhlIHN1YnNjcmliZXIgd291bGQgbmVlZCB0byBkZXBvc2l0IGZvciBgcGVyaW9kc2AgY2hhcmdlcwpvZiBgY2hhcmdlX2Ftb3VudGAgZWFjaCB1bmRlciBgbWFuZGF0ZV9pZGAuCgpUaGUgYXZhaWxhYmxlIGFtb3VudCBpbmNsdWRlcyB0aGUgbWFuZGF0ZSdzIG93biByZXNlcnZlIGFuZAp1bnJlc2VydmVkIGZ1bmRzLCBidXQgZXhjbHVkZXMgcmVzZXJ2ZXMgYmVsb25naW5nIHRvIG90aGVyIG1hbmRhdGVzLgpQYXNzIHRoZSBtYW5kYXRlJ3MgZnJvemVuIHBlci1jaGFyZ2UgYW1vdW50LiBUaGlzIHZpZXcgZG9lcyBub3QKY2hhbmdlIHN0YXRlIG9yIGNoZWNrIHRoZSBtYW5kYXRlJ3MgbGlmZWN5Y2xlIG9yIGNoYXJnZSBjYXBzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGNoYXJnZV9hbW91bnRgIGlzIG5vdCBwb3NpdGl2ZSwKb3IgW2BFcnJvcjo6QW1vdW50T3ZlcmZsb3dgXSBpZiB0aGUgdGFyZ2V0IHRvdGFsIG92ZXJmbG93cyBgaTEyOGAuAAAAAA10b3BfdXBfdGFyZ2V0AAAAAAAABQAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAANY2hhcmdlX2Ftb3VudAAAAAAAAAsAAAAAAAAAB3BlcmlvZHMAAAAABAAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAADlUb3RhbCByZXNlcnZlZCBieSBgdXNlcmAgaW4gYHRva2VuYCBhY3Jvc3MgZXZlcnkgbWFuZGF0ZS4AAAAAAAAOcmVzZXJ2ZWRfdG90YWwAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==", "AAAAAAAAAIBUaGUgbGFyZ2VzdCBzaGFyZSBvZiBhIHN1YnNjcmliZXIncyBiYWxhbmNlIHRoYXQgbWF5IGJlIHJlc2VydmVkLAppbiBiYXNpcyBwb2ludHMsIGFzIGZpeGVkIHdoZW4gdGhpcyB2YXVsdCB3YXMgZGVwbG95ZWQgKCMzNDgpLgAAAA9yZXNlcnZlX2NhcF9icHMAAAAAAAAAAAEAAAAE", "AAAAAAAAA21DYXAgaG93IG11Y2ggYSBzdWJzY3JpYmVyIG1heSBob2xkIGZvciBvbmUgdG9rZW4uCgpXaGlsZSB0aGUgcHJvdG9jb2wgaXMgdW5hdWRpdGVkLCB0aGUgY29zdCBvZiBhIGJ1ZyBncm93cyB3aXRoIHRoZQphbW91bnQgb2Ygc3Vic2NyaWJlciBmdW5kcyB0aGUgdmF1bHQgY2FuIGhvbGQsIHNvIHRoZSBhZG1pbiBjYW4gY2FwCnRoZSBiYWxhbmNlIGEgc3Vic2NyaWJlciBtYXkga2VlcCBwZXIgdG9rZW4uIFRoZSBjYXAgaXMgcGVyCih1c2VyLCB0b2tlbik6IG9uZSBzdWJzY3JpYmVyJ3MgY2FwIG5ldmVyIGFmZmVjdHMgYW5vdGhlci4KCkEgY2FwIG9mIDAgbWVhbnMgdW5saW1pdGVkLCB3aGljaCBpcyB0aGUgZGVmYXVsdCBhbmQgd2hhdCBhbgpleGlzdGluZyBkZXBsb3ltZW50IHJ1bnMgd2l0aCB1bnRpbCBhbiBhZG1pbiBzZXRzIGEgY2FwLgoKVGhlIGNhcCBvbmx5IGdhdGVzIG5ldyBkZXBvc2l0cy4gQSBiYWxhbmNlIHRoYXQgaXMgYWxyZWFkeSBhYm92ZSBhCm5ld2x5IHNldCBjYXAgY2FuIHN0aWxsIGJlIHdpdGhkcmF3biwgYW5kIGNhbiBzdGlsbCBiZSBkZWJpdGVkIGJ5IHRoZQpzdWJzY3JpcHRpb24gY29udHJhY3Q6IHRoZSBjYXAgbGltaXRzIGhvdyBtdWNoIGNhbiBiZSBhZGRlZCwgYW5kCm5ldmVyIHRyYXBzIGZ1bmRzLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBbYERlcG9zaXRDYXBTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLCBvcgpbYEVycm9yOjpJbnZhbGlkQW1vdW50YF0gaWYgYGFtb3VudCA8IDBgLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAAD3NldF9kZXBvc2l0X2NhcAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAwVTZXQgdGhlIG1pbmltdW0gYmFsYW5jZSBhIHN1YnNjcmliZXIgbXVzdCBrZWVwLCBwZXIgdG9rZW4sIGFmdGVyIGEKYHdpdGhkcmF3YCBvciBgd2l0aGRyYXdfdG9gICgjNDMyKSwgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4KVGhlIHBvaW50IGlzIHRvIGxlYXZlIGF0IGxlYXN0IG9uZSBiaWxsaW5nIGN5Y2xlIGNvdmVyZWQuIDAsIHRoZQpkZWZhdWx0LCBkaXNhYmxlcyB0aGUgY2hlY2sgKHRoZSBoaXN0b3JpY2FsIGJlaGF2aW91cikuCgpUaGUgbWluaW11bSBvbmx5IGJsb2NrcyBwYXJ0aWFsIHdpdGhkcmF3YWxzLiBgd2l0aGRyYXdfYWxsYCBzdGF5cwp0aGUgc3Vic2NyaWJlcidzIGd1YXJhbnRlZWQgZnVsbCBleGl0LCBzbyB0aGUgdmF1bHQgc3RpbGwgbmV2ZXIKbG9ja3MgZnVuZHM7IGRlYml0cyBieSB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGFyZSBub3QgYWZmZWN0ZWQKZWl0aGVyLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgYWRtaW5gLCB3aGljaCBtdXN0IGJlIHRoZSBjb25maWd1cmVkCmFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BNaW5CYWxhbmNlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGBtaW4gPCAwYC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAAAA9zZXRfbWluX2JhbGFuY2UAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAANtaW4AAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAatTZXQgb3IgcmVwbGFjZSBhIHBlci1wZXJpb2QgY2VpbGluZyBvbiB0b3RhbCBkZWJpdHMgZm9yCmAodXNlciwgdG9rZW4pYCwgYWNyb3NzIGFsbCBvZiB0aGUgdXNlcidzIG1hbmRhdGVzIGluIHRoYXQgdG9rZW4uCk9ubHkgdGhlIHVzZXIgdGhlbXNlbGYgY2FuIHNldCBpdCwgYW5kIGl0IGNhbiBvbmx5IG1ha2UgY2hhcmdlcwpmYWlsIOKAlCBpdCBuZXZlciBtb3ZlcyBmdW5kcyBhbmQgbmV2ZXIgYmxvY2tzIGB3aXRoZHJhd2AuCgpgYW1vdW50ID09IDBgIGRpc2FibGVzIHRoZSBsaW1pdCBhbmQgY2xlYXJzIHRoZSB3aW5kb3cgdHJhY2tlci4KV2hlbiBhIG5ldyBsaW1pdCBpcyBzZXQsIHRoZSB3aW5kb3cgdHJhY2tlciBpcyBjbGVhcmVkIHRvbywgc28gdGhlCm5ldyBjZWlsaW5nIGlzIGp1ZGdlZCBvbiB1c2FnZSBmcm9tIHRoaXMgcG9pbnQgb24uAAAAAA9zZXRfc3BlbmRfbGltaXQAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAt3aW5kb3dfc2VjcwAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5kIHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dhc21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA", "AAAAAAAAAGhMZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggYHVzZXJgJ3MgY3VycmVudCBleGl0IHdpbmRvdyBmb3IgYHRva2VuYApjbG9zZXMgKCM0MzApLCBvciAwIHdoZW4gbm9uZSBpcyBvcGVuLgAAABBjb29sZG93bl9lbmRzX2F0AAAAAgAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAE", "AAAAAAAAAF1MZW5ndGggb2YgdGhlIGZlZS1mcmVlIGV4aXQgd2luZG93IGFmdGVyIGEgZGVwb3NpdCwgaW4gbGVkZ2VycwooIzQzMCkuIDAgbWVhbnMgdGhlcmUgaXMgbm9uZS4AAAAAAAAQY29vbGRvd25fbGVkZ2VycwAAAAAAAAABAAAABA==", "AAAAAAAAATxQb2ludCB0aGUgdmF1bHQgYXQgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCBhbGxvd2VkIHRvIGRlYml0IGl0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBubyBldmVudHMuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwgb3IKW2BFcnJvcjo6SW52YWxpZEFkZHJlc3NgXSBpZiBgc3Vic2NyaXB0aW9uYCBpcyB0aGlzIHZhdWx0IGNvbnRyYWN0LgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAEHNldF9zdWJzY3JpcHRpb24AAAABAAAAAAAAAAxzdWJzY3JpcHRpb24AAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAEtXaGV0aGVyIHRoZSB0b2tlbiBhbGxvd2xpc3QgaXMgZW5mb3JjZWQuIE9mZiB1bmxlc3MgdGhlIGFkbWluIHR1cm5lZCBpdApvbi4AAAAAEWFsbG93bGlzdF9lbmFibGVkAAAAAAAAAAAAAAEAAAAB", "AAAAAAAAAV9BZGQgb3IgcmVtb3ZlIG9uZSB0b2tlbiBmcm9tIHRoZSBhbGxvd2xpc3QuIFJlbW92aW5nIGEgdG9rZW4gYmxvY2tzCm5ldyBkZXBvc2l0cyBvZiBpdDsgYmFsYW5jZXMgYWxyZWFkeSBoZWxkIGNhbiBzdGlsbCBiZSB3aXRoZHJhd24sIHNvCmFsbG93bGlzdGluZyBjYW4gbmV2ZXIgdHJhcCBmdW5kcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZpZ3VyZWQuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAEXNldF90b2tlbl9hbGxvd2VkAAAAAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAdhbGxvd2VkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAfhSZWxlYXNlIGFsbCBwZXItbWFuZGF0ZSByZXNlcnZlcyBoZWxkIGZvciBgc3Vic2NyaWJlcmAgaW4gYHRva2VuYAooIzM0MSksIG1ha2luZyB0aGVpciBmdWxsIHZhdWx0IGJhbGFuY2Ugd2l0aGRyYXdhYmxlIHdoZW4gYSBtZXJjaGFudApiZWNvbWVzIHVucmVzcG9uc2l2ZS4KCk1vdmVzIG5vIHRva2VucyBvdXQgb2YgdGhlIHZhdWx0IOKAlCB0aGUgYWRtaW4gc3RpbGwgaGFzIG5vIHBhdGggdG8KdXNlciBmdW5kcyDigJQgYW5kIGVtaXRzIFtgRW1lcmdlbmN5V2l0aGRyYXdgXSB3aXRoIHRoZSB0b3RhbCByZWxlYXNlZApyZXNlcnZlIGFtb3VudC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgW2BFbWVyZ2VuY3lXaXRoZHJhd2BdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIG5vIGFkbWluIGlzIGNvbmZpZ3VyZWQuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAASZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAACAAAAAAAAAApzdWJzY3JpYmVyAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAHRUaGUgcGFydCBvZiBgdXNlcmAncyBgdG9rZW5gIGJhbGFuY2Ugbm90IHJlc2VydmVkIGZvciBhbnkgbWFuZGF0ZToKd2hhdCBgd2l0aGRyYXdgIGFuZCBub24tbWFuZGF0ZSBkZWJpdHMgY2FuIHJlYWNoLgAAABJ1bnJlc2VydmVkX2JhbGFuY2UAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==", "AAAAAAAABABEZWJpdCBhIHN1YnNjcmliZXIgb25jZSBhbmQgcGF5IG11bHRpcGxlIHJlY2lwaWVudHMgZnJvbSB0aGF0IGRlYml0LgoKVGhpcyBnZW5lcmFsaXplcyBbYFZhdWx0OjpkZWJpdF9zcGxpdF9tYW5kYXRlYF0gdG8gYW4gYXJiaXRyYXJ5Cm51bWJlciBvZiByZWNpcGllbnRzLCBzbyBhIHNpbmdsZSBjaGFyZ2UgY2FuIHNldHRsZSB0aGUgbWVyY2hhbnQKc2hhcmUsIHRoZSBwcm90b2NvbCBmZWUsIGEga2VlcGVyIHRpcCBhbmQgYSByZWZlcnJhbCBzaGFyZSBpbiBvbmUKY3Jvc3MtY29udHJhY3QgY2FsbC4gVGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCB1c2VzIHRoaXMgdG8gYXZvaWQKcmVwZWF0aW5nIHRoZSBhdXRob3JpemF0aW9uIGNoZWNrIGFuZCBiYWxhbmNlIHJlYWQvd3JpdGUgZm9yIGVhY2gKbGVnLgoKYGxlZ3NgIGlzIGEgdmVjdG9yIG9mIGAodG8sIGFtb3VudClgIHBhaXJzLiBUaGUgZmlyc3QgYW1vdW50IG11c3QKYmUgcG9zaXRpdmU7IHN1YnNlcXVlbnQgYW1vdW50cyBtYXkgYmUgemVybyAodGhleSBhcmUgc2tpcHBlZCkuIFRoZQpzdW0gb2YgYWxsIGFtb3VudHMgaXMgY2hlY2tlZCBhZ2FpbnN0IHRoZSBzdWJzY3JpYmVyJ3Mgc3BlbmRhYmxlCmJhbGFuY2UgYW5kIHNwZW5kIGxpbWl0IGV4YWN0bHkgb25jZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJhY3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBlciBub24temVybyBsZWcsIHdpdGggYmFsYW5jZXMgcmVmbGVjdGluZyB0aGUKcnVubmluZyB0b3RhbCBhZnRlciBlYWNoIGxlZyAobWF0Y2hpbmcgd2hhdCBzZXF1ZW50aWFsIGBkZWJpdGAKY2FsbHMgd291bGQgcHJvZHVjZSkuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlN1YnNjcmlwdGlvbk5vdFNldGBdIGlmIG5vIHN1YnNjcmlwdGlvbiBjb250cmFjdCBpcwpzZXQsIFtgRXJyb3I6OkludmFsaWRBbW91bnRgXSBpZiBgbGVnc2AgaXMgZW1wdHksIHRoZSBmaXJzdCBhbW91bnQKAAAAE2RlYml0X211bHRpX21hbmRhdGUAAAAABAAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEbGVncwAAA+oAAAPtAAAAAgAAABMAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAY9bYFZhdWx0OjpkZWJpdF9zcGxpdGBdIG9uIGJlaGFsZiBvZiBvbmUgbWFuZGF0ZSAoIzI5NSk6IHRoZQptYW5kYXRlJ3Mgb3duIHJlc2VydmUgaXMgc3BlbmRhYmxlIHRvbyBhbmQgaXMgZHJhd24gZG93biBmaXJzdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHJlZ2lzdGVyZWQgYHN1YnNjcmlwdGlvbmAgY29udHJhY3QuCgojIEV2ZW50cwpFbWl0cyBvbmUgW2BEZWJpdGBdIHBlciBub24tZW1wdHkgbGVnLgoKIyBFcnJvcnMKQXMgW2BWYXVsdDo6ZGViaXRfc3BsaXRgXSwgd2l0aCBbYEVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0KbWVhbmluZyB0aGUgdG90YWwgZXhjZWVkcyB0aGUgdW5yZXNlcnZlZCBiYWxhbmNlIHBsdXMgdGhpcwptYW5kYXRlJ3MgcmVzZXJ2ZS4AAAAAE2RlYml0X3NwbGl0X21hbmRhdGUAAAAABwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAKbWFuZGF0ZV9pZAAAAAAABgAAAAAAAAAEdG9fYQAAABMAAAAAAAAACGFtb3VudF9hAAAACwAAAAAAAAAEdG9fYgAAABMAAAAAAAAACGFtb3VudF9iAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAEtUaGUgY28tc2lnbmVyIGBzdWJzY3JpYmVyYCBkZXNpZ25hdGVkIGZvciBsYXJnZSB3aXRoZHJhd2FscywgaWYgYW55CigjNDMzKS4AAAAAE3dpdGhkcmF3YWxfY29zaWduZXIAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPoAAAAEw==", "AAAAAAAAAYFUdXJuIHRoZSB0b2tlbiBhbGxvd2xpc3Qgb24gb3Igb2ZmLiBPZmYgYnkgZGVmYXVsdCwgc28gYSBkZXBsb3ltZW50Cih0ZXN0bmV0IGluY2x1ZGVkKSBrZWVwcyBhY2NlcHRpbmcgZXZlcnkgU0VQLTQxIHRva2VuIHVudGlsIHRoZSBhZG1pbgpvcHRzIGluLiBUb2dnbGluZyBpdCBtb3ZlcyBubyBmdW5kczogaXQgb25seSBnYXRlcyBmdXR1cmUgZGVwb3NpdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIHRoZSBjb250cmFjdCBhZG1pbi4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25maWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAAFXNldF9hbGxvd2xpc3RfZW5hYmxlZAAAAAAAAAEAAAAAAAAAB2VuYWJsZWQAAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAABABEZXNpZ25hdGUgYGNvc2lnbmVyYCBhcyB0aGUgc2Vjb25kIHNpZ25lciBgc3Vic2NyaWJlcmAncyBsYXJnZQp3aXRoZHJhd2FscyBuZWVkICgjNDMzKS4KCk9uY2UgYSBjby1zaWduZXIgaXMgc2V0LCBhbnkgYHdpdGhkcmF3YCwgYHdpdGhkcmF3X3RvYCBvcgpgd2l0aGRyYXdfYWxsYCB0aGF0IG1vdmVzIG1vcmUgdGhhbgpbYGxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkYF0oU2VsZjo6bGFyZ2Vfd2l0aGRyYXdhbF90aHJlc2hvbGQpCm5lZWRzIGJvdGggdGhlIHN1YnNjcmliZXIncyBhbmQgdGhlIGNvLXNpZ25lcidzIGF1dGhvcml6YXRpb24gb2YKdGhhdCBleGFjdCBjYWxsLiBXaXRoZHJhd2FscyBhdCBvciBiZWxvdyB0aGUgdGhyZXNob2xkLCBhbmQKc3Vic2NyaXB0aW9uIGNoYXJnZXMsIHN0aWxsIG5lZWQgb25seSB0aGVpciB1c3VhbCBzaWduZXIuCgpSZXBsYWNpbmcgYW4gZXhpc3RpbmcgY28tc2lnbmVyIG5lZWRzIHRoZSBjdXJyZW50IGNvLXNpZ25lcidzCmF1dGhvcml6YXRpb24gdG9vLiBPdGhlcndpc2UgYSBzdG9sZW4gc3Vic2NyaWJlciBrZXkgY291bGQgc3dhcAp0aGUgY28tc2lnbmVyIGZvciBvbmUgdGhlIGF0dGFja2VyIGNvbnRyb2xzIGFuZCB0aGVuIHdpdGhkcmF3CmV2ZXJ5dGhpbmcsIHdoaWNoIGlzIHdoYXQgdGhlIGNvLXNpZ25lciBleGlzdHMgdG8gcHJldmVudC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYHN1YnNjcmliZXJgLCBhbmQgZnJvbSB0aGUgY3VycmVudApjby1zaWduZXIgd2hlbiBvbmUgaXMgYWxyZWFkeSBzZXQuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YWxDb3NpZ25lclNldGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQWRkcmVzc2BdIGlmIGBjb3NpZ25lcmAgaXMgYHN1YnNjcmliZXJgCml0c2VsZiBvciB0aGlzIHZhdWx0LCBvciBbYEVycm9yOjpaZXJvQWRkcmVzc2BdIGlmIGl0IGlzIHRoZSB6ZXJvCmFkZHJlc3MgKCMyMzYpOiBub25lIG9mIHRoZW0gY2FuIHByb3ZpZGUgYW4gaW5kZXBlbmRlbnQgAAAAF3NldF93aXRoZHJhd2FsX2Nvc2lnbmVyAAAAAAIAAAAAAAAACnN1YnNjcmliZXIAAAAAABMAAAAAAAAACGNvc2lnbmVyAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAGJUaGUgYW1vdW50IGFib3ZlIHdoaWNoIGEgd2l0aGRyYXdhbCBuZWVkcyB0aGUgc3Vic2NyaWJlcidzCmNvLXNpZ25lciAoIzQzMykuIDAgbWVhbnMgbm8gdGhyZXNob2xkLgAAAAAAGmxhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAAAAAAAAQAAAAs=", "AAAAAAAAAYZSZW1vdmUgYHN1YnNjcmliZXJgJ3Mgd2l0aGRyYXdhbCBjby1zaWduZXIgKCM0MzMpLCBhZnRlciB3aGljaApldmVyeSB3aXRoZHJhd2FsIG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIncyBzaWduYXR1cmUgYWdhaW4uCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGJvdGggYHN1YnNjcmliZXJgIGFuZCB0aGUgY3VycmVudApjby1zaWduZXIsIHNvIG5laXRoZXIgY2FuIGRyb3AgdGhlIHByb3RlY3Rpb24gYWxvbmUuCgojIEV2ZW50cwpFbWl0cyBbYFdpdGhkcmF3YWxDb3NpZ25lclNldGBdIHdpdGggYGNvc2lnbmVyOiBOb25lYC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Q29zaWduZXJOb3RTZXRgXSBpZiBgc3Vic2NyaWJlcmAgaGFzIG5vIGNvLXNpZ25lci4AAAAAABpyZW1vdmVfd2l0aGRyYXdhbF9jb3NpZ25lcgAAAAAAAQAAAAAAAAAKc3Vic2NyaWJlcgAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAA0dTZXQgdGhlIGFtb3VudCBhYm92ZSB3aGljaCBhIHdpdGhkcmF3YWwgbmVlZHMgdGhlIHN1YnNjcmliZXIncwpjby1zaWduZXIgKCM0MzMpLiBUaGUgYW1vdW50IGlzIGluIGVhY2ggdG9rZW4ncyBzbWFsbGVzdCB1bml0IGFuZAphcHBsaWVzIHRvIGV2ZXJ5IHRva2VuOyAwICh0aGUgZGVmYXVsdCkgdHVybnMgdGhlIHJlcXVpcmVtZW50IG9mZi4KCkEgd2l0aGRyYXdhbCBvZiBleGFjdGx5IGB0aHJlc2hvbGRgIG5lZWRzIG9ubHkgdGhlIHN1YnNjcmliZXIuIFRoZQp0aHJlc2hvbGQgb25seSBhZmZlY3RzIHN1YnNjcmliZXJzIHdobyBkZXNpZ25hdGVkIGEgY28tc2lnbmVyIHdpdGgKW2BzZXRfd2l0aGRyYXdhbF9jb3NpZ25lcmBdKFNlbGY6OnNldF93aXRoZHJhd2FsX2Nvc2lnbmVyKTogdGhlCmNvLXNpZ25lciBpcyBvcHQtaW4sIHNvIHJhaXNpbmcgb3IgbG93ZXJpbmcgdGhlIHRocmVzaG9sZCBuZXZlcgp0cmFwcyB0aGUgZnVuZHMgb2YgYSBzdWJzY3JpYmVyIHdobyBoYXMgbm9uZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYGFkbWluYCwgd2hpY2ggbXVzdCBiZSB0aGUgY29uZmlndXJlZAphZG1pbi4KCiMgRXZlbnRzCkVtaXRzIFtgTGFyZ2VXaXRoZHJhd2FsVGhyZXNob2xkU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6Ok5vdEluaXRpYWxpemVkYF0gaWYgbm8gYWRtaW4gaXMgY29uZmlndXJlZCwKW2BFcnJvcjo6Tm90QWRtaW5gXSBpZiBgYWRtaW5gIGlzIG5vdCB0aGUgY29uZmlndXJlZCBhZG1pbiwgb3IKW2BFcnJvcjo6SW52YWxpZEFtb3VudGBdIGlmIGB0aHJlc2hvbGQgPCAwYC4KCiMgUm9sZQoqKmFkbWluKiogKCM0MjQpLgAAAAAec2V0X2xhcmdlX3dpdGhkcmF3YWxfdGhyZXNob2xkAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mgb25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAAAAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRlcGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFudGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; reserve_cap_bps: number; cooldown_ledgers: number }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, Error>>,  debit : this.txFromJson<Result<null, Error>>,  health : this.txFromJson<ContractHealth>,  balance : this.txFromJson<bigint>,  deposit : this.txFromJson<Result<null, Error>>,  version : this.txFromJson<string>,  balances : this.txFromJson<Result<Array<bigint>, Error>>,  operator : this.txFromJson<string | null>,  reserved : this.txFromJson<bigint>,  withdraw : this.txFromJson<Result<null, Error>>,  can_debit : this.txFromJson<boolean>,  debitable : this.txFromJson<bigint>,  can_deposit : this.txFromJson<boolean>,  debit_split : this.txFromJson<Result<null, Error>>,  deposit_cap : this.txFromJson<bigint>,  deposit_for : this.txFromJson<Result<null, Error>>,  min_balance : this.txFromJson<bigint>,  set_reserve : this.txFromJson<Result<null, Error>>,  spend_limit : this.txFromJson<SpendLimit>,  withdraw_to : this.txFromJson<Result<null, Error>>,  accept_admin : this.txFromJson<Result<null, Error>>,  set_operator : this.txFromJson<Result<null, Error>>,  set_reserves : this.txFromJson<Result<null, Error>>,  subscription : this.txFromJson<Result<string, Error>>,  upgrade_wasm : this.txFromJson<Result<null, Error>>,  withdraw_all : this.txFromJson<Result<bigint, Error>>,  debit_mandate : this.txFromJson<Result<null, Error>>,  propose_admin : this.txFromJson<Result<null, Error>>,  token_allowed : this.txFromJson<boolean>,  top_up_target : this.txFromJson<Result<bigint, Error>>,  reserved_total : this.txFromJson<bigint>,  reserve_cap_bps : this.txFromJson<number>,  set_deposit_cap : this.txFromJson<Result<null, Error>>,  set_min_balance : this.txFromJson<Result<null, Error>>,  set_spend_limit : this.txFromJson<Result<null, Error>>,  upgrade_history : this.txFromJson<Array<UpgradeRecord>>,  cooldown_ends_at : this.txFromJson<number>,  cooldown_ledgers : this.txFromJson<number>,  set_subscription : this.txFromJson<Result<null, Error>>,  allowlist_enabled : this.txFromJson<boolean>,  set_token_allowed : this.txFromJson<Result<null, Error>>,  emergency_withdraw : this.txFromJson<Result<bigint, Error>>,  unreserved_balance : this.txFromJson<bigint>,  debit_multi_mandate : this.txFromJson<Result<null, Error>>,  debit_split_mandate : this.txFromJson<Result<null, Error>>,  withdrawal_cosigner : this.txFromJson<string | null>,  set_allowlist_enabled : this.txFromJson<Result<null, Error>>,  set_withdrawal_cosigner : this.txFromJson<Result<null, Error>>,  large_withdrawal_threshold : this.txFromJson<bigint>,  remove_withdrawal_cosigner : this.txFromJson<Result<null, Error>>,  set_large_withdrawal_threshold : this.txFromJson<Result<null, Error>>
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
   * Build a topics filter row for the "CooldownWithdrawal" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  cooldownWithdrawalEventFilter(topicValues?: { user?: string | Address; token?: string | Address }): string[] {
    return this.spec.eventTopicFilter("CooldownWithdrawal", topicValues);
  }
  /**
   * Build a topics filter row for the "WithdrawalCosignerSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  withdrawalCosignerSetEventFilter(topicValues?: { subscriber?: string | Address }): string[] {
    return this.spec.eventTopicFilter("WithdrawalCosignerSet", topicValues);
  }
  /**
   * Build a topics filter row for the "LargeWithdrawalThresholdSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  largeWithdrawalThresholdSetEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("LargeWithdrawalThresholdSet", topicValues);
  }
}