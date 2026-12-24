//! Canonical typed storage key namespace for the vault contract.

use soroban_sdk::{contracttype, Address};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Subscription,
    Balance(Address, Address),
    AllowlistEnabled,
    TokenAllowed(Address),
    DepositCap(Address, Address),
    SpendLimit(Address, Address),
    SpendWindow(Address, Address),
    Reserved(Address, Address, u64),
    ReservedTotal(Address, Address),
    ReserveCapBps,
    OperationWindow(Address, Address),
    UpgradeHistory,
    PendingAdmin,
    ReservedMandates(Address, Address),
    MinBalance,
    Operator(Address),
    WithdrawalCosigner(Address),
    LargeWithdrawalThreshold,
    CooldownLedgers,
    CooldownEndsAt(Address, Address),
    AllowedTokens,
    TrustedVault(Address),
    SnapshotIntervalLedgers,
    BalanceSnapshots(Address, Address),
}
