//! Shared TTL constants and storage helpers for the Payflow contracts.
//!
//! Configuration lives in instance storage; mandates, plans, balances and
//! index entries live in persistent storage with a 90-day TTL. Every write
//! extends it, and reads of hot mandate/plan keys extend it too (#247) so an
//! actively used entry does not expire mid-life. An entry untouched for longer
//! is archived and must be restored before use.

#![no_std]
#![deny(missing_docs)]

use soroban_sdk::{contracttype, Address, Env, IntoVal, TryFromVal, Val, Vec};

/// Number of ledgers in a day, assuming ~5 second close times.
pub const DAY_IN_LEDGERS: u32 = 17_280;

/// Bump amount for instance storage (configuration).
pub const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;

/// Bump amount for persistent storage (mandates, plans, balances, indexes).
pub const PERSIST_BUMP: u32 = 90 * DAY_IN_LEDGERS;

/// Threshold below which instance storage is extended on access.
pub const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;

/// Threshold below which persistent storage is extended on write and on
/// access to a hot key.
pub const PERSIST_THRESHOLD: u32 = PERSIST_BUMP - DAY_IN_LEDGERS;

/// Extend the TTL of instance storage, keeping configuration alive.
pub fn extend_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

/// Extend the TTL of a persistent entry after a write.
pub fn extend_persistent_ttl<K>(env: &Env, key: &K)
where
    K: IntoVal<Env, Val> + Clone,
{
    env.storage()
        .persistent()
        .extend_ttl(key, PERSIST_THRESHOLD, PERSIST_BUMP);
}

/// Integer basis-point denominator used by mandate fees.
pub const BPS_DENOMINATOR: i128 = 10_000;

/// Split a mandate charge into protocol fee, keeper tip, referral share and
/// merchant payout. Returns `None` on multiplication overflow. Tip and
/// referral rates are clamped to their configured ceilings before calculation.
pub fn split_mandate_fee(
    amount: i128,
    fee_bps: u32,
    keeper_bps: u32,
    referral_bps: u32,
    has_referrer: bool,
    max_keeper_bps: u32,
    max_referral_bps: u32,
) -> Option<(i128, i128, i128, i128)> {
    let fee = amount.checked_mul(i128::from(fee_bps))? / BPS_DENOMINATOR;
    let merchant_gross = amount - fee;
    let tip =
        merchant_gross.checked_mul(i128::from(keeper_bps.min(max_keeper_bps)))? / BPS_DENOMINATOR;
    let referral = if has_referrer {
        merchant_gross.checked_mul(i128::from(referral_bps.min(max_referral_bps)))?
            / BPS_DENOMINATOR
    } else {
        0
    };
    Some((fee, tip, referral, merchant_gross - tip - referral))
}

/// Prorate only a positive price increase for the unelapsed portion of a
/// billing period. A downgrade, expired period, or zero period costs zero.
/// Returns `None` if the multiplication overflows.
pub fn prorated_upgrade(
    old_amount: i128,
    new_amount: i128,
    old_period: u64,
    next_charge: u64,
    now: u64,
) -> Option<i128> {
    let remaining = next_charge.saturating_sub(now).min(old_period);
    let difference = new_amount - old_amount;
    if difference > 0 && old_period > 0 {
        Some(difference.checked_mul(i128::from(remaining))? / i128::from(old_period))
    } else {
        Some(0)
    }
}

/// Calculate the next due timestamp from the settlement time, not the
/// previously scheduled timestamp, so delayed charges do not accumulate.
pub fn next_due_at(now: u64, period: u64) -> Option<u64> {
    now.checked_add(period)
}

/// Calculate the estimated last due timestamp for remaining charges.
/// The caller handles zero remaining charges (which uses `last_charge`).
pub fn estimated_last_due(next_charge: u64, period: u64, remaining_charges: u32) -> Option<u64> {
    let offset = u64::from(remaining_charges.saturating_sub(1)).checked_mul(period)?;
    next_charge.checked_add(offset)
}

/// Read `key` from persistent storage, or return `error` when it is absent.
///
/// Contract code used to repeat
/// `env.storage().persistent().get(&key).ok_or(ProjectError::NotFound)?` at
/// every entry point. This keeps the error mapping in one place while still
/// naming the storage location at the call site, so a reader can tell a
/// persistent read from an instance one.
#[inline]
pub fn load_or_err<K, V, E>(env: &Env, key: &K, error: E) -> Result<V, E>
where
    K: IntoVal<Env, Val> + Clone,
    V: TryFromVal<Env, Val>,
{
    env.storage().persistent().get::<K, V>(key).ok_or(error)
}

