#![cfg(test)]
//! Vault precision tests for tokens with 0 and 18 decimals.
//!
//! The vault stores balances in the token's smallest unit and never scales
//! them, so every operation must stay exact for a whole-unit token
//! (`decimals() == 0`) and for a high-precision token (`decimals() == 18`).

extern crate std;

use super::*;
use payflow_test_token::{TestToken, TestTokenClient};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{Address, Env};

/// One whole token for an 18-decimal token.
const ONE_18: i128 = 1_000_000_000_000_000_000;
const MANDATE_A: u64 = 1;
const MANDATE_B: u64 = 2;

struct DecimalHarness<'a> {
    env: Env,
    vault: VaultClient<'a>,
    vault_id: Address,
    token: Address,
    token_admin: Address,
    test_token: TestTokenClient<'a>,
}

fn setup_with_decimals(decimals: u32) -> DecimalHarness<'static> {
    setup_with_decimals_and_cap(decimals, BPS_DENOMINATOR)
}

fn setup_with_decimals_and_cap(decimals: u32, reserve_cap_bps: u32) -> DecimalHarness<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let subscription = Address::generate(&env);

    let token = env.register(TestToken, (token_admin.clone(),));
    let test_token = TestTokenClient::new(&env, &token);
    test_token.set_decimals(&decimals);
    assert_eq!(test_token.decimals(), decimals);

    let recovery_addresses: soroban_sdk::Vec<Address> = soroban_sdk::Vec::new(&env);
    let vault_id = env.register(
        Vault,
        (admin, reserve_cap_bps, 0u32, recovery_addresses, 0u32, 0u64),
    );
    let vault = VaultClient::new(&env, &vault_id);
    vault.set_subscription(&subscription);

    DecimalHarness {
        env,
        vault,
        vault_id,
        token,
        token_admin,
        test_token,
    }
}

fn funded(h: &DecimalHarness, amount: i128) -> Address {
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &amount);
    user
}

fn next_window(h: &DecimalHarness) {
    let now = h.env.ledger().timestamp();
    h.env
        .ledger()
        .set_timestamp(now + VAULT_OPERATION_WINDOW_SECS + 1);
}

// ---------------------------------------------------------------------------
// 0 decimals: balances are whole units with no fractional part
// ---------------------------------------------------------------------------

#[test]
fn zero_decimal_deposit_withdraw_and_withdraw_all_are_exact() {
    let h = setup_with_decimals(0);
    let user = funded(&h, 1_000);

    h.vault.deposit(&user, &h.token, &100);
    assert_eq!(h.vault.balance(&user, &h.token), 100);
    assert_eq!(h.test_token.balance(&user), 900);
    assert_eq!(h.test_token.balance(&h.vault_id), 100);

    h.vault.withdraw(&user, &h.token, &30);
    assert_eq!(h.vault.balance(&user, &h.token), 70);
    assert_eq!(h.test_token.balance(&user), 930);
    assert_eq!(h.test_token.balance(&h.vault_id), 70);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), 70);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 1_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);
}

#[test]
fn zero_decimal_single_unit_deposits_and_withdrawals_do_not_round() {
    let h = setup_with_decimals(0);
    let user = funded(&h, 10);
    let destination = Address::generate(&h.env);

    // One whole unit is the smallest amount the token can move. Eight
    // operations fill one window, so advance between batches.
    h.vault.deposit(&user, &h.token, &1);
    h.vault.deposit(&user, &h.token, &1);
    h.vault.deposit(&user, &h.token, &1);
    h.vault.deposit(&user, &h.token, &1);
    assert_eq!(h.vault.balance(&user, &h.token), 4);

    next_window(&h);
    h.vault.withdraw_to(&user, &h.token, &destination, &1);
    h.vault.withdraw(&user, &h.token, &1);
    assert_eq!(h.vault.balance(&user, &h.token), 2);
    // The withdraw_to unit went to the destination; only the plain withdraw
    // returned to the user's wallet.
    assert_eq!(h.test_token.balance(&user), 7);
    assert_eq!(h.test_token.balance(&destination), 1);
    assert_eq!(h.test_token.balance(&h.vault_id), 2);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), 2);
    assert_eq!(h.test_token.balance(&user), 9);
    assert_eq!(h.test_token.balance(&destination), 1);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);
}

