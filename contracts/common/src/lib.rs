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

/// [`BPS_DENOMINATOR`] as a `u32`, for comparing against `*_bps` inputs.
const BPS_DENOMINATOR_U32: u32 = 10_000;

/// Largest denominator [`mul_div_trunc`] accepts while staying exact for every
/// `i128` value: `2^63`. See that function's safe-range note.
pub const MAX_EXACT_DENOMINATOR: i128 = 1 << 63;

/// `value * numerator / denominator`, truncated toward zero, without ever
/// forming the full product `value * numerator` (#441).
///
/// The naive form overflows as soon as `|value| > i128::MAX / numerator`, even
/// when the quotient itself is small. Instead `value` is split into
/// `q * denominator + r` (`q = value / denominator`, `r = value % denominator`,
/// both with the sign of `value`), and the result is computed as
/// `q * numerator + (r * numerator) / denominator`. Because `q * numerator` is
/// an integer with the same sign as the remainder term, this is exactly the
/// truncated quotient the naive form would produce.
///
/// Every step is `checked_*`; there is no implicit arithmetic.
///
/// # Safe input range
///
/// * `denominator <= 0` or `numerator < 0` returns `None`.
/// * With `0 <= numerator <= denominator <= MAX_EXACT_DENOMINATOR` (`2^63`) the
///   result is `Some` for **every** `i128` value, including `i128::MIN` and
///   `i128::MAX`: `|q * numerator| <= |value|`, and `|r * numerator| <
///   denominator^2 <= 2^126`, so neither product can overflow and their sum is
///   at most `|value|` in magnitude.
/// * With `numerator > denominator` (scaling up), the result is `None` exactly
///   when the true quotient does not fit in `i128`, provided
///   `denominator * numerator <= i128::MAX` so the remainder product fits.
#[must_use]
pub fn mul_div_trunc(value: i128, numerator: i128, denominator: i128) -> Option<i128> {
    if denominator <= 0 || numerator < 0 {
        return None;
    }
    // Safe: denominator > 0, so checked_div/checked_rem only fail on
    // `i128::MIN / -1`, which cannot occur here.
    let quotient = value.checked_div(denominator)?;
    let remainder = value.checked_rem(denominator)?;
    // |quotient * numerator| <= |value| whenever numerator <= denominator.
    let whole = quotient.checked_mul(numerator)?;
    // |remainder| < denominator, so |remainder * numerator| < denominator *
    // numerator: below 2^126 for the bps and period inputs Payflow uses.
    let fraction = remainder.checked_mul(numerator)?.checked_div(denominator)?;
    // Same sign (or zero), magnitude bounded by the true quotient.
    whole.checked_add(fraction)
}

/// `amount * bps / BPS_DENOMINATOR`, truncated toward zero (#441).
///
/// This is the single implementation of every basis-point share in Payflow:
/// protocol fee, keeper tip, referral share and discounts.
///
/// # Safe input range
///
/// For `bps <= BPS_DENOMINATOR` (10 000, i.e. 100%) the result is `Some` for
/// every `i128` amount, from `i128::MIN` to `i128::MAX`, and its magnitude
/// never exceeds `|amount|`. The protocol fee is capped at 1 000 bps, the
/// keeper tip at 500 and the referral at 2 000, so every share Payflow
/// computes is in this range. Above 10 000 bps the result is `None` exactly
/// when the true share does not fit in `i128`.
#[must_use]
pub fn bps_of(amount: i128, bps: u32) -> Option<i128> {
    mul_div_trunc(amount, i128::from(bps), BPS_DENOMINATOR)
}

