//! Events emitted by the vault contract.
//!
//! Every event carries `version`, the schema version described in
//! `docs/event-versioning.md` (#482).

use crate::types::AdminOperation;
use soroban_sdk::{contractevent, Address, BytesN, Vec};

/// Emitted when a subscriber funds their vault balance.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposit {
    /// Account that deposited the funds.
    #[topic]
    pub user: Address,
    /// Token contract address of the deposited asset.
    #[topic]
    pub token: Address,
    /// Amount of tokens deposited.
    pub amount: i128,
    /// Updated spendable balance of the subscriber for this token.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin replaces the vault's token allowlist (#421). An
/// empty `tokens` list means every token is allowed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenAllowlistUpdated {
    /// Admin that updated the allowlist.
    #[topic]
    pub admin: Address,
    /// Complete list of approved token addresses. Empty allows every token.
    pub tokens: Vec<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber's designated operator (for example a custody
/// wallet) deposits into the subscriber's vault balance on their behalf
/// (#431). `operator` is the account whose tokens moved and whose
/// authorization was required; `subscriber` owns the credited balance.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegatedDeposit {
    /// Designated operator that paid for the deposit.
    #[topic]
    pub operator: Address,
    /// Subscriber whose balance was credited.
    #[topic]
    pub subscriber: Address,
    /// Token contract address of the deposited asset.
    #[topic]
    pub token: Address,
    /// Amount of tokens deposited.
    pub amount: i128,
    /// Updated balance of the subscriber for this token.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber designates, replaces or removes the operator
/// allowed to `deposit_for` them (#431).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperatorSet {
    /// Subscriber whose operator changed.
    #[topic]
    pub subscriber: Address,
    /// New operator, or `None` when the subscriber removed it.
    pub operator: Option<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin changes the minimum balance a `withdraw` or