#[test]
fn zero_decimal_debit_split_and_multi_are_exact() {
    let h = setup_with_decimals(0);
    let user = funded(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    let keeper = Address::generate(&h.env);

    h.vault.deposit(&user, &h.token, &1_000);
    h.vault
        .debit_split(&user, &h.token, &merchant, &333, &fee_to, &67);

    assert_eq!(h.vault.balance(&user, &h.token), 600);
    assert_eq!(h.test_token.balance(&merchant), 333);
    assert_eq!(h.test_token.balance(&fee_to), 67);
    assert_eq!(h.test_token.balance(&h.vault_id), 600);

    let mut legs = soroban_sdk::Vec::new(&h.env);
    legs.push_back((merchant.clone(), 100_i128));
    legs.push_back((fee_to.clone(), 0_i128));
    legs.push_back((keeper.clone(), 50_i128));
    h.vault
        .debit_multi_mandate(&user, &h.token, &MANDATE_A, &legs);

    assert_eq!(h.vault.balance(&user, &h.token), 450);
    assert_eq!(h.test_token.balance(&merchant), 433);
    assert_eq!(h.test_token.balance(&fee_to), 67);
    assert_eq!(h.test_token.balance(&keeper), 50);
    assert_eq!(h.test_token.balance(&h.vault_id), 450);
}

#[test]
fn zero_decimal_reserves_and_top_up_target_are_exact() {
    let h = setup_with_decimals(0);
    let user = funded(&h, 1_000);

    h.vault.deposit(&user, &h.token, &1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &250);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 250);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 250);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 750);
    // Target 5 * 100 = 500; mandate A can reach its own reserve (250) plus
    // the unreserved balance (750) = 1_000, so it is already covered.
    let target = h.vault.top_up_target(&user, &h.token, &MANDATE_A, &100, &5);
    assert_eq!(target, 0);

    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &500);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 750);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 250);
    // Mandate A can reach only its own reserve (250) plus the 250 unreserved
    // = 500, against a 5 * 100 = 500 target.
    assert_eq!(
        h.vault.top_up_target(&user, &h.token, &MANDATE_A, &100, &5),
        0
    );
    assert_eq!(
        h.vault.top_up_target(&user, &h.token, &MANDATE_A, &101, &5),
        5
    );
}

// ---------------------------------------------------------------------------
// 18 decimals: smallest-unit and large-value arithmetic stay exact
// ---------------------------------------------------------------------------

#[test]
fn eighteen_decimal_deposit_withdraw_and_withdraw_all_are_exact() {
    let h = setup_with_decimals(18);
    let user = funded(&h, 10 * ONE_18);

    // A value with all 18 decimal places populated must be stored verbatim.
    let amount = 1_234_567_890_123_456_789_i128;
    h.vault.deposit(&user, &h.token, &amount);

    assert_eq!(h.vault.balance(&user, &h.token), amount);
    assert_eq!(h.test_token.balance(&user), 10 * ONE_18 - amount);
    assert_eq!(h.test_token.balance(&h.vault_id), amount);

    // Withdraw the smallest possible unit: one raw unit must not be rounded
    // away or scaled.
    h.vault.withdraw(&user, &h.token, &1);
    assert_eq!(h.vault.balance(&user, &h.token), amount - 1);
    assert_eq!(h.test_token.balance(&user), 10 * ONE_18 - amount + 1);
    assert_eq!(h.test_token.balance(&h.vault_id), amount - 1);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), amount - 1);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 10 * ONE_18);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);
}

#[test]
fn eighteen_decimal_accumulation_has_no_precision_loss() {
    let h = setup_with_decimals(18);
    let user = funded(&h, 10 * ONE_18);

    // Each deposit fills one window's limit of eight operations.
    let deposits = [
        999_999_999_999_999_999_i128,
        1_i128,
        123_456_789_012_345_678_i128,
        876_543_210_987_654_322_i128,
        1_000_000_000_000_000_001_i128,
        500_000_000_000_000_000_i128,
        500_000_000_000_000_000_i128,
        7_i128,
    ];
    let mut expected = 0_i128;
    for chunk in deposits.chunks(4) {
        for amount in chunk {
            h.vault.deposit(&user, &h.token, amount);
            expected += *amount;
        }
        next_window(&h);
    }

    assert_eq!(expected, 4 * ONE_18 + 8);
    assert_eq!(h.vault.balance(&user, &h.token), expected);
    assert_eq!(h.test_token.balance(&h.vault_id), expected);
    assert_eq!(h.test_token.balance(&user), 10 * ONE_18 - expected);
}