/// Split a mandate charge into protocol fee, keeper tip, referral share and
/// merchant payout: `(fee, tip, referral, merchant)`. Tip and referral rates
/// are clamped to their configured ceilings before calculation, and are taken
/// from the merchant's share (`amount - fee`), never from the fee.
///
/// All arithmetic is checked (#441). The four parts always sum to exactly
/// `amount`.
///
/// # Safe input range
///
/// * `fee_bps <= 10_000` and clamped `keeper + referral <= 10_000`: the result
///   is `Some` for every `i128` amount (the shares never exceed the amount, so
///   no subtraction can overflow). For a non-negative amount every part is
///   non-negative.
/// * `fee_bps > 10_000`, or clamped `keeper + referral > 10_000`, returns
///   `None`: those rates would pay out more than the subscriber is charged.
///   The contracts cap the fee at 1 000 bps, the tip at 500 and the referral
///   at 2 000, so a contract-produced mandate never hits this.
#[must_use]
pub fn split_mandate_fee(
    amount: i128,
    fee_bps: u32,
    keeper_bps: u32,
    referral_bps: u32,
    has_referrer: bool,
    max_keeper_bps: u32,
    max_referral_bps: u32,
) -> Option<(i128, i128, i128, i128)> {
    if fee_bps > BPS_DENOMINATOR_U32 {
        return None;
    }
    let keeper_bps = keeper_bps.min(max_keeper_bps);
    let referral_bps = if has_referrer {
        referral_bps.min(max_referral_bps)
    } else {
        0
    };
    // u32 sum of two values each <= u32::MAX: checked so a pathological
    // ceiling cannot wrap.
    if keeper_bps.checked_add(referral_bps)? > BPS_DENOMINATOR_U32 {
        return None;
    }

    // |fee| <= |amount| because fee_bps <= 10_000.
    let fee = bps_of(amount, fee_bps)?;
    // Same sign as amount, |fee| <= |amount|: cannot overflow.
    let merchant_gross = amount.checked_sub(fee)?;
    // |tip| + |referral| <= |merchant_gross| because keeper + referral <=
    // 10_000, so both subtractions below stay within |merchant_gross|.
    let tip = bps_of(merchant_gross, keeper_bps)?;
    let referral = bps_of(merchant_gross, referral_bps)?;
    let merchant = merchant_gross.checked_sub(tip)?.checked_sub(referral)?;
    Some((fee, tip, referral, merchant))
}

/// Apply a basis-point discount to `amount`: `amount - amount * discount_bps /
/// 10_000` (#441). The discount is truncated toward zero, so rounding favours
/// the merchant by at most one unit, never the other way.
///
/// # Safe input range
///
/// `Some` for every `i128` amount when `discount_bps <= 10_000`; `None` above
/// that (a discount of more than 100% is not a discount).
#[must_use]
pub fn apply_discount(amount: i128, discount_bps: u32) -> Option<i128> {
    if discount_bps > BPS_DENOMINATOR_U32 {
        return None;
    }
    amount.checked_sub(bps_of(amount, discount_bps)?)
}