/// Read `key` from instance storage (contract configuration), or return
/// `error` when it is absent. See [`load_or_err`].
#[inline]
pub fn load_instance_or_err<K, V, E>(env: &Env, key: &K, error: E) -> Result<V, E>
where
    K: IntoVal<Env, Val> + Clone,
    V: TryFromVal<Env, Val>,
{
    env.storage().instance().get::<K, V>(key).ok_or(error)
}

/// A Payflow operation whose ledger-storage rent can be estimated (#487).
///
/// Each variant names the entries a successful call creates and then keeps
/// alive for [`PERSIST_BUMP`] ledgers (90 days). See [`estimate_storage_cost`].
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum StorageOperation {
    /// Publishing a plan through `plan-registry`: the `Plan` entry and the
    /// merchant and token index entries written with it.
    Plan,
    /// Opening a vault balance for one token: the `Balance` entry and the
    /// per-token cap and limit entries beside it.
    Vault,
    /// Opening a mandate through `subscription`: the `Mandate` entry, its
    /// subscriber, merchant and plan index slots, the seat counter and the
    /// merchant-slot position entry.
    Mandate,
}

impl StorageOperation {
    /// Ledger entries the operation writes, and the serialized bytes of its
    /// main entry. Each further entry contributes only the fixed
    /// [`LEDGER_ENTRY_OVERHEAD_BYTES`] of key and framing.
    const fn rent_shape(self) -> (i128, i128) {
        match self {
            Self::Plan => (5, PLAN_ENTRY_BYTES),
            Self::Vault => (3, VAULT_ENTRY_BYTES),
            Self::Mandate => (7, MANDATE_ENTRY_BYTES),
        }
    }
}

/// Serialized size of a stored `Plan` entry, measured in
/// `docs/storage-layout.md`.
const PLAN_ENTRY_BYTES: i128 = 680;

/// Serialized size of a stored `Mandate` entry, measured in
/// `docs/storage-layout.md`.
const MANDATE_ENTRY_BYTES: i128 = 1_268;

/// Serialized size of a vault `Balance` entry for one token: an amount, a
/// deposit total and their ledger keys.
const VAULT_ENTRY_BYTES: i128 = 152;

/// Bytes of ledger-entry framing and key every Soroban entry pays rent for on
/// top of its value. This is the fixed 64-byte allowance the rent formula adds
/// to an entry's serialized size.
pub const LEDGER_ENTRY_OVERHEAD_BYTES: i128 = 64;

/// Rent rate per 1 KiB of entry data per rented ledger, in stroops (#487).
///
/// This is `MINIMUM_RENT_FEE_PER_1KB` of CAP-0066, the floor mainnet charges
/// while live state stays below the target size. The network raises the rate as
/// state grows, so the estimate is a lower bound: an upgrade that follows a
/// rate rise should update this constant.
pub const RENT_RATE_PER_1KB_PER_LEDGER: i128 = 1_000;

/// Divisor applied to persistent-entry rent (#487). CAP-0066 divides by the
/// network's `persistentRentRateDenominator`, 1,215 on mainnet, which makes a
/// persistent entry rent for about 25 days for the price of one write.
pub const PERSISTENT_RENT_RATE_DENOMINATOR: i128 = 1_215;

/// Bytes in one KiB, the unit [`RENT_RATE_PER_1KB_PER_LEDGER`] is priced in.
const BYTES_PER_KIB: i128 = 1_024;

