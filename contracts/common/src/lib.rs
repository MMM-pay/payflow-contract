//! Shared TTL constants and storage helpers for the Payflow contracts.
//!
//! Configuration lives in instance storage; mandates, plans, balances and
//! index entries live in persistent storage with a 90-day TTL. Every write
//! extends it, and reads of hot mandate/plan keys extend it too (#247) so an
//! actively used entry does not expire mid-life. An entry untouched for longer
//! is archived and must be restored before use.

#![no_std]
#![deny(missing_docs)]

use soroban_sdk::{Address, Env, IntoVal, TryFromVal, Val, Vec};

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