/// Prorate only a positive price increase for the unelapsed portion of a
/// billing period. A downgrade, expired period, or zero period costs zero.
///
/// All arithmetic is checked (#441).
///
/// # Safe input range
///
/// Returns `None` only when `new_amount - old_amount` itself does not fit in
/// `i128` (for example `new = i128::MAX`, `old < 0`), or when `old_period`
/// exceeds `2^63` seconds. Any real price pair and period is `Some`: the
/// proration multiplies by `remaining / old_period <= 1`, which
/// [`mul_div_trunc`] computes without forming the full product.
#[must_use]
pub fn prorated_upgrade(
    old_amount: i128,
    new_amount: i128,
    old_period: u64,
    next_charge: u64,
    now: u64,
) -> Option<i128> {
    let remaining = next_charge.saturating_sub(now).min(old_period);
    let difference = new_amount.checked_sub(old_amount)?;
    if difference > 0 && old_period > 0 {
        let period = i128::from(old_period);
        if period > MAX_EXACT_DENOMINATOR {
            return None;
        }
        mul_div_trunc(difference, i128::from(remaining), period)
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
        // #441: the fee on i128::MAX used to overflow the intermediate
        // product and fail; the share itself always fits, so it now settles.
        let (fee, tip, referral, merchant) =
            split_mandate_fee(i128::MAX, 2, 0, 0, false, 50, 50).unwrap();
        assert_eq!(fee, 34_028_236_692_093_846_346_337_460_743_176_821);
        assert_eq!((tip, referral), (0, 0));
        assert_eq!(fee + merchant, i128::MAX);
    }

    #[test]
    fn fee_split_rejects_rates_that_pay_out_more_than_the_charge() {
        // A fee above 100%.
        assert_eq!(split_mandate_fee(1_000, 10_001, 0, 0, false, 0, 0), None);
        // Tip plus referral above 100% of the merchant share.
        assert_eq!(
            split_mandate_fee(1_000, 0, 6_000, 5_000, true, 10_000, 10_000),
            None
        );
        // The same rates without a referrer only pay the tip.
        assert_eq!(
            split_mandate_fee(1_000, 0, 6_000, 5_000, false, 10_000, 10_000),
            Some((0, 600, 0, 400))
        );
        // Ceilings that would wrap a u32 sum are rejected, not wrapped.
        assert_eq!(
            split_mandate_fee(1_000, 0, u32::MAX, u32::MAX, true, u32::MAX, u32::MAX),
            None
        );
    }

    #[test]
    fn proration_truncates_and_downgrades_do_not_refund() {
        assert_eq!(prorated_upgrade(100, 200, 10, 10, 7), Some(30));
        assert_eq!(prorated_upgrade(200, 100, 10, 10, 7), Some(0));
        assert_eq!(prorated_upgrade(100, 200, 10, 4, 7), Some(0));
        assert_eq!(prorated_upgrade(100, 200, 0, 10, 7), Some(0));
        // #441: a full period of a price rise to i128::MAX is exactly the
        // difference; the old code overflowed the intermediate product.
        assert_eq!(prorated_upgrade(0, i128::MAX, 10, 10, 0), Some(i128::MAX));
        // The difference itself overflowing is still reported, not wrapped.
        assert_eq!(prorated_upgrade(-1, i128::MAX, 10, 10, 0), None);
        assert_eq!(prorated_upgrade(i128::MIN, 0, 10, 10, 0), None);
    }

    #[test]
    fn discount_is_checked_and_bounded() {
        assert_eq!(apply_discount(10_000, 1_000), Some(9_000));
        assert_eq!(apply_discount(10_001, 1_000), Some(9_001));
        assert_eq!(apply_discount(i128::MAX, 10_000), Some(0));
        assert_eq!(apply_discount(i128::MIN, 10_000), Some(0));
        assert_eq!(apply_discount(100, 10_001), None);
    }

    #[test]
    fn mul_div_rejects_invalid_denominators() {
        assert_eq!(mul_div_trunc(1, 1, 0), None);
        assert_eq!(mul_div_trunc(1, 1, -1), None);
        assert_eq!(mul_div_trunc(1, -1, 1), None);
        assert_eq!(mul_div_trunc(i128::MIN, 1, 1), Some(i128::MIN));
        assert_eq!(mul_div_trunc(i128::MAX, 2, 1), None);
    }

    #[test]
    fn schedule_uses_checked_arithmetic() {
        assert_eq!(next_due_at(100, 10), Some(110));
        assert_eq!(next_due_at(u64::MAX, 1), None);
        assert_eq!(estimated_last_due(100, 10, 3), Some(120));
        assert_eq!(estimated_last_due(u64::MAX, 10, 2), None);
    }
}

/// Fuzz tests for the fee arithmetic over the full `i128` range (#441).
///
/// Deterministic, so CI never flakes, and dependency-free: a `SplitMix64`
/// stream draws uniformly random 128-bit amounts (covering `i128::MIN` to
/// `i128::MAX`) and is mixed with every boundary value an overflow bug would
/// sit on. Each result is checked against an independent oracle that does the
/// multiplication in 192-bit precision, so the test does not trust the code
/// it is testing.
#[cfg(test)]
mod fee_fuzz_tests {
    extern crate std;

    use super::*;

    /// Random cases per property, on top of the fixed boundary values.
    const CASES: usize = 20_000;

    /// `SplitMix64`: tiny, well-distributed, and reproducible from its seed.
    struct SplitMix64(u64);

    impl SplitMix64 {
        fn next_u64(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }

        /// A uniformly random `i128`: any bit pattern, so every magnitude
        /// and both signs are reachable.
        fn next_i128(&mut self) -> i128 {
            let hi = u128::from(self.next_u64());
            let lo = u128::from(self.next_u64());
            #[allow(clippy::cast_possible_wrap)]
            let value = ((hi << 64) | lo) as i128;
            value
        }

        /// A random amount biased toward every magnitude: a uniformly random
        /// bit pattern shifted right by a random 0..=127 bits, with a random
        /// sign. Uniform 128-bit draws alone are almost all ~2^127.
        fn next_amount(&mut self) -> i128 {
            let shift = self.next_u64() % 128;
            let magnitude = self.next_i128().cast_unsigned() >> shift;
            #[allow(clippy::cast_possible_wrap)]
            let value = magnitude as i128;
            if self.next_u64() & 1 == 0 {
                value
            } else {
                value.wrapping_neg()
            }
        }