/// Estimate the XLM rent, in stroops, that the contracts pay to create and keep
/// the entries of `operation` for [`PERSIST_BUMP`] ledgers (90 days) (#487).
///
/// The model is the CAP-0066 persistent-entry rent formula:
///
/// ```text
/// rent = ceil(ledger_bytes * ledgers * rent_rate_per_1kb
///             / (1024 * persistent_rent_rate_denominator))
/// ```
///
/// where `ledger_bytes` is the serialized bytes of the operation's entries plus
/// [`LEDGER_ENTRY_OVERHEAD_BYTES`] per entry. The result is a pure function of
/// compile-time constants, so every read of the same operation returns the same
/// amount and a UI can show the expected cost before a user signs.
///
/// The estimate covers rent only. It excludes the transaction fee, the event and
/// instruction fees, and the one-off write fee, and it is not a refund amount:
/// rent already paid is not returned when an entry is removed.
pub fn estimate_storage_cost(operation: StorageOperation) -> i128 {
    let (entries, payload_bytes) = operation.rent_shape();
    let ledger_bytes = payload_bytes + entries * LEDGER_ENTRY_OVERHEAD_BYTES;
    let numerator = ledger_bytes * i128::from(PERSIST_BUMP) * RENT_RATE_PER_1KB_PER_LEDGER;
    let denominator = BYTES_PER_KIB * PERSISTENT_RENT_RATE_DENOMINATOR;
    // Ceiling division: rent is always charged, never rounded away to zero.
    (numerator + denominator - 1) / denominator
}

/// The all-zero account strkey: a well-formed Stellar address that no key can
/// ever sign for (#236, #442).
pub const ZERO_ACCOUNT_STRKEY: &str = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/// The all-zero contract strkey: a well-formed address at which no contract
/// can ever be deployed (#236, #442).
pub const ZERO_CONTRACT_STRKEY: &str = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";

/// The two zero addresses, built once so a check over several arguments
/// converts each strkey a single time.
struct ZeroAddresses {
    account: Address,
    contract: Address,
}

impl ZeroAddresses {
    fn new(env: &Env) -> Self {
        Self {
            account: Address::from_str(env, ZERO_ACCOUNT_STRKEY),
            contract: Address::from_str(env, ZERO_CONTRACT_STRKEY),
        }
    }

    fn contains(&self, address: &Address) -> bool {
        *address == self.account || *address == self.contract
    }
}

/// Whether `address` is the all-zero account or contract address.
///
/// Neither can sign or hold code, so a role, recipient or token set to one of
/// them is a mistake: funds sent there are burned, and a role held by one can
/// never act. See [`validate_address`].
pub fn is_zero_address(env: &Env, address: &Address) -> bool {
    ZeroAddresses::new(env).contains(address)
}

/// Reject the zero address (#442): `Err(error)` if `address` is the all-zero
/// account or contract address, `Ok(())` otherwise.
///
/// Every contract entry point that takes an `Address` and can return an error
/// calls this (or [`validate_addresses`]) before anything else, so a zero
/// merchant, subscriber, token, recipient or role is refused with the
/// contract's own typed error instead of failing later, or silently burning
/// funds. Each contract passes its own error variant, so the code a client
/// sees stays inside that contract's reserved range.
///
/// ```
/// use payflow_common::{validate_address, ZERO_ACCOUNT_STRKEY};
/// use soroban_sdk::{Address, Env};
///
/// let env = Env::default();
/// let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
/// assert_eq!(validate_address(&env, &zero, "zero"), Err("zero"));
/// ```
pub fn validate_address<E>(env: &Env, address: &Address, error: E) -> Result<(), E> {
    if is_zero_address(env, address) {
        return Err(error);
    }
    Ok(())
}

/// [`validate_address`] over several arguments at once, building the zero
/// addresses only once. Returns `error` for the first zero address found.
pub fn validate_addresses<E>(env: &Env, addresses: &[&Address], error: E) -> Result<(), E> {
    let zero = ZeroAddresses::new(env);
    if addresses.iter().any(|address| zero.contains(address)) {
        return Err(error);
    }
    Ok(())
}

/// [`validate_address`] for an optional argument: `None` is accepted, and a
/// `Some` is checked like any other address.
pub fn validate_optional_address<E>(
    env: &Env,
    address: Option<&Address>,
    error: E,
) -> Result<(), E> {
    match address {
        Some(address) => validate_address(env, address, error),
        None => Ok(()),
    }
}

/// [`validate_address`] for every element of a list argument.
pub fn validate_address_list<E>(env: &Env, addresses: &Vec<Address>, error: E) -> Result<(), E> {
    if addresses.is_empty() {
        return Ok(());
    }
    let zero = ZeroAddresses::new(env);
    if addresses.iter().any(|address| zero.contains(&address)) {
        return Err(error);
    }
    Ok(())
}

