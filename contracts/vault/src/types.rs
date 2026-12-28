//! Storage keys for the vault contract.

use soroban_sdk::{contracttype, Address, BytesN, String, Vec};

// Keep the historical types::DataKey path available to existing consumers.
pub use crate::storage_keys::DataKey;

/// Critical admin operation that can be proposed, approved and executed by the
/// admin multisig (#478).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AdminOperation {
    /// Point the vault at the subscription contract allowed to debit it.
    SetSubscription(Address),
    /// Turn the token allowlist on or off.
    SetAllowlistEnabled(bool),
    /// Add or remove one token from the allowlist.
    SetTokenAllowed(Address, bool),
    /// Cap how much a subscriber may hold for one token.
    SetDepositCap(Address, Address, i128),
    /// Release every per-mandate reserve held for a subscriber in a token.
    EmergencyWithdraw(Address, Address),
    /// Replace the contract's wasm with the given hash.
    UpgradeWasm(BytesN<32>),
    /// Replace the multisig signer set and threshold.
    SetAdminSigners(Vec<Address>, u32),
}

/// A pending admin operation with the signers that have approved it (#478).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingOperation {
    /// Unique operation identifier.
    pub id: u64,
    /// Signer that proposed the operation.
    pub proposer: Address,
    /// Operation to execute once the threshold is met.
    pub operation: AdminOperation,
    /// Distinct signers that have approved the operation so far.
    pub approvals: Vec<Address>,
}

/// A subscriber's optional ceiling on total debits per fixed time window,
/// across all of their mandates for one token. Set by the subscriber
/// themselves; it can only ever make charges fail, never move funds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendLimit {
    /// Maximum total debit within one window, in the token's smallest unit.
    /// No limit is stored (and the getter reports 0) when this is 0.
    pub amount: i128,
    /// Window length in seconds. Meaningful only when `amount > 0`.
    pub window_secs: u64,
}

/// How much of a `SpendLimit` has been used in the current window. Aligned to
/// the epoch (`start = now - now % window_secs`) so every window boundary is
/// deterministic and the reset does not depend on when the first debit
/// happened.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendWindow {
    pub start: u64,
    pub spent: i128,
}

/// How many deposit/withdraw operations (user, token) has performed in the
/// current fixed window (#314). The window resets at deterministic,
/// epoch-aligned boundaries so repeated cycling cannot keep a counter alive.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperationWindow {
    pub start: u64,
    pub operations: u32,
}

/// One mandate's requested reserve in a bulk reserve update.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveUpdate {
    /// Mandate whose reserve is being replaced.
    pub mandate_id: u64,
    /// New reserved amount; zero releases the reserve.
    pub amount: i128,
}

/// Optional social-recovery configuration fixed when the vault is deployed
/// (#506). `threshold` of the `addresses` must authorize a recovery, and the
/// recovery takes effect only after `delay_secs` seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryConfig {
    /// Addresses allowed to sign a recovery request.
    pub addresses: Vec<Address>,
    /// Number of distinct recovery addresses (M) needed to start a recovery.
    pub threshold: u32,
    /// Seconds between initiating a recovery and being able to complete it.
    pub delay_secs: u64,
}

/// A recovery request that has collected its M-of-N signatures and is waiting
/// for its time delay to elapse (#506).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRecovery {
    /// Address that becomes the vault owner when the recovery completes.
    pub new_owner: Address,
    /// Unix timestamp in seconds after which the recovery may complete.
    pub execute_after: u64,
}

/// A subscriber's split of their vault balance into committed and free parts.
///
/// `committed` is the total reserved for active mandates — the sum of every
/// per-mandate reserve for `(user, token)`. A mandate that was cancelled and
/// had its reserve released with `set_reserve(..., 0)` contributes `0`, so it
/// is excluded here. `free` is the part left to withdraw, computed with
/// saturating subtraction so it can never underflow even if `committed` ever
/// exceeds `balance` (defensive; `set_reserve` keeps `reserved_total <=
/// balance`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CommittedVsFreeBalance {
    /// Balance locked for active mandates: `reserved_total(user, token)`.
    pub committed: i128,
    /// Freely withdrawable balance: `balance.saturating_sub(committed)`.
    pub free: i128,
}

/// One recorded balance for a (user, token) pair (#481): the spendable
/// balance right after the write that took the snapshot, and the ledger
/// sequence at which it was taken. Snapshots are an audit trail, not
/// accounting: nothing in the vault reads them back to move funds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BalanceSnapshot {
    /// Ledger sequence at which the snapshot was taken.
    pub ledger: u32,
    /// Spendable balance after the write that took the snapshot.
    pub balance: i128,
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
