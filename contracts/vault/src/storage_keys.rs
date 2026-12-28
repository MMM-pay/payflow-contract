//! Canonical typed storage key namespace for the vault contract.
//!
//! The variant order and payload types are intentionally unchanged: Soroban
//! serializes these keys into ledger storage, so reordering or renaming them
//! would make existing entries inaccessible after a contract upgrade.

use soroban_sdk::{contracttype, Address};

/// Keys used to partition the vault's instance and persistent storage.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// The admin address authorized to update configuration.
    Admin,
    /// The single subscription contract permitted to call `debit`.
    Subscription,
    /// Spendable balance held for (user, token).
    Balance(Address, Address),
    /// Whether the token allowlist is enforced at all. Off by default.
    AllowlistEnabled,
    /// Whether one token may be deposited. Only read while the allowlist is
    /// enabled; absent means not allowed.
    TokenAllowed(Address),
    /// Maximum balance a subscriber may hold for (user, token). Absent or
    /// zero means unlimited.
    DepositCap(Address, Address),
    /// The (user, token)-scoped spending limit, when one has been set.
    SpendLimit(Address, Address),
    /// Fixed-window spend tracker for (user, token): where the current window
    /// starts and how much has been debited inside it.
    SpendWindow(Address, Address),
    /// Amount of (user, token) the subscriber earmarked for one mandate
    /// (#295). Only that mandate's debits may draw it down. Absent means 0.
    Reserved(Address, Address, u64),
    /// Sum of every `Reserved` entry for (user, token). Always at most the
    /// (user, token) balance, so the unreserved part never goes negative.
    ReservedTotal(Address, Address),
    /// Largest share of a subscriber's balance that may be reserved, in basis
    /// points; fixed when the contract is deployed (#348).
    ReserveCapBps,
    /// Fixed-window counter for deposit/withdraw operations (#314): where the
    /// current window starts and how many operations it already contains.
    OperationWindow(Address, Address),
    /// Ordered list of contract upgrades: (version, ledger, `wasm_hash`).
    /// Append-only; the initial deployment is not recorded.
    UpgradeHistory,
    /// Proposed successor admin awaiting their acceptance (#238). Missing
    /// means no handover is pending.
    PendingAdmin,
    /// List of mandate IDs with non-zero reserves for (user, token), used by
    /// `emergency_withdraw` (#341) to release every reserve in one call.
    ReservedMandates(Address, Address),
    /// Minimum balance a subscriber must keep per token after a `withdraw` or
    /// `withdraw_to` (#432). Instance storage; absent means 0 (no minimum).
    MinBalance,
    /// The operator a subscriber designated to `deposit_for` them (#431).
    /// Absent means the subscriber has no operator.
    Operator(Address),
    /// The co-signer a subscriber's large withdrawals need (#433). Absent
    /// means no co-signer.
    WithdrawalCosigner(Address),
    /// Amount above which a withdrawal needs the co-signer (#433). Instance
    /// storage; absent means 0 (off).
    LargeWithdrawalThreshold,
    /// Length of the fee-free exit window after a deposit, in ledgers; fixed
    /// when the contract is deployed (#430).
    CooldownLedgers,
    /// Ledger sequence at which the (user, token) exit window closes (#430).
    /// Temporary storage: it expires with the window it describes.
    CooldownEndsAt(Address, Address),
    /// Optional social-recovery configuration fixed at deployment: recovery
    /// addresses, M-of-N threshold and recovery delay. Absent means recovery
    /// is disabled (#506).
    RecoveryConfig,
    /// Pending recovery request awaiting its time delay (#506). Absent means
    /// no recovery is in progress.
    PendingRecovery,
    /// Complete list of tokens approved for deposit (#421). Absent or empty
    /// means every token is allowed.
    AllowedTokens,
    /// Whether another vault contract is trusted to credit balances in this
    /// vault through `credit_from_vault` (#485).
    TrustedVault(Address),
    /// Ledgers between balance snapshots (#481). Instance storage; absent
    /// means `DEFAULT_SNAPSHOT_INTERVAL_LEDGERS`, and a stored 0 disables
    /// snapshots.
    SnapshotIntervalLedgers,
    /// Recent balance snapshots for (user, token), oldest first (#481).
    /// Temporary storage: the whole list expires once no snapshot has been
    /// taken for the retention window.
    BalanceSnapshots(Address, Address),
    /// Whether the vault is in emergency pause (#204). While paused, debits
    /// are blocked but subscriber withdrawals stay allowed. Absent means
    /// false (not paused). Instance storage.
    Paused,
    /// (user, token) balance below which a charge emits `LowBalance` (#472).
    /// Absent means 0: no alert.
    LowBalanceThreshold(Address, Address),
    /// Spending delegate appointed by a vault owner (#476). Missing means the
    /// owner has no delegate.
    Delegate(Address),
    /// Configured admin multisig signers (#478). Missing means the admin is
    /// still a single signer and critical operations run directly.
    AdminSigners,
    /// Number of distinct signer approvals required by the admin multisig
    /// (#478). Missing while the multisig is not configured.
    AdminThreshold,
    /// Pending admin operation awaiting signer approvals (#478).
    PendingAdminOp(u64),
    /// Next sequential pending-admin-operation ID (#478).
    NextAdminOpId,
}