/// Returns `true` if `token` is not an obviously invalid, zero/burn, or
/// self-referential address.
pub fn is_valid_token_address(env: &Env, token: &Address) -> bool {
    !is_zero_address(env, token) && *token != env.current_contract_address()
}

#[cfg(test)]
mod storage_cost_tests {
    use super::*;

    #[test]
    fn estimates_are_positive_and_ordered_by_entry_size() {
        let plan = estimate_storage_cost(StorageOperation::Plan);
        let vault = estimate_storage_cost(StorageOperation::Vault);
        let mandate = estimate_storage_cost(StorageOperation::Mandate);

        assert!(vault > 0);
        assert!(
            plan > vault,
            "a plan writes more bytes than a vault balance"
        );
        assert!(mandate > plan, "a mandate writes more bytes than a plan");
    }

    #[test]
    fn mandate_estimate_matches_the_cap_0066_formula() {
        // 1 268 payload bytes + 7 entries x 64 bytes, at the mainnet floor.
        let ledger_bytes = 1_268 + 7 * LEDGER_ENTRY_OVERHEAD_BYTES;
        let denominator = BYTES_PER_KIB * PERSISTENT_RENT_RATE_DENOMINATOR;
        let numerator = ledger_bytes * i128::from(PERSIST_BUMP) * RENT_RATE_PER_1KB_PER_LEDGER;
        let expected = (numerator + denominator - 1) / denominator;

        assert_eq!(estimate_storage_cost(StorageOperation::Mandate), expected);
    }
}

#[cfg(test)]
mod zero_address_tests {
    use super::*;

    #[test]
    fn both_zero_strkeys_are_rejected_and_real_addresses_pass() {
        use soroban_sdk::testutils::Address as _;
        let env = Env::default();
        let account = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
        let contract = Address::from_str(&env, ZERO_CONTRACT_STRKEY);
        let real = Address::generate(&env);

        assert!(is_zero_address(&env, &account));
        assert!(is_zero_address(&env, &contract));
        assert!(!is_zero_address(&env, &real));

        assert_eq!(validate_address(&env, &account, 7), Err(7));
        assert_eq!(validate_address(&env, &real, 7), Ok(()));
        assert_eq!(validate_addresses(&env, &[&real, &contract], 7), Err(7));
        assert_eq!(validate_addresses(&env, &[&real, &real], 7), Ok(()));
        assert_eq!(validate_optional_address(&env, None, 7), Ok(()));
        assert_eq!(validate_optional_address(&env, Some(&account), 7), Err(7));

        let mut list = Vec::new(&env);
        assert_eq!(validate_address_list(&env, &list, 7), Ok(()));
        list.push_back(real.clone());
        assert_eq!(validate_address_list(&env, &list, 7), Ok(()));
        list.push_back(contract);
        assert_eq!(validate_address_list(&env, &list, 7), Err(7));
    }
}

#[cfg(test)]
mod mandate_math_tests {
    use super::*;

    #[test]
    fn fee_split_preserves_integer_rounding_and_caps() {
        assert_eq!(
            split_mandate_fee(10_001, 100, 100, 100, true, 50, 50),
            Some((100, 49, 49, 9_803))
        );
        assert_eq!(
            split_mandate_fee(100, 0, 0, 0, false, 50, 50),
            Some((0, 0, 0, 100))
        );
        assert_eq!(split_mandate_fee(i128::MAX, 2, 0, 0, false, 50, 50), None);
    }

    #[test]
    fn proration_truncates_and_downgrades_do_not_refund() {
        assert_eq!(prorated_upgrade(100, 200, 10, 10, 7), Some(30));
        assert_eq!(prorated_upgrade(200, 100, 10, 10, 7), Some(0));
        assert_eq!(prorated_upgrade(100, 200, 10, 4, 7), Some(0));
        assert_eq!(prorated_upgrade(100, 200, 0, 10, 7), Some(0));
        assert_eq!(prorated_upgrade(0, i128::MAX, 10, 10, 0), None);
    }

    #[test]
    fn schedule_uses_checked_arithmetic() {
        assert_eq!(next_due_at(100, 10), Some(110));
        assert_eq!(next_due_at(u64::MAX, 1), None);
        assert_eq!(estimated_last_due(100, 10, 3), Some(120));
        assert_eq!(estimated_last_due(u64::MAX, 10, 2), None);
    }
}
