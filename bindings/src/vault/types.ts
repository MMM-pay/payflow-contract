import {Address} from '@stellar/stellar-sdk';

    /**
 * Errors returned by the vault contract.
 */
export const Error = {
  /**
   * The contract has already been initialized.
   */
  201 : { message: "AlreadyInitialized" },
  /**
   * The contract has not been initialized with an admin.
   */
  202 : { message: "NotInitialized" },
  /**
   * An amount was zero or negative, or an invalid parameter was given.
   */
  203 : { message: "InvalidAmount" },
  /**
   * The user's spendable vault balance is insufficient for the requested amount.
   */
  204 : { message: "InsufficientBalance" },
  /**
   * No subscription contract address has been configured.
   */
  205 : { message: "SubscriptionNotSet" },
  /**
   * The allowlist is enabled and this token is not on it. Deposits of
   * unlisted tokens are rejected; withdrawals never are.
   */
  206 : { message: "TokenNotAllowed" },
  /**
   * The deposit would take the subscriber's balance for this token above
   * the cap the admin set. A cap of 0 means unlimited, so this error only
   * fires while a cap is in force. Withdrawals are never blocked.
   */
  207 : { message: "DepositCapExceeded" },
  /**
   * The subscriber has not opted in to allowance top-up for this mandate.
   * Allowance fallback is disabled by default and must be enabled per subscriber.
   */
  208 : { message: "AllowanceNotEnabled" },
  /**
   * The shortfall could not be covered by the SEP-41 allowance granted to the vault,
   * either because the allowance is too small or the subscriber never granted one.
   */
  209 : { message: "AllowanceInsufficient" },
  /**
   * The SEP-41 allowance granted to the vault has expired (its expiration ledger has passed).
   */
  210 : { message: "AllowanceExpired" },
  /**
   * An amount calculation would overflow `i128`. `debit_split` rejects a
   * wrapped total rather than under-charging; `top_up_target` rejects a
   * wrapped funding target rather than reporting an incorrect shortfall.
   */
  211 : { message: "AmountOverflow" },
  /**
   * The debit would take the user over their per-window spend limit.
   * New variants go at the end so existing codes keep their numbers.
   */
  212 : { message: "SpendLimitExceeded" },
  /**
   * `set_spend_limit` was given a positive amount with a zero window.
   */
  213 : { message: "InvalidWindow" },
  /**
   * `set_reserve` would earmark more than the subscriber's balance for
   * this token across all of their mandates (#295).
   */
  214 : { message: "ReserveExceedsBalance" },
  /**
   * The (user, token) pair has reached the per-window limit on
   * deposit/withdraw operations (#314). The limit bounds rapid cycling that
   * repeatedly rewrites balances and emits events; it resets when the
   * window rolls over.
   */
  215 : { message: "RateLimitExceeded" },
  /**
   * A token transfer did not move exactly the requested amount, so the
   * token is not safe for the vault's exact-amount accounting (for example
   * a fee-on-transfer token). The whole operation is rolled back.
   */
  216 : { message: "UnexpectedTransferAmount" },
  /**
   * A transfer destination is the zero/unset address: the all-zero contract
   * or account strkey. Sending funds there would burn them (#236).
   *
   * Every entry point that takes an `Address` and returns a `Result`
   * refuses the zero addresses with this (#442), except
   * `set_token_allowed`, which keeps its `InvalidAddress`.
   */
  217 : { message: "ZeroAddress" },
  /**
   * The reserve would take the subscriber's total reserve above the cap the
   * vault was deployed with (#348). A minimum free balance therefore stays
   * withdrawable no matter how many mandates the subscriber reserves for.
   */
  218 : { message: "ReserveCapExceeded" },
  /**
   * `__constructor` was given a reserve cap above 10,000 basis points
   * (100% of the balance), which is not a meaningful cap (#348).
   */
  219 : { message: "InvalidReserveCap" },
  /**
   * `accept_admin` was called with no pending admin handover, or after the
   * proposal was already accepted (#238).
   */
  220 : { message: "PendingAdminNotFound" },
  /**
   * The address accepting the admin role is not the one the current admin
   * proposed in `propose_admin` (#238).
   */
  221 : { message: "NotPendingAdmin" },
  /**
   * A configured address is the contract itself or otherwise invalid for
   * this role (#282).
   */
  222 : { message: "InvalidAddress" },
  /**
   * `balances` was given more than 20 tokens in a single call (#38).
   */
  223 : { message: "TooManyTokens" },
  /**
   * A bulk reserve update contains no entries.
   */
  224 : { message: "EmptyReserveBatch" },
  /**
   * A bulk reserve update exceeds `MAX_RESERVE_UPDATES`.
   */
  225 : { message: "ReserveBatchTooLarge" },
  /**
   * A bulk reserve update contains the same mandate more than once.
   */
  226 : { message: "DuplicateReserve" },
  /**
   * A `withdraw` or `withdraw_to` would leave the subscriber's balance for
   * the token below the admin-configured minimum (#432). `withdraw_all`,
   * the deliberate full exit, is not subject to the minimum.
   */
  227 : { message: "BelowMinBalance" },
  /**
   * `deposit_for` was called by an account that is not the subscriber's
   * designated operator (#431).
   */
  228 : { message: "NotOperator" },
  /**
   * The `admin` passed to an admin entry point is not the configured
   * admin (#432).
   */
  229 : { message: "NotAdmin" },
  /**
   * `remove_withdrawal_cosigner` was called for a subscriber who has no
   * co-signer (#433).
   */
  230 : { message: "CosignerNotSet" },
  /**
   * `__constructor` was given a cooldown above `MAX_COOLDOWN_LEDGERS`
   * (#430).
   */
  231 : { message: "InvalidCooldown" },
  /**
   * A cross-vault transfer was attempted between vaults that do not share
   * the same admin/owner (#485).
   */
  232 : { message: "VaultOwnerMismatch" },
  /**
   * The source vault of a `credit_from_vault` call is not registered as a
   * trusted peer vault by the destination vault's admin (#485).
   */
  233 : { message: "VaultNotTrusted" },
  /**
   * `set_snapshot_interval` was given an interval above
   * `MAX_SNAPSHOT_INTERVAL_LEDGERS` (#481).
   */
  234 : { message: "InvalidSnapshotInterval" },
  /**
   * A debit was attempted while the vault is in emergency pause (#204).
   * Withdrawals stay allowed while paused.
   */
  235 : { message: "Paused" },
  /**
   * `pause` was called while the vault is already paused (#204).
   */
  236 : { message: "AlreadyPaused" },
  /**
   * `unpause` was called while the vault is not paused (#204).
   */
  237 : { message: "NotPaused" },
  /**
   * `__constructor` was given a social-recovery configuration that cannot
   * hold: a threshold of 0 or above the number of recovery addresses, a
   * zero delay, a duplicate address, or a threshold or delay set while no
   * recovery addresses were given (#506).
   */
  238 : { message: "InvalidRecoveryConfig" },
  /**
   * A recovery entry point was called on a vault deployed without any
   * recovery addresses, which disables the feature entirely (#506).
   */
  239 : { message: "RecoveryNotConfigured" },
  /**
   * A signer offered to `initiate_recovery` is not one of the addresses
   * configured at deployment (#506).
   */
  240 : { message: "NotRecoveryAddress" },
  /**
   * `initiate_recovery` was given fewer signers than the configured
   * M-of-N threshold (#506).
   */
  241 : { message: "InsufficientRecoverySignatures" },
  /**
   * The same recovery address appears more than once in one
   * `initiate_recovery` call, which would let N-1 keys meet an N
   * threshold (#506).
   */
  242 : { message: "DuplicateRecoverySigner" },
  /**
   * `complete_recovery` or `cancel_recovery` was called with no recovery
   * pending (#506).
   */
  243 : { message: "NoPendingRecovery" },
  /**
   * `complete_recovery` was called before the configured delay elapsed,
   * the window in which the current owner may still cancel (#506).
   */
  244 : { message: "RecoveryDelayNotElapsed" },
  /**
   * `set_subscription` was called after the subscription contract was
   * already configured. The pointer is fixed once set so the admin cannot
   * redirect debits to another contract (#212).
   */
  245 : { message: "SubscriptionAlreadySet" },
  /**
   * `sweep_dust` was called while the subscriber's unreserved balance
   * for the token is above the threshold they called dust (#206). The
   * sweep refuses rather than taking a meaningful balance, so a caller
   * sweeping leftovers cannot accidentally exit a funded vault.
   */
  246 : { message: "BalanceAboveDustThreshold" }
}

