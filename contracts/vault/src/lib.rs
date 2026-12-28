//! Custody for subscriber funds.
//!
//! A pull-payment scheme fails the moment a subscriber's wallet is empty at
//! charge time. The vault decouples funding from billing: subscribers top up
//! ahead of time, and the subscription contract debits from a balance that is
//! already committed. Custody is deliberately separated from billing logic so
//! the two can be audited independently.
//!
//! ## Resource costs
//!
//! All storage TTLs are expressed in ledgers (~5s each). Instance storage
//! (configuration) uses a 30-day bump with a 29-day threshold. Persistent
//! storage (balances, allowlist, caps, spend limits) uses a 90-day bump with
//! an 89-day threshold.
//!
//! | Entry point | Instance reads | Instance writes | Persistent reads | Persistent writes | Notes |
//! |---|---|---|---|---|---|
//! | `__constructor` | 0 | 3–4 (Admin, `ReserveCapBps`, `CooldownLedgers`, optional `RecoveryConfig`) | 0 | 0 | Extends instance TTL |
//! | `set_subscription` | 1 (Admin) | 1 (Subscription) | 0 | 0 | Admin only, one-time wiring (#212), extends instance TTL |
//! | `set_allowlist_enabled` | 1 (Admin) | 1 (`AllowlistEnabled`) | 0 | 0 | Admin only, extends instance TTL |
//! | `set_token_allowed` | 1 (Admin) | 0 | 0 | 1 (`TokenAllowed`) | Admin only, extends persistent TTL |
//! | `set_allowed_tokens` | 1 (Admin) | 0 | 0 | 1 (`AllowedTokens`) | Admin only (#421), extends persistent TTL |
//! | `allowed_tokens` | 0 | 0 | 1 (`AllowedTokens`) | 0 | |
//! | `set_trusted_vault` | 1 (Admin) | 0 | 0 | 1 (`TrustedVault`) | Admin only (#485), extends persistent TTL |
//! | `trusted_vault` | 0 | 0 | 1 (`TrustedVault`) | 0 | |
//! | `transfer_between_vaults` | 1 (Admin) | 0 | 2 (Balance, `PeerAdmin`) | 2 (Balance, `OperationWindow`) | Owner auth, single atomic cross-vault move (#485); pre-authorizes the destination's token pull (#212) |
//! | `credit_from_vault` | 1 (Admin) | 0 | 3 (`TrustedVault`, Balance, `DepositCap`) | 1 (Balance) | Peer vault only, same-owner check, pulls and verifies tokens (#485, #212) |
//! | `set_deposit_cap` | 1 (Admin) | 0 | 0 | 1 (`DepositCap`) | Admin only, extends persistent TTL |
//! | `deposit` | 0 | 0 | 2 (Balance, `DepositCap`) | 1 (Balance) | Extends persistent TTL; token transfer |
//! | `deposit_for` | 0 | 0 | 3 (Operator, Balance, `DepositCap`) | 1 (Balance) | Designated operator only (#431); extends persistent TTL; token transfer |
//! | `set_operator` | 0 | 0 | 0 | 1 (Operator) | Subscriber auth (#431) |
//! | `operator` | 0 | 0 | 1 (Operator) | 0 | |
//! | `withdraw` | 1 (`MinBalance`) | 0 | 1 (Balance) | 1 (Balance) | Extends persistent TTL; token transfer |
//! | `withdraw_to` | 1 (`MinBalance`) | 0 | 1 (Balance) | 1 (Balance) | Extends persistent TTL; token transfer |
//! | `set_min_balance` | 1 (Admin) | 1 (`MinBalance`) | 0 | 0 | Admin only (#432), extends instance TTL |
//! | `min_balance` | 1 (`MinBalance`) | 0 | 0 | 0 | |
//! | `set_snapshot_interval` | 1 (Admin) | 1 (`SnapshotIntervalLedgers`) | 0 | 0 | Admin only (#481), extends instance TTL |
//! | `snapshot_interval` | 1 (`SnapshotIntervalLedgers`) | 0 | 0 | 0 | |
//! | `get_balance_at` / `balance_snapshot_at` | 0 | 0 | 0 | 0 | One temporary read (`BalanceSnapshots`) (#481) |
//! | `withdraw_all` | 0 | 0 | 1 (Balance) | 1 (Balance) | Extends persistent TTL; token transfer |
//! | `sweep_dust` | 0 | 0 | 2 (Balance, `ReservedTotal`) | 2 (Balance, `OperationWindow`) | Owner auth, sub-threshold free balance only (#206); token transfer |
//! | `set_withdrawal_cosigner` | 0 | 0 | 1 (`WithdrawalCosigner`) | 1 (`WithdrawalCosigner`) | Subscriber auth, plus the current co-signer's when replacing one (#433) |
//! | `remove_withdrawal_cosigner` | 0 | 0 | 1 (`WithdrawalCosigner`) | 1 (removes `WithdrawalCosigner`) | Subscriber and co-signer auth (#433) |
//! | `withdrawal_cosigner` | 0 | 0 | 1 (`WithdrawalCosigner`) | 0 | |
//! | `set_large_withdrawal_threshold` | 1 (Admin) | 1 (`LargeWithdrawalThreshold`) | 0 | 0 | Admin only (#433) |
//! | `large_withdrawal_threshold` | 1 (`LargeWithdrawalThreshold`) | 0 | 0 | 0 | |
//! | `debit` | 1 (Subscription) | 0 | 2–4 (Balance, `ReservedTotal`, Reserved, SpendLimit/Window) | 1–4 (Balance, `SpendWindow`, Reserved, `ReservedTotal`) | Subscription only, one balance read-modify-write (#213); extends persistent TTLs |
//! | `debit_split` | 1 (Subscription) | 0 | 2–4 (Balance, `ReservedTotal`, Reserved, SpendLimit/Window) | 1–4 (Balance, `SpendWindow`, Reserved, `ReservedTotal`) | Subscription only, one balance read-modify-write (#213); extends persistent TTLs |
//! | `balance` | 0 | 0 | 1 (Balance) | 0 | |
//! | `balances` | 0 | 0 | 1–20 (Balance) | 0 | At most 20 tokens; fails with `TooManyTokens` over cap |
//! | `top_up_target` | 0 | 0 | 3 (Balance, `ReservedTotal`, Reserved) | 0 | |
//! | `committed_vs_free_balance` | 0 | 0 | 2 (Balance, `ReservedTotal`) | 0 | |
//! | `allowlist_enabled` | 1 (`AllowlistEnabled`) | 0 | 0 | 0 | |
//! | `token_allowed` | 0 | 0 | 1 (`TokenAllowed`) | 0 | |
//! | `can_deposit` | 1 (`AllowlistEnabled`) | 0 | 1 (`TokenAllowed`) | 0 | |
//! | `subscription` | 1 (Subscription) | 0 | 0 | 0 | |
//! | `deposit_cap` | 0 | 0 | 1 (`DepositCap`) | 0 | |
//! | `set_spend_limit` | 0 | 0 | 0 | 1–2 (`SpendLimit`, `SpendWindow`) | User auth, extends persistent TTL |
//! | `set_reserve` | 0 | 0 | 3 (Reserved, `ReservedTotal`, Balance) | 2 (Reserved, `ReservedTotal`) | Replaces one reserve |
//! | `set_reserves` | 0 | 0 | N+2 (Reserved, `ReservedTotal`, Balance) | N+1 (Reserved, `ReservedTotal`) | One aggregate total write and one event per mandate |
//! | `spend_limit` | 0 | 0 | 1 (`SpendLimit`) | 0 | |
//! | `emergency_withdraw` | 1 (Admin) | 0 | 1–2 (`ReservedTotal`, `ReservedMandates`) | 1+ (clears Reserved keys) | Admin only, releases all reserves |
//! | `pause` | 1 (Admin) | 1 (Paused) | 0 | 0 | Admin only (#204), extends instance TTL |
//! | `unpause` | 1 (Admin) | 1 (Paused) | 0 | 0 | Admin only (#204), extends instance TTL |
//! | `paused` | 0 | 0 | 1 (Paused) | 0 | |
//! | `propose_admin` | 1 (Admin) | 1 (`PendingAdmin`) | 0 | 0 | Extends instance TTL |
//! | `accept_admin` | 2 (Admin, `PendingAdmin`) | 1 (Admin) | 0 | 0 | Removes `PendingAdmin`; extends instance TTL |
//! | `admin` | 1 (Admin) | 0 | 0 | 0 | |
//! | `initiate_recovery` | 1 (Admin) | 1 (`PendingRecovery`) | 0 | 0 | M-of-N recovery signers authorize (#506), extends instance TTL |
//! | `complete_recovery` | 2 (Admin, `PendingRecovery`) | 1 (Admin, removes `PendingRecovery`/`PendingAdmin`) | 0 | 0 | Permissionless after delay (#506), extends instance TTL |
//! | `cancel_recovery` | 1 (Admin) | 0 (removes `PendingRecovery`) | 0 | 0 | Owner only (#506), extends instance TTL |
//! | `recovery_config` / `pending_recovery` | 1 | 0 | 0 | 0 | |
//! | `upgrade_wasm` | 1 (Admin) | 0 | 0 | 0 | Extends instance TTL |
//!
//! ### Debit storage reads (#213)
//!
//! `debit`, `debit_split` and the mandate debit paths settle through one
//! `spend`: it reads `Balance` once, `ReservedTotal` once and (when a mandate is
//! given) `Reserved` once, then reuses those values for the balance check, the
//! spend limit, the reserve draw-down and the final write. Before #213 the same
//! call read `Balance` twice and, for mandate debits, read `Reserved` and
//! `ReservedTotal` twice (once in `spendable`, once to draw the reserve down).
//! A mandate debit with a spend limit configured therefore falls from six
//! persistent reads of these keys (Balance ×2, Reserved ×2, `ReservedTotal` ×2)
//! to three (Balance, Reserved, `ReservedTotal` once each). Each removed read is
//! one persistent storage access saved from the Soroban operation budget.

#![no_std]
#![deny(missing_docs)]
// `deny`, not `forbid`: soroban-sdk's #[contractimpl] expansion carries its
// own #[allow(unsafe_code)], which `forbid` cannot be overridden by. `deny`
// still fails the build on any unsafe block written in this crate.
#![deny(unsafe_code)]

#[allow(missing_docs)]
mod error;
#[allow(missing_docs)]
mod events;
#[allow(missing_docs)]
mod storage_keys;
#[allow(missing_docs)]
mod types;

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_decimals;
#[cfg(test)]
mod test_errors;
#[cfg(test)]
mod test_events;
#[cfg(test)]
mod test_zero_address;

pub use error::Error;
pub use events::{
    AdminOperationApproved, AdminOperationExecuted, AdminOperationProposed, AdminSignersSet,
    ContractUpgraded, CooldownWithdrawal, Debit, DelegatedDeposit, DelegateRevoked, DelegateSet,
    Deposit, DepositCapSet, DustSwept, EmergencyWithdraw, LargeWithdrawalThresholdSet,
    LowBalance, LowBalanceThresholdSet, MinBalanceSet, OperatorSet, PausedEvent, RecoveryCancelled,
    RecoveryCompleted, RecoveryInitiated, ReserveSet, SnapshotIntervalSet, TokenAllowlistUpdated,
    UnpausedEvent, VaultTransfer, Withdraw, WithdrawTo, WithdrawalCosignerSet,
};
pub use payflow_shared::ContractHealth;
pub use types::{
    AdminOperation, BalanceSnapshot, CommittedVsFreeBalance, DataKey, OperationWindow,
    PendingOperation, PendingRecovery, RecoveryConfig, ReserveUpdate, SpendLimit, SpendWindow,
    UpgradeRecord,
};