#[test]
fn eighteen_decimal_large_amounts_stay_exact() {
    let h = setup_with_decimals(18);
    // 1 billion whole tokens at 18 decimals: a large i128 value well below
    // the type's maximum, with no precision loss.
    let large = 1_000_000_000_000_000_000_000_000_000_i128;
    let user = funded(&h, large);
    let merchant = Address::generate(&h.env);

    h.vault.deposit(&user, &h.token, &large);
    assert_eq!(h.vault.balance(&user, &h.token), large);

    let debit = 999_999_999_999_999_999_999_999_999_i128;
    h.vault.debit(&user, &h.token, &merchant, &debit);
    assert_eq!(h.vault.balance(&user, &h.token), 1);
    assert_eq!(h.test_token.balance(&merchant), debit);
    assert_eq!(h.test_token.balance(&h.vault_id), 1);
}

#[test]
fn eighteen_decimal_debit_split_and_multi_are_exact() {
    let h = setup_with_decimals(18);
    let user = funded(&h, 5 * ONE_18);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    let keeper = Address::generate(&h.env);

    h.vault.deposit(&user, &h.token, &(5 * ONE_18));

    let merchant_share = 1_999_999_999_999_999_999_i128;
    let fee_share = 333_333_333_333_333_333_i128;
    h.vault.debit_split(
        &user,
        &h.token,
        &merchant,
        &merchant_share,
        &fee_to,
        &fee_share,
    );

    let spent = merchant_share + fee_share;
    assert_eq!(h.vault.balance(&user, &h.token), 5 * ONE_18 - spent);
    assert_eq!(h.test_token.balance(&merchant), merchant_share);
    assert_eq!(h.test_token.balance(&fee_to), fee_share);
    assert_eq!(h.test_token.balance(&h.vault_id), 5 * ONE_18 - spent);

    let mut legs = soroban_sdk::Vec::new(&h.env);
    legs.push_back((merchant.clone(), 1_i128));
    legs.push_back((fee_to.clone(), 0_i128));
    legs.push_back((keeper.clone(), 999_999_999_999_999_999_i128));
    h.vault
        .debit_multi_mandate(&user, &h.token, &MANDATE_A, &legs);

    assert_eq!(
        h.vault.balance(&user, &h.token),
        5 * ONE_18 - spent - ONE_18
    );
    assert_eq!(h.test_token.balance(&merchant), merchant_share + 1);
    assert_eq!(h.test_token.balance(&fee_to), fee_share);
    assert_eq!(h.test_token.balance(&keeper), ONE_18 - 1);
    assert_eq!(
        h.test_token.balance(&h.vault_id),
        5 * ONE_18 - spent - ONE_18
    );
}

#[test]
fn eighteen_decimal_reserves_and_top_up_target_are_exact() {
    let h = setup_with_decimals(18);
    let user = funded(&h, 2 * ONE_18);

    h.vault.deposit(&user, &h.token, &(2 * ONE_18));
    let reserve = ONE_18 + 7;
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &reserve);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), reserve);
    assert_eq!(h.vault.reserved_total(&user, &h.token), reserve);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), ONE_18 - 7);

    // Target: 5 * (ONE_18 + 1) = 5 * ONE_18 + 5. Available: 2 * ONE_18.
    let target = h
        .vault
        .top_up_target(&user, &h.token, &MANDATE_A, &(ONE_18 + 1), &5);
    assert_eq!(target, 3 * ONE_18 + 5);
}

#[test]
fn eighteen_decimal_reserve_cap_rounds_down_only_at_the_smallest_unit() {
    // 90% reserve cap: cap = floor(balance * 9_000 / 10_000).
    let h = setup_with_decimals_and_cap(18, 9_000);
    let user = funded(&h, 2 * ONE_18);

    // 1_000_000_000_000_000_001 * 9_000 / 10_000 =
    // 900_000_000_000_000_000 remainder 9_000 -> exact floor is
    // 900_000_000_000_000_000 (the fractional raw unit is not representable).
    let balance = ONE_18 + 1;
    h.vault.deposit(&user, &h.token, &balance);

    let cap = 900_000_000_000_000_000_i128;
    assert_eq!(
        h.vault
            .try_set_reserve(&user, &h.token, &MANDATE_A, &(cap + 1)),
        Err(Ok(Error::ReserveCapExceeded))
    );
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &cap);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), cap);
    assert_eq!(h.vault.reserved_total(&user, &h.token), cap);
}