/**
 * A subscriber's optional ceiling on total debits per fixed time window,
 * across all of their mandates for one token. Set by the subscriber
 * themselves; it can only ever make charges fail, never move funds.
 */
export interface SpendLimit {
  /**
   * Maximum total debit within one window, in the token's smallest unit.
   * No limit is stored (and the getter reports 0) when this is 0.
   */
  amount: bigint;
  /**
   * Window length in seconds. Meaningful only when `amount > 0`.
   */
  window_secs: bigint;
}

/**
 * One mandate's requested reserve in a bulk reserve update.
 */
export interface ReserveUpdate {
  /**
   * New reserved amount; zero releases the reserve.
   */
  amount: bigint;
  /**
   * Mandate whose reserve is being replaced.
   */
  mandate_id: bigint;
}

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
 * Optional social-recovery configuration fixed when the vault is deployed
 * (#506). `threshold` of the `addresses` must authorize a recovery, and the
 * recovery takes effect only after `delay_secs` seconds.
 */
export interface RecoveryConfig {
  /**
   * Addresses allowed to sign a recovery request.
   */
  addresses: Array<string>;
  /**
   * Seconds between initiating a recovery and being able to complete it.
   */
  delay_secs: bigint;
  /**
   * Number of distinct recovery addresses (M) needed to start a recovery.
   */
  threshold: number;
}

/**
 * One recorded balance for a (user, token) pair (#481): the spendable
 * balance right after the write that took the snapshot, and the ledger
 * sequence at which it was taken. Snapshots are an audit trail, not
 * accounting: nothing in the vault reads them back to move funds.
 */
export interface BalanceSnapshot {
  /**
   * Spendable balance after the write that took the snapshot.
   */
  balance: bigint;
  /**
   * Ledger sequence at which the snapshot was taken.
   */
  ledger: number;
}

/**
 * A recovery request that has collected its M-of-N signatures and is waiting
 * for its time delay to elapse (#506).
 */
export interface PendingRecovery {
  /**
   * Unix timestamp in seconds after which the recovery may complete.
   */
  execute_after: bigint;
  /**
   * Address that becomes the vault owner when the recovery completes.
   */
  new_owner: string;
}

/**
 * A subscriber's split of their vault balance into committed and free parts.
 *
 * `committed` is the total reserved for active mandates — the sum of every
 * per-mandate reserve for `(user, token)`. A mandate that was cancelled and
 * had its reserve released with `set_reserve(..., 0)` contributes `0`, so it
 * is excluded here. `free` is the part left to withdraw, computed with
 * saturating subtraction so it can never underflow even if `committed` ever
 * exceeds `balance` (defensive; `set_reserve` keeps `reserved_total <=
 * balance`).
 */
export interface CommittedVsFreeBalance {
  /**
   * Balance locked for active mandates: `reserved_total(user, token)`.
   */
  committed: bigint;
  /**
   * Freely withdrawable balance: `balance.saturating_sub(committed)`.
   */
  free: bigint;
}

/**
 * Emitted when the subscription contract debits a subscriber to pay a merchant.
 */
export interface DebitEvent {
  name: "Debit";
  data: {
    /**
     * Account debited.
     */
    user: string;
    /**
     * Token contract address of the debited asset.
     */
    token: string;
    /**
     * Recipient address receiving the tokens.
     */
    to: string;
    /**
     * Amount transferred to the recipient.
     */
    amount?: bigint;
    /**
     * Remaining spendable balance of the subscriber for this token.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber funds their vault balance.
 */
export interface DepositEvent {
  name: "Deposit";
  data: {
    /**
     * Account that deposited the funds.
     */
    user: string;
    /**
     * Token contract address of the deposited asset.
     */
    token: string;
    /**
     * Amount of tokens deposited.
     */
    amount?: bigint;
    /**
     * Updated spendable balance of the subscriber for this token.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber pulls funds back out.
 */
export interface WithdrawEvent {
  name: "Withdraw";
  data: {
    /**
     * Account that withdrew the funds.
     */
    user: string;
    /**
     * Token contract address of the withdrawn asset.
     */
    token: string;
    /**
     * Amount of tokens withdrawn.
     */
    amount?: bigint;
    /**
     * Remaining spendable balance of the subscriber for this token.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted alongside `Withdraw` when a subscriber sweeps a sub-threshold
 * leftover balance back to themselves with `sweep_dust` (#206). The
 * `Withdraw` carries the movement for balance indexers; this records the
 * threshold the caller accepted as dust.
 */
export interface DustSweptEvent {
  name: "DustSwept";
  data: {
    /**
     * Account that swept the dust.
     */
    user: string;
    /**
     * Token contract address of the swept asset.
     */
    token: string;
    /**
     * Amount of tokens swept: the whole unreserved balance.
     */
    amount?: bigint;
    /**
     * Threshold the caller passed; `amount` never exceeds it.
     */
    threshold?: bigint;
    /**
     * Remaining balance of the subscriber for this token: whatever stays
     * reserved for mandates.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted after a charge that leaves a subscriber's balance below the
 * threshold they set (#472), so a keeper or frontend can prompt a deposit.
 *
 * Emitted once per charge, after its `Debit` events, and again on every later
 * charge that still leaves the balance below the threshold. Withdrawals never
 * emit it.
 *
 * Carries only the deficit, to leave room for a full `charge_batch` under the
 * network's per-transaction event limit. The balance is in the `Debit` just
 * before it, and the threshold is that balance plus `deficit`.
 */
export interface LowBalanceEvent {
  name: "LowBalance";
  data: {
    /**
     * Subscriber whose balance is low.
     */
    user: string;
    /**
     * Token the balance is held in.
     */
    token: string;
    /**
     * Deposit needed to reach the threshold again: `threshold - balance`.
     */
    deficit?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber sets, changes or releases the reserve earmarked
 * for one mandate (#295). `amount` is the mandate's new reserve (0 means
 * released) and `reserved_total` the subscriber's total reserve for the
 * token afterwards, so an indexer can track both without a contract read.
 *
 * A debit that draws a reserve down does not emit this event; its `Debit`
 * already reports the movement, and `reserved` returns the remainder.
 */
export interface ReserveSetEvent {
  name: "ReserveSet";
  data: {
    /**
     * Subscriber whose balance is earmarked.
     */
    user: string;
    /**
     * Token the reserve is denominated in.
     */
    token: string;
    /**
     * Mandate the reserve is earmarked for.
     */
    mandate_id: bigint;
    /**
     * New reserve for this mandate. 0 means the reserve was released.
     */
    amount?: bigint;
    /**
     * Total reserved by `user` in `token` across all mandates afterwards.
     */
    reserved_total?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber pulls funds out to a destination other than
 * themselves. The subscriber authorizes the call; the destination does not
 * need to.
 */
export interface WithdrawToEvent {
  name: "WithdrawTo";
  data: {
    /**
     * Account whose balance was debited.
     */
    user: string;
    /**
     * Account that received the tokens.
     */
    to: string;
    /**
     * Token contract address of the withdrawn asset.
     */
    token: string;
    /**
     * Amount of tokens withdrawn.
     */
    amount?: bigint;
    /**
     * Remaining spendable balance of the subscriber for this token.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber designates, replaces or removes the operator
 * allowed to `deposit_for` them (#431).
 */
export interface OperatorSetEvent {
  name: "OperatorSet";
  data: {
    /**
     * Subscriber whose operator changed.
     */
    subscriber: string;
    /**
     * New operator, or `None` when the subscriber removed it.
     */
    operator?: string | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin activates the emergency pause (#204). While paused,
 * debits are blocked but subscriber withdrawals stay allowed.
 */
export interface PausedEventEvent {
  name: "PausedEvent";
  data: {
    /**
     * Admin that activated the pause.
     */
    admin: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin sets the per-token deposit cap of a subscriber.
 */
export interface DepositCapSetEvent {
  name: "DepositCapSet";
  data: {
    /**
     * Account whose deposit cap was updated.
     */
    user: string;
    /**
     * Token contract address subject to the cap.
     */
    token: string;
    /**
     * The new cap. Zero means unlimited.
     */
    cap?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin changes the minimum balance a `withdraw` or
 * `withdraw_to` must leave behind (#432).
 */
export interface MinBalanceSetEvent {
  name: "MinBalanceSet";
  data: {
    /**
     * Admin that changed the setting.
     */
    admin: string;
    /**
     * New minimum, in the token's smallest unit. 0 disables it.
     */
    min?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin deactivates the emergency pause (#204), re-enabling
 * debits.
 */
export interface UnpausedEventEvent {
  name: "UnpausedEvent";
  data: {
    /**
     * Admin that deactivated the pause.
     */
    admin: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when an owner moves funds between two vault contracts that share
 * the same admin/owner (#485). The move is one atomic operation authorized
 * once by `user`.
 */
export interface VaultTransferEvent {
  name: "VaultTransfer";
  data: {
    /**
     * Owner whose balance moved; also the account that authorized the call.
     */
    user: string;
    /**
     * Token contract address of the transferred asset.
     */
    token: string;
    /**
     * Vault contract the funds came from.
     */
    from_vault: string;
    /**
     * Vault contract that received and credited the funds.
     */
    to_vault: string;
    /**
     * Amount of tokens moved.
     */
    amount?: bigint;
    /**
     * Remaining balance of `user` in the source vault.
     */
    from_balance?: bigint;
    /**
     * Updated balance of `user` in the destination vault.
     */
    to_balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin replaces this contract's wasm. Persistent state is
 * untouched by an upgrade; the new code reads the keys the old code wrote.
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
 * Emitted when a subscriber's designated operator (for example a custody
 * wallet) deposits into the subscriber's vault balance on their behalf
 * (#431). `operator` is the account whose tokens moved and whose
 * authorization was required; `subscriber` owns the credited balance.
 */
export interface DelegatedDepositEvent {
  name: "DelegatedDeposit";
  data: {
    /**
     * Designated operator that paid for the deposit.
     */
    operator: string;
    /**
     * Subscriber whose balance was credited.
     */
    subscriber: string;
    /**
     * Token contract address of the deposited asset.
     */
    token: string;
    /**
     * Amount of tokens deposited.
     */
    amount?: bigint;
    /**
     * Updated balance of the subscriber for this token.
     */
    balance?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the vault admin releases all per-mandate reserves for a
 * subscriber via `emergency_withdraw` (#341).
 */
export interface EmergencyWithdrawEvent {
  name: "EmergencyWithdraw";
  data: {
    /**
     * Subscriber whose per-mandate reserves were released.
     */
    subscriber: string;
    /**
     * Sum of released reserves across all mandates for the token.
     */
    amount?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the current vault owner cancels a pending recovery during its
 * delay (#506).
 */
export interface RecoveryCancelledEvent {
  name: "RecoveryCancelled";
  data: {
    /**
     * Owner that cancelled the pending recovery.
     */
    owner: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a pending recovery completes its delay and moves vault
 * ownership to the recovered address (#506).
 */
export interface RecoveryCompletedEvent {
  name: "RecoveryCompleted";
  data: {
    /**
     * Vault owner before the recovery completed.
     */
    old_owner: string;
    /**
     * New vault owner after the recovery completed.
     */
    new_owner: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the configured recovery addresses start transferring vault
 * ownership (#506). The change does not happen yet: `execute_after` is the
 * Unix timestamp after which `complete_recovery` may apply it, and the
 * current owner may cancel in the meantime.
 */
export interface RecoveryInitiatedEvent {
  name: "RecoveryInitiated";
  data: {
    /**
     * Current vault owner at the time the recovery started.
     */
    owner: string;
    /**
     * Address that will become the vault owner when the recovery completes.
     */
    new_owner: string;
    /**
     * Unix timestamp in seconds after which the recovery can complete.
     */
    execute_after?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted alongside `Withdraw` when a subscriber takes their full balance
 * back within the cooldown that follows a deposit (#430).
 */
export interface CooldownWithdrawalEvent {
  name: "CooldownWithdrawal";
  data: {
    /**
     * Account that withdrew the funds.
     */
    user: string;
    /**
     * Token contract address of the withdrawn asset.
     */
    token: string;
    /**
     * Amount returned: the full balance, with no fee taken.
     */
    amount?: bigint;
    /**
     * Part of `amount` that was reserved for mandates and got released.
     */
    released_reserves?: bigint;
    /**
     * Ledger sequence at which the cooldown would have ended.
     */
    cooldown_ends_at?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin changes how often balance snapshots are taken
 * (#481). 0 disables snapshots; snapshots already taken stay readable
 * until they expire.
 */
export interface SnapshotIntervalSetEvent {
  name: "SnapshotIntervalSet";
  data: {
    /**
     * Admin that changed the setting.
     */
    admin: string;
    /**
     * New minimum ledgers between snapshots of one (user, token) balance.
     */
    interval_ledgers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin replaces the vault's token allowlist (#421). An
 * empty `tokens` list means every token is allowed.
 */
export interface TokenAllowlistUpdatedEvent {
  name: "TokenAllowlistUpdated";
  data: {
    /**
     * Admin that updated the allowlist.
     */
    admin: string;
    /**
     * Complete list of approved token addresses. Empty allows every token.
     */
    tokens?: Array<string>;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber designates, replaces or removes the co-signer
 * whose signature their large withdrawals need (#433).
 */
export interface WithdrawalCosignerSetEvent {
  name: "WithdrawalCosignerSet";
  data: {
    /**
     * Subscriber whose withdrawals the co-signer guards.
     */
    subscriber: string;
    /**
     * The new co-signer; `None` means the co-signer was removed.
     */
    cosigner?: string | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a subscriber sets, changes or removes the balance below which
 * their charges raise a [`LowBalance`] alert (#472).
 */
export interface LowBalanceThresholdSetEvent {
  name: "LowBalanceThresholdSet";
  data: {
    /**
     * Subscriber whose threshold changed.
     */
    user: string;
    /**
     * Token the threshold applies to.
     */
    token: string;
    /**
     * New threshold, in the token's smallest unit. 0 disables the alert.
     */
    threshold?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin changes the amount above which a withdrawal needs
 * the subscriber's co-signer (#433).
 */
export interface LargeWithdrawalThresholdSetEvent {
  name: "LargeWithdrawalThresholdSet";
  data: {
    /**
     * Admin that changed the threshold.
     */
    admin: string;
    /**
     * The new threshold in each token's smallest unit; 0 disables it.
     */
    threshold?: bigint;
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
    export type ContractEvent = DebitEvent | DepositEvent | WithdrawEvent | DustSweptEvent | LowBalanceEvent | ReserveSetEvent | WithdrawToEvent | OperatorSetEvent | PausedEventEvent | DepositCapSetEvent | MinBalanceSetEvent | UnpausedEventEvent | VaultTransferEvent | ContractUpgradedEvent | DelegatedDepositEvent | EmergencyWithdrawEvent | RecoveryCancelledEvent | RecoveryCompletedEvent | RecoveryInitiatedEvent | CooldownWithdrawalEvent | SnapshotIntervalSetEvent | TokenAllowlistUpdatedEvent | WithdrawalCosignerSetEvent | LowBalanceThresholdSetEvent | LargeWithdrawalThresholdSetEvent;
    