use payflow_shared::EVENT_SCHEMA_VERSION;
use soroban_sdk::{
    contract, contractimpl, token, Address, BytesN, ContractExecutable, Env, String, Symbol, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
const PERSIST_BUMP: u32 = 90 * DAY_IN_LEDGERS;
const PERSIST_THRESHOLD: u32 = PERSIST_BUMP - DAY_IN_LEDGERS;

/// Length of the fixed window that bounds repeated deposit/withdraw cycling
/// (#314). Windows are aligned to the Unix epoch, so every caller sees the
/// same boundaries and a fresh window cannot be opened by waiting less than
/// this long.
pub const VAULT_OPERATION_WINDOW_SECS: u64 = 60;

/// Maximum deposit, `deposit_for`, withdraw, `withdraw_all` and `sweep_dust` calls one
/// (user, token) pair may make in a single operation window (#314). The limit
/// is deliberately generous for normal use: a subscriber can deposit and
/// withdraw several times a minute, but cannot loop the pair indefinitely to
/// rewrite the balance entry and spam events.
pub const MAX_VAULT_OPERATIONS_PER_WINDOW: u32 = 8;

/// Maximum number of tokens accepted in a single `balances` call (#38).
/// Keeps the read path bounded to a predictable number of storage lookups.
pub const MAX_BALANCES_PER_CALL: u32 = 20;

/// Largest share of a subscriber's balance that may be earmarked as reserves,
/// in basis points. A subscriber may reserve for each of their mandates, so
/// without a ceiling many open mandates could lock the whole vault and leave
/// nothing withdrawable (#348). `9_000` keeps 10% free; `10_000` allows the
/// whole balance and `0` forbids reserves.
pub const DEFAULT_RESERVE_CAP_BPS: u32 = 9_000;

/// Default length of the fee-free exit window after a deposit (#430): 24 hours
/// at about 5 seconds a ledger.
pub const DEFAULT_COOLDOWN_LEDGERS: u32 = DAY_IN_LEDGERS;

/// Longest exit window a vault can be deployed with (#430): 30 days. Keeps the
/// window's storage entry well inside the network's maximum TTL.
pub const MAX_COOLDOWN_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;

/// Basis-point denominator used by the reserve cap.
pub const BPS_DENOMINATOR: u32 = 10_000;
/// Maximum number of mandate reserves updated by one `set_reserves` call.
pub const MAX_RESERVE_UPDATES: u32 = 50;

/// Default minimum ledgers between balance snapshots of one (user, token)
/// pair (#481): 24 hours at about 5 seconds a ledger. A vault upgraded in
/// place, which has no stored interval, uses this until the admin sets one.
pub const DEFAULT_SNAPSHOT_INTERVAL_LEDGERS: u32 = DAY_IN_LEDGERS;

/// Longest snapshot interval the admin may set (#481): 30 days. A snapshot
/// older than the retention window is pruned, so a longer interval could
/// never keep two snapshots to compare.
pub const MAX_SNAPSHOT_INTERVAL_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;

/// How long balance snapshots are kept (#481): 30 days of ledgers. Entries
/// older than this are pruned when the next snapshot is taken, and the
/// temporary entry holding them expires this long after the last snapshot,
/// so an idle balance's history lapses instead of being kept forever.
pub const SNAPSHOT_RETENTION_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;

/// Most snapshots kept for one (user, token) pair (#481). At the default
/// daily interval the retention window holds about 30; the cap binds when
/// the admin sets a short interval, keeping the entry — and every balance
/// write that may rewrite it — bounded.
pub const MAX_BALANCE_SNAPSHOTS: u32 = 64;

/// Largest admin multisig signer set accepted by `configure_admin_signers`
/// (#478). Bounds instance-storage size and approval iteration cost.
pub const MAX_ADMIN_SIGNERS: u32 = 20;

#[allow(missing_docs)]
mod contract {
    use super::{
        contract, contractimpl, token, Address, AdminOperation, AdminOperationApproved,
        AdminOperationExecuted, AdminOperationProposed, AdminSignersSet, BalanceSnapshot, BytesN,
        CommittedVsFreeBalance, ContractExecutable, ContractHealth, ContractUpgraded,
        CooldownWithdrawal, DataKey, Debit, DelegatedDeposit, DelegateRevoked, DelegateSet,
        Deposit, DepositCapSet, DustSwept, EmergencyWithdraw, Env, Error,
        LargeWithdrawalThresholdSet, LowBalance, LowBalanceThresholdSet, MinBalanceSet,
        OperationWindow, OperatorSet, PausedEvent, PendingOperation, PendingRecovery,
        RecoveryCancelled, RecoveryCompleted, RecoveryConfig, RecoveryInitiated, ReserveSet,
        ReserveUpdate, SnapshotIntervalSet, SpendLimit, SpendWindow, String, Symbol,
        TokenAllowlistUpdated, UnpausedEvent, UpgradeRecord, VaultTransfer, Vec, Withdraw,
        WithdrawTo, WithdrawalCosignerSet, BPS_DENOMINATOR, DEFAULT_COOLDOWN_LEDGERS,
        DEFAULT_RESERVE_CAP_BPS, DEFAULT_SNAPSHOT_INTERVAL_LEDGERS, EVENT_SCHEMA_VERSION,
        INSTANCE_BUMP, INSTANCE_THRESHOLD, MAX_ADMIN_SIGNERS, MAX_BALANCES_PER_CALL,
        MAX_BALANCE_SNAPSHOTS, MAX_COOLDOWN_LEDGERS, MAX_RESERVE_UPDATES,
        MAX_SNAPSHOT_INTERVAL_LEDGERS, MAX_VAULT_OPERATIONS_PER_WINDOW, PERSIST_BUMP,
        PERSIST_THRESHOLD, SNAPSHOT_RETENTION_LEDGERS, VAULT_OPERATION_WINDOW_SECS,
    };
    use payflow_common::{load_instance_or_err, load_or_err};
    use soroban_sdk::auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation};
    use soroban_sdk::IntoVal;

    /// Custody for subscriber funds.
    ///
    /// A pull-payment scheme fails the moment a subscriber's wallet is empty at
    /// charge time. The vault decouples funding from billing: subscribers top up
    /// ahead of time, and the subscription contract debits from a balance that is
    /// already committed. Custody is deliberately separated from billing logic so
    /// the two can be audited independently.
    #[contract]
    pub struct Vault;

    #[contractimpl]
    impl Vault {
        /// This contract's name and version, as `name@semver`, for example
        /// `payflow-vault@1.0.0`. Both parts come from Cargo at compile
        /// time (#423). [`ContractHealth::version`] stays the bare semver.
        pub fn version(env: Env) -> String {
            String::from_str(
                &env,
                concat!(env!("CARGO_PKG_NAME"), "@", env!("CARGO_PKG_VERSION")),
            )
        }

        /// Read-only deployment identity and wiring information.
        pub fn health(env: Env) -> ContractHealth {
            let subscription = env.storage().instance().get(&DataKey::Subscription);
            ContractHealth {
                version: String::from_str(&env, env!("CARGO_PKG_VERSION")),
                registry: None,
                vault: Some(env.current_contract_address()),
                subscription,
                token: None,
            }
        }

        /// Estimate the XLM rent, in stroops, of the storage a Payflow
        /// operation creates (#487): publishing a plan, opening a vault
        /// balance or opening a mandate.
        ///
        /// A pure view: it reads nothing from storage, writes nothing and
        /// charges no authorization, so a UI can call it before a user signs
        /// and show the expected cost. It covers the rent of the entries the
        /// operation writes for their 90-day lifetime, and nothing else. See
        /// [`payflow_common::estimate_storage_cost`] for the model.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits no events.
        pub fn estimate_storage_cost(operation: payflow_common::StorageOperation) -> i128 {
            payflow_common::estimate_storage_cost(operation)
        }

        /// Runs once, in the same transaction that deploys the contract. With a
        /// separate `initialize` call, anyone watching the ledger could call it
        /// between the deploy and the owner's own call and make themselves admin.
        ///
        /// `reserve_cap_bps` is fixed here, in basis points of a subscriber's
        /// balance: the largest share that may be earmarked as reserves across
        /// all of their mandates (#348). `9_000` keeps 10% free, `0` forbids
        /// reserves entirely and `10_000` allows reserving the whole balance.
        ///
        /// `cooldown_ledgers` is also fixed here: how many ledgers after each
        /// deposit a subscriber may take their full balance back, reserves
        /// included (#430). [`DEFAULT_COOLDOWN_LEDGERS`] is 24 hours and `0`
        /// turns the window off.
        ///
        /// `recovery_addresses`, `recovery_threshold` and `recovery_delay_secs`
        /// configure optional social recovery of the owner role (#506). An
        /// empty address list disables recovery and requires both the
        /// threshold and delay to be 0. Otherwise at least `recovery_threshold`
        /// of the distinct addresses must authorize a recovery, and the
        /// recovery can complete only after `recovery_delay_secs` seconds.
        ///
        /// # Errors
        /// Returns [`Error::InvalidReserveCap`] if `reserve_cap_bps > 10_000`,
        /// [`Error::InvalidCooldown`] if `cooldown_ledgers` exceeds
        /// [`MAX_COOLDOWN_LEDGERS`], [`Error::InvalidRecoveryConfig`] for an
        /// inconsistent recovery configuration (no addresses with a non-zero
        /// threshold or delay, a threshold outside `1..=addresses.len()`, a
        /// zero delay, or duplicate addresses), or [`Error::InvalidAddress`]
        /// if a recovery address is this vault or the zero address.
        pub fn __constructor(
            env: Env,
            admin: Address,
            reserve_cap_bps: u32,
            cooldown_ledgers: u32,
            recovery_addresses: Vec<Address>,
            recovery_threshold: u32,
            recovery_delay_secs: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            if reserve_cap_bps > BPS_DENOMINATOR {
                return Err(Error::InvalidReserveCap);
            }
            if cooldown_ledgers > MAX_COOLDOWN_LEDGERS {
                return Err(Error::InvalidCooldown);
            }
            Self::validate_recovery_config(
                &env,
                &recovery_addresses,
                recovery_threshold,
                recovery_delay_secs,
            )?;

            env.storage().instance().set(&DataKey::Admin, &admin);
            env.storage()
                .instance()
                .set(&DataKey::ReserveCapBps, &reserve_cap_bps);
            env.storage()
                .instance()
                .set(&DataKey::CooldownLedgers, &cooldown_ledgers);
            if !recovery_addresses.is_empty() {
                env.storage().instance().set(
                    &DataKey::RecoveryConfig,
                    &RecoveryConfig {
                        addresses: recovery_addresses,
                        threshold: recovery_threshold,
                        delay_secs: recovery_delay_secs,
                    },
                );
            }
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        /// Point the vault at the subscription contract allowed to debit it.
        ///
        /// This is one-time fixed wiring (#212): the first successful call
        /// records the only contract allowed to debit this vault, and every
        /// later call fails with [`Error::SubscriptionAlreadySet`]. A vault
        /// admin therefore cannot repoint debits at a contract they control to
        /// drain subscriber balances.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::InvalidAddress`] if `subscription` is this vault contract,
        /// or [`Error::SubscriptionAlreadySet`] if a subscription contract is
        /// already configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_subscription(env: Env, subscription: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscription, Error::ZeroAddress)?;
            Self::require_admin_for_direct(&env)?;
            Self::apply_set_subscription(&env, subscription)
        }

        /// Turn the token allowlist on or off. Off by default, so a deployment
        /// (testnet included) keeps accepting every SEP-41 token until the admin
        /// opts in. Toggling it moves no funds: it only gates future deposits.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_allowlist_enabled(env: Env, enabled: bool) -> Result<(), Error> {
            Self::require_admin_for_direct(&env)?;
            Self::apply_set_allowlist_enabled(&env, enabled)
        }

        /// Add or remove one token from the allowlist. Removing a token blocks
        /// new deposits of it; balances already held can still be withdrawn, so
        /// allowlisting can never trap funds.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_token_allowed(env: Env, token: Address, allowed: bool) -> Result<(), Error> {
            // `InvalidAddress`, not `ZeroAddress`: the code this entry point has
            // always returned for a zero token (#282), now for removals too.
            payflow_common::validate_address(&env, &token, Error::InvalidAddress)?;
            Self::require_admin_for_direct(&env)?;
            Self::apply_set_token_allowed(&env, token, allowed)
        }

        /// Replace the complete list of approved SEP-41 token addresses
        /// (#421). Deposits and `deposit_for` reject any token not in the
        /// list with [`Error::TokenNotAllowed`]. Withdrawals are never gated,
        /// so removing a token cannot trap existing balances.
        ///
        /// An empty list removes the restriction: every token is allowed,
        /// which is also the default before this entry point is called.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the configured
        /// admin.
        ///
        /// # Events
        /// Emits [`TokenAllowlistUpdated`] with the new list.
        ///
        /// # Errors
        /// Returns [`Error::ZeroAddress`] if `admin` or any token is the zero
        /// address, [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::InvalidAddress`] if a token is this vault contract.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_allowed_tokens(
            env: Env,
            admin: Address,
            tokens: Vec<Address>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            payflow_common::validate_address_list(&env, &tokens, Error::ZeroAddress)?;
            admin.require_auth();
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            let me = env.current_contract_address();
            for token in tokens.iter() {
                if token == me {
                    return Err(Error::InvalidAddress);
                }
            }

            let key = DataKey::AllowedTokens;
            let p = env.storage().persistent();
            if tokens.is_empty() {
                p.remove(&key);
            } else {
                p.set(&key, &tokens);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            TokenAllowlistUpdated { admin, tokens, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// The current token allowlist (#421). An empty list means every token
        /// is allowed.
        pub fn allowed_tokens(env: Env) -> Vec<Address> {
            Self::read_allowed_tokens(&env)
        }

        /// Cap how much a subscriber may hold for one token.
        ///
        /// While the protocol is unaudited, the cost of a bug grows with the
        /// amount of subscriber funds the vault can hold, so the admin can cap
        /// the balance a subscriber may keep per token. The cap is per
        /// (user, token): one subscriber's cap never affects another.
        ///
        /// A cap of 0 means unlimited, which is the default and what an
        /// existing deployment runs with until an admin sets a cap.
        ///
        /// The cap only gates new deposits. A balance that is already above a
        /// newly set cap can still be withdrawn, and can still be debited by the
        /// subscription contract: the cap limits how much can be added, and
        /// never traps funds.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits [`DepositCapSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured, or
        /// [`Error::InvalidAmount`] if `amount < 0`.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_deposit_cap(
            env: Env,
            user: Address,
            token: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            Self::require_admin_for_direct(&env)?;
            Self::apply_set_deposit_cap(&env, user, token, amount)
        }

        /// The deposit cap for (user, token). Zero means unlimited.
        pub fn deposit_cap(env: Env, user: Address, token: Address) -> i128 {
            Self::read_deposit_cap(&env, &user, &token)
        }

        /// Appoint, replace or revoke the spending delegate for `owner`'s
        /// vault balance (#476).
        ///
        /// A delegate can authorize charges through [`delegate_debit`](Self::delegate_debit)
        /// but cannot withdraw: `withdraw`, `withdraw_to`, `withdraw_all`,
        /// `set_reserve` and `set_spend_limit` still require `owner`'s own
        /// signature. Passing `None` revokes the current delegate.
        ///
        /// # Auth
        /// Requires authorization from `owner`.
        ///
        /// # Events
        /// Emits [`DelegateSet`] when a delegate is set or replaced, or
        /// [`DelegateRevoked`] when an existing delegate is removed.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAddress`] if the delegate is `owner`, this
        /// vault contract, or a zero address.
        pub fn set_delegate(
            env: Env,
            owner: Address,
            delegate: Option<Address>,
        ) -> Result<(), Error> {
            owner.require_auth();
            let key = DataKey::Delegate(owner.clone());
            match &delegate {
                Some(d) => {
                    if d == &owner
                        || d == &env.current_contract_address()
                        || payflow_common::is_zero_address(&env, d)
                    {
                        return Err(Error::InvalidAddress);
                    }
                    env.storage().persistent().set(&key, d);
                    env.storage()
                        .persistent()
                        .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                    DelegateSet {
                        owner,
                        delegate: d.clone(),
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(&env);
                }
                None => {
                    if let Some(previous) = env.storage().persistent().get::<_, Address>(&key) {
                        env.storage().persistent().remove(&key);
                        DelegateRevoked {
                            owner,
                            delegate: previous,
                            version: EVENT_SCHEMA_VERSION,
                        }
                        .publish(&env);
                    }
                }
            }
            Ok(())
        }

        /// Revoke `owner`'s spending delegate (#476).
        ///
        /// # Auth
        /// Requires authorization from `owner`.
        ///
        /// # Events
        /// Emits [`DelegateRevoked`].
        ///
        /// # Errors
        /// Returns [`Error::NotDelegate`] if `owner` has no delegate to revoke.
        pub fn revoke_delegate(env: Env, owner: Address) -> Result<(), Error> {
            owner.require_auth();
            let key = DataKey::Delegate(owner.clone());
            let delegate: Address = load_or_err(&env, &key, Error::NotDelegate)?;
            env.storage().persistent().remove(&key);
            DelegateRevoked {
                owner,
                delegate,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The spending delegate `owner` appointed, if any (#476).
        pub fn delegate(env: Env, owner: Address) -> Option<Address> {
            env.storage().persistent().get(&DataKey::Delegate(owner))
        }

        /// Spend `owner`'s unreserved balance as their delegated spending
        /// agent (#476).
        ///
        /// Only the owner's registered delegate may call this, and the
        /// destination must be a third-party recipient: paying the delegate or
        /// the owner themselves is rejected so delegation never becomes a
        /// withdrawal path. Reserves are untouchable and the owner's spend
        /// limit still applies, exactly as with `debit`.
        ///
        /// # Auth
        /// Requires authorization from `delegate`.
        ///
        /// # Events
        /// Emits [`Debit`].
        ///
        /// # Errors
        /// Returns [`Error::NotDelegate`] if `delegate` is not `owner`'s
        /// registered delegate, [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::ZeroAddress`] if `to` is a zero address,
        /// [`Error::InvalidAddress`] if `to` is the delegate or owner, or
        /// [`Error::InsufficientBalance`] / [`Error::SpendLimitExceeded`] as
        /// `debit`.
        pub fn delegate_debit(
            env: Env,
            delegate: Address,
            owner: Address,
            token: Address,
            to: Address,
            amount: i128,
        ) -> Result<(), Error> {
            delegate.require_auth();
            let stored: Option<Address> = env
                .storage()
                .persistent()
                .get(&DataKey::Delegate(owner.clone()));
            if stored.as_ref() != Some(&delegate) {
                return Err(Error::NotDelegate);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            Self::require_recipient(&env, &to)?;
            if to == delegate || to == owner {
                return Err(Error::InvalidAddress);
            }
            let new_balance = Self::spend(&env, &owner, &token, None, amount)?;
            Self::transfer_out(&env, &token, &to, amount)?;
            Debit {
                user: owner,
                token,
                to,
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Move `amount` of `token` from the subscriber's wallet into the vault.
        ///
        /// # Auth
        /// Requires authorization from `user`.
        ///
        /// # Events
        /// Emits [`Deposit`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`, [`Error::TokenNotAllowed`]
        /// if the allowlist is enabled and `token` is not allowed,
        /// [`Error::DepositCapExceeded`] if the deposit would exceed the
        /// subscriber's cap, or [`Error::RateLimitExceeded`] if the
        /// (user, token) pair has used its deposit/withdraw budget for this
        /// window (#314).
        pub fn deposit(env: Env, user: Address, token: Address, amount: i128) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            // A malicious token contract can emit misleading Deposit events that
            // indexers and UIs show as real balances. When the allowlist is on,
            // only tokens the admin vouched for may add such events. Withdrawals
            // are deliberately not checked: allowlisting must not trap funds.
            if !Self::token_permitted(&env, &token) {
                return Err(Error::TokenNotAllowed);
            }

            let new_balance = Self::read_balance(&env, &user, &token)
                .checked_add(amount)
                .ok_or(Error::AmountOverflow)?;
            // The cap is checked before the transfer, so a rejected deposit moves
            // no tokens at all.
            let cap = Self::read_deposit_cap(&env, &user, &token);
            if cap > 0 && new_balance > cap {
                return Err(Error::DepositCapExceeded);
            }

            Self::record_operation(&env, &user, &token)?;

            Self::transfer_in(&env, &token, &user, amount)?;

            Self::write_balance(&env, &user, &token, new_balance);
            Self::start_cooldown(&env, &user, &token);

            Deposit {
                user,
                token,
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Designate the account allowed to deposit into `subscriber`'s vault
        /// balance on their behalf with `deposit_for` (#431), for example a
        /// custody wallet that tops the subscriber up. Each subscriber has at
        /// most one operator; a new designation replaces the old one and
        /// `None` removes it.
        ///
        /// An operator can only add funds. It cannot withdraw, reserve or
        /// change limits, so designating one never puts the balance at risk.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`.
        ///
        /// # Events
        /// Emits [`OperatorSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAddress`] if `operator` is the subscriber
        /// itself or this vault contract.
        pub fn set_operator(
            env: Env,
            subscriber: Address,
            operator: Option<Address>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::ZeroAddress)?;
            payflow_common::validate_optional_address(&env, operator.as_ref(), Error::ZeroAddress)?;
            subscriber.require_auth();

            let key = DataKey::Operator(subscriber.clone());
            let p = env.storage().persistent();
            match &operator {
                Some(op) => {
                    // Depositing for yourself is `deposit`, and the vault can
                    // never authorize a transfer out of its own custody.
                    if op == &subscriber || op == &env.current_contract_address() {
                        return Err(Error::InvalidAddress);
                    }
                    p.set(&key, op);
                    p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                }
                None => p.remove(&key),
            }

            OperatorSet {
                subscriber,
                operator,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The operator `subscriber` designated for `deposit_for`, if any.
        pub fn operator(env: Env, subscriber: Address) -> Option<Address> {
            env.storage()
                .persistent()
                .get(&DataKey::Operator(subscriber))
        }

        /// Deposit `amount` of `token` from `operator`'s wallet into
        /// `subscriber`'s vault balance (#431). Only the operator the
        /// subscriber designated with [`Vault::set_operator`] may call this:
        /// the operator is a per-subscriber setting, not a global role.
        ///
        /// Applies the same allowlist, deposit-cap and per-window operation
        /// checks as `deposit`, all judged against the subscriber, so funding
        /// on someone's behalf cannot bypass them. Restricting the payer to
        /// the designated operator also stops a stranger from spending a
        /// subscriber's deposit/withdraw operation budget (#314) with dust
        /// deposits.
        ///
        /// # Auth
        /// Requires authorization from `operator`. The subscriber does not
        /// sign; they consented when they designated the operator.
        ///
        /// # Events
        /// Emits [`DelegatedDeposit`].
        ///
        /// # Errors
        /// Returns [`Error::NotOperator`] if `operator` is not `subscriber`'s
        /// designated operator, [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::TokenNotAllowed`] if the allowlist is enabled and `token`
        /// is not allowed, [`Error::DepositCapExceeded`] if the deposit would
        /// exceed the subscriber's cap, [`Error::AmountOverflow`] if the
        /// balance would overflow, or [`Error::RateLimitExceeded`] if the
        /// (subscriber, token) pair has used its operation budget for this
        /// window (#314).
        pub fn deposit_for(
            env: Env,
            operator: Address,
            subscriber: Address,
            token: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&operator, &subscriber, &token],
                Error::ZeroAddress,
            )?;
            operator.require_auth();
            let designated: Option<Address> = env
                .storage()
                .persistent()
                .get(&DataKey::Operator(subscriber.clone()));
            if designated.as_ref() != Some(&operator) {
                return Err(Error::NotOperator);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            if !Self::token_permitted(&env, &token) {
                return Err(Error::TokenNotAllowed);
            }

            let new_balance = Self::read_balance(&env, &subscriber, &token)
                .checked_add(amount)
                .ok_or(Error::AmountOverflow)?;
            let cap = Self::read_deposit_cap(&env, &subscriber, &token);
            if cap > 0 && new_balance > cap {
                return Err(Error::DepositCapExceeded);
            }

            Self::record_operation(&env, &subscriber, &token)?;

            Self::transfer_in(&env, &token, &operator, amount)?;

            Self::write_balance(&env, &subscriber, &token, new_balance);
            Self::start_cooldown(&env, &subscriber, &token);

            DelegatedDeposit {
                operator,
                subscriber,
                token,
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Set the minimum balance a subscriber must keep, per token, after a
        /// `withdraw` or `withdraw_to` (#432), in the token's smallest unit.
        /// The point is to leave at least one billing cycle covered. 0, the
        /// default, disables the check (the historical behaviour).
        ///
        /// The minimum only blocks partial withdrawals. `withdraw_all` stays
        /// the subscriber's guaranteed full exit, so the vault still never
        /// locks funds; debits by the subscription contract are not affected
        /// either.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the configured
        /// admin.
        ///
        /// # Events
        /// Emits [`MinBalanceSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::InvalidAmount`] if `min < 0`.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_min_balance(env: Env, admin: Address, min: i128) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            if min < 0 {
                return Err(Error::InvalidAmount);
            }

            let i = env.storage().instance();
            if min == 0 {
                i.remove(&DataKey::MinBalance);
            } else {
                i.set(&DataKey::MinBalance, &min);
            }
            i.extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            MinBalanceSet { admin, min, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// The minimum balance a `withdraw` or `withdraw_to` must leave
        /// behind (#432). 0 means no minimum.
        pub fn min_balance(env: Env) -> i128 {
            Self::read_min_balance(&env)
        }

        /// Set how often balance snapshots are taken (#481): the minimum
        /// ledgers between two snapshots of one (user, token) balance.
        /// [`DEFAULT_SNAPSHOT_INTERVAL_LEDGERS`] (about a day) until the
        /// admin sets one; `0` disables snapshots. Snapshots already taken
        /// stay readable until they expire.
        ///
        /// A snapshot is taken when a balance is written — a deposit,
        /// withdrawal or debit — and at least this many ledgers have passed
        /// since that pair's last snapshot, so the first balance change
        /// after snapshots are enabled is recorded at once and an idle
        /// balance is not re-snapshotted. Read them back with
        /// [`Vault::get_balance_at`].
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the configured
        /// admin.
        ///
        /// # Events
        /// Emits [`SnapshotIntervalSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::InvalidSnapshotInterval`] if `interval_ledgers` exceeds
        /// [`MAX_SNAPSHOT_INTERVAL_LEDGERS`].
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_snapshot_interval(
            env: Env,
            admin: Address,
            interval_ledgers: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            if interval_ledgers > MAX_SNAPSHOT_INTERVAL_LEDGERS {
                return Err(Error::InvalidSnapshotInterval);
            }

            // Stored even when 0: an absent entry means the default, so
            // disabling snapshots has to be recorded explicitly.
            let i = env.storage().instance();
            i.set(&DataKey::SnapshotIntervalLedgers, &interval_ledgers);
            i.extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            SnapshotIntervalSet {
                admin,
                interval_ledgers,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Minimum ledgers between balance snapshots of one (user, token)
        /// pair (#481). 0 means snapshots are disabled.
        pub fn snapshot_interval(env: Env) -> u32 {
            Self::read_snapshot_interval(&env)
        }

        /// Return uncommitted funds to the subscriber. Always available: the vault
        /// never locks a balance, so a subscriber can exit at any time.
        ///
        /// Only the unreserved part of the balance can be withdrawn. A reserve
        /// is the subscriber's own earmark (#295) and `set_reserve(.., 0)`
        /// releases it at any time, so reserving never traps funds: it only
        /// stops them leaving by accident while a mandate is counting on them.
        ///
        /// Within the cooldown that follows every deposit (#430), withdrawing
        /// exactly the full balance always pays it out, with no fee: the
        /// subscriber's reserves are released in the same call and the minimum
        /// balance does not apply. Any other amount follows the usual rules.
        /// The co-signer and rate-limit protections stay in force throughout.
        ///
        /// # Auth
        /// Requires authorization from `user`. Above the large-withdrawal
        /// threshold, a `user` with a co-signer also needs the co-signer's
        /// authorization for this exact call (#433).
        ///
        /// # Events
        /// Emits [`Withdraw`], preceded by [`CooldownWithdrawal`] for a full
        /// withdrawal within the cooldown.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::InsufficientBalance`] if `amount` exceeds the user's
        /// unreserved balance, [`Error::BelowMinBalance`] if the withdrawal
        /// would leave less than [`Vault::min_balance`] (#432),
        /// [`Error::ZeroAddress`] if `user` is the zero
        /// address (#236), or [`Error::RateLimitExceeded`] if the
        /// (user, token) pair has used its deposit/withdraw budget for this
        /// window (#314).
        pub fn withdraw(
            env: Env,
            user: Address,
            token: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            Self::require_cosigner_for(&env, &user, amount);

            let balance = Self::read_balance(&env, &user, &token);
            // Only a full exit can use the cooldown, so nothing else pays for
            // looking it up.
            let cooldown_ends_at = if amount > 0 && amount == balance {
                Self::read_cooldown_ends_at(&env, &user, &token)
            } else {
                0
            };
            if env.ledger().sequence() < cooldown_ends_at {
                Self::record_operation(&env, &user, &token)?;
                let released_reserves = Self::release_reserves(&env, &user, &token);
                Self::write_balance(&env, &user, &token, 0);
                Self::transfer_out(&env, &token, &user, amount)?;

                CooldownWithdrawal {
                    user: user.clone(),
                    token: token.clone(),
                    amount,
                    released_reserves,
                    cooldown_ends_at,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
                Withdraw {
                    user,
                    token,
                    amount,
                    balance: 0,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
                return Ok(());
            }

            let new_balance = Self::do_withdraw(&env, &user, &token, balance, amount)?;

            Self::transfer_out(&env, &token, &user, amount)?;

            Withdraw {
                user,
                token,
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Return uncommitted funds to a destination chosen by the subscriber.
        ///
        /// Identical to [`Vault::withdraw`] except that the tokens are sent to
        /// `to` instead of the caller. Only `user` authorizes: `to` is a
        /// destination, not a second signer, so funds can be swept to a
        /// custody, hardware or treasury address without giving that address
        /// authority over the vault.
        ///
        /// Only the unreserved part of the balance can be withdrawn, exactly as
        /// with `withdraw`. A destination may be `user` itself, in which case
        /// this behaves like `withdraw` but reports [`WithdrawTo`].
        ///
        /// # Auth
        /// Requires authorization from `user`. `to` needs no authorization.
        /// Above the large-withdrawal threshold, a `user` with a co-signer also
        /// needs the co-signer's authorization for this exact call (#433).
        ///
        /// # Events
        /// Emits [`WithdrawTo`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::InsufficientBalance`] if `amount` exceeds the user's
        /// unreserved balance, [`Error::BelowMinBalance`] if the withdrawal
        /// would leave less than [`Vault::min_balance`] (#432),
        /// [`Error::ZeroAddress`] if `to` is the zero
        /// address (#236), or [`Error::RateLimitExceeded`] if the
        /// (user, token) pair has used its deposit/withdraw budget for this
        /// window (#314).
        pub fn withdraw_to(
            env: Env,
            user: Address,
            token: Address,
            to: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token, &to], Error::ZeroAddress)?;
            user.require_auth();
            Self::require_cosigner_for(&env, &user, amount);
            let balance = Self::read_balance(&env, &user, &token);
            let new_balance = Self::do_withdraw(&env, &user, &token, balance, amount)?;

            Self::transfer_out(&env, &token, &to, amount)?;

            WithdrawTo {
                user,
                to,
                token,
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Withdraw the entire balance in one call.
        ///
        /// Exiting must not be a race: with `withdraw`, a charge that settles
        /// between reading the balance and withdrawing makes the withdraw fail
        /// with [`Error::InsufficientBalance`]. This takes whatever is there
        /// instead, so a subscriber leaving the protocol cannot be thwarted by
        /// a keeper.
        ///
        /// "Entire" means everything not reserved for a mandate (#295): a
        /// reserve stays behind until the subscriber releases it with
        /// `set_reserve(.., 0)`, after which this takes the rest.
        ///
        /// The admin's minimum balance (#432) does not apply here: it guards
        /// partial withdrawals against leaving a cycle unfunded, while this is
        /// the deliberate full exit the vault always guarantees.
        ///
        /// # Auth
        /// Requires authorization from `user`. When the amount taken is above
        /// the large-withdrawal threshold, a `user` with a co-signer also needs
        /// the co-signer's authorization for this exact call (#433).
        ///
        /// # Events
        /// Emits [`Withdraw`] for a non-empty balance, and nothing at all for an
        /// empty one.
        ///
        /// # Errors
        /// Never fails on the balance itself: an empty balance returns `0`
        /// without a token transfer. Returns [`Error::ZeroAddress`] if `user`
        /// is the zero address (#236), and [`Error::RateLimitExceeded`] if the
        /// (user, token) pair has used its deposit/withdraw budget for this
        /// window (#314).
        pub fn withdraw_all(env: Env, user: Address, token: Address) -> Result<i128, Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();

            let balance = Self::read_balance(&env, &user, &token);
            let reserved = Self::read_reserved_total(&env, &user, &token);
            let amount = balance - reserved;
            if amount <= 0 {
                // Nothing to move: no transfer, no event, no state change.
                return Ok(0);
            }
            // The amount is only known here, so the co-signer check follows
            // the balance read; it still precedes every write and transfer.
            Self::require_cosigner_for(&env, &user, amount);

            Self::record_operation(&env, &user, &token)?;

            Self::write_balance(&env, &user, &token, reserved);

            Self::transfer_out(&env, &token, &user, amount)?;

            Withdraw {
                user,
                token,
                amount,
                balance: reserved,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(amount)
        }

        /// Sweep a sub-threshold leftover balance back to the subscriber.
        ///
        /// After a mandate ends or a charge settles, a balance too small to
        /// fund another period can sit stranded: withdrawing it takes the
        /// same call as withdrawing a fortune, and a client automating
        /// cleanup does not want to exit a vault that turned out to be
        /// funded after all. This takes the whole unreserved balance in one
        /// call, but only while it is at most `threshold` — the largest
        /// amount the caller is willing to call dust, in the token's
        /// smallest unit. Above that it refuses and moves nothing, so the
        /// guard is checked against the balance at execution time, not the
        /// balance the caller read earlier.
        ///
        /// Reserved funds are never swept: a reserve stays behind exactly
        /// as with [`Vault::withdraw_all`], and the threshold applies to the
        /// unreserved part only. The admin's minimum balance (#432) does
        /// not apply, for the same reason it does not apply to
        /// `withdraw_all`: this is a deliberate exit of what is left, and
        /// a minimum would strand precisely the dust this exists to clear.
        /// Withdrawals stay allowed while paused (#204), and so does this.
        ///
        /// # Auth
        /// Requires authorization from `user`. When the amount swept is
        /// above the large-withdrawal threshold, a `user` with a co-signer
        /// also needs the co-signer's authorization for this exact call
        /// (#433), so a generous `threshold` cannot slip a large exit past
        /// the co-signer.
        ///
        /// # Events
        /// Emits [`DustSwept`] followed by [`Withdraw`] for a non-empty
        /// sweep, and nothing at all for an empty one.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `threshold <= 0`,
        /// [`Error::BalanceAboveDustThreshold`] if the unreserved balance
        /// exceeds `threshold`, [`Error::ZeroAddress`] if `user` or
        /// `token` is the zero address (#236), or
        /// [`Error::RateLimitExceeded`] if the (user, token) pair has used
        /// its deposit/withdraw budget for this window (#314). An empty
        /// unreserved balance returns `0` without a token transfer.
        pub fn sweep_dust(
            env: Env,
            user: Address,
            token: Address,
            threshold: i128,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            if threshold <= 0 {
                return Err(Error::InvalidAmount);
            }

            let balance = Self::read_balance(&env, &user, &token);
            let reserved = Self::read_reserved_total(&env, &user, &token);
            let amount = balance - reserved;
            if amount <= 0 {
                // Nothing free to sweep: no transfer, no event, no state
                // change, and no rate-limit budget spent.
                return Ok(0);
            }
            if amount > threshold {
                return Err(Error::BalanceAboveDustThreshold);
            }
            Self::require_cosigner_for(&env, &user, amount);

            Self::record_operation(&env, &user, &token)?;

            Self::write_balance(&env, &user, &token, reserved);

            Self::transfer_out(&env, &token, &user, amount)?;

            DustSwept {
                user: user.clone(),
                token: token.clone(),
                amount,
                threshold,
                balance: reserved,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Withdraw {
                user,
                token,
                amount,
                balance: reserved,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(amount)
        }

        /// Designate `cosigner` as the second signer `subscriber`'s large
        /// withdrawals need (#433).
        ///
        /// Once a co-signer is set, any `withdraw`, `withdraw_to`,
        /// `withdraw_all` or `sweep_dust` that moves more than
        /// [`large_withdrawal_threshold`](Self::large_withdrawal_threshold)
        /// needs both the subscriber's and the co-signer's authorization of
        /// that exact call. Withdrawals at or below the threshold, and
        /// subscription charges, still need only their usual signer.
        ///
        /// Replacing an existing co-signer needs the current co-signer's
        /// authorization too. Otherwise a stolen subscriber key could swap
        /// the co-signer for one the attacker controls and then withdraw
        /// everything, which is what the co-signer exists to prevent.
        ///
        /// # Auth
        /// Requires authorization from `subscriber`, and from the current
        /// co-signer when one is already set.
        ///
        /// # Events
        /// Emits [`WithdrawalCosignerSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAddress`] if `cosigner` is `subscriber`
        /// itself or this vault, or [`Error::ZeroAddress`] if it is the zero
        /// address (#236): none of them can provide an independent signature.
        pub fn set_withdrawal_cosigner(
            env: Env,
            subscriber: Address,
            cosigner: Address,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&subscriber, &cosigner],
                Error::ZeroAddress,
            )?;
            subscriber.require_auth();
            if let Some(current) = Self::read_cosigner(&env, &subscriber) {
                current.require_auth();
            }

            if cosigner == subscriber || cosigner == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }

            let key = DataKey::WithdrawalCosigner(subscriber.clone());
            let p = env.storage().persistent();
            p.set(&key, &cosigner);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            WithdrawalCosignerSet {
                subscriber,
                cosigner: Some(cosigner),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Remove `subscriber`'s withdrawal co-signer (#433), after which
        /// every withdrawal needs only the subscriber's signature again.
        ///
        /// # Auth
        /// Requires authorization from both `subscriber` and the current
        /// co-signer, so neither can drop the protection alone.
        ///
        /// # Events
        /// Emits [`WithdrawalCosignerSet`] with `cosigner: None`.
        ///
        /// # Errors
        /// Returns [`Error::CosignerNotSet`] if `subscriber` has no co-signer.
        pub fn remove_withdrawal_cosigner(env: Env, subscriber: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscriber, Error::ZeroAddress)?;
            subscriber.require_auth();
            let current = Self::read_cosigner(&env, &subscriber).ok_or(Error::CosignerNotSet)?;
            current.require_auth();

            env.storage()
                .persistent()
                .remove(&DataKey::WithdrawalCosigner(subscriber.clone()));

            WithdrawalCosignerSet {
                subscriber,
                cosigner: None,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The co-signer `subscriber` designated for large withdrawals, if any
        /// (#433).
        pub fn withdrawal_cosigner(env: Env, subscriber: Address) -> Option<Address> {
            Self::read_cosigner(&env, &subscriber)
        }

        /// Set the amount above which a withdrawal needs the subscriber's
        /// co-signer (#433). The amount is in each token's smallest unit and
        /// applies to every token; 0 (the default) turns the requirement off.
        ///
        /// A withdrawal of exactly `threshold` needs only the subscriber. The
        /// threshold only affects subscribers who designated a co-signer with
        /// [`set_withdrawal_cosigner`](Self::set_withdrawal_cosigner): the
        /// co-signer is opt-in, so raising or lowering the threshold never
        /// traps the funds of a subscriber who has none.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the configured
        /// admin.
        ///
        /// # Events
        /// Emits [`LargeWithdrawalThresholdSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::InvalidAmount`] if `threshold < 0`.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_large_withdrawal_threshold(
            env: Env,
            admin: Address,
            threshold: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            admin.require_auth();
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            if threshold < 0 {
                return Err(Error::InvalidAmount);
            }

            let instance = env.storage().instance();
            instance.set(&DataKey::LargeWithdrawalThreshold, &threshold);
            instance.extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            LargeWithdrawalThresholdSet { admin, threshold, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// The amount above which a withdrawal needs the subscriber's
        /// co-signer (#433). 0 means no threshold.
        pub fn large_withdrawal_threshold(env: Env) -> i128 {
            Self::read_large_withdrawal_threshold(&env)
        }

        /// Debit a subscriber and pay `to`. Restricted to the subscription
        /// contract, which is the direct caller and is therefore implicitly
        /// authorized by the host when it invokes this function.
        ///
        /// # Auth
        /// Requires authorization from the registered `subscription` contract.
        ///
        /// # Events
        /// Emits [`Debit`].
        ///
        /// # Errors
        /// Returns [`Error::SubscriptionNotSet`] if no subscription contract is set,
        /// [`Error::InvalidAmount`] if `amount <= 0`, or [`Error::InsufficientBalance`]
        /// if `amount` exceeds `user`'s unreserved balance. This entry point
        /// is not tied to a mandate, so it can never draw on a reserve; use
        /// [`Vault::debit_mandate`] for a mandate's own charge.
        pub fn debit(
            env: Env,
            user: Address,
            token: Address,
            to: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token, &to], Error::ZeroAddress)?;
            Self::require_not_paused(&env)?;
            Self::do_debit(&env, &user, &token, None, &to, amount)
        }

        /// Debit a subscriber on behalf of one mandate (#295).
        ///
        /// Identical to [`Vault::debit`], except that `mandate_id`'s own
        /// reserve is spendable too and is drawn down first: the mandate can
        /// spend its reserve plus the unreserved balance, while every other
        /// mandate's reserve stays out of reach.
        ///
        /// # Auth
        /// Requires authorization from the registered `subscription` contract.
        ///
        /// # Events
        /// Emits [`Debit`].
        ///
        /// # Errors
        /// As [`Vault::debit`], with [`Error::InsufficientBalance`] meaning
        /// `amount` exceeds the unreserved balance plus this mandate's reserve.
        pub fn debit_mandate(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            to: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token, &to], Error::ZeroAddress)?;
            Self::do_debit(&env, &user, &token, Some(mandate_id), &to, amount)
        }

        /// Debit a subscriber once and pay two recipients from that debit.
        ///
        /// `charge` splits every settlement into a merchant share and a protocol
        /// fee. Settling that with two `debit` calls repeated the authorization
        /// check, the `Subscription` read and the balance read and write for the
        /// same total. `debit_split` performs them once, then makes the same two
        /// token transfers and emits one [`Debit`] per non-empty leg, with the
        /// running balances two sequential `debit` calls would have reported:
        /// the first event carries the balance after `amount_a`, the second the
        /// balance after both legs.
        ///
        /// `amount_a` must be positive, like `debit`. `amount_b` may be zero: a
        /// settlement with no protocol fee then has a single leg and emits a
        /// single [`Debit`], exactly as one `debit` call would have.
        ///
        /// # Auth
        /// Requires authorization from the registered `subscription` contract.
        ///
        /// # Events
        /// Emits one [`Debit`] per non-empty leg.
        ///
        /// # Errors
        /// Returns [`Error::SubscriptionNotSet`] if no subscription contract is
        /// set, [`Error::InvalidAmount`] if `amount_a <= 0` or `amount_b < 0`,
        /// [`Error::AmountOverflow`] if the two amounts overflow `i128`, or
        /// [`Error::InsufficientBalance`] if the total exceeds `user`'s
        /// unreserved balance. Like `debit`, it never draws on a reserve; use
        /// [`Vault::debit_split_mandate`] for a mandate's own charge.
        pub fn debit_split(
            env: Env,
            user: Address,
            token: Address,
            to_a: Address,
            amount_a: i128,
            to_b: Address,
            amount_b: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&user, &token, &to_a, &to_b],
                Error::ZeroAddress,
            )?;
            Self::require_not_paused(&env)?;
            Self::do_debit_split(&env, &user, &token, None, &to_a, amount_a, &to_b, amount_b)
        }

        /// [`Vault::debit_split`] on behalf of one mandate (#295): the
        /// mandate's own reserve is spendable too and is drawn down first.
        ///
        /// # Auth
        /// Requires authorization from the registered `subscription` contract.
        ///
        /// # Events
        /// Emits one [`Debit`] per non-empty leg.
        ///
        /// # Errors
        /// As [`Vault::debit_split`], with [`Error::InsufficientBalance`]
        /// meaning the total exceeds the unreserved balance plus this
        /// mandate's reserve.
        #[allow(clippy::too_many_arguments)]
        pub fn debit_split_mandate(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            to_a: Address,
            amount_a: i128,
            to_b: Address,
            amount_b: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&user, &token, &to_a, &to_b],
                Error::ZeroAddress,
            )?;
            Self::require_not_paused(&env)?;
            Self::do_debit_split(
                &env,
                &user,
                &token,
                Some(mandate_id),
                &to_a,
                amount_a,
                &to_b,
                amount_b,
            )
        }

        /// Debit a subscriber once and pay multiple recipients from that debit.
        ///
        /// This generalizes [`Vault::debit_split_mandate`] to an arbitrary
        /// number of recipients, so a single charge can settle the merchant
        /// share, the protocol fee, a keeper tip and a referral share in one
        /// cross-contract call. The subscription contract uses this to avoid
        /// repeating the authorization check and balance read/write for each
        /// leg.
        ///
        /// `legs` is a vector of `(to, amount)` pairs. The first amount must
        /// be positive; subsequent amounts may be zero (they are skipped). The
        /// sum of all amounts is checked against the subscriber's spendable
        /// balance and spend limit exactly once.
        ///
        /// # Auth
        /// Requires authorization from the registered `subscription` contract.
        ///
        /// # Events
        /// Emits one [`Debit`] per non-zero leg, with balances reflecting the
        /// running total after each leg (matching what sequential `debit`
        /// calls would produce).
        ///
        /// # Errors
        /// Returns [`Error::SubscriptionNotSet`] if no subscription contract is
        /// set, [`Error::InvalidAmount`] if `legs` is empty, the first amount
        /// is not positive, or any amount is negative, [`Error::AmountOverflow`]
        /// if the sum overflows `i128`, or [`Error::InsufficientBalance`] if
        /// the total exceeds the unreserved balance plus this mandate's reserve.
        #[allow(clippy::too_many_arguments)]
        pub fn debit_multi_mandate(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            legs: soroban_sdk::Vec<(Address, i128)>,
        ) -> Result<(), Error> {
            // Each leg's recipient is checked in `do_debit_multi`.
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            Self::require_not_paused(&env)?;
            Self::do_debit_multi(&env, &user, &token, Some(mandate_id), legs)
        }

        /// Earmark `amount` of the subscriber's `token` balance for one
        /// mandate (#295), replacing any reserve it already had. `0` releases
        /// the reserve.
        ///
        /// While reserved, those funds can be spent only by `mandate_id`'s
        /// own charges (through `debit_mandate` / `debit_split_mandate`, which
        /// draw the reserve down first). Other mandates' debits, plain
        /// `debit`/`debit_split`, `withdraw` and `withdraw_all` see only the
        /// unreserved balance. The subscriber can release a reserve at any
        /// time, so a reserve never traps funds.
        ///
        /// The vault does not know mandates: `mandate_id` is the subscription
        /// contract's id, which that contract passes on every mandate debit.
        /// Reserving for an id that is not the subscriber's own mandate only
        /// ever withholds the subscriber's money from themselves.
        ///
        /// # Auth
        /// Requires authorization from `user`.
        ///
        /// # Events
        /// Emits [`ReserveSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount < 0`,
        /// [`Error::ReserveExceedsBalance`] if the subscriber's total reserve
        /// for `token` would exceed their balance, or
        /// [`Error::ReserveCapExceeded`] if it would exceed the deploy-time cap
        /// (#348). Reducing or releasing a reserve is always allowed.
        pub fn set_reserve(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            if amount < 0 {
                return Err(Error::InvalidAmount);
            }

            let total = Self::read_reserved_total(&env, &user, &token);
            // An entry the running total does not account for (one stored before
            // the reserve list existed, and left behind when a full exit cleared
            // the listed reserves) must not subtract from the total (#443).
            let old =
                Self::counted_reserve(Self::read_reserved(&env, &user, &token, mandate_id), total);
            let new_total = (total - old)
                .checked_add(amount)
                .ok_or(Error::ReserveExceedsBalance)?;
            let balance = Self::read_balance(&env, &user, &token);
            if new_total > balance {
                return Err(Error::ReserveExceedsBalance);
            }
            // The cap only blocks a reservation that grows the total: a
            // subscriber must always be able to reduce or release a reserve,
            // even when the balance has since fallen below an existing total.
            if new_total > total && new_total > Self::reserve_cap(&env, balance) {
                return Err(Error::ReserveCapExceeded);
            }

            Self::write_reserved(&env, &user, &token, mandate_id, amount);
            Self::write_reserved_total(&env, &user, &token, new_total);

            ReserveSet {
                user,
                token,
                mandate_id,
                amount,
                reserved_total: new_total,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Replace several mandate reserves while writing the aggregate
        /// reserved total only once. Entries are validated before any write.
        ///
        /// Duplicate mandate IDs are rejected; callers should supply the final
        /// desired amount for each mandate exactly once.
        ///
        /// # Auth
        /// Requires authorization from `user`.
        ///
        /// # Events
        /// Emits one [`ReserveSet`] per update, in input order.
        ///
        /// # Errors
        /// Returns [`Error::EmptyReserveBatch`] for an empty batch,
        /// [`Error::ReserveBatchTooLarge`] above [`MAX_RESERVE_UPDATES`],
        /// [`Error::DuplicateReserve`] for repeated mandate IDs,
        /// [`Error::InvalidAmount`] for a negative amount, or
        /// [`Error::ReserveExceedsBalance`] if the resulting aggregate exceeds
        /// the user's balance.
        pub fn set_reserves(
            env: Env,
            user: Address,
            token: Address,
            updates: Vec<ReserveUpdate>,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            if updates.is_empty() {
                return Err(Error::EmptyReserveBatch);
            }
            if updates.len() > MAX_RESERVE_UPDATES {
                return Err(Error::ReserveBatchTooLarge);
            }

            let mut planned: Vec<(u64, i128, i128)> = Vec::new(&env);
            let mut seen = soroban_sdk::Map::<u64, bool>::new(&env);
            let initial_total = Self::read_reserved_total(&env, &user, &token);
            let mut new_total = initial_total;
            for i in 0..updates.len() {
                let update = updates.get(i).unwrap();
                if update.amount < 0 {
                    return Err(Error::InvalidAmount);
                }
                if seen.contains_key(update.mandate_id) {
                    return Err(Error::DuplicateReserve);
                }
                seen.set(update.mandate_id, true);
                let old = Self::counted_reserve(
                    Self::read_reserved(&env, &user, &token, update.mandate_id),
                    new_total,
                );
                new_total = new_total
                    .checked_sub(old)
                    .and_then(|total| total.checked_add(update.amount))
                    .ok_or(Error::ReserveExceedsBalance)?;
                planned.push_back((update.mandate_id, old, update.amount));
            }
            if new_total > Self::read_balance(&env, &user, &token) {
                return Err(Error::ReserveExceedsBalance);
            }

            let mut event_total = initial_total;
            for (mandate_id, old, amount) in planned.iter() {
                event_total = (event_total - old) + amount;
                Self::write_reserved(&env, &user, &token, mandate_id, amount);
                ReserveSet {
                    user: user.clone(),
                    token: token.clone(),
                    mandate_id,
                    amount,
                    reserved_total: event_total,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Self::write_reserved_total(&env, &user, &token, new_total);
            Ok(())
        }

        /// The reserve `user` earmarked for `mandate_id` in `token`. 0 when
        /// none is set.
        pub fn reserved(env: Env, user: Address, token: Address, mandate_id: u64) -> i128 {
            Self::read_reserved(&env, &user, &token, mandate_id)
        }

        /// Total reserved by `user` in `token` across every mandate.
        pub fn reserved_total(env: Env, user: Address, token: Address) -> i128 {
            Self::read_reserved_total(&env, &user, &token)
        }

        /// The largest share of a subscriber's balance that may be reserved,
        /// in basis points, as fixed when this vault was deployed (#348).
        pub fn reserve_cap_bps(env: Env) -> u32 {
            Self::read_reserve_cap_bps(&env)
        }

        /// The part of `user`'s `token` balance not reserved for any mandate:
        /// what `withdraw` and non-mandate debits can reach.
        pub fn unreserved_balance(env: Env, user: Address, token: Address) -> i128 {
            Self::read_balance(&env, &user, &token) - Self::read_reserved_total(&env, &user, &token)
        }

        /// A subscriber's total committed balance (locked for active mandates)
        /// versus the part that is freely withdrawable.
        ///
        /// `committed` is `reserved_total(user, token)`: the sum of every
        /// per-mandate reserve still held. A mandate that was cancelled and had
        /// its reserve released with `set_reserve(..., 0)` contributes `0`, so
        /// inactive/cancelled mandates are excluded. `free` is
        /// `balance.saturating_sub(committed)`, so it can never underflow even
        /// if `committed` ever exceeds `balance` (defensive; `set_reserve`
        /// keeps `reserved_total <= balance`).
        ///
        /// This is a read-only view: it changes no state and emits no events.
        pub fn committed_vs_free_balance(
            env: Env,
            user: Address,
            token: Address,
        ) -> CommittedVsFreeBalance {
            let balance = Self::read_balance(&env, &user, &token);
            let committed = Self::read_reserved_total(&env, &user, &token);
            CommittedVsFreeBalance {
                committed,
                free: balance.saturating_sub(committed),
            }
        }

        /// Whether `debit_mandate(user, token, mandate_id, _, amount)` would
        /// succeed right now on balance and spend-limit grounds: the
        /// unreserved balance plus the mandate's reserve covers `amount`, and
        /// the subscriber's spend limit has room for it. Reads storage only.
        ///
        /// The subscription contract uses this to prove on chain that a due
        /// charge would fail before flagging it (#296).
        pub fn can_debit(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            amount: i128,
        ) -> bool {
            if amount <= 0 {
                return false;
            }
            let spendable = Self::spendable(&env, &user, &token, Some(mandate_id));
            spendable >= amount && Self::spend_window(&env, &user, &token, amount).is_ok()
        }

        /// The most `debit_mandate` could take for `mandate_id` right now: the
        /// unreserved balance plus the mandate's own reserve, limited by what
        /// is left of the subscriber's spend limit. Never negative.
        ///
        /// The subscription contract sizes partial charges with this (#429).
        pub fn debitable(env: Env, user: Address, token: Address, mandate_id: u64) -> i128 {
            let spendable = Self::spendable(&env, &user, &token, Some(mandate_id));
            Self::spend_limit_left(&env, &user, &token)
                .map_or(spendable, |left| spendable.min(left))
                .max(0)
        }

        /// Length of the fee-free exit window after a deposit, in ledgers
        /// (#430). 0 means there is none.
        pub fn cooldown_ledgers(env: Env) -> u32 {
            Self::read_cooldown_ledgers(&env)
        }

        /// Ledger sequence at which `user`'s current exit window for `token`
        /// closes (#430), or 0 when none is open.
        pub fn cooldown_ends_at(env: Env, user: Address, token: Address) -> u32 {
            let ends_at = Self::read_cooldown_ends_at(&env, &user, &token);
            if env.ledger().sequence() < ends_at {
                ends_at
            } else {
                0
            }
        }

        /// Total balance of `user` in `token` held in the vault, reserved or
        /// not. See `unreserved_balance` for the part outside every reserve.
        pub fn balance(env: Env, user: Address, token: Address) -> i128 {
            Self::read_balance(&env, &user, &token)
        }

        /// The balance `user` held in `token` at `ledger`, from the newest
        /// snapshot taken at or before it (#481), or `None` when no snapshot
        /// reaches that far back: snapshots were disabled, the pair had not
        /// changed balance yet, or the snapshot has expired or been pruned.
        ///
        /// This is the balance as of that snapshot, not a reconstruction of
        /// every movement since: between snapshots the balance may have
        /// moved and come back. [`Vault::balance_snapshot_at`] also reports
        /// the ledger the answer was actually taken at.
        pub fn get_balance_at(
            env: Env,
            user: Address,
            token: Address,
            ledger: u32,
        ) -> Option<i128> {
            Self::balance_snapshot_at(env, user, token, ledger).map(|snapshot| snapshot.balance)
        }

        /// The newest balance snapshot of (user, token) taken at or before
        /// `ledger` (#481), with the ledger it was taken at, or `None` when
        /// there is none. See [`Vault::get_balance_at`].
        pub fn balance_snapshot_at(
            env: Env,
            user: Address,
            token: Address,
            ledger: u32,
        ) -> Option<BalanceSnapshot> {
            let snapshots: Vec<BalanceSnapshot> = env
                .storage()
                .temporary()
                .get(&DataKey::BalanceSnapshots(user, token))?;
            // Oldest first, so the answer is the last one not past `ledger`.
            let mut found = None;
            for snapshot in snapshots.iter() {
                if snapshot.ledger > ledger {
                    break;
                }
                found = Some(snapshot);
            }
            found
        }

        /// Balances of `user` for each token in `tokens`, in the same order as
        /// `tokens`. Missing entries are returned as 0. Fails with
        /// `TooManyTokens` when `tokens` contains more than 20 entries (#38).
        pub fn balances(env: Env, user: Address, tokens: Vec<Address>) -> Result<Vec<i128>, Error> {
            payflow_common::validate_address(&env, &user, Error::ZeroAddress)?;
            payflow_common::validate_address_list(&env, &tokens, Error::ZeroAddress)?;
            if tokens.len() > MAX_BALANCES_PER_CALL {
                return Err(Error::TooManyTokens);
            }
            let mut out = Vec::new(&env);
            for token in tokens.iter() {
                out.push_back(Self::read_balance(&env, &user, &token));
            }
            Ok(out)
        }

        /// Amount the subscriber would need to deposit for `periods` charges
        /// of `charge_amount` each under `mandate_id`.
        ///
        /// The available amount includes the mandate's own reserve and
        /// unreserved funds, but excludes reserves belonging to other mandates.
        /// Pass the mandate's frozen per-charge amount. This view does not
        /// change state or check the mandate's lifecycle or charge caps.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `charge_amount` is not positive,
        /// or [`Error::AmountOverflow`] if the target total overflows `i128`.
        pub fn top_up_target(
            env: Env,
            user: Address,
            token: Address,
            mandate_id: u64,
            charge_amount: i128,
            periods: u32,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            if charge_amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let target = charge_amount
                .checked_mul(i128::from(periods))
                .ok_or(Error::AmountOverflow)?;
            let available = Self::spendable(&env, &user, &token, Some(mandate_id));
            Ok(target.saturating_sub(available).max(0))
        }

        /// Whether the token allowlist is enforced. True while a non-empty
        /// allowlist (#421) is configured, or while the legacy per-token
        /// allowlist switch is on. Off by default.
        pub fn allowlist_enabled(env: Env) -> bool {
            Self::allowlist_on(&env) || !Self::read_allowed_tokens(&env).is_empty()
        }

        /// Whether `token` is on the allowlist. When a non-empty allowlist
        /// (#421) is configured it is authoritative; otherwise the legacy
        /// per-token flag is read (absent means not allowed).
        pub fn token_allowed(env: Env, token: Address) -> bool {
            let list = Self::read_allowed_tokens(&env);
            if !list.is_empty() {
                return Self::list_contains(&list, &token);
            }
            Self::token_on(&env, &token)
        }

        /// Whether `user` may deposit `token` into the vault. Returns `true`
        /// when no allowlist restricts deposits, or when `token` is on the
        /// active allowlist. This is a convenience view so callers do not
        /// need to read both `allowlist_enabled` and `token_allowed`.
        pub fn can_deposit(env: Env, user: Address, token: Address) -> bool {
            // The user parameter is accepted for API symmetry with `deposit`
            // and `deposit_cap`; the allowlist does not gate by user.
            let _ = user;
            Self::token_permitted(&env, &token)
        }

        /// Register or unregister a peer vault contract that may call
        /// `credit_from_vault` on this vault (#485). The destination vault
        /// only accepts credits from peer vaults its own admin has trusted,
        /// and registration enforces the same-owner rule: the peer's admin
        /// must match this vault's admin.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::ZeroAddress`] if `vault` is the zero address,
        /// [`Error::InvalidAddress`] if `vault` is this vault contract, or
        /// [`Error::VaultOwnerMismatch`] if `vault` has a different admin.
        pub fn set_trusted_vault(env: Env, vault: Address, trusted: bool) -> Result<(), Error> {
            payflow_common::validate_address(&env, &vault, Error::ZeroAddress)?;
            if vault == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            let admin = Self::require_admin(&env)?;

            let key = DataKey::TrustedVault(vault.clone());
            let p = env.storage().persistent();
            if trusted {
                // Read the peer's admin now, while there is no call stack
                // between the two vaults. Re-entry is not allowed on Soroban.
                if crate::VaultClient::new(&env, &vault).admin() != admin {
                    return Err(Error::VaultOwnerMismatch);
                }
                p.set(&key, &admin);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            } else {
                p.remove(&key);
            }
            Ok(())
        }

        /// Whether `vault` is trusted to credit balances in this vault (#485).
        pub fn trusted_vault(env: Env, vault: Address) -> bool {
            Self::is_trusted_vault(&env, &vault)
        }

        /// Move `user`'s funds from this vault contract to another vault
        /// contract owned by the same admin, in one atomic call (#485).
        ///
        /// The owner authorizes once: this entry point debits the balance and
        /// calls `credit_from_vault` on the destination, which pulls the tokens
        /// from this vault and credits `user` only after verifying the exact
        /// amount arrived (#212). If any step fails the whole invocation
        /// reverts, so funds never leave without being credited. The
        /// destination must trust this vault through
        /// [`Vault::set_trusted_vault`].
        ///
        /// # Auth
        /// Requires authorization from `user`. Above the large-withdrawal
        /// threshold, a `user` with a co-signer also needs the co-signer's
        /// authorization for this exact call (#433).
        ///
        /// # Events
        /// Emits [`VaultTransfer`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::InsufficientBalance`] if `amount` exceeds the user's
        /// unreserved balance, [`Error::BelowMinBalance`] if the transfer
        /// would leave less than [`Vault::min_balance`],
        /// [`Error::VaultOwnerMismatch`] if `to_vault` has a different admin,
        /// or [`Error::InvalidAddress`] if `to_vault` is this vault.
        pub fn transfer_between_vaults(
            env: Env,
            user: Address,
            token: Address,
            to_vault: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&user, &token, &to_vault],
                Error::ZeroAddress,
            )?;
            user.require_auth();
            if to_vault == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let own_admin: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            let dest = crate::VaultClient::new(&env, &to_vault);
            if dest.admin() != own_admin {
                return Err(Error::VaultOwnerMismatch);
            }

            Self::require_cosigner_for(&env, &user, amount);
            let balance = Self::read_balance(&env, &user, &token);
            let new_balance = Self::do_withdraw(&env, &user, &token, balance, amount)?;
            let from_vault = env.current_contract_address();

            // The destination pulls the tokens in `credit_from_vault` with
            // `token.transfer(from_vault, destination, amount)`, which is a
            // deeper call than this contract's direct invocation of the
            // destination. Authorize exactly that transfer for the current
            // contract before calling the destination (#212).
            let transfer_args: Vec<soroban_sdk::Val> =
                (from_vault.clone(), to_vault.clone(), amount).into_val(&env);
            env.authorize_as_current_contract(soroban_sdk::vec![
                &env,
                InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: token.clone(),
                        fn_name: Symbol::new(&env, "transfer"),
                        args: transfer_args,
                    },
                    sub_invocations: soroban_sdk::vec![&env],
                }),
            ]);

            let to_balance = dest.credit_from_vault(&from_vault, &user, &token, &amount);

            VaultTransfer {
                user,
                token,
                from_vault,
                to_vault,
                amount,
                from_balance: new_balance,
                to_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Credit `user`'s balance in this vault for tokens sent by a trusted
        /// peer vault (#485). Called by the source vault inside
        /// [`Vault::transfer_between_vaults`]; requires the caller to be a
        /// registered peer vault with the same admin/owner as this vault.
        ///
        /// The tokens are pulled from `from_vault` inside this call with
        /// [`Vault::transfer_in`], which requires the source vault to have
        /// pre-authorized its own nested token transfer (#212). The balance is
        /// written only after the vault's token balance grows by exactly
        /// `amount`, so a trusted contract cannot mint an unbacked balance that
        /// could be withdrawn from other subscribers' deposits.
        ///
        /// # Auth
        /// Requires authorization from `from_vault`, which must be a trusted
        /// vault contract sharing this vault's admin. The source vault must
        /// also pre-authorize the nested token transfer when it calls this
        /// entry point.
        ///
        /// # Events
        /// Emits no events; the source vault emits [`VaultTransfer`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::VaultOwnerMismatch`] if `from_vault` has a different
        /// admin, [`Error::VaultNotTrusted`] if `from_vault` was not trusted
        /// with [`Vault::set_trusted_vault`], [`Error::DepositCapExceeded`] if
        /// the credit would exceed the subscriber's cap,
        /// [`Error::AmountOverflow`] if the balance would overflow, or
        /// [`Error::UnexpectedTransferAmount`] if the token did not deliver the
        /// exact amount.
        pub fn credit_from_vault(
            env: Env,
            from_vault: Address,
            user: Address,
            token: Address,
            amount: i128,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&from_vault, &user, &token],
                Error::ZeroAddress,
            )?;
            from_vault.require_auth();
            if from_vault == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let own_admin: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            let Some(trusted_owner) = Self::trusted_vault_owner(&env, &from_vault) else {
                return Err(Error::VaultNotTrusted);
            };
            if trusted_owner != own_admin {
                return Err(Error::VaultOwnerMismatch);
            }

            let new_balance = Self::read_balance(&env, &user, &token)
                .checked_add(amount)
                .ok_or(Error::AmountOverflow)?;
            let cap = Self::read_deposit_cap(&env, &user, &token);
            if cap > 0 && new_balance > cap {
                return Err(Error::DepositCapExceeded);
            }

            // Pull the tokens from the source vault and verify the exact
            // amount arrived before crediting anything (#212). Without this,
            // a same-admin trusted contract could credit an unbacked balance
            // and withdraw it from other subscribers' deposits.
            Self::transfer_in(&env, &token, &from_vault, amount)?;

            Self::write_balance(&env, &user, &token, new_balance);
            Self::start_cooldown(&env, &user, &token);
            Ok(new_balance)
        }

        /// Address of the subscription contract currently allowed to debit funds.
        pub fn subscription(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Subscription, Error::SubscriptionNotSet)
        }

        /// Propose handing the admin role to `new_admin` (#238).
        ///
        /// This is step one of a two-step handover. The current admin keeps
        /// the role until `new_admin` accepts with `accept_admin`; proposing
        /// alone changes no authority, so a mistyped or hostile proposal can
        /// be replaced before anyone accepts it. A later proposal to another
        /// address overwrites the pending one.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::ZeroAddress)?;
            let current: Address = Self::admin(env.clone())?;
            current.require_auth();

            env.storage()
                .instance()
                .set(&DataKey::PendingAdmin, &new_admin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Accept a pending admin handover (#238). Step two of the handshake:
        /// only the address the current admin proposed may accept, and the
        /// role moves only when it does. The pending proposal is consumed, so
        /// a second accept by the same address fails.
        ///
        /// # Auth
        /// Requires authorization from `new_admin`.
        ///
        /// # Errors
        /// Returns [`Error::PendingAdminNotFound`] if no handover is pending,
        /// or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
        /// successor.
        pub fn accept_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::ZeroAddress)?;
            new_admin.require_auth();

            let pending: Address = env
                .storage()
                .instance()
                .get(&DataKey::PendingAdmin)
                .ok_or(Error::PendingAdminNotFound)?;
            if pending != new_admin {
                return Err(Error::NotPendingAdmin);
            }

            env.storage().instance().set(&DataKey::Admin, &new_admin);
            env.storage().instance().remove(&DataKey::PendingAdmin);
            // A new owner must not be immediately removable by a recovery the
            // previous owner left pending.
            env.storage().instance().remove(&DataKey::PendingRecovery);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Admin address configured for this vault.
        pub fn admin(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)
        }

        /// Start a social recovery of the vault owner role (#506).
        ///
        /// `signers` must contain at least the threshold of distinct recovery
        /// addresses configured at deployment, and every one of them must
        /// authorize this call. The request records `new_owner` and the Unix
        /// timestamp after which [`Vault::complete_recovery`] may transfer
        /// ownership. A new request replaces any pending one and restarts the
        /// delay. The current owner can cancel during the delay with
        /// [`Vault::cancel_recovery`].
        ///
        /// # Auth
        /// Requires authorization from every address in `signers`.
        ///
        /// # Events
        /// Emits [`RecoveryInitiated`].
        ///
        /// # Errors
        /// Returns [`Error::RecoveryNotConfigured`] if no recovery addresses
        /// were configured at deployment, [`Error::InvalidAddress`] if
        /// `new_owner` is the current owner, this vault, or the zero address,
        /// [`Error::InsufficientRecoverySignatures`] if `signers` has fewer
        /// entries than the threshold, [`Error::DuplicateRecoverySigner`] if a
        /// signer appears twice, or [`Error::NotRecoveryAddress`] if any
        /// signer is not a configured recovery address.
        pub fn initiate_recovery(
            env: Env,
            signers: Vec<Address>,
            new_owner: Address,
        ) -> Result<(), Error> {
            let config = Self::read_recovery_config(&env).ok_or(Error::RecoveryNotConfigured)?;
            let owner: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;

            Self::require_recipient(&env, &new_owner)?;
            if new_owner == owner || new_owner == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            if signers.len() < config.threshold {
                return Err(Error::InsufficientRecoverySignatures);
            }

            // Validate every signer before collecting any authorization so a
            // bad entry in the list fails without depending on auth state.
            let mut seen = soroban_sdk::Map::<Address, bool>::new(&env);
            for signer in signers.iter() {
                if seen.contains_key(signer.clone()) {
                    return Err(Error::DuplicateRecoverySigner);
                }
                if !config.addresses.contains(&signer) {
                    return Err(Error::NotRecoveryAddress);
                }
                seen.set(signer, true);
            }
            for signer in signers.iter() {
                signer.require_auth();
            }

            let execute_after = env.ledger().timestamp().saturating_add(config.delay_secs);
            env.storage().instance().set(
                &DataKey::PendingRecovery,
                &PendingRecovery {
                    new_owner: new_owner.clone(),
                    execute_after,
                },
            );
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            RecoveryInitiated {
                owner,
                new_owner,
                execute_after,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Complete a pending social recovery after its delay has elapsed
        /// (#506). Transfers the vault owner role to the `new_owner` recorded
        /// by [`Vault::initiate_recovery`] and clears any pending admin
        /// handover, so an old proposal cannot resurface after the recovery.
        ///
        /// Permissionless once the delay has passed: the M-of-N signatures
        /// were already checked when the recovery started, so anyone can
        /// trigger completion.
        ///
        /// # Events
        /// Emits [`RecoveryCompleted`].
        ///
        /// # Errors
        /// Returns [`Error::NoPendingRecovery`] if no recovery is pending, or
        /// [`Error::RecoveryDelayNotElapsed`] if the delay has not passed yet.
        pub fn complete_recovery(env: Env) -> Result<(), Error> {
            let pending: PendingRecovery = env
                .storage()
                .instance()
                .get(&DataKey::PendingRecovery)
                .ok_or(Error::NoPendingRecovery)?;
            if env.ledger().timestamp() < pending.execute_after {
                return Err(Error::RecoveryDelayNotElapsed);
            }

            let old_owner: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            env.storage()
                .instance()
                .set(&DataKey::Admin, &pending.new_owner);
            env.storage().instance().remove(&DataKey::PendingRecovery);
            env.storage().instance().remove(&DataKey::PendingAdmin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            RecoveryCompleted {
                old_owner,
                new_owner: pending.new_owner,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Cancel a pending social recovery during its delay (#506). Only the
        /// current vault owner may cancel, so the owner can stop a recovery
        /// they did not request while their key is still available.
        ///
        /// # Auth
        /// Requires authorization from the current vault owner.
        ///
        /// # Events
        /// Emits [`RecoveryCancelled`].
        ///
        /// # Errors
        /// Returns [`Error::NoPendingRecovery`] if no recovery is pending.
        pub fn cancel_recovery(env: Env) -> Result<(), Error> {
            let owner = Self::require_admin(&env)?;
            if !env.storage().instance().has(&DataKey::PendingRecovery) {
                return Err(Error::NoPendingRecovery);
            }
            env.storage().instance().remove(&DataKey::PendingRecovery);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            RecoveryCancelled { owner, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// The social-recovery configuration fixed at deployment, or `None`
        /// when recovery is disabled (#506).
        pub fn recovery_config(env: Env) -> Option<RecoveryConfig> {
            Self::read_recovery_config(&env)
        }

        /// The recovery request waiting for its delay, if any (#506).
        pub fn pending_recovery(env: Env) -> Option<PendingRecovery> {
            env.storage().instance().get(&DataKey::PendingRecovery)
        }

        /// Replace this contract's wasm with code at `new_wasm_hash`. Only the
        /// admin may upgrade; persistent state is untouched. (From #158.)
        ///
        /// Records the upgrade in the contract's upgrade history, which can be
        /// queried via `upgrade_history` for transparency.
        ///
        /// Once an admin multisig is configured (#478), this direct entry point
        /// returns [`Error::MultisigRequired`]; use `propose_admin_op` and
        /// `approve_admin_op` instead.
        /// # Role
        /// **admin** (#424).
        pub fn upgrade_wasm(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
            let admin: Address = Self::require_admin_for_direct(&env)?;
            Self::apply_upgrade_wasm(&env, admin, new_wasm_hash)
        }

        /// Configure the admin multisig signer set and execution threshold
        /// (#478).
        ///
        /// Bootstrap-only: before signers are configured, the current admin may
        /// call this once to turn on M-of-N approvals. After that, changing the
        /// signer set or threshold must go through the multisig itself, using
        /// [`AdminOperation::SetAdminSigners`], so a compromised single key
        /// cannot disable the multisig.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Events
        /// Emits [`AdminSignersSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::MultisigRequired`] if signers are already configured,
        /// [`Error::InvalidAdminSigners`] if `signers` is empty, larger than
        /// `MAX_ADMIN_SIGNERS`, or has duplicates, or
        /// [`Error::InvalidAdminThreshold`] if `threshold` is zero or exceeds
        /// the number of signers.
        pub fn configure_admin_signers(
            env: Env,
            signers: soroban_sdk::Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let admin: Address = Self::require_admin(&env)?;
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::validate_admin_signers(&env, &signers, threshold)?;
            Self::store_admin_signers(&env, &signers, threshold);

            AdminSignersSet {
                admin,
                signers,
                threshold,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Signer addresses that may propose and approve admin operations
        /// (#478). Empty while the multisig is not configured.
        pub fn admin_signers(env: Env) -> soroban_sdk::Vec<Address> {
            env.storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| soroban_sdk::Vec::new(&env))
        }

        /// Number of distinct approvals required by the admin multisig (#478).
        /// Zero while the multisig is not configured.
        pub fn admin_threshold(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        /// Propose a critical admin operation (#478).
        ///
        /// `proposer` must be one of the configured signers. Their signature
        /// counts as the first approval. When the threshold is met immediately
        /// (for example threshold 1), the operation executes in this call;
        /// otherwise it is stored as pending until enough distinct signers
        /// approve it with [`approve_admin_op`](Self::approve_admin_op).
        ///
        /// # Auth
        /// Requires authorization from `proposer`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when the threshold is met in this
        /// call, or [`AdminOperationProposed`] when it stays pending.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `proposer` is not a signer, or
        /// [`Error::AdminOpIdOverflow`] if the operation id counter overflows.
        pub fn propose_admin_op(
            env: Env,
            proposer: Address,
            operation: AdminOperation,
        ) -> Result<u64, Error> {
            proposer.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &proposer)?;

            let op_id = Self::read_next_admin_op_id(&env)?;
            let next_id = op_id.checked_add(1).ok_or(Error::AdminOpIdOverflow)?;
            env.storage()
                .instance()
                .set(&DataKey::NextAdminOpId, &next_id);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            let threshold = Self::read_admin_threshold(&env);
            if threshold <= 1 {
                Self::execute_admin_operation(&env, &proposer, operation)?;
                AdminOperationExecuted {
                    executor: proposer,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                let mut approvals = soroban_sdk::Vec::new(&env);
                approvals.push_back(proposer.clone());
                let pending = PendingOperation {
                    id: op_id,
                    proposer: proposer.clone(),
                    operation: operation.clone(),
                    approvals,
                };
                Self::write_pending_admin_op(&env, &pending);
                AdminOperationProposed {
                    proposer,
                    op_id,
                    operation,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(op_id)
        }

        /// Approve a pending admin operation (#478).
        ///
        /// Each configured signer may approve once. When the distinct approval
        /// count reaches the configured threshold, the operation executes and
        /// the pending record is removed; otherwise the approval is stored and
        /// the operation remains pending.
        ///
        /// # Auth
        /// Requires authorization from `approver`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when this approval meets the
        /// threshold, or [`AdminOperationApproved`] otherwise.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `approver` is not a signer,
        /// [`Error::PendingAdminOpNotFound`] if no pending operation has that
        /// id, or [`Error::AdminOpAlreadyApproved`] if `approver` already
        /// approved it.
        pub fn approve_admin_op(
            env: Env,
            approver: Address,
            op_id: u64,
        ) -> Result<(), Error> {
            approver.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &approver)?;

            let key = DataKey::PendingAdminOp(op_id);
            let mut pending: PendingOperation =
                load_or_err(&env, &key, Error::PendingAdminOpNotFound)?;
            for existing in pending.approvals.iter() {
                if existing == approver {
                    return Err(Error::AdminOpAlreadyApproved);
                }
            }
            pending.approvals.push_back(approver.clone());
            let approvals_count = pending.approvals.len();

            if approvals_count >= Self::read_admin_threshold(&env) {
                env.storage().persistent().remove(&key);
                Self::execute_admin_operation(&env, &approver, pending.operation)?;
                AdminOperationExecuted {
                    executor: approver,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                env.storage().persistent().set(&key, &pending);
                env.storage()
                    .persistent()
                    .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                AdminOperationApproved {
                    approver,
                    op_id,
                    approvals: approvals_count,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(())
        }

        /// Read a pending admin operation by id (#478), or `None` if it has
        /// executed or never existed.
        pub fn pending_admin_op(env: Env, op_id: u64) -> Option<PendingOperation> {
            env.storage()
                .persistent()
                .get(&DataKey::PendingAdminOp(op_id))
        }

        /// The id the next proposed admin operation will receive (#478).
        pub fn next_admin_op_id(env: Env) -> Result<u64, Error> {
            Self::read_next_admin_op_id(&env)
        }

        /// Record an upgrade in the contract's upgrade history.
        fn record_upgrade(env: &Env, wasm_hash: BytesN<32>) {
            let version = String::from_str(env, env!("CARGO_PKG_VERSION"));
            let ledger = env.ledger().sequence();
            let record = UpgradeRecord {
                version,
                ledger,
                wasm_hash,
            };
            let key = DataKey::UpgradeHistory;
            let mut history: soroban_sdk::Vec<UpgradeRecord> = env
                .storage()
                .persistent()
                .get(&key)
                .unwrap_or_else(|| soroban_sdk::Vec::new(env));
            history.push_back(record);
            env.storage().persistent().set(&key, &history);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Get the contract's upgrade history.
        ///
        /// Returns a vector of upgrade records, oldest first. Each record
        /// contains the version, ledger sequence, and wasm hash. The initial
        /// deployment is not recorded; only explicit upgrades via `upgrade_wasm`
        /// appear here.
        pub fn upgrade_history(env: Env) -> soroban_sdk::Vec<UpgradeRecord> {
            env.storage()
                .persistent()
                .get(&DataKey::UpgradeHistory)
                .unwrap_or_else(|| soroban_sdk::Vec::new(&env))
        }

        /// Set or replace a per-period ceiling on total debits for
        /// `(user, token)`, across all of the user's mandates in that token.
        /// Only the user themself can set it, and it can only make charges
        /// fail — it never moves funds and never blocks `withdraw`.
        ///
        /// `amount == 0` disables the limit and clears the window tracker.
        /// When a new limit is set, the window tracker is cleared too, so the
        /// new ceiling is judged on usage from this point on.
        pub fn set_spend_limit(
            env: Env,
            user: Address,
            token: Address,
            amount: i128,
            window_secs: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();

            if amount < 0 {
                return Err(Error::InvalidAmount);
            }
            if amount > 0 && window_secs == 0 {
                return Err(Error::InvalidWindow);
            }

            let limit_key = DataKey::SpendLimit(user.clone(), token.clone());
            let window_key = DataKey::SpendWindow(user.clone(), token.clone());
            let p = env.storage().persistent();

            if amount == 0 {
                // Disabled: drop both entries so `debit`'s unlimited path stays
                // a single miss on an absent key.
                p.remove(&limit_key);
                p.remove(&window_key);
                return Ok(());
            }

            let limit = SpendLimit {
                amount,
                window_secs,
            };
            p.set(&limit_key, &limit);
            p.extend_ttl(&limit_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            // Clear the tracker: the new limit starts counting fresh.
            p.remove(&window_key);
            Ok(())
        }

        /// The user's stored spending limit. `amount == 0` means no limit.
        pub fn spend_limit(env: Env, user: Address, token: Address) -> SpendLimit {
            env.storage()
                .persistent()
                .get(&DataKey::SpendLimit(user, token))
                .unwrap_or(SpendLimit {
                    amount: 0,
                    window_secs: 0,
                })
        }

        /// Set the balance of `token` below which a charge raises a
        /// [`LowBalance`] alert for `user` (#472).
        ///
        /// The alert is informational: it never blocks a charge or a
        /// withdrawal and moves no funds. The vault cannot pull a top-up
        /// itself, so a keeper or frontend watching for the event prompts the
        /// subscriber to deposit. The balance compared is the full balance,
        /// reserves included, as reported by `balance`.
        ///
        /// Calling it again replaces the threshold; 0 disables the alert.
        ///
        /// # Auth
        /// Requires authorization from `user`.
        ///
        /// # Events
        /// Emits [`LowBalanceThresholdSet`]. Setting a threshold above the
        /// current balance raises no alert until the next charge.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `threshold < 0`.
        pub fn set_low_balance_threshold(
            env: Env,
            user: Address,
            token: Address,
            threshold: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(&env, &[&user, &token], Error::ZeroAddress)?;
            user.require_auth();
            if threshold < 0 {
                return Err(Error::InvalidAmount);
            }

            let key = DataKey::LowBalanceThreshold(user.clone(), token.clone());
            let p = env.storage().persistent();
            if threshold == 0 {
                p.remove(&key);
            } else {
                p.set(&key, &threshold);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            LowBalanceThresholdSet {
                user,
                token,
                threshold,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The balance below which a charge raises a [`LowBalance`] alert for
        /// `(user, token)` (#472). 0 means no alert is set.
        pub fn low_balance_threshold(env: Env, user: Address, token: Address) -> i128 {
            env.storage()
                .persistent()
                .get(&DataKey::LowBalanceThreshold(user, token))
                .unwrap_or(0)
        }

        /// Release all per-mandate reserves held for `subscriber` in `token`
        /// (#341), making their full vault balance withdrawable when a merchant
        /// becomes unresponsive.
        ///
        /// Moves no tokens out of the vault — the admin still has no path to
        /// user funds — and emits [`EmergencyWithdraw`] with the total released
        /// reserve amount.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits [`EmergencyWithdraw`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn emergency_withdraw(
            env: Env,
            subscriber: Address,
            token: Address,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(&env, &[&subscriber, &token], Error::ZeroAddress)?;
            Self::require_admin_for_direct(&env)?;
            Self::apply_emergency_withdraw(&env, subscriber, token)
        }

        /// Activate the emergency pause (#204). While paused, all debit
        /// operations (`debit`, `debit_split`, `debit_split_mandate`,
        /// `debit_multi_mandate`) are blocked, but subscriber withdrawals
        /// (`withdraw`, `withdraw_to`, `withdraw_all`, `sweep_dust`) continue to work, and
        /// admin controls are unaffected.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits [`PausedEvent`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::AlreadyPaused`] if the vault is already paused.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn pause(env: Env, admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            if Self::read_paused(&env) {
                return Err(Error::AlreadyPaused);
            }
            env.storage().instance().set(&DataKey::Paused, &true);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            PausedEvent { admin, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// Deactivate the emergency pause (#204), re-enabling debit
        /// operations.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits [`UnpausedEvent`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::NotAdmin`] if `admin` is not the configured admin, or
        /// [`Error::NotPaused`] if the vault is not paused.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn unpause(env: Env, admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::ZeroAddress)?;
            let configured: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();
            if admin != configured {
                return Err(Error::NotAdmin);
            }
            if !Self::read_paused(&env) {
                return Err(Error::NotPaused);
            }
            env.storage().instance().set(&DataKey::Paused, &false);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            UnpausedEvent { admin, version: EVENT_SCHEMA_VERSION }.publish(&env);
            Ok(())
        }

        /// Whether the vault is in emergency pause (#204). While paused,
        /// debits are blocked but subscriber withdrawals stay allowed.
        pub fn paused(env: Env) -> bool {
            Self::read_paused(&env)
        }
    }

    impl Vault {
        /// Drop every reserve `user` holds in `token` and return their sum.
        fn release_reserves(env: &Env, user: &Address, token: &Address) -> i128 {
            let released = Self::read_reserved_total(env, user, token);
            let list_key = DataKey::ReservedMandates(user.clone(), token.clone());
            let p = env.storage().persistent();
            if let Some(mandate_ids) = p.get::<_, soroban_sdk::Vec<u64>>(&list_key) {
                for mandate_id in mandate_ids.iter() {
                    p.remove(&DataKey::Reserved(user.clone(), token.clone(), mandate_id));
                }
                p.remove(&list_key);
            }
            Self::write_reserved_total(env, user, token, 0);
            released
        }

        /// The deploy-time cooldown. A vault upgraded from code without the
        /// setting uses the default.
        fn read_cooldown_ledgers(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::CooldownLedgers)
                .unwrap_or(DEFAULT_COOLDOWN_LEDGERS)
        }

        fn read_cooldown_ends_at(env: &Env, user: &Address, token: &Address) -> u32 {
            env.storage()
                .temporary()
                .get(&DataKey::CooldownEndsAt(user.clone(), token.clone()))
                .unwrap_or(0)
        }

        /// Open, or restart, the exit window that follows a deposit (#430).
        fn start_cooldown(env: &Env, user: &Address, token: &Address) {
            let cooldown = Self::read_cooldown_ledgers(env);
            if cooldown == 0 {
                return;
            }
            let key = DataKey::CooldownEndsAt(user.clone(), token.clone());
            let ends_at = env.ledger().sequence().saturating_add(cooldown);
            let t = env.storage().temporary();
            t.set(&key, &ends_at);
            t.extend_ttl(&key, cooldown, cooldown);
        }

        /// What is left of `(user, token)`'s spend limit in the window that
        /// contains now, or `None` when no limit is set.
        fn spend_limit_left(env: &Env, user: &Address, token: &Address) -> Option<i128> {
            let p = env.storage().persistent();
            let limit = p
                .get::<_, SpendLimit>(&DataKey::SpendLimit(user.clone(), token.clone()))
                .filter(|limit| limit.amount > 0)?;
            let now = env.ledger().timestamp();
            let spent = p
                .get::<_, SpendWindow>(&DataKey::SpendWindow(user.clone(), token.clone()))
                .filter(|w| now < w.start.saturating_add(limit.window_secs))
                .map_or(0, |w| w.spent);
            Some(limit.amount.saturating_sub(spent))
        }

        /// Require `user`'s co-signer to authorize this call when `amount` is
        /// above the large-withdrawal threshold (#433). A no-op when no
        /// threshold is set, the amount is within it, or `user` has no
        /// co-signer.
        fn require_cosigner_for(env: &Env, user: &Address, amount: i128) {
            let threshold = Self::read_large_withdrawal_threshold(env);
            if threshold <= 0 || amount <= threshold {
                return;
            }
            if let Some(cosigner) = Self::read_cosigner(env, user) {
                cosigner.require_auth();
            }
        }

        fn read_large_withdrawal_threshold(env: &Env) -> i128 {
            env.storage()
                .instance()
                .get(&DataKey::LargeWithdrawalThreshold)
                .unwrap_or(0)
        }

        fn read_cosigner(env: &Env, user: &Address) -> Option<Address> {
            let key = DataKey::WithdrawalCosigner(user.clone());
            let p = env.storage().persistent();
            let cosigner = p.get::<_, Address>(&key)?;
            // A live protection must not lapse through archival while the
            // subscriber is still using the vault.
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(cosigner)
        }

        /// Reject an unset transfer destination before any balance is written
        /// or any token is moved (#236).
        fn require_recipient(env: &Env, to: &Address) -> Result<(), Error> {
            payflow_common::validate_address(env, to, Error::ZeroAddress)
        }

        /// Move `amount` from `from` into the vault only if the vault's token
        /// balance grows by exactly `amount`. Returns
        /// [`Error::UnexpectedTransferAmount`] otherwise (a fee-on-transfer
        /// token, for example), which rolls the invocation back.
        fn transfer_in(
            env: &Env,
            token: &Address,
            from: &Address,
            amount: i128,
        ) -> Result<(), Error> {
            let client = token::TokenClient::new(env, token);
            let vault = env.current_contract_address();
            let before = client.balance(&vault);
            client.transfer(from, &vault, &amount);
            let received = client
                .balance(&vault)
                .checked_sub(before)
                .ok_or(Error::UnexpectedTransferAmount)?;
            if received != amount {
                return Err(Error::UnexpectedTransferAmount);
            }
            Ok(())
        }

        /// Pay `amount` to `to` only if `to`'s token balance grows by exactly
        /// `amount`. A fee-on-transfer token shortchanges the recipient, so the
        /// transfer is rolled back rather than settling a charge or withdrawal
        /// that delivered less than the contract recorded.
        fn transfer_out(
            env: &Env,
            token: &Address,
            to: &Address,
            amount: i128,
        ) -> Result<(), Error> {
            let client = token::TokenClient::new(env, token);
            let vault = env.current_contract_address();
            let before = client.balance(to);
            client.transfer(&vault, to, &amount);
            let received = client
                .balance(to)
                .checked_sub(before)
                .ok_or(Error::UnexpectedTransferAmount)?;
            if received != amount {
                return Err(Error::UnexpectedTransferAmount);
            }
            Ok(())
        }

        fn do_debit(
            env: &Env,
            user: &Address,
            token: &Address,
            mandate_id: Option<u64>,
            to: &Address,
            amount: i128,
        ) -> Result<(), Error> {
            Self::require_subscription(env)?;
            Self::require_recipient(env, to)?;

            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let new_balance = Self::spend(env, user, token, mandate_id, amount)?;

            Self::transfer_out(env, token, to, amount)?;

            Debit {
                user: user.clone(),
                token: token.clone(),
                to: to.clone(),
                amount,
                balance: new_balance,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Self::alert_low_balance(env, user, token, new_balance);
            Ok(())
        }

        /// Emit [`LowBalance`] if a charge left `balance` below the threshold
        /// the subscriber set (#472). Every debit path calls this once, after
        /// its last leg. Without a threshold it costs one absent-key read.
        fn alert_low_balance(env: &Env, user: &Address, token: &Address, balance: i128) {
            let key = DataKey::LowBalanceThreshold(user.clone(), token.clone());
            let p = env.storage().persistent();
            let Some(threshold) = p.get::<_, i128>(&key) else {
                return;
            };
            // Keep it alive for as long as the subscriber is being charged.
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            if balance < threshold {
                LowBalance {
                    user: user.clone(),
                    token: token.clone(),
                    deficit: threshold - balance,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }
        }

        #[allow(clippy::too_many_arguments)]
        fn do_debit_split(
            env: &Env,
            user: &Address,
            token: &Address,
            mandate_id: Option<u64>,
            to_a: &Address,
            amount_a: i128,
            to_b: &Address,
            amount_b: i128,
        ) -> Result<(), Error> {
            Self::require_subscription(env)?;
            Self::require_recipient(env, to_a)?;
            Self::require_recipient(env, to_b)?;

            if amount_a <= 0 || amount_b < 0 {
                return Err(Error::InvalidAmount);
            }

            // The total is what the subscriber can afford; both legs are
            // settled from it or neither is. Soroban rolls the invocation back
            // on error, so a failed transfer cannot leave half a charge.
            let total = amount_a
                .checked_add(amount_b)
                .ok_or(Error::AmountOverflow)?;

            // Both legs are one logical charge, so the whole total counts
            // against the spend limit once (merged from #134, which predates
            // debit_split; counting the total here keeps the limit from being
            // bypassed via split settlement).
            let after_both = Self::spend(env, user, token, mandate_id, total)?;
            let after_a = after_both + amount_b;

            Self::transfer_out(env, token, to_a, amount_a)?;
            Debit {
                user: user.clone(),
                token: token.clone(),
                to: to_a.clone(),
                amount: amount_a,
                balance: after_a,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            if amount_b > 0 {
                Self::transfer_out(env, token, to_b, amount_b)?;
                Debit {
                    user: user.clone(),
                    token: token.clone(),
                    to: to_b.clone(),
                    amount: amount_b,
                    balance: after_both,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            Self::alert_low_balance(env, user, token, after_both);
            Ok(())
        }

        /// Internal implementation of [`Vault::debit_multi_mandate`].
        fn do_debit_multi(
            env: &Env,
            user: &Address,
            token: &Address,
            mandate_id: Option<u64>,
            legs: soroban_sdk::Vec<(Address, i128)>,
        ) -> Result<(), Error> {
            Self::require_subscription(env)?;

            if legs.is_empty() {
                return Err(Error::InvalidAmount);
            }

            let first = legs.get_unchecked(0);
            if first.1 <= 0 {
                return Err(Error::InvalidAmount);
            }

            for i in 0..legs.len() {
                let leg = legs.get_unchecked(i);
                if leg.1 < 0 {
                    return Err(Error::InvalidAmount);
                }
                Self::require_recipient(env, &leg.0)?;
            }

            // Sum all amounts and check against spendable balance and spend limit once.
            let mut total: i128 = 0;
            for i in 0..legs.len() {
                let leg = legs.get_unchecked(i);
                total = total.checked_add(leg.1).ok_or(Error::AmountOverflow)?;
            }

            // The whole total counts against the spend limit once.
            let after_all = Self::spend(env, user, token, mandate_id, total)?;

            // Track running balance for events: start from after_all and add back
            // each leg's amount as we go backwards, or track forward.
            // We want the first event to show balance after first leg, etc.
            // after_all is the balance after ALL legs.
            // after_first = after_all + sum(legs[1..])
            let mut running_balance = after_all;
            for i in (1..legs.len()).rev() {
                let leg = legs.get_unchecked(i);
                running_balance += leg.1;
            }

            for i in 0..legs.len() {
                let leg = legs.get_unchecked(i);
                let to = &leg.0;
                let amount = leg.1;

                if amount > 0 {
                    Self::transfer_out(env, token, to, amount)?;

                    Debit {
                        user: user.clone(),
                        token: token.clone(),
                        to: to.clone(),
                        amount,
                        balance: running_balance,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);

                    running_balance -= amount;
                }
            }

            Self::alert_low_balance(env, user, token, after_all);
            Ok(())
        }

        fn require_subscription(env: &Env) -> Result<(), Error> {
            let subscription: Address =
                load_instance_or_err(env, &DataKey::Subscription, Error::SubscriptionNotSet)?;
            subscription.require_auth();
            Ok(())
        }

        /// What a debit for `mandate_id` (or for no mandate) can reach: the
        /// unreserved balance plus that mandate's own reserve.
        fn spendable(env: &Env, user: &Address, token: &Address, mandate_id: Option<u64>) -> i128 {
            let balance = Self::read_balance(env, user, token);
            let reserved_total = Self::read_reserved_total(env, user, token);
            let own = mandate_id.map_or(0, |id| {
                Self::counted_reserve(Self::read_reserved(env, user, token, id), reserved_total)
            });
            balance - reserved_total + own
        }

        /// Take `total` from `user`'s balance for one debit and return the new
        /// balance. Checks the spendable amount and the spend limit before
        /// writing anything, then draws `mandate_id`'s reserve down first so
        /// the invariant `reserved_total <= balance` keeps holding.
        ///
        /// The balance and reserve entries are read once and reused for the
        /// check, the reserve draw-down and the write (#213). `debit` and
        /// `debit_split` used to read the same Balance key twice, and mandate
        /// debits read Reserved and `ReservedTotal` twice as well.
        fn spend(
            env: &Env,
            user: &Address,
            token: &Address,
            mandate_id: Option<u64>,
            total: i128,
        ) -> Result<i128, Error> {
            let balance = Self::read_balance(env, user, token);
            let reserved_total = Self::read_reserved_total(env, user, token);
            let own = mandate_id.map_or(0, |id| Self::read_reserved(env, user, token, id));
            let spendable = balance - reserved_total + Self::counted_reserve(own, reserved_total);
            if spendable < total {
                return Err(Error::InsufficientBalance);
            }

            Self::apply_spend_limit(env, user, token, total)?;

            if let Some(id) = mandate_id {
                let from_reserve = Self::counted_reserve(own, reserved_total).min(total);
                if from_reserve > 0 {
                    Self::write_reserved(env, user, token, id, own - from_reserve);
                    Self::write_reserved_total(env, user, token, reserved_total - from_reserve);
                }
            }

            let new_balance = balance - total;
            // The payout invariant (#443): whatever the reserve bookkeeping
            // says, a debit can never take more than the user's own balance,
            // because the shortfall would be paid from other users' deposits.
            if new_balance < 0 {
                return Err(Error::InsufficientBalance);
            }
            Self::write_balance(env, user, token, new_balance);
            Ok(new_balance)
        }

        /// Validate and debit a withdrawal from `user`'s `balance`, returning the
        /// new balance. The token transfer is the caller's responsibility so
        /// each entry point can emit the event that matches its destination.
        fn do_withdraw(
            env: &Env,
            user: &Address,
            token: &Address,
            balance: i128,
            amount: i128,
        ) -> Result<i128, Error> {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let reserved = Self::read_reserved_total(env, user, token);
            if balance - reserved < amount {
                return Err(Error::InsufficientBalance);
            }
            let new_balance = balance - amount;
            // The payout invariant (#443): never more than the user's balance,
            // even if `reserved` were somehow negative.
            if new_balance < 0 {
                return Err(Error::InsufficientBalance);
            }
            // The minimum is checked before the operation is counted, so a
            // rejected withdrawal costs nothing (#432).
            if new_balance < Self::read_min_balance(env) {
                return Err(Error::BelowMinBalance);
            }

            Self::record_operation(env, user, token)?;

            Self::write_balance(env, user, token, new_balance);
            Ok(new_balance)
        }

        /// The part of a mandate's stored reserve that the running total
        /// accounts for (#443). A single reserve can never exceed the sum of
        /// all reserves, so anything above `reserved_total` is an entry the
        /// total does not know about (a reserve stored before the reserve list
        /// existed and left behind by a full exit), and it must neither add to
        /// what a debit may spend nor subtract from the total when replaced.
        fn counted_reserve(stored: i128, reserved_total: i128) -> i128 {
            stored.min(reserved_total).max(0)
        }

        fn read_reserved(env: &Env, user: &Address, token: &Address, mandate_id: u64) -> i128 {
            let key = DataKey::Reserved(user.clone(), token.clone(), mandate_id);
            let p = env.storage().persistent();
            let Some(amount) = p.get::<_, i128>(&key) else {
                return 0;
            };
            // A reserve belongs to a live mandate (#247): refreshing it on
            // access keeps the reservation from expiring while the mandate is
            // still being charged. A missing reserve is a no-op.
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            amount
        }

        /// Store a mandate's reserve; 0 removes the entry so an unreserved
        /// mandate costs nothing to keep.
        fn write_reserved(
            env: &Env,
            user: &Address,
            token: &Address,
            mandate_id: u64,
            amount: i128,
        ) {
            let key = DataKey::Reserved(user.clone(), token.clone(), mandate_id);
            let list_key = DataKey::ReservedMandates(user.clone(), token.clone());
            let p = env.storage().persistent();
            let mut mandate_ids: soroban_sdk::Vec<u64> = p
                .get(&list_key)
                .unwrap_or_else(|| soroban_sdk::Vec::new(env));

            if amount == 0 {
                p.remove(&key);
                let mut idx: Option<u32> = None;
                for i in 0..mandate_ids.len() {
                    if mandate_ids.get_unchecked(i) == mandate_id {
                        idx = Some(i);
                        break;
                    }
                }
                if let Some(pos) = idx {
                    mandate_ids.remove(pos);
                    if mandate_ids.is_empty() {
                        p.remove(&list_key);
                    } else {
                        p.set(&list_key, &mandate_ids);
                        p.extend_ttl(&list_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                    }
                }
            } else {
                p.set(&key, &amount);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                let mut found = false;
                for i in 0..mandate_ids.len() {
                    if mandate_ids.get_unchecked(i) == mandate_id {
                        found = true;
                        break;
                    }
                }
                if !found {
                    mandate_ids.push_back(mandate_id);
                    p.set(&list_key, &mandate_ids);
                }
                p.extend_ttl(&list_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
        }

        fn read_reserved_total(env: &Env, user: &Address, token: &Address) -> i128 {
            let key = DataKey::ReservedTotal(user.clone(), token.clone());
            let p = env.storage().persistent();
            let Some(amount) = p.get::<_, i128>(&key) else {
                return 0;
            };
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            amount
        }

        fn write_reserved_total(env: &Env, user: &Address, token: &Address, amount: i128) {
            let key = DataKey::ReservedTotal(user.clone(), token.clone());
            let p = env.storage().persistent();
            // A negative total would make `balance - reserved_total` exceed the
            // balance (#443); the callers above already keep it in range, and
            // this keeps a future bug from storing one.
            let amount = amount.max(0);
            if amount == 0 {
                p.remove(&key);
            } else {
                p.set(&key, &amount);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
        }

        /// The admin-configured minimum balance (#432); 0 when unset.
        fn read_min_balance(env: &Env) -> i128 {
            env.storage()
                .instance()
                .get(&DataKey::MinBalance)
                .unwrap_or(0)
        }

        fn read_reserve_cap_bps(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::ReserveCapBps)
                .unwrap_or(DEFAULT_RESERVE_CAP_BPS)
        }

        /// Largest total reserve allowed for `balance` under the deploy-time
        /// cap. The balance is split before multiplying so the product cannot
        /// overflow `i128` for a very large balance.
        fn reserve_cap(env: &Env, balance: i128) -> i128 {
            let bps = i128::from(Self::read_reserve_cap_bps(env));
            let denominator = i128::from(BPS_DENOMINATOR);
            (balance / denominator) * bps + (balance % denominator) * bps / denominator
        }

        fn validate_recovery_config(
            env: &Env,
            addresses: &Vec<Address>,
            threshold: u32,
            delay_secs: u64,
        ) -> Result<(), Error> {
            if addresses.is_empty() {
                if threshold != 0 || delay_secs != 0 {
                    return Err(Error::InvalidRecoveryConfig);
                }
                return Ok(());
            }
            if threshold == 0 || threshold > addresses.len() || delay_secs == 0 {
                return Err(Error::InvalidRecoveryConfig);
            }

            let vault = env.current_contract_address();
            let mut seen = soroban_sdk::Map::<Address, bool>::new(env);
            for address in addresses.iter() {
                // The vault keeps its zero-address constants in payflow_common,
                // which also covers the zero contract address.
                payflow_common::validate_address(env, &address, Error::InvalidAddress)?;
                if address == vault {
                    return Err(Error::InvalidAddress);
                }
                if seen.contains_key(address.clone()) {
                    return Err(Error::InvalidRecoveryConfig);
                }
                seen.set(address, true);
            }
            Ok(())
        }

        fn read_recovery_config(env: &Env) -> Option<RecoveryConfig> {
            env.storage().instance().get(&DataKey::RecoveryConfig)
        }

        fn require_admin(env: &Env) -> Result<Address, Error> {
            let admin: Address = load_instance_or_err(env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();
            Ok(admin)
        }

        /// Authorize a direct single-admin critical operation. Once an admin
        /// multisig is configured, direct calls are rejected and must go
        /// through `propose_admin_op` / `approve_admin_op` (#478).
        fn require_admin_for_direct(env: &Env) -> Result<Address, Error> {
            let admin = Self::require_admin(env)?;
            if Self::multisig_configured(env) {
                return Err(Error::MultisigRequired);
            }
            Ok(admin)
        }

        fn apply_set_subscription(env: &Env, subscription: Address) -> Result<(), Error> {
            payflow_common::validate_address(env, &subscription, Error::ZeroAddress)?;
            if subscription == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            if env.storage().instance().has(&DataKey::Subscription) {
                return Err(Error::SubscriptionAlreadySet);
            }
            env.storage()
                .instance()
                .set(&DataKey::Subscription, &subscription);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        fn apply_set_allowlist_enabled(env: &Env, enabled: bool) -> Result<(), Error> {
            env.storage()
                .instance()
                .set(&DataKey::AllowlistEnabled, &enabled);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        fn apply_set_token_allowed(
            env: &Env,
            token: Address,
            allowed: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(env, &token, Error::InvalidAddress)?;
            if allowed && !payflow_common::is_valid_token_address(env, &token) {
                return Err(Error::InvalidAddress);
            }
            let key = DataKey::TokenAllowed(token);
            env.storage().persistent().set(&key, &allowed);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(())
        }

        fn apply_set_deposit_cap(
            env: &Env,
            user: Address,
            token: Address,
            amount: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(env, &[&user, &token], Error::ZeroAddress)?;
            if amount < 0 {
                return Err(Error::InvalidAmount);
            }
            let key = DataKey::DepositCap(user.clone(), token.clone());
            env.storage().persistent().set(&key, &amount);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            DepositCapSet {
                user,
                token,
                cap: amount,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(())
        }

        fn apply_emergency_withdraw(
            env: &Env,
            subscriber: Address,
            token: Address,
        ) -> Result<i128, Error> {
            payflow_common::validate_addresses(env, &[&subscriber, &token], Error::ZeroAddress)?;
            let released = Self::release_reserves(env, &subscriber, &token);
            EmergencyWithdraw {
                subscriber,
                amount: released,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Ok(released)
        }

        fn apply_upgrade_wasm(
            env: &Env,
            admin: Address,
            new_wasm_hash: BytesN<32>,
        ) -> Result<(), Error> {
            env.deployer()
                .update_current_contract(ContractExecutable::Wasm(new_wasm_hash.clone()));
            ContractUpgraded {
                admin,
                new_wasm_hash: new_wasm_hash.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
            Self::record_upgrade(env, new_wasm_hash);
            Ok(())
        }

        /// Whether an admin multisig signer set is configured (#478). While
        /// it is absent, the classic single-admin path stays in force.
        fn multisig_configured(env: &Env) -> bool {
            env.storage().instance().has(&DataKey::AdminSigners)
        }

        fn read_admin_threshold(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        fn require_admin_signer(env: &Env, signer: &Address) -> Result<(), Error> {
            let signers: soroban_sdk::Vec<Address> = env
                .storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| soroban_sdk::Vec::new(env));
            for configured in signers.iter() {
                if configured == *signer {
                    return Ok(());
                }
            }
            Err(Error::NotAdminSigner)
        }

        fn validate_admin_signers(
            env: &Env,
            signers: &soroban_sdk::Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let len = signers.len();
            if len == 0 || len > MAX_ADMIN_SIGNERS {
                return Err(Error::InvalidAdminSigners);
            }
            if threshold == 0 || threshold > len {
                return Err(Error::InvalidAdminThreshold);
            }
            for i in 0..len {
                let signer = signers.get_unchecked(i);
                if signer == env.current_contract_address() {
                    return Err(Error::InvalidAddress);
                }
                for j in (i + 1)..len {
                    if signers.get_unchecked(j) == signer {
                        return Err(Error::InvalidAdminSigners);
                    }
                }
            }
            Ok(())
        }

        fn read_paused(env: &Env) -> bool {
            env.storage()
                .instance()
                .get(&DataKey::Paused)
                .unwrap_or(false)
        }

        /// Reject the call when the vault is in emergency pause (#204).
        fn require_not_paused(env: &Env) -> Result<(), Error> {
            if Self::read_paused(env) {
                return Err(Error::Paused);
            }
            Ok(())
        }

        fn store_admin_signers(
            env: &Env,
            signers: &soroban_sdk::Vec<Address>,
            threshold: u32,
        ) {
            env.storage()
                .instance()
                .set(&DataKey::AdminSigners, signers);
            env.storage()
                .instance()
                .set(&DataKey::AdminThreshold, &threshold);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        }

        fn read_next_admin_op_id(env: &Env) -> Result<u64, Error> {
            Ok(env
                .storage()
                .instance()
                .get(&DataKey::NextAdminOpId)
                .unwrap_or(1u64))
        }

        fn write_pending_admin_op(env: &Env, pending: &PendingOperation) {
            let key = DataKey::PendingAdminOp(pending.id);
            env.storage().persistent().set(&key, pending);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        fn execute_admin_operation(
            env: &Env,
            executor: &Address,
            operation: AdminOperation,
        ) -> Result<(), Error> {
            match operation {
                AdminOperation::SetSubscription(subscription) => {
                    Self::apply_set_subscription(env, subscription)
                }
                AdminOperation::SetAllowlistEnabled(enabled) => {
                    Self::apply_set_allowlist_enabled(env, enabled)
                }
                AdminOperation::SetTokenAllowed(token, allowed) => {
                    Self::apply_set_token_allowed(env, token, allowed)
                }
                AdminOperation::SetDepositCap(user, token, amount) => {
                    Self::apply_set_deposit_cap(env, user, token, amount)
                }
                AdminOperation::EmergencyWithdraw(subscriber, token) => {
                    Self::apply_emergency_withdraw(env, subscriber, token)?;
                    Ok(())
                }
                AdminOperation::UpgradeWasm(new_wasm_hash) => {
                    Self::apply_upgrade_wasm(env, executor.clone(), new_wasm_hash)
                }
                AdminOperation::SetAdminSigners(signers, threshold) => {
                    Self::validate_admin_signers(env, &signers, threshold)?;
                    Self::store_admin_signers(env, &signers, threshold);
                    AdminSignersSet {
                        admin: executor.clone(),
                        signers,
                        threshold,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);
                    Ok(())
                }
            }
        }

        fn allowlist_on(env: &Env) -> bool {
            env.storage()
                .instance()
                .get(&DataKey::AllowlistEnabled)
                .unwrap_or(false)
        }

        fn token_on(env: &Env, token: &Address) -> bool {
            env.storage()
                .persistent()
                .get(&DataKey::TokenAllowed(token.clone()))
                .unwrap_or(false)
        }

        fn read_allowed_tokens(env: &Env) -> Vec<Address> {
            env.storage()
                .persistent()
                .get(&DataKey::AllowedTokens)
                .unwrap_or_else(|| Vec::new(env))
        }

        fn list_contains(list: &Vec<Address>, token: &Address) -> bool {
            for entry in list.iter() {
                if &entry == token {
                    return true;
                }
            }
            false
        }

        /// Whether `token` may be deposited. A non-empty `set_allowed_tokens`
        /// list (#421) is authoritative; an empty list falls back to the
        /// legacy allowlist switch and per-token flags.
        fn token_permitted(env: &Env, token: &Address) -> bool {
            let list = Self::read_allowed_tokens(env);
            if !list.is_empty() {
                return Self::list_contains(&list, token);
            }
            !Self::allowlist_on(env) || Self::token_on(env, token)
        }

        fn trusted_vault_owner(env: &Env, vault: &Address) -> Option<Address> {
            env.storage()
                .persistent()
                .get(&DataKey::TrustedVault(vault.clone()))
        }

        fn is_trusted_vault(env: &Env, vault: &Address) -> bool {
            Self::trusted_vault_owner(env, vault).is_some()
        }

        /// The deposit cap for (user, token). Absent means unlimited.
        fn read_deposit_cap(env: &Env, user: &Address, token: &Address) -> i128 {
            let key = DataKey::DepositCap(user.clone(), token.clone());
            env.storage().persistent().get(&key).unwrap_or(0)
        }

        /// Count `amount` against `(user, token)`'s spend limit, rolling the
        /// fixed window forward when the current one has elapsed. Fails with
        /// `SpendLimitExceeded` before anything is written when the ceiling
        /// would be crossed. When no limit is set this is a single absent-key
        /// lookup, so the unlimited path costs one extra storage read.
        fn apply_spend_limit(
            env: &Env,
            user: &Address,
            token: &Address,
            amount: i128,
        ) -> Result<(), Error> {
            let Some(window) = Self::spend_window(env, user, token, amount)? else {
                return Ok(());
            };
            let window_key = DataKey::SpendWindow(user.clone(), token.clone());
            let p = env.storage().persistent();
            p.set(&window_key, &window);
            p.extend_ttl(&window_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(())
        }

        /// The spend window `(user, token)` would have after debiting
        /// `amount`, or `None` when no limit is set. Fails with
        /// `SpendLimitExceeded` when the ceiling would be crossed. Reads only:
        /// `apply_spend_limit` writes the result, `can_debit` just checks it.
        fn spend_window(
            env: &Env,
            user: &Address,
            token: &Address,
            amount: i128,
        ) -> Result<Option<SpendWindow>, Error> {
            let limit_key = DataKey::SpendLimit(user.clone(), token.clone());
            let Some(limit) = env.storage().persistent().get::<_, SpendLimit>(&limit_key) else {
                return Ok(None);
            };
            if limit.amount <= 0 {
                return Ok(None);
            }

            let now = env.ledger().timestamp();
            let window_key = DataKey::SpendWindow(user.clone(), token.clone());
            let (start, spent) = match env
                .storage()
                .persistent()
                .get::<_, SpendWindow>(&window_key)
            {
                Some(w) if now < w.start.saturating_add(limit.window_secs) => (w.start, w.spent),
                // No window yet, or the stored one has elapsed: start a fresh
                // one, aligned to the epoch so the reset is deterministic.
                _ => (now - (now % limit.window_secs), 0),
            };

            // `checked_add`, not `saturating_add`: a spent total at i128::MAX
            // must fail the limit instead of passing the check and then
            // overflowing on the write below.
            let new_spent = spent.checked_add(amount).ok_or(Error::SpendLimitExceeded)?;
            if new_spent > limit.amount {
                return Err(Error::SpendLimitExceeded);
            }

            Ok(Some(SpendWindow {
                start,
                spent: new_spent,
            }))
        }

        /// Charge one deposit/withdraw operation against `(user, token)`'s
        /// current fixed window (#314), failing before any balance is written
        /// when the budget is exhausted. The window is epoch-aligned and rolls
        /// over deterministically, so cycling cannot keep extending it.
        fn record_operation(env: &Env, user: &Address, token: &Address) -> Result<(), Error> {
            let now = env.ledger().timestamp();
            let start = now - (now % VAULT_OPERATION_WINDOW_SECS);
            let key = DataKey::OperationWindow(user.clone(), token.clone());
            let p = env.storage().persistent();
            let operations = match p.get::<_, OperationWindow>(&key) {
                Some(window) if window.start == start => window.operations,
                _ => 0,
            };
            if operations >= MAX_VAULT_OPERATIONS_PER_WINDOW {
                return Err(Error::RateLimitExceeded);
            }
            p.set(
                &key,
                &OperationWindow {
                    start,
                    operations: operations + 1,
                },
            );
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(())
        }

        fn read_balance(env: &Env, user: &Address, token: &Address) -> i128 {
            let key = DataKey::Balance(user.clone(), token.clone());
            env.storage().persistent().get(&key).unwrap_or(0)
        }

        fn write_balance(env: &Env, user: &Address, token: &Address, amount: i128) {
            let key = DataKey::Balance(user.clone(), token.clone());
            env.storage().persistent().set(&key, &amount);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Self::maybe_snapshot_balance(env, user, token, amount);
        }

        /// The configured snapshot interval (#481); the default when the
        /// admin has never set one, as on a vault upgraded in place.
        fn read_snapshot_interval(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::SnapshotIntervalLedgers)
                .unwrap_or(DEFAULT_SNAPSHOT_INTERVAL_LEDGERS)
        }

        /// Record `amount` as (user, token)'s balance snapshot when one is
        /// due (#481): snapshots are enabled and at least the configured
        /// interval has passed since the pair's last snapshot, so the first
        /// balance change is recorded at once and later changes inside the
        /// interval are not.
        ///
        /// The list lives in temporary storage with the retention window as
        /// its TTL, refreshed on every snapshot: entries older than the
        /// window are pruned here, the list is capped at
        /// [`MAX_BALANCE_SNAPSHOTS`] oldest-first, and a pair that stops
        /// changing balance lets the whole entry expire rather than paying
        /// rent on its history forever.
        fn maybe_snapshot_balance(env: &Env, user: &Address, token: &Address, amount: i128) {
            let interval = Self::read_snapshot_interval(env);
            if interval == 0 {
                return;
            }
            let sequence = env.ledger().sequence();
            let key = DataKey::BalanceSnapshots(user.clone(), token.clone());
            let t = env.storage().temporary();
            let mut snapshots: Vec<BalanceSnapshot> = t.get(&key).unwrap_or_else(|| Vec::new(env));
            if let Some(last) = snapshots.last() {
                if sequence.saturating_sub(last.ledger) < interval {
                    return;
                }
            }
            snapshots.push_back(BalanceSnapshot {
                ledger: sequence,
                balance: amount,
            });
            // Prune what the retention window no longer covers, then cap
            // the length: both drop from the front, oldest first.
            let oldest_kept = sequence.saturating_sub(SNAPSHOT_RETENTION_LEDGERS);
            while snapshots
                .first()
                .is_some_and(|snapshot| snapshot.ledger < oldest_kept)
            {
                snapshots.remove(0);
            }
            while snapshots.len() > MAX_BALANCE_SNAPSHOTS {
                snapshots.remove(0);
            }
            t.set(&key, &snapshots);
            t.extend_ttl(&key, SNAPSHOT_RETENTION_LEDGERS, SNAPSHOT_RETENTION_LEDGERS);
        }
    }
}

pub use contract::{Vault, VaultClient};