#[test]
fn eighteen_decimal_balances_are_conserved_across_users() {
    let h = setup_with_decimals(18);
    let user_a = funded(&h, 3 * ONE_18);
    let user_b = funded(&h, 2 * ONE_18);
    let merchant = Address::generate(&h.env);

    let deposit_a = ONE_18 + 123_456_789_012_345_679_i128;
    let deposit_b = 777_777_777_777_777_777_i128;
    h.vault.deposit(&user_a, &h.token, &deposit_a);
    h.vault.deposit(&user_b, &h.token, &deposit_b);

    let debit_a = 333_333_333_333_333_333_i128;
    let debit_b = 111_111_111_111_111_111_i128;
    h.vault.debit(&user_a, &h.token, &merchant, &debit_a);
    h.vault.debit(&user_b, &h.token, &merchant, &debit_b);

    next_window(&h);
    let withdraw_a = 1_i128;
    let withdraw_b = 111_111_111_111_111_111_i128;
    h.vault.withdraw(&user_a, &h.token, &withdraw_a);
    h.vault.withdraw(&user_b, &h.token, &withdraw_b);

    let balance_a = deposit_a - debit_a - withdraw_a;
    let balance_b = deposit_b - debit_b - withdraw_b;
    assert_eq!(h.vault.balance(&user_a, &h.token), balance_a);
    assert_eq!(h.vault.balance(&user_b, &h.token), balance_b);

    let internal_total = balance_a + balance_b;
    assert_eq!(
        internal_total,
        deposit_a + deposit_b - debit_a - debit_b - withdraw_a - withdraw_b
    );
    assert_eq!(h.test_token.balance(&h.vault_id), internal_total);
    assert_eq!(h.test_token.balance(&merchant), debit_a + debit_b);
    assert_eq!(
        h.test_token.balance(&user_a),
        3 * ONE_18 - deposit_a + withdraw_a
    );
    assert_eq!(
        h.test_token.balance(&user_b),
        2 * ONE_18 - deposit_b + withdraw_b
    );
    assert_eq!(
        h.test_token.balance(&user_a)
            + h.test_token.balance(&user_b)
            + h.test_token.balance(&h.vault_id)
            + h.test_token.balance(&merchant),
        5 * ONE_18
    );
}

// ---------------------------------------------------------------------------
// Both token scales in one vault
// ---------------------------------------------------------------------------

#[test]
fn vault_tracks_zero_and_eighteen_decimal_tokens_independently() {
    let h = setup_with_decimals(0);
    let user = funded(&h, 1_000);
    let merchant = Address::generate(&h.env);

    // Second token in the same vault, with 18 decimals.
    let token_18 = h.env.register(TestToken, (h.token_admin.clone(),));
    let test_token_18 = TestTokenClient::new(&h.env, &token_18);
    test_token_18.set_decimals(&18);
    test_token_18.mint(&user, &(2 * ONE_18));

    h.vault.deposit(&user, &h.token, &100);
    h.vault.deposit(&user, &token_18, &(ONE_18 + 1));

    assert_eq!(h.vault.balance(&user, &h.token), 100);
    assert_eq!(h.vault.balance(&user, &token_18), ONE_18 + 1);
    assert_eq!(h.test_token.balance(&h.vault_id), 100);
    assert_eq!(test_token_18.balance(&h.vault_id), ONE_18 + 1);

    // Spending from one token leaves the other untouched.
    h.vault.debit(&user, &token_18, &merchant, &1);
    assert_eq!(h.vault.balance(&user, &token_18), ONE_18);
    assert_eq!(h.vault.balance(&user, &h.token), 100);
    assert_eq!(
        h.vault.balances(
            &user,
            &soroban_sdk::vec![&h.env, h.token.clone(), token_18.clone()]
        ),
        soroban_sdk::vec![&h.env, 100_i128, ONE_18]
    );
}