        fn next_bps(&mut self, max: u32) -> u32 {
            #[allow(clippy::cast_possible_truncation)]
            let bps = (self.next_u64() % (u64::from(max) + 1)) as u32;
            bps
        }
    }

    /// Amounts at which an overflow bug would show: the extremes, the
    /// boundaries of the old naive `amount * bps` range, and small values.
    fn boundary_amounts() -> [i128; 16] {
        [
            i128::MIN,
            i128::MIN + 1,
            i128::MAX,
            i128::MAX - 1,
            i128::MAX / BPS_DENOMINATOR,
            i128::MAX / BPS_DENOMINATOR + 1,
            i128::MIN / BPS_DENOMINATOR,
            i128::MIN / BPS_DENOMINATOR - 1,
            i128::MAX / 2,
            i128::MIN / 2,
            -1,
            0,
            1,
            9_999,
            10_000,
            10_001,
        ]
    }

    /// Independent oracle: `trunc(amount * bps / 10_000)` computed with a
    /// 192-bit intermediate, so it is exact for every `i128` and every `u32`
    /// rate. Returns `None` only if the true result does not fit in `i128`.
    fn oracle_bps_of(amount: i128, bps: u32) -> Option<i128> {
        let negative = amount < 0;
        let magnitude = amount.unsigned_abs();
        let (hi, lo) = (magnitude >> 64, magnitude & u128::from(u64::MAX));
        // Each limb product is below 2^96, so it fits in u128.
        let p_hi = hi * u128::from(bps);
        let p_lo = lo * u128::from(bps);
        // product = p_hi * 2^64 + p_lo. Long division by 10_000:
        let d = 10_000u128;
        let q_hi = p_hi / d;
        let r_hi = p_hi % d;
        // r_hi < 10_000, so r_hi * 2^64 < 2^78; plus p_lo < 2^96 fits.
        let rest = (r_hi << 64) + p_lo;
        let q_lo = rest / d;
        // q = q_hi * 2^64 + q_lo; reject if that exceeds u128.
        let q = q_hi.checked_mul(1u128 << 64)?.checked_add(q_lo)?;
        if negative {
            // -(2^127) is representable; anything larger in magnitude is not.
            if q == 1u128 << 127 {
                Some(i128::MIN)
            } else {
                i128::try_from(q).ok().map(|v| -v)
            }
        } else {
            i128::try_from(q).ok()
        }
    }

