//! Storage keys for the vault contract.

use soroban_sdk::{contracttype, Address, String, Vec};

// Keep the historical types::DataKey path available to existing consumers.
pub use crate::storage_keys::DataKey;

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
