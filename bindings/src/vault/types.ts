import {Address} from '@stellar/stellar-sdk';

    /**
 * Errors returned by the vault contract.
 */
export const Error = {
  /**
   * The contract has already been initialized.
   */
  3001 : { message: "AlreadyInitialized" },
  /**
   * The contract has not been initialized with an admin.
   */
  3002 : { message: "NotInitialized" },
  /**
   * An amount was zero or negative, or an invalid parameter was given.
   */
  3003 : { message: "InvalidAmount" },
  /**
   * The user's spendable vault balance is insufficient for the requested amount.
   */
  3004 : { message: "InsufficientBalance" },
  /**
   * No subscription contract address has been configured.
   */
  3005 : { message: "SubscriptionNotSet" },
  /**
   * The allowlist is enabled and this token is not on it. Deposits of
   * unlisted tokens are rejected; withdrawals never are.
   */
  3006 : { message: "TokenNotAllowed" },
  /**
   * The deposit would take the subscriber's balance for this token above
   * the cap the admin set. A cap of 0 means unlimited, so this error only
   * fires while a cap is in force. Withdrawals are never blocked.
   */
  3007 : { message: "DepositCapExceeded" },
  /**
   * The subscriber has not opted in to allowance top-up for this mandate.
   * Allowance fallback is disabled by default and must be enabled per subscriber.
   */
  3008 : { message: "AllowanceNotEnabled" },
  /**
   * The shortfall could not be covered by the SEP-41 allowance granted to the vault,
   * either because the allowance is too small or the subscriber never granted one.
   */
  3009 : { message: "AllowanceInsufficient" },
  /**
   * The SEP-41 allowance granted to the vault has expired (its expiration ledger has passed).
   */
  3010 : { message: "AllowanceExpired" },
  /**
   * An amount calculation would overflow `i128`. `debit_split` rejects a
   * wrapped total rather than under-charging; `top_up_target` rejects a
   * wrapped funding target rather than reporting an incorrect shortfall.
   */
  3011 : { message: "AmountOverflow" },
  /**
   * The debit would take the user over their per-window spend limit.
   * New variants go at the end so existing codes keep their numbers.
   */
  3012 : { message: "SpendLimitExceeded" },
  /**
   * `set_spend_limit` was given a positive amount with a zero window.
   */
  3013 : { message: "InvalidWindow" },
  /**
   * `set_reserve` would earmark more than the subscriber's balance for
   * this token across all of their mandates (#295).
   */
  3014 : { message: "ReserveExceedsBalance" },
  /**
   * The (user, token) pair has reached the per-window limit on
   * deposit/withdraw operations (#314). The limit bounds rapid cycling that
   * repeatedly rewrites balances and emits events; it resets when the
   * window rolls over.
   */
  3015 : { message: "RateLimitExceeded" },
  /**
   * A token transfer did not move exactly the requested amount, so the
   * token is not safe for the vault's exact-amount accounting (for example
   * a fee-on-transfer token). The whole operation is rolled back.
   */
  3016 : { message: "UnexpectedTransferAmount" },
  /**
   * A transfer destination is the zero/unset address: the all-zero contract
   * or account strkey. Sending funds there would burn them (#236).
   */
  3017 : { message: "ZeroAddress" },
  /**
   * The reserve would take the subscriber's total reserve above the cap the
   * vault was deployed with (#348). A minimum free balance therefore stays
   * withdrawable no matter how many mandates the subscriber reserves for.
   */
  3018 : { message: "ReserveCapExceeded" },
  /**
   * `__constructor` was given a reserve cap above 10,000 basis points
   * (100% of the balance), which is not a meaningful cap (#348).
   */
  3019 : { message: "InvalidReserveCap" },
  /**
   * `accept_admin` was called with no pending admin handover, or after the
   * proposal was already accepted (#238).
   */
  3020 : { message: "PendingAdminNotFound" },
  /**
   * The address accepting the admin role is not the one the current admin
   * proposed in `propose_admin` (#238).
   */
  3021 : { message: "NotPendingAdmin" },
  /**
   * A configured address is the contract itself or otherwise invalid for
   * this role (#282).
   */
  3022 : { message: "InvalidAddress" },
  /**
   * `balances` was given more than 20 tokens in a single call (#38).
   */
  3023 : { message: "TooManyTokens" },
  /**
   * A bulk reserve update contains no entries.
   */
  3024 : { message: "EmptyReserveBatch" },
  /**
   * A bulk reserve update exceeds `MAX_RESERVE_UPDATES`.
   */
  3025 : { message: "ReserveBatchTooLarge" },
  /**
   * A bulk reserve update contains the same mandate more than once.
   */
  3026 : { message: "DuplicateReserve" },
  /**
   * A `withdraw` or `withdraw_to` would leave the subscriber's balance for
   * the token below the admin-configured minimum (#432). `withdraw_all`,
   * the deliberate full exit, is not subject to the minimum.
   */
  3027 : { message: "BelowMinBalance" },
  /**
   * `deposit_for` was called by an account that is not the subscriber's
   * designated operator (#431).
   */
  3028 : { message: "NotOperator" },
  /**
   * The `admin` passed to an admin entry point is not the configured
   * admin (#432).
   */
  3029 : { message: "NotAdmin" },
  /**
   * `remove_withdrawal_cosigner` was called for a subscriber who has no
   * co-signer (#433).
   */
  3030 : { message: "CosignerNotSet" },
  /**
   * `__constructor` was given a cooldown above `MAX_COOLDOWN_LEDGERS`
   * (#430).
   */
  3031 : { message: "InvalidCooldown" },
  /**
   * `__constructor` was given an inconsistent recovery configuration: no
   * addresses with a non-zero threshold or delay, a threshold outside
   * `1..=addresses.len()`, a zero delay, or duplicate addresses (#506).
   */
  3032 : { message: "InvalidRecoveryConfig" },
  /**
   * A recovery entry point was called on a vault deployed without recovery
   * addresses (#506).
   */
  3033 : { message: "RecoveryNotConfigured" },
  /**
   * A recovery signer is not one of the configured recovery addresses
   * (#506).
   */
  3034 : { message: "NotRecoveryAddress" },
  /**
   * Fewer than the configured threshold of recovery addresses signed the
   * recovery request (#506).
   */
  3035 : { message: "InsufficientRecoverySignatures" },
  /**
   * The same recovery address was supplied more than once to
   * `initiate_recovery` (#506).
   */
  3036 : { message: "DuplicateRecoverySigner" },
  /**
   * No recovery request is pending (#506).
   */
  3037 : { message: "NoPendingRecovery" },
  /**
   * `complete_recovery` was called before the configured delay elapsed
   * (#506).
   */
  3038 : { message: "RecoveryDelayNotElapsed" }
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
  };
}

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
    export type ContractEvent = DebitEvent | DepositEvent | WithdrawEvent | ReserveSetEvent | WithdrawToEvent | OperatorSetEvent | DepositCapSetEvent | MinBalanceSetEvent | ContractUpgradedEvent | DelegatedDepositEvent | EmergencyWithdrawEvent | RecoveryCancelledEvent | RecoveryCompletedEvent | RecoveryInitiatedEvent | CooldownWithdrawalEvent | WithdrawalCosignerSetEvent | LargeWithdrawalThresholdSetEvent;
    