    fn amounts(rng: &mut SplitMix64) -> impl Iterator<Item = i128> + '_ {
        boundary_amounts()
            .into_iter()
            .chain((0..CASES).map(move |_| rng.next_amount()))
    }

    /// `bps_of` matches the 192-bit oracle for every amount and every rate
    /// up to 100%, and is never `None` there: the safe range documented on
    /// `bps_of` is the whole `i128` range.
    #[test]
    fn fuzz_bps_of_is_exact_over_full_i128_range() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0001);
        let mut checked = 0usize;
        for amount in amounts(&mut rng).collect::<std::vec::Vec<_>>() {
            for bps in [
                0,
                1,
                2,
                100,
                500,
                1_000,
                2_000,
                9_999,
                10_000,
                rng.next_bps(10_000),
            ] {
                let got = bps_of(amount, bps);
                assert!(got.is_some(), "bps_of({amount}, {bps}) must not fail");
                assert_eq!(got, oracle_bps_of(amount, bps), "bps_of({amount}, {bps})");
                let share = got.unwrap();
                assert!(share.unsigned_abs() <= amount.unsigned_abs());
                checked += 1;
            }
        }
        assert!(checked >= CASES * 10);
    }

    /// Above 100% the result is `None` exactly when the true share does not
    /// fit in `i128`: never a wrapped or truncated value.
    #[test]
    fn fuzz_bps_of_above_full_rate_fails_only_on_real_overflow() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0002);
        for amount in amounts(&mut rng).collect::<std::vec::Vec<_>>() {
            for bps in [10_001, 20_000, 1_000_000, u32::MAX, rng.next_bps(u32::MAX)] {
                assert_eq!(
                    bps_of(amount, bps),
                    oracle_bps_of(amount, bps),
                    "bps_of({amount}, {bps})"
                );
            }
        }
    }

    /// For any amount and any in-range rates the split succeeds, conserves
    /// value exactly, and pays each party the oracle's share.
    #[test]
    fn fuzz_split_conserves_value_over_full_i128_range() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0003);
        for amount in amounts(&mut rng).collect::<std::vec::Vec<_>>() {
            // Rates up to the contract ceilings, plus the extremes.
            let fee_bps = rng.next_bps(10_000);
            let keeper_bps = rng.next_bps(5_000);
            let referral_bps = rng.next_bps(5_000);
            let has_referrer = rng.next_u64() & 1 == 0;
            for (f, k, r) in [
                (fee_bps, keeper_bps, referral_bps),
                (1_000, 500, 2_000),
                (10_000, 10_000, 0),
                (0, 0, 0),
            ] {
                let (fee, tip, referral, merchant) =
                    split_mandate_fee(amount, f, k, r, has_referrer, 10_000, 10_000)
                        .unwrap_or_else(|| panic!("split({amount}, {f}, {k}, {r}) failed"));

                assert_eq!(Some(fee), oracle_bps_of(amount, f));
                let gross = amount - fee;
                assert_eq!(Some(tip), oracle_bps_of(gross, k));
                let expected_referral = if has_referrer {
                    oracle_bps_of(gross, r)
                } else {
                    Some(0)
                };
                assert_eq!(Some(referral), expected_referral);

                // Exact conservation, computed with checked arithmetic.
                let total = fee
                    .checked_add(tip)
                    .and_then(|t| t.checked_add(referral))
                    .and_then(|t| t.checked_add(merchant));
                assert_eq!(total, Some(amount), "split({amount}) does not sum");

                // No party is paid against the direction of the charge.
                for part in [fee, tip, referral, merchant] {
                    if amount >= 0 {
                        assert!(part >= 0);
                    } else {
                        assert!(part <= 0);
                    }
                }
            }
        }
    }

    /// The production rates (1% fee, 2% tip, 10% referral) on random charge
    /// amounts across the full positive range.
    #[test]
    fn fuzz_split_with_contract_rates_never_fails_for_positive_charges() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0004);
        for _ in 0..CASES {
            let amount = rng.next_amount().checked_abs().unwrap_or(i128::MAX);
            let (fee, tip, referral, merchant) =
                split_mandate_fee(amount, 100, 200, 1_000, true, 500, 2_000).unwrap();
            assert!(fee >= 0 && tip >= 0 && referral >= 0 && merchant >= 0);
            // 1% fee, then 2% + 10% of the rest: the merchant keeps ~87.1%,
            // never less than 87% (rounding only ever favours the merchant).
            assert!(merchant >= amount / 100 * 87);
            assert_eq!(fee + tip + referral + merchant, amount);
        }
    }

    #[test]
    fn fuzz_discount_matches_oracle_over_full_i128_range() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0005);
        for amount in amounts(&mut rng).collect::<std::vec::Vec<_>>() {
            let bps = rng.next_bps(10_000);
            let expected = oracle_bps_of(amount, bps).and_then(|d| amount.checked_sub(d));
            assert_eq!(apply_discount(amount, bps), expected);
            assert!(expected.is_some());
        }
    }

    /// Proration over random prices and periods: never panics, is never more
    /// than the price difference, and fails only when the difference itself
    /// does not fit in `i128`.
    #[test]
    fn fuzz_proration_over_full_i128_range() {
        let mut rng = SplitMix64(0x0441_F00D_0000_0006);
        for _ in 0..CASES {
            let old_amount = rng.next_amount();
            let new_amount = rng.next_amount();
            let old_period = rng.next_u64() >> (rng.next_u64() % 64);
            let now = rng.next_u64() >> 1;
            let next_charge = now.saturating_add(rng.next_u64() >> (rng.next_u64() % 64));

            let got = prorated_upgrade(old_amount, new_amount, old_period, next_charge, now);
            match new_amount.checked_sub(old_amount) {
                None => assert_eq!(got, None),
                Some(difference) if difference <= 0 || old_period == 0 => {
                    assert_eq!(got, Some(0));
                }
                // Periods above 2^63 seconds are outside the documented
                // safe range and are reported, never wrapped.
                Some(_) if i128::from(old_period) > MAX_EXACT_DENOMINATOR => {
                    assert_eq!(got, None);
                }
                Some(difference) => {
                    let charged = got.expect("in-range proration must succeed");
                    assert!(charged >= 0 && charged <= difference);
                    if next_charge.saturating_sub(now) >= old_period {
                        assert_eq!(charged, difference);
                    }
                }
            }
        }
    }
}