/// `withdraw_to` must leave behind (#432).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MinBalanceSet {
    /// Admin that changed the setting.
    #[topic]
    pub admin: Address,
    /// New minimum, in the token's smallest unit. 0 disables it.
    pub min: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber pulls funds back out.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdraw {
    /// Account that withdrew the funds.
    #[topic]
    pub user: Address,
    /// Token contract address of the withdrawn asset.
    #[topic]
    pub token: Address,
    /// Amount of tokens withdrawn.
    pub amount: i128,
    /// Remaining spendable balance of the subscriber for this token.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted alongside `Withdraw` when a subscriber sweeps a sub-threshold
/// leftover balance back to themselves with `sweep_dust` (#206). The
/// `Withdraw` carries the movement for balance indexers; this records the
/// threshold the caller accepted as dust.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DustSwept {
    /// Account that swept the dust.
    #[topic]
    pub user: Address,
    /// Token contract address of the swept asset.
    #[topic]
    pub token: Address,
    /// Amount of tokens swept: the whole unreserved balance.
    pub amount: i128,
    /// Threshold the caller passed; `amount` never exceeds it.
    pub threshold: i128,
    /// Remaining balance of the subscriber for this token: whatever stays
    /// reserved for mandates.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber pulls funds out to a destination other than
/// themselves. The subscriber authorizes the call; the destination does not
/// need to.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawTo {
    /// Account whose balance was debited.
    #[topic]
    pub user: Address,
    /// Account that received the tokens.
    #[topic]
    pub to: Address,
    /// Token contract address of the withdrawn asset.
    #[topic]
    pub token: Address,
    /// Amount of tokens withdrawn.
    pub amount: i128,
    /// Remaining spendable balance of the subscriber for this token.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin sets the per-token deposit cap of a subscriber.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositCapSet {
    /// Account whose deposit cap was updated.
    #[topic]
    pub user: Address,
    /// Token contract address subject to the cap.
    #[topic]
    pub token: Address,
    /// The new cap. Zero means unlimited.
    pub cap: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the subscription contract debits a subscriber to pay a merchant.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Debit {
    /// Account debited.
    #[topic]
    pub user: Address,
    /// Token contract address of the debited asset.
    #[topic]
    pub token: Address,
    /// Recipient address receiving the tokens.
    #[topic]
    pub to: Address,
    /// Amount transferred to the recipient.
    pub amount: i128,
    /// Remaining spendable balance of the subscriber for this token.
    pub balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber sets, changes or releases the reserve earmarked
/// for one mandate (#295). `amount` is the mandate's new reserve (0 means
/// released) and `reserved_total` the subscriber's total reserve for the
/// token afterwards, so an indexer can track both without a contract read.
///
/// A debit that draws a reserve down does not emit this event; its `Debit`
/// already reports the movement, and `reserved` returns the remainder.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveSet {
    /// Subscriber whose balance is earmarked.
    #[topic]
    pub user: Address,
    /// Token the reserve is denominated in.
    #[topic]
    pub token: Address,
    /// Mandate the reserve is earmarked for.
    #[topic]
    pub mandate_id: u64,
    /// New reserve for this mandate. 0 means the reserve was released.
    pub amount: i128,
    /// Total reserved by `user` in `token` across all mandates afterwards.
    pub reserved_total: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin replaces this contract's wasm. Persistent state is
/// untouched by an upgrade; the new code reads the keys the old code wrote.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractUpgraded {
    #[topic]
    pub admin: Address,
    pub new_wasm_hash: BytesN<32>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the vault admin releases all per-mandate reserves for a
/// subscriber via `emergency_withdraw` (#341).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EmergencyWithdraw {
    /// Subscriber whose per-mandate reserves were released.
    #[topic]
    pub subscriber: Address,
    /// Sum of released reserves across all mandates for the token.
    pub amount: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a vault owner appoints or replaces the spending delegate for
/// their balance (#476).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateSet {
    /// Vault owner that granted the delegation.
    #[topic]
    pub owner: Address,
    /// Address authorized to spend the owner's vault balance as a delegate.
    #[topic]
    pub delegate: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a vault owner revokes the spending delegate for their balance
/// (#476).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateRevoked {
    /// Vault owner that revoked the delegation.
    #[topic]
    pub owner: Address,
    /// The delegate that was removed.
    #[topic]
    pub delegate: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin configures the admin multisig signer set and
/// threshold (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminSignersSet {
    /// Admin that configured the signer set.
    #[topic]
    pub admin: Address,
    /// Signer addresses that may propose and approve operations.
    pub signers: soroban_sdk::Vec<Address>,
    /// Number of distinct approvals required to execute an operation.
    pub threshold: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a signer proposes a critical admin operation (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationProposed {
    /// Signer that proposed the operation.
    #[topic]
    pub proposer: Address,
    /// Pending operation identifier.
    #[topic]
    pub op_id: u64,
    /// Operation awaiting approvals.
    pub operation: AdminOperation,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when another signer approves a pending admin operation, before the
/// threshold is met (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationApproved {
    /// Signer that approved the operation.
    #[topic]
    pub approver: Address,
    /// Pending operation identifier.
    #[topic]
    pub op_id: u64,
    /// Number of distinct approvals recorded so far.
    pub approvals: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a pending admin operation reaches the threshold and executes
/// (#478).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminOperationExecuted {
    /// Signer whose approval completed the threshold and executed it.
    #[topic]
    pub executor: Address,
    /// Executed operation identifier.
    #[topic]
    pub op_id: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber designates, replaces or removes the co-signer
/// whose signature their large withdrawals need (#433).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawalCosignerSet {
    /// Subscriber whose withdrawals the co-signer guards.
    #[topic]
    pub subscriber: Address,
    /// The new co-signer; `None` means the co-signer was removed.
    pub cosigner: Option<Address>,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin changes the amount above which a withdrawal needs
/// the subscriber's co-signer (#433).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LargeWithdrawalThresholdSet {
    /// Admin that changed the threshold.
    #[topic]
    pub admin: Address,
    /// The new threshold in each token's smallest unit; 0 disables it.
    pub threshold: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the configured recovery addresses start transferring vault
/// ownership (#506). The change does not happen yet: `execute_after` is the
/// Unix timestamp after which `complete_recovery` may apply it, and the
/// current owner may cancel in the meantime.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryInitiated {
    /// Current vault owner at the time the recovery started.
    #[topic]
    pub owner: Address,
    /// Address that will become the vault owner when the recovery completes.
    #[topic]
    pub new_owner: Address,
    /// Unix timestamp in seconds after which the recovery can complete.
    pub execute_after: u64,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a pending recovery completes its delay and moves vault
/// ownership to the recovered address (#506).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryCompleted {
    /// Vault owner before the recovery completed.
    #[topic]
    pub old_owner: Address,
    /// New vault owner after the recovery completed.
    #[topic]
    pub new_owner: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the current vault owner cancels a pending recovery during its
/// delay (#506).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryCancelled {
    /// Owner that cancelled the pending recovery.
    #[topic]
    pub owner: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when an owner moves funds between two vault contracts that share
/// the same admin/owner (#485). The move is one atomic operation authorized
/// once by `user`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultTransfer {
    /// Owner whose balance moved; also the account that authorized the call.
    #[topic]
    pub user: Address,
    /// Token contract address of the transferred asset.
    #[topic]
    pub token: Address,
    /// Vault contract the funds came from.
    #[topic]
    pub from_vault: Address,
    /// Vault contract that received and credited the funds.
    #[topic]
    pub to_vault: Address,
    /// Amount of tokens moved.
    pub amount: i128,
    /// Remaining balance of `user` in the source vault.
    pub from_balance: i128,
    /// Updated balance of `user` in the destination vault.
    pub to_balance: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted alongside `Withdraw` when a subscriber takes their full balance
/// back within the cooldown that follows a deposit (#430).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CooldownWithdrawal {
    /// Account that withdrew the funds.
    #[topic]
    pub user: Address,
    /// Token contract address of the withdrawn asset.
    #[topic]
    pub token: Address,
    /// Amount returned: the full balance, with no fee taken.
    pub amount: i128,
    /// Part of `amount` that was reserved for mandates and got released.
    pub released_reserves: i128,
    /// Ledger sequence at which the cooldown would have ended.
    pub cooldown_ends_at: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin changes how often balance snapshots are taken
/// (#481). 0 disables snapshots; snapshots already taken stay readable
/// until they expire.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SnapshotIntervalSet {
    /// Admin that changed the setting.
    #[topic]
    pub admin: Address,
    /// New minimum ledgers between snapshots of one (user, token) balance.
    pub interval_ledgers: u32,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin activates the emergency pause (#204). While paused,
/// debits are blocked but subscriber withdrawals stay allowed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedEvent {
    /// Admin that activated the pause.
    #[topic]
    pub admin: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when the admin deactivates the emergency pause (#204), re-enabling
/// debits.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnpausedEvent {
    /// Admin that deactivated the pause.
    #[topic]
    pub admin: Address,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted when a subscriber sets, changes or removes the balance below which
/// their charges raise a [`LowBalance`] alert (#472).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LowBalanceThresholdSet {
    /// Subscriber whose threshold changed.
    #[topic]
    pub user: Address,
    /// Token the threshold applies to.
    #[topic]
    pub token: Address,
    /// New threshold, in the token's smallest unit. 0 disables the alert.
    pub threshold: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}

/// Emitted after a charge that leaves a subscriber's balance below the
/// threshold they set (#472), so a keeper or frontend can prompt a deposit.
///
/// Emitted once per charge, after its `Debit` events, and again on every later
/// charge that still leaves the balance below the threshold. Withdrawals never
/// emit it.
///
/// Carries only the deficit, to leave room for a full `charge_batch` under the
/// network's per-transaction event limit. The balance is in the `Debit` just
/// before it, and the threshold is that balance plus `deficit`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LowBalance {
    /// Subscriber whose balance is low.
    #[topic]
    pub user: Address,
    /// Token the balance is held in.
    #[topic]
    pub token: Address,
    /// Deposit needed to reach the threshold again: `threshold - balance`.
    pub deficit: i128,
    /// Schema version of this event, currently `1` (#482).
    pub version: u32,
}
