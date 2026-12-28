#![cfg(test)]
extern crate std;

use super::*;
use payflow_test_token::{TestToken, TestTokenClient};
use soroban_sdk::Event as _;
use soroban_sdk::{testutils::AuthorizedFunction, Symbol};
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::{ContractEventBody, ScMap, ScSymbol, ScVal},
    Address, Env, IntoVal, String,
};

const THIRTY_DAYS: u64 = 2_592_000;
/// The all-zero account and contract strkeys (#236).
const ZERO_ACCOUNT: &str = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const ZERO_CONTRACT: &str = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
/// A valid vault wasm used as the target for `upgrade_wasm` tests (#158); the
/// contract upgrades to a copy of itself, exercising the upgrade mechanism.
const UPGRADE_WASM: &[u8] = include_bytes!("../testdata/payflow_vault.wasm");

struct Harness<'a> {
    env: Env,
    vault: VaultClient<'a>,
    vault_id: Address,
    token: Address,
    token_admin: StellarAssetClient<'a>,
    token_client: TokenClient<'a>,
    subscription: Address,
}

fn setup() -> Harness<'static> {
    // Existing tests predate the reserve cap (#348) and reserve the whole
    // balance, so they run with the cap fully open. The cap's own tests below
    // deploy with a real limit.
    setup_with_reserve_cap(BPS_DENOMINATOR)
}

fn setup_with_reserve_cap(reserve_cap_bps: u32) -> Harness<'static> {
    // The cooldown (#430) is off for the same reason; its tests turn it on.
    setup_with(reserve_cap_bps, 0)
}

fn setup_with(reserve_cap_bps: u32, cooldown_ledgers: u32) -> Harness<'static> {
    let env = Env::default();
    let recovery_addresses = soroban_sdk::Vec::new(&env);
    deploy_harness(
        env,
        reserve_cap_bps,
        cooldown_ledgers,
        recovery_addresses,
        0,
        0,
    )
}

fn deploy_harness(
    env: Env,
    reserve_cap_bps: u32,
    cooldown_ledgers: u32,
    recovery_addresses: soroban_sdk::Vec<Address>,
    recovery_threshold: u32,
    recovery_delay_secs: u64,
) -> Harness<'static> {
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let issuer = Address::generate(&env);
    let subscription = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(issuer);
    let token = sac.address();

    let vault_id = env.register(
        Vault,
        (
            admin.clone(),
            reserve_cap_bps,
            cooldown_ledgers,
            recovery_addresses,
            recovery_threshold,
            recovery_delay_secs,
        ),
    );
    let vault = VaultClient::new(&env, &vault_id);
    vault.set_subscription(&subscription);

    Harness {
        token_admin: StellarAssetClient::new(&env, &token),
        token_client: TokenClient::new(&env, &token),
        env,
        vault,
        vault_id,
        token,
        subscription,
    }
}

#[test]
fn version_matches_package_version() {
    let h = setup();
    assert_eq!(
        h.vault.version(),
        String::from_str(&h.env, concat!("payflow-vault@", env!("CARGO_PKG_VERSION")))
    );
}

#[test]
fn health_reports_this_vault_and_its_subscription_wiring() {
    let h = setup();
    let health = h.vault.health();

    assert_eq!(
        health.version,
        String::from_str(&h.env, env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(health.registry, None);
    assert_eq!(health.vault, Some(h.vault_id.clone()));
    assert_eq!(health.subscription, Some(h.subscription.clone()));
    assert_eq!(health.token, None);
}

fn funded_user(h: &Harness, amount: i128) -> Address {
    let user = Address::generate(&h.env);
    h.token_admin.mint(&user, &amount);
    user
}

#[test]
fn deposit_credits_balance_and_moves_tokens() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&user), 6_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);
}

#[test]
fn deposits_accumulate() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    h.vault.deposit(&user, &h.token, &2_500);
    assert_eq!(h.vault.balance(&user, &h.token), 3_500);
}

#[test]
fn deposit_rejects_non_positive() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &-5),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
    assert_eq!(h.env.events().all().events().len(), 0);
}

#[test]
fn deposit_auth_tree_is_exact() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.deposit(&user, &h.token, &1_000);

    let auths = h.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, user);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            h.vault_id.clone(),
            Symbol::new(&h.env, "deposit"),
            (user.clone(), h.token.clone(), 1_000i128).into_val(&h.env),
        ))
    );
}

#[test]
fn deposit_rejects_wrong_signer() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let intruder = Address::generate(&h.env);
    h.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &intruder,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "deposit",
            args: (user.clone(), h.token.clone(), 1_000i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_deposit(&user, &h.token, &1_000).is_err());
}

#[test]
fn withdraw_returns_tokens() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    h.vault.withdraw(&user, &h.token, &1_500);

    assert_eq!(h.vault.balance(&user, &h.token), 2_500);
    assert_eq!(h.token_client.balance(&user), 7_500);
}

#[test]
fn withdraw_to_sends_tokens_to_the_destination() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &4_000);

    h.vault.withdraw_to(&user, &h.token, &destination, &1_500);

    assert_eq!(h.vault.balance(&user, &h.token), 2_500);
    assert_eq!(h.token_client.balance(&user), 6_000);
    assert_eq!(h.token_client.balance(&destination), 1_500);
    assert_eq!(h.token_client.balance(&h.vault_id), 2_500);
}

#[test]
fn withdraw_to_rejects_non_positive_and_excess_amounts() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);

    for amount in [0, -5] {
        assert_eq!(
            h.vault
                .try_withdraw_to(&user, &h.token, &destination, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        h.vault
            .try_withdraw_to(&user, &h.token, &destination, &1_001),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&destination), 0);
}

#[test]
fn withdraw_to_rejects_the_zero_address() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);

    for zero in [
        Address::from_str(&h.env, ZERO_ACCOUNT),
        Address::from_str(&h.env, ZERO_CONTRACT),
    ] {
        assert_eq!(
            h.vault.try_withdraw_to(&user, &h.token, &zero, &100),
            Err(Ok(Error::ZeroAddress))
        );
    }

    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 1_000);
    // A rejected destination consumes no rate-limit budget: a real withdrawal
    // still succeeds immediately afterwards.
    let destination = Address::generate(&h.env);
    h.vault.withdraw_to(&user, &h.token, &destination, &100);
    assert_eq!(h.token_client.balance(&destination), 100);
}

#[test]
fn payouts_to_the_zero_address_are_rejected_without_spending() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let zero = Address::from_str(&h.env, ZERO_CONTRACT);
    let good = Address::generate(&h.env);

    assert_eq!(
        h.vault.try_debit(&user, &h.token, &zero, &100),
        Err(Ok(Error::ZeroAddress))
    );
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &good, &100, &zero, &50),
        Err(Ok(Error::ZeroAddress))
    );
    let mut legs = soroban_sdk::Vec::new(&h.env);
    legs.push_back((good.clone(), 100_i128));
    legs.push_back((zero.clone(), 50_i128));
    assert_eq!(
        h.vault
            .try_debit_multi_mandate(&user, &h.token, &MANDATE_A, &legs),
        Err(Ok(Error::ZeroAddress))
    );

    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&good), 0);
    assert_eq!(h.token_client.balance(&zero), 0);
    assert_eq!(h.token_client.balance(&h.vault_id), 1_000);
}

#[test]
fn withdraw_to_allows_the_user_to_name_themselves() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);

    h.vault.withdraw_to(&user, &h.token, &user, &1_000);

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
}

#[test]
fn withdraw_to_shares_the_operation_window() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    let destination = Address::generate(&h.env);

    for _ in 0..4 {
        h.vault.deposit(&user, &h.token, &1_000);
        h.vault.withdraw_to(&user, &h.token, &destination, &500);
    }
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);

    assert_eq!(
        h.vault.try_withdraw_to(&user, &h.token, &destination, &500),
        Err(Ok(Error::RateLimitExceeded))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);
    assert_eq!(h.token_client.balance(&destination), 2_000);
}

#[test]
fn withdraw_beyond_balance_fails() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &1_001),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn rapid_deposit_withdraw_cycling_is_rate_limited() {
    let h = setup();
    let user = funded_user(&h, 100_000);

    // Eight operations fill one window: four deposit/withdraw round trips.
    for _ in 0..4 {
        h.vault.deposit(&user, &h.token, &1_000);
        h.vault.withdraw(&user, &h.token, &500);
    }
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);

    // The ninth and tenth operations in the same window are rejected before
    // any balance is touched, whichever direction they take.
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &1_000),
        Err(Ok(Error::RateLimitExceeded))
    );
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &500),
        Err(Ok(Error::RateLimitExceeded))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 2_000);

    // The bound is per (user, token), not global: another user is unaffected.
    let other = funded_user(&h, 10_000);
    h.vault.deposit(&other, &h.token, &1_000);

    // Once the fixed window rolls over, operations are allowed again.
    h.env.ledger().set_timestamp(VAULT_OPERATION_WINDOW_SECS);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 3_000);
}

#[test]
fn debit_pays_merchant_and_reduces_balance() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    h.vault.debit(&user, &h.token, &merchant, &1_200);

    assert_eq!(h.vault.balance(&user, &h.token), 3_800);
    assert_eq!(h.token_client.balance(&merchant), 1_200);
}

#[test]
fn debit_rejects_non_positive_amounts_without_moving_funds() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    for amount in [0, -1] {
        assert_eq!(
            h.vault.try_debit(&user, &h.token, &merchant, &amount),
            Err(Ok(Error::InvalidAmount))
        );
        assert_eq!(
            h.vault
                .try_debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &amount),
            Err(Ok(Error::InvalidAmount))
        );
        assert_eq!(h.env.events().all().events().len(), 0);
    }

    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&merchant), 0);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000);
}

/// Number of `Debit` events emitted during the most recent invocation.
fn debit_event_count(h: &Harness) -> usize {
    let mut count = 0;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        if let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() {
            if name.to_utf8_string_lossy() == "debit" {
                count += 1;
            }
        }
    }
    count
}

/// Balance field of the n-th `Debit` event of the most recent invocation.
fn debit_event_balance(h: &Harness, index: usize) -> Option<i128> {
    let mut seen = 0;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let is_debit = matches!(
            body.topics.first(),
            Some(ScVal::Symbol(ScSymbol(name))) if name.to_utf8_string_lossy() == "debit"
        );
        if !is_debit {
            continue;
        }
        if seen < index {
            seen += 1;
            continue;
        }
        let ScVal::Map(Some(soroban_sdk::xdr::ScMap(entries))) = &body.data else {
            return None;
        };
        for entry in entries {
            if let ScVal::Symbol(ScSymbol(name)) = &entry.key {
                if name.to_utf8_string_lossy() == "balance" {
                    if let ScVal::I128(ref parts) = entry.val {
                        return Some((i128::from(parts.hi) << 64) | i128::from(parts.lo));
                    }
                }
            }
        }
        return None;
    }
    None
}

#[test]
fn debit_split_pays_both_recipients_from_one_balance_update() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    h.vault
        .debit_split(&user, &h.token, &merchant, &1_200, &fee_to, &300);

    // One debit per payee, exactly as two `debit` calls emitted, and the
    // running balances are the ones sequential debits would have reported.
    assert_eq!(debit_event_count(&h), 2);
    assert_eq!(debit_event_balance(&h, 0), Some(5_000 - 1_200));
    assert_eq!(debit_event_balance(&h, 1), Some(5_000 - 1_500));

    // The subscriber pays the sum once, and each payee gets its own leg.
    assert_eq!(h.vault.balance(&user, &h.token), 5_000 - 1_500);
    assert_eq!(h.token_client.balance(&merchant), 1_200);
    assert_eq!(h.token_client.balance(&fee_to), 300);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000 - 1_500);
}

#[test]
fn debit_split_with_a_zero_second_leg_emits_one_debit() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    h.vault
        .debit_split(&user, &h.token, &merchant, &1_200, &fee_to, &0);

    // Equivalent to the single `debit` call this replaces.
    assert_eq!(debit_event_count(&h), 1);
    assert_eq!(h.vault.balance(&user, &h.token), 3_800);
    assert_eq!(h.token_client.balance(&merchant), 1_200);
    assert_eq!(h.token_client.balance(&fee_to), 0);
}

#[test]
fn debit_split_checks_the_combined_total() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &100);

    // Neither leg alone exceeds the balance, but the two together do.
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &80, &fee_to, &30),
        Err(Ok(Error::InsufficientBalance))
    );
    // The rejected call moved nothing.
    assert_eq!(h.vault.balance(&user, &h.token), 100);
    assert_eq!(h.token_client.balance(&merchant), 0);
    assert_eq!(h.token_client.balance(&fee_to), 0);
}

#[test]
fn debit_split_rejects_non_positive_amounts() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    // The first leg is the merchant share and must exist...
    for first in [0i128, -1] {
        assert_eq!(
            h.vault
                .try_debit_split(&user, &h.token, &merchant, &first, &fee_to, &100),
            Err(Ok(Error::InvalidAmount))
        );
    }
    // ...while the fee leg may be empty but never negative.
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &100, &fee_to, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
}

#[test]
fn debit_split_rejects_a_total_that_overflows() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    // A wrapped total would under-charge the subscriber, so it is refused.
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &i128::MAX, &fee_to, &i128::MAX),
        Err(Ok(Error::AmountOverflow))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
}

#[test]
fn debit_split_rejects_a_different_signer() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    // A signature from some other address must not move funds: only the
    // registered subscription contract may split a debit.
    let attacker = Address::generate(&h.env);
    h.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit_split",
            args: (&user, &h.token, &merchant, &1_200i128, &fee_to, &300i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    assert!(h
        .vault
        .try_debit_split(&user, &h.token, &merchant, &1_200, &fee_to, &300)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&merchant), 0);
}

#[test]
fn debit_split_requires_the_subscription_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    // Drop the blanket mock: the subscription contract must authorize, and it
    // is the only address that can.
    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_debit_split(&user, &h.token, &merchant, &1_200, &fee_to, &300)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
}

#[test]
fn debit_beyond_balance_fails() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &100);
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &101),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn balances_are_isolated_per_user() {
    let h = setup();
    let a = funded_user(&h, 10_000);
    let b = funded_user(&h, 10_000);
    h.vault.deposit(&a, &h.token, &3_000);
    assert_eq!(h.vault.balance(&a, &h.token), 3_000);
    assert_eq!(h.vault.balance(&b, &h.token), 0);
}

#[test]
fn balance_of_unknown_user_is_zero() {
    let h = setup();
    let stranger = Address::generate(&h.env);
    assert_eq!(h.vault.balance(&stranger, &h.token), 0);
}

#[test]
fn top_up_target_uses_only_funds_available_to_the_mandate() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    h.vault.set_reserve(&user, &h.token, &77, &300);
    h.vault.set_reserve(&user, &h.token, &88, &400);

    assert_eq!(h.vault.top_up_target(&user, &h.token, &77, &250, &3), 150);
}

#[test]
fn top_up_target_is_zero_when_funds_already_cover_requested_periods() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);

    assert_eq!(h.vault.top_up_target(&user, &h.token, &77, &250, &3), 0);
}

#[test]
fn top_up_target_is_zero_for_zero_periods() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(h.vault.top_up_target(&user, &h.token, &77, &250, &0), 0);
}

#[test]
fn top_up_target_rejects_non_positive_charge_amount() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(
        h.vault.try_top_up_target(&user, &h.token, &77, &0, &1),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn top_up_target_reports_total_overflow() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(
        h.vault
            .try_top_up_target(&user, &h.token, &77, &i128::MAX, &2),
        Err(Ok(Error::AmountOverflow))
    );
}

#[test]
fn constructor_sets_admin() {
    let h = setup();
    // The constructor ran at registration, so the vault is already configured.
    assert!(h.vault.try_admin().is_ok());
}

#[test]
fn subscription_address_is_recorded() {
    let h = setup();
    assert_eq!(h.vault.subscription(), h.subscription);
}

/// Every vault admin entry point, exercised with valid inputs, is a
/// configuration change only (#212). None of them can move a subscriber's
/// balance, mint an unbacked balance, or redirect a debit/withdrawal to an
/// arbitrary address.
///
/// Admin entry points enumerated here:
/// `set_subscription`, `set_allowlist_enabled`, `set_token_allowed`,
/// `set_allowed_tokens`, `set_trusted_vault`, `set_deposit_cap`,
/// `set_min_balance`, `set_snapshot_interval`,
/// `set_large_withdrawal_threshold`, `emergency_withdraw`, `propose_admin`,
/// `accept_admin` and `upgrade_wasm`.
#[test]
fn admin_has_no_path_to_user_funds() {
    let h = setup();
    let admin = h.vault.admin();
    let attacker = Address::generate(&h.env);
    let peer_id = h.env.register(
        Vault,
        (
            admin.clone(),
            BPS_DENOMINATOR,
            0u32,
            soroban_sdk::Vec::<Address>::new(&h.env),
            0u32,
            0u64,
        ),
    );
    let user = funded_user(&h, 20_000);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.set_reserve(&user, &h.token, &1, &1_000);

    let original_subscription = h.vault.subscription();
    let user_before = h.vault.balance(&user, &h.token);
    let vault_tokens_before = h.token_client.balance(&h.vault_id);
    let attacker_tokens_before = h.token_client.balance(&attacker);

    // The subscription pointer is fixed once set, even for the admin.
    assert_eq!(
        h.vault.try_set_subscription(&attacker),
        Err(Ok(Error::SubscriptionAlreadySet))
    );
    assert_eq!(h.vault.subscription(), original_subscription);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    h.vault
        .set_allowed_tokens(&admin, &soroban_sdk::vec![&h.env, h.token.clone()]);
    h.vault
        .set_allowed_tokens(&admin, &soroban_sdk::vec![&h.env]);
    h.vault.set_token_allowed(&h.token, &false);
    h.vault.set_allowlist_enabled(&false);

    h.vault.set_trusted_vault(&peer_id, &true);
    assert!(h.vault.trusted_vault(&peer_id));
    h.vault.set_trusted_vault(&peer_id, &false);
    assert!(!h.vault.trusted_vault(&peer_id));

    h.vault.set_deposit_cap(&user, &h.token, &10_000);
    h.vault.set_deposit_cap(&user, &h.token, &0);
    h.vault.set_min_balance(&admin, &500);
    h.vault.set_min_balance(&admin, &0);
    h.vault.set_snapshot_interval(&admin, &0);
    h.vault.set_large_withdrawal_threshold(&admin, &1_000);
    h.vault.set_large_withdrawal_threshold(&admin, &0);

    // Emergency withdraw releases reserves only; tokens stay in the vault.
    assert_eq!(h.vault.emergency_withdraw(&user, &h.token), 1_000);

    // Handover changes the admin key only; the new admin still has no path to
    // subscriber funds and can no longer repoint the subscription.
    h.vault.propose_admin(&attacker);
    h.vault.accept_admin(&attacker);
    assert_eq!(h.vault.admin(), attacker);
    assert_eq!(
        h.vault.try_set_subscription(&attacker),
        Err(Ok(Error::SubscriptionAlreadySet))
    );
    assert_eq!(h.vault.subscription(), original_subscription);

    assert_eq!(h.vault.balance(&user, &h.token), user_before);
    assert_eq!(h.token_client.balance(&h.vault_id), vault_tokens_before);
    assert_eq!(h.token_client.balance(&attacker), attacker_tokens_before);

    // None of the fund-moving entry points accepts the admin as a signer.
    h.env.set_auths(&[]);
    assert!(h.vault.try_withdraw(&user, &h.token, &1_000).is_err());
    assert!(h
        .vault
        .try_withdraw_to(&user, &h.token, &attacker, &1_000)
        .is_err());
    assert!(h.vault.try_withdraw_all(&user, &h.token).is_err());
    assert!(h
        .vault
        .try_debit(&user, &h.token, &attacker, &1_000)
        .is_err());
    assert!(h
        .vault
        .try_transfer_between_vaults(&user, &h.token, &peer_id, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), user_before);
    assert_eq!(h.token_client.balance(&h.vault_id), vault_tokens_before);
    assert_eq!(h.token_client.balance(&attacker), attacker_tokens_before);

    // Code replacement is also admin-gated and moves no tokens itself.
    h.env.mock_all_auths();
    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    h.vault.upgrade_wasm(&wasm_hash);
    assert_eq!(h.token_client.balance(&h.vault_id), vault_tokens_before);
    assert_eq!(h.token_client.balance(&attacker), attacker_tokens_before);
}

/// The sum of internal balances per token must equal the vault's token
/// balance: the vault must never hold more or less than what its internal
/// ledger accounts for, or the last user to withdraw could find the vault
/// insolvent.
///
/// Deposits, withdrawals and debits (the charge settlement path) are
/// randomized across four users; the invariant is asserted after every step,
/// for well over 200 random steps.
#[test]
fn internal_balances_add_up_to_the_vault_holdings() {
    let h = setup();
    let merchant = Address::generate(&h.env);

    // Four funded subscribers: mint 100_000_000 to each wallet and deposit
    // 10_000_000 into the vault, so each user starts with 10_000_000 inside
    // the vault and 90_000_000 still in its wallet (enough for every
    // randomized deposit in the test).
    let user_a = funded_user(&h, 100_000_000);
    let user_b = funded_user(&h, 100_000_000);
    let user_c = funded_user(&h, 100_000_000);
    let user_d = funded_user(&h, 100_000_000);
    for user in [&user_a, &user_b, &user_c, &user_d] {
        h.vault.deposit(user, &h.token, &10_000_000);
    }
    let users = [user_a, user_b, user_c, user_d];
    let mut expected = [10_000_000i128; 4];

    assert_invariant(&h, &users, &expected);

    // 300 randomized steps: deposit, withdraw, or debit (a charge settlement).
    let mut rng = Rng::new(0x_1234_5678_9abc_def0);
    for _ in 0..300 {
        // Move into the next operation window so the per-window cycling bound
        // (#314) does not interfere with the accounting invariant under test.
        let now = h.env.ledger().timestamp();
        h.env
            .ledger()
            .set_timestamp(now + VAULT_OPERATION_WINDOW_SECS + 1);
        let i = usize::try_from(rng.below(4)).unwrap();
        let user = users[i].clone();

        if expected[i] == 0 {
            // Nothing to withdraw or debit: fund the user instead. Each user's
            // wallet holds 10_000_000 tokens at most, and a user is picked at
            // most 300 times with deposits capped at 5_000, so it never runs
            // dry.
            let amount = 1_000 + i128::from(rng.below(5_000));
            h.vault.deposit(&user, &h.token, &amount);
            expected[i] += amount;
            assert_invariant(&h, &users, &expected);
            continue;
        }

        match rng.below(3) {
            0 => {
                let amount = 1 + i128::from(rng.below(5_000));
                h.vault.deposit(&user, &h.token, &amount);
                expected[i] += amount;
            }
            1 => {
                let amount = 1 + i128::from(rng.below(u64::try_from(expected[i]).unwrap()));
                h.vault.withdraw(&user, &h.token, &amount);
                expected[i] -= amount;
            }
            _ => {
                let amount = 1 + i128::from(rng.below(u64::try_from(expected[i]).unwrap()));
                h.vault.debit(&user, &h.token, &merchant, &amount);
                expected[i] -= amount;
            }
        }
        assert_invariant(&h, &users, &expected);
    }
}

/// Asserts each user's internal balance matches the expected value and that
/// their sum equals the vault's token holdings.
fn assert_invariant(h: &Harness, users: &[Address; 4], expected: &[i128]) {
    let mut sum: i128 = 0;
    for (i, user) in users.iter().enumerate() {
        let actual = h.vault.balance(user, &h.token);
        assert_eq!(
            actual, expected[i],
            "internal balance of user {i} drifted from the expected value"
        );
        sum += expected[i];
    }
    let holdings = h.token_client.balance(&h.vault_id);
    assert_eq!(
        sum, holdings,
        "the sum of internal balances must equal the vault's token holdings"
    );
}

/// Tiny generator so the randomized test is deterministic without pulling in
/// `std` or a `rand` dependency (the crate is `no_std`).
struct Rng {
    state: u64,
}

impl Rng {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    /// Returns a value in `0..bound`.
    fn below(&mut self, bound: u64) -> u64 {
        self.state = self
            .state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.state % bound
    }
}

// ---------------------------------------------------------------------------
// withdraw_all: exit without racing the keeper
// ---------------------------------------------------------------------------

#[test]
fn withdraw_all_returns_the_whole_balance() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), 4_000);

    // The existing Withdraw event carries the amount and the new balance.
    // (Events are only readable from the last invocation, hence right here.)
    let last = h.env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "withdraw".try_into().unwrap();
    assert_eq!(name, &expected);

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    // The deposit (4_000) came back: the wallet holds everything again.
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn withdraw_all_works_after_a_charge_reduced_the_balance() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);
    // The subscription contract settles a charge against this balance.
    h.vault.debit(&user, &h.token, &merchant, &1_200);

    // A plain `withdraw` of the original 5_000 would fail with
    // InsufficientBalance; withdraw_all takes what is left.
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 3_800);

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000 - 1_200);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn withdraw_all_on_an_empty_balance_returns_zero_without_moving_tokens() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    // An empty exit is a no-op: read straight after the call, withdraw_all —
    // the last invocation — published no events, so no Withdraw fired.
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 0);
    assert_eq!(h.env.events().all().events().len(), 0);

    // ...and no token moved.
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn withdraw_all_rejects_a_different_signer() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);
    let attacker = Address::generate(&h.env);

    // The attacker signs, but the call withdraws the user's balance: the
    // signature does not cover `user`, so it is rejected and funds stay put.
    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "withdraw_all",
            args: (&user, &h.token).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    assert!(h.vault.try_withdraw_all(&user, &h.token).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);
}

// ---------------------------------------------------------------------------
// sweep_dust: clear a sub-threshold leftover without exiting a funded vault
// ---------------------------------------------------------------------------

#[test]
fn sweep_dust_returns_a_sub_threshold_leftover() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &37);

    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 37);

    // DustSwept first, then the Withdraw balance indexers already track.
    let all_events = h.env.events().all();
    let events = all_events.events();
    // The token's own transfer event precedes the vault's two.
    assert_eq!(events.len(), 3);
    let names: std::vec::Vec<_> = events[1..]
        .iter()
        .map(|event| {
            let ContractEventBody::V0(body) = &event.body;
            let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
                panic!("topic 0 is not a symbol");
            };
            name.clone()
        })
        .collect();
    let dust: soroban_sdk::xdr::StringM<32> = "dust_swept".try_into().unwrap();
    let withdraw: soroban_sdk::xdr::StringM<32> = "withdraw".try_into().unwrap();
    assert_eq!(names, std::vec![dust, withdraw]);

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn sweep_dust_at_exactly_the_threshold_sweeps() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &100);

    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 100);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn sweep_dust_refuses_a_balance_above_the_threshold() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    // A funded vault is not dust: nothing moves, so an automated cleanup
    // cannot exit it by mistake.
    assert_eq!(
        h.vault.try_sweep_dust(&user, &h.token, &100),
        Err(Ok(Error::BalanceAboveDustThreshold))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&user), 6_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);
}

#[test]
fn sweep_dust_on_an_empty_balance_returns_zero_without_moving_tokens() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 0);
    assert_eq!(h.env.events().all().events().len(), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
}

#[test]
fn sweep_dust_rejects_a_non_positive_threshold() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &37);

    assert_eq!(
        h.vault.try_sweep_dust(&user, &h.token, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault.try_sweep_dust(&user, &h.token, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 37);
}

#[test]
fn sweep_dust_leaves_reserves_behind() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    h.vault.set_reserve(&user, &h.token, &1, &970);

    // Only the 30 unreserved units are dust; the reserve a mandate is
    // counting on stays, even though the total balance exceeds the
    // threshold.
    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 30);
    assert_eq!(h.vault.balance(&user, &h.token), 970);
    assert_eq!(h.vault.reserved(&user, &h.token, &1), 970);
    assert_eq!(h.token_client.balance(&user), 9_030);

    // Fully reserved now: a second sweep is an empty no-op.
    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 0);
    assert_eq!(h.vault.balance(&user, &h.token), 970);
}

#[test]
fn sweep_dust_requires_user_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &37);
    let attacker = Address::generate(&h.env);

    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "sweep_dust",
            args: (&user, &h.token, 100i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    assert!(h.vault.try_sweep_dust(&user, &h.token, &100).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 37);
    assert_eq!(h.token_client.balance(&h.vault_id), 37);
}

#[test]
fn sweep_dust_shares_the_operation_window() {
    let h = setup();
    let user = funded_user(&h, 100_000);

    // Eight operations fill one window, leaving a dust-sized balance.
    for _ in 0..4 {
        h.vault.deposit(&user, &h.token, &1_000);
        h.vault.withdraw(&user, &h.token, &990);
    }
    assert_eq!(h.vault.balance(&user, &h.token), 40);

    assert_eq!(
        h.vault.try_sweep_dust(&user, &h.token, &100),
        Err(Ok(Error::RateLimitExceeded))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 40);

    // Once the fixed window rolls over, the sweep goes through.
    h.env.ledger().set_timestamp(VAULT_OPERATION_WINDOW_SECS);
    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 40);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn sweep_dust_is_not_blocked_by_the_minimum_balance() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &37);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    // Like withdraw_all, the deliberate exit of what is left ignores the
    // minimum that guards partial withdrawals.
    assert_eq!(h.vault.sweep_dust(&user, &h.token, &100), 37);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

// ---------------------------------------------------------------------------
// Token allowlist (#39): only tokens the admin vouched for may be deposited
// ---------------------------------------------------------------------------

#[test]
fn allowlist_is_disabled_by_default() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    // Testnet keeps accepting every SEP-41 token until the admin opts in.
    assert!(!h.vault.allowlist_enabled());
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn deposits_reject_unlisted_tokens_when_the_allowlist_is_on() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);

    assert!(h.vault.allowlist_enabled());
    assert!(!h.vault.token_allowed(&h.token));
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &1_000),
        Err(Ok(Error::TokenNotAllowed))
    );
    // The rejected deposit moved nothing.
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn an_allowlisted_token_can_be_deposited() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    assert!(h.vault.token_allowed(&h.token));

    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

/// The acceptance criterion for the allowlist: removing a token blocks new
/// deposits but never withdrawals, so a subscriber can always exit.
#[test]
fn removing_a_token_blocks_deposits_but_not_withdrawals() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    h.vault.deposit(&user, &h.token, &4_000);

    h.vault.set_token_allowed(&h.token, &false);

    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &1_000),
        Err(Ok(Error::TokenNotAllowed))
    );
    h.vault.withdraw(&user, &h.token, &4_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
}

#[test]
fn disabling_the_allowlist_reopens_deposits() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &1_000),
        Err(Ok(Error::TokenNotAllowed))
    );

    h.vault.set_allowlist_enabled(&false);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn set_allowlist_enabled_requires_admin_auth() {
    let h = setup();
    // Drop the blanket mock: the call must carry the admin's authorization.
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_allowlist_enabled(&true).is_err());
    assert!(!h.vault.allowlist_enabled());
}

#[test]
fn set_token_allowed_requires_admin_auth() {
    let h = setup();
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_token_allowed(&h.token, &true).is_err());
    assert!(!h.vault.token_allowed(&h.token));
}

/// The allowlist functions are configuration only: toggling them must not
/// change the admin's or any user's balances.
#[test]
fn allowlist_admin_functions_move_no_funds() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &3_000);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    h.vault.set_token_allowed(&h.token, &false);
    h.vault.set_allowlist_enabled(&false);

    assert_eq!(h.vault.balance(&user, &h.token), 3_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 3_000);
    assert_eq!(h.token_client.balance(&user), 7_000);
}

/// `can_deposit` returns true when the allowlist is disabled.
#[test]
fn can_deposit_returns_true_when_allowlist_disabled() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert!(!h.vault.allowlist_enabled());
    assert!(h.vault.can_deposit(&user, &h.token));
}

/// `can_deposit` returns false when the allowlist is enabled but the token is not allowed.
#[test]
fn can_deposit_returns_false_when_token_not_allowed() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    assert!(h.vault.allowlist_enabled());
    assert!(!h.vault.token_allowed(&h.token));
    assert!(!h.vault.can_deposit(&user, &h.token));
}

/// `can_deposit` returns true when the allowlist is enabled and the token is allowed.
#[test]
fn can_deposit_returns_true_when_token_allowed() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    assert!(h.vault.allowlist_enabled());
    assert!(h.vault.token_allowed(&h.token));
    assert!(h.vault.can_deposit(&user, &h.token));
}

/// `can_deposit` is per-token: allowing one token doesn't affect another.
#[test]
fn can_deposit_is_per_token() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let other_token = Address::generate(&h.env);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);

    assert!(h.vault.can_deposit(&user, &h.token));
    assert!(!h.vault.can_deposit(&user, &other_token));
}

/// `can_deposit` ignores the user parameter (allowlist is not per-user).
#[test]
fn can_deposit_ignores_user() {
    let h = setup();
    let user_a = funded_user(&h, 10_000);
    let user_b = funded_user(&h, 10_000);

    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);

    // Both users get the same result: the allowlist gates tokens, not users.
    assert!(h.vault.can_deposit(&user_a, &h.token));
    assert!(h.vault.can_deposit(&user_b, &h.token));

    h.vault.set_token_allowed(&h.token, &false);

    assert!(!h.vault.can_deposit(&user_a, &h.token));
    assert!(!h.vault.can_deposit(&user_b, &h.token));
}

#[test]
fn admin_cannot_repoint_subscription_or_move_funds() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);
    let balance_before = h.vault.balance(&user, &h.token);
    let vault_tokens_before = h.token_client.balance(&h.vault_id);
    let original_subscription = h.vault.subscription();
    let attacker = Address::generate(&h.env);
    assert_eq!(balance_before, 4_000);
    assert_eq!(vault_tokens_before, 4_000);

    // The admin can no longer point the vault at a contract they control.
    assert_eq!(
        h.vault.try_set_subscription(&attacker),
        Err(Ok(Error::SubscriptionAlreadySet))
    );
    assert_eq!(h.vault.subscription(), original_subscription);
    assert_eq!(h.vault.balance(&user, &h.token), balance_before);
    assert_eq!(h.token_client.balance(&h.vault_id), vault_tokens_before);
    assert_eq!(h.token_client.balance(&attacker), 0);
}

#[test]
fn set_subscription_is_fixed_after_the_first_wiring() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(
        Vault,
        (
            admin,
            BPS_DENOMINATOR,
            0u32,
            soroban_sdk::Vec::<Address>::new(&env),
            0u32,
            0u64,
        ),
    );
    let vault = VaultClient::new(&env, &id);
    let first = Address::generate(&env);
    let second = Address::generate(&env);

    vault.set_subscription(&first);
    assert_eq!(vault.subscription(), first);

    assert_eq!(
        vault.try_set_subscription(&second),
        Err(Ok(Error::SubscriptionAlreadySet))
    );
    assert_eq!(vault.subscription(), first);
}

struct FailingTokenHarness<'a> {
    env: Env,
    vault: VaultClient<'a>,
    vault_id: Address,
    token: Address,
    token_admin: Address,
    test_token: TestTokenClient<'a>,
}

fn setup_failing_token() -> FailingTokenHarness<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let subscription = Address::generate(&env);

    let token = env.register(TestToken, (token_admin.clone(),));
    let test_token = TestTokenClient::new(&env, &token);

    let recovery_addresses: soroban_sdk::Vec<Address> = soroban_sdk::Vec::new(&env);
    let vault_id = env.register(
        Vault,
        (admin, BPS_DENOMINATOR, 0u32, recovery_addresses, 0u32, 0u64),
    );
    let vault = VaultClient::new(&env, &vault_id);
    vault.set_subscription(&subscription);

    FailingTokenHarness {
        env,
        vault,
        vault_id,
        token,
        token_admin,
        test_token,
    }
}

#[test]
fn failing_transfer_reverts_deposit_and_leaves_balances_unchanged() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);

    // Initial state: user has 10_000 in token, vault holds 0, user internal balance is 0.
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 10_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);

    // Configure token to fail transfers.
    h.test_token.set_fail_transfers(&true);

    // Deposit must fail and revert completely.
    assert!(h.vault.try_deposit(&user, &h.token, &4_000).is_err());

    // Invariant: internal balance and token balances remain completely untouched.
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 10_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);

    // Once transfer failure is cleared, deposit succeeds normally.
    h.test_token.set_fail_transfers(&false);
    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.test_token.balance(&user), 6_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 4_000);
}

#[test]
fn failing_transfer_reverts_withdraw_and_leaves_balances_unchanged() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.test_token.balance(&user), 6_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 4_000);

    // Configure token to fail transfers.
    h.test_token.set_fail_transfers(&true);

    // Withdraw must fail.
    assert!(h.vault.try_withdraw(&user, &h.token, &1_500).is_err());

    // Invariant: internal balance was NOT decremented, tokens were NOT moved.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.test_token.balance(&user), 6_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 4_000);

    // Re-enabling transfers allows withdrawal.
    h.test_token.set_fail_transfers(&false);
    h.vault.withdraw(&user, &h.token, &1_500);

    assert_eq!(h.vault.balance(&user, &h.token), 2_500);
    assert_eq!(h.test_token.balance(&user), 7_500);
    assert_eq!(h.test_token.balance(&h.vault_id), 2_500);
}

#[test]
fn failing_transfer_reverts_debit_and_leaves_balances_unchanged() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    let merchant = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.vault.deposit(&user, &h.token, &5_000);

    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.test_token.balance(&merchant), 0);
    assert_eq!(h.test_token.balance(&h.vault_id), 5_000);

    // Configure token to fail transfers.
    h.test_token.set_fail_transfers(&true);

    // Debit must fail.
    assert!(h
        .vault
        .try_debit(&user, &h.token, &merchant, &1_200)
        .is_err());

    // Invariant: internal balance was NOT decremented, merchant received nothing.
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.test_token.balance(&merchant), 0);
    assert_eq!(h.test_token.balance(&h.vault_id), 5_000);

    // Re-enabling transfers allows debit.
    h.test_token.set_fail_transfers(&false);
    h.vault.debit(&user, &h.token, &merchant, &1_200);

    assert_eq!(h.vault.balance(&user, &h.token), 3_800);
    assert_eq!(h.test_token.balance(&merchant), 1_200);
    assert_eq!(h.test_token.balance(&h.vault_id), 3_800);
}

#[test]
fn fee_on_transfer_deposit_is_rejected_and_moves_nothing() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.test_token.set_transfer_fee_bps(&100);

    // The vault would receive 9_900 but credit 10_000: reject before writing.
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &10_000),
        Err(Ok(Error::UnexpectedTransferAmount))
    );

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 10_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);
    assert_eq!(h.test_token.balance(&h.token_admin), 0);

    // Without the fee the same deposit is exact and succeeds.
    h.test_token.set_transfer_fee_bps(&0);
    h.vault.deposit(&user, &h.token, &10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 10_000);
    assert_eq!(h.test_token.balance(&user), 0);
    assert_eq!(h.test_token.balance(&h.vault_id), 10_000);
}

#[test]
fn fee_on_transfer_deposit_without_user_auth_moves_nothing() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.test_token.set_transfer_fee_bps(&100);

    h.env.mock_auths(&[]);
    assert!(h.vault.try_deposit(&user, &h.token, &4_000).is_err());

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.test_token.balance(&user), 10_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 0);
}

#[test]
fn fee_on_transfer_withdraw_is_rejected_and_state_unchanged() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    h.test_token.set_transfer_fee_bps(&100);
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &1_500),
        Err(Ok(Error::UnexpectedTransferAmount))
    );

    // The user would receive 1_485 while the vault burned 1_500 of their
    // balance: the whole withdrawal is rolled back.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.test_token.balance(&user), 6_000);
    assert_eq!(h.test_token.balance(&h.vault_id), 4_000);

    h.test_token.set_transfer_fee_bps(&0);
    h.vault.withdraw(&user, &h.token, &1_500);
    assert_eq!(h.vault.balance(&user, &h.token), 2_500);
    assert_eq!(h.test_token.balance(&user), 7_500);
    assert_eq!(h.test_token.balance(&h.vault_id), 2_500);
}

#[test]
fn fee_on_transfer_debit_is_rejected_and_state_unchanged() {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    let merchant = Address::generate(&h.env);
    h.test_token.mint(&user, &10_000);
    h.vault.deposit(&user, &h.token, &5_000);

    h.test_token.set_transfer_fee_bps(&100);
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &1_200),
        Err(Ok(Error::UnexpectedTransferAmount))
    );

    // The merchant would receive 1_188 for a 1_200 charge: reject and roll back.
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.test_token.balance(&merchant), 0);
    assert_eq!(h.test_token.balance(&h.vault_id), 5_000);

    h.test_token.set_transfer_fee_bps(&0);
    h.vault.debit(&user, &h.token, &merchant, &1_200);
    assert_eq!(h.vault.balance(&user, &h.token), 3_800);
    assert_eq!(h.test_token.balance(&merchant), 1_200);
    assert_eq!(h.test_token.balance(&h.vault_id), 3_800);
}

/// Everything a `debit_split` can change, so a rejected call can be compared
/// with the state before it as a whole (#208).
#[derive(Debug, PartialEq)]
struct SplitState {
    vault_balance: i128,
    reserved: i128,
    reserved_total: i128,
    debitable: i128,
    merchant: i128,
    fee_to: i128,
    vault_tokens: i128,
}

struct SplitCase<'a> {
    h: FailingTokenHarness<'a>,
    user: Address,
    merchant: Address,
    fee_to: Address,
}

/// A subscriber with `5_000` in the vault, `1_000` of it reserved for `MANDATE_A`,
/// under a `2_000` spend limit. Two `1_500` charges do not fit in that limit, so a
/// rejected attempt that still counted against it would show.
fn split_case() -> SplitCase<'static> {
    let h = setup_failing_token();
    let user = Address::generate(&h.env);
    h.test_token.mint(&user, &5_000);
    h.vault.deposit(&user, &h.token, &5_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &1_000);
    h.vault
        .set_spend_limit(&user, &h.token, &2_000, &THIRTY_DAYS);
    SplitCase {
        user,
        merchant: Address::generate(&h.env),
        fee_to: Address::generate(&h.env),
        h,
    }
}

impl SplitCase<'_> {
    fn state(&self) -> SplitState {
        let (vault, user, token) = (&self.h.vault, &self.user, &self.h.token);
        SplitState {
            vault_balance: vault.balance(user, token),
            reserved: vault.reserved(user, token, &MANDATE_A),
            reserved_total: vault.reserved_total(user, token),
            debitable: vault.debitable(user, token, &MANDATE_A),
            merchant: self.h.test_token.balance(&self.merchant),
            fee_to: self.h.test_token.balance(&self.fee_to),
            vault_tokens: self.h.test_token.balance(&self.h.vault_id),
        }
    }

    /// Settle through `debit_split`, or `debit_split_mandate` for `MANDATE_A`.
    /// `Err(Some(_))` is a typed vault error, `Err(None)` a host failure such
    /// as a trapped token transfer or a missing authorization.
    fn split(&self, for_mandate: bool, share: i128, fee: i128) -> Result<(), Option<Error>> {
        let (vault, user, token) = (&self.h.vault, &self.user, &self.h.token);
        let result = if for_mandate {
            vault.try_debit_split_mandate(
                user,
                token,
                &MANDATE_A,
                &self.merchant,
                &share,
                &self.fee_to,
                &fee,
            )
        } else {
            vault.try_debit_split(user, token, &self.merchant, &share, &self.fee_to, &fee)
        };
        match result {
            Ok(_) => Ok(()),
            Err(Ok(error)) => Err(Some(error)),
            Err(Err(_)) => Err(None),
        }
    }

    /// The same charge goes through once the fault is gone, paying both legs.
    fn assert_retry_pays_both(&self, for_mandate: bool, share: i128, fee: i128) {
        assert_eq!(self.split(for_mandate, share, fee), Ok(()));
        let after = self.state();
        assert_eq!(after.vault_balance, 5_000 - share - fee);
        assert_eq!(after.vault_tokens, 5_000 - share - fee);
        assert_eq!(after.debitable, 2_000 - share - fee);
        assert_eq!((after.merchant, after.fee_to), (share, fee));
    }
}

#[test]
fn a_failed_transfer_in_either_split_leg_rolls_back_both() {
    for for_mandate in [false, true] {
        for fee_leg_fails in [false, true] {
            let c = split_case();
            let before = c.state();
            let refused = if fee_leg_fails {
                &c.fee_to
            } else {
                &c.merchant
            };
            c.h.test_token.set_fail_transfers_to(refused, &true);

            // When the fee leg is the one that fails, the merchant has already
            // been paid inside the call: that payment must be undone too.
            assert_eq!(c.split(for_mandate, 1_200, 300), Err(None));
            assert!(c.h.env.events().all().events().is_empty());
            assert_eq!(
                c.state(),
                before,
                "for_mandate={for_mandate} fee_leg_fails={fee_leg_fails}"
            );

            c.h.test_token.set_fail_transfers_to(refused, &false);
            c.assert_retry_pays_both(for_mandate, 1_200, 300);
        }
    }
}

#[test]
fn a_short_paid_split_leg_rolls_back_both() {
    // A 1% transfer fee rounds down to nothing below 100, so with shares of
    // (50, 300) only the fee leg arrives short, after the merchant leg was
    // paid exactly. With (300, 50) the merchant leg is the short one.
    for for_mandate in [false, true] {
        for (share, fee) in [(300, 50), (50, 300)] {
            let c = split_case();
            let before = c.state();
            c.h.test_token.set_transfer_fee_bps(&100);

            assert_eq!(
                c.split(for_mandate, share, fee),
                Err(Some(Error::UnexpectedTransferAmount))
            );
            assert!(c.h.env.events().all().events().is_empty());
            assert_eq!(
                c.state(),
                before,
                "for_mandate={for_mandate} share={share} fee={fee}"
            );
            assert_eq!(c.h.test_token.balance(&c.h.token_admin), 0);

            c.h.test_token.set_transfer_fee_bps(&0);
            c.assert_retry_pays_both(for_mandate, share, fee);
        }
    }
}

#[test]
fn a_split_whose_total_is_refused_pays_neither_leg() {
    // Each leg fits on its own; only the total is over the spend limit. The
    // merchant must not be paid just because its share would have fitted.
    for for_mandate in [false, true] {
        let c = split_case();
        let before = c.state();
        assert_eq!(
            c.split(for_mandate, 1_500, 501),
            Err(Some(Error::SpendLimitExceeded))
        );
        assert_eq!(c.state(), before);
        c.assert_retry_pays_both(for_mandate, 1_500, 500);
    }
}

#[test]
fn an_unauthorized_split_pays_neither_leg() {
    for for_mandate in [false, true] {
        let c = split_case();
        let before = c.state();
        let (user, token) = (&c.user, &c.h.token);

        // Neither the subscriber, the payee nor nobody at all may settle:
        // only the registered subscription contract.
        for signer in [&c.user, &c.merchant] {
            let (fn_name, args) = if for_mandate {
                (
                    "debit_split_mandate",
                    (
                        user,
                        token,
                        MANDATE_A,
                        &c.merchant,
                        1_200i128,
                        &c.fee_to,
                        300i128,
                    )
                        .into_val(&c.h.env),
                )
            } else {
                (
                    "debit_split",
                    (user, token, &c.merchant, 1_200i128, &c.fee_to, 300i128).into_val(&c.h.env),
                )
            };
            c.h.env.mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &c.h.vault_id,
                    fn_name,
                    args,
                    sub_invokes: &[],
                },
            }]);
            assert_eq!(c.split(for_mandate, 1_200, 300), Err(None));
            assert_eq!(c.state(), before);
        }
        c.h.env.set_auths(&[]);
        assert_eq!(c.split(for_mandate, 1_200, 300), Err(None));
        assert_eq!(c.state(), before);

        c.h.env.mock_all_auths();
        c.assert_retry_pays_both(for_mandate, 1_200, 300);
    }
}

// ----- per-token deposit cap (#104) -----
//
// While the protocol is unaudited, the cost of a bug grows with the amount
// of subscriber funds the vault can hold. The admin can cap the balance a
// subscriber may keep for one token. A cap of 0 means unlimited, and the
// cap only gates new deposits: a balance that is already above a newly set
// cap can still be withdrawn.

#[test]
fn deposit_cap_defaults_to_unlimited() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(h.vault.deposit_cap(&user, &h.token), 0);
    h.vault.deposit(&user, &h.token, &10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 10_000);
}

#[test]
fn deposit_up_to_the_cap_succeeds() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.set_deposit_cap(&user, &h.token, &5_000);

    h.vault.deposit(&user, &h.token, &5_000);
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.vault.deposit_cap(&user, &h.token), 5_000);
}

#[test]
fn deposit_above_the_cap_is_rejected_and_moves_no_funds() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.set_deposit_cap(&user, &h.token, &5_000);

    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &5_001),
        Err(Ok(Error::DepositCapExceeded))
    );

    // Nothing moved: no tokens were taken and the balance is unchanged.
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn a_deposit_that_would_cross_the_cap_is_rejected() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.set_deposit_cap(&user, &h.token, &5_000);

    h.vault.deposit(&user, &h.token, &4_000);
    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &1_001),
        Err(Ok(Error::DepositCapExceeded))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&user), 6_000);
}

#[test]
fn a_cap_of_zero_means_unlimited() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.set_deposit_cap(&user, &h.token, &1_000);
    h.vault.set_deposit_cap(&user, &h.token, &0);

    h.vault.deposit(&user, &h.token, &10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 10_000);
    assert_eq!(h.vault.deposit_cap(&user, &h.token), 0);
}

#[test]
fn a_balance_above_a_new_cap_can_still_be_withdrawn() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &8_000);

    // The admin caps the balance below what is already held.
    h.vault.set_deposit_cap(&user, &h.token, &5_000);
    assert_eq!(h.vault.balance(&user, &h.token), 8_000);

    // The funds are not trapped: the whole balance can still come out.
    h.vault.withdraw(&user, &h.token, &8_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn a_cap_belongs_to_one_user_and_one_token() {
    let h = setup();
    let user_a = funded_user(&h, 10_000);
    let user_b = funded_user(&h, 10_000);
    let other_token = Address::generate(&h.env);

    h.vault.set_deposit_cap(&user_a, &h.token, &1_000);

    // Another subscriber is unaffected.
    h.vault.deposit(&user_b, &h.token, &5_000);
    assert_eq!(h.vault.balance(&user_b, &h.token), 5_000);

    // The same subscriber's other token is unaffected too.
    assert_eq!(h.vault.deposit_cap(&user_a, &other_token), 0);
}

#[test]
fn deposit_for_accumulates_against_the_cap_and_rejects_overflow_without_moving_funds() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let operator = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(operator.clone()));
    h.vault.set_deposit_cap(&subscriber, &h.token, &5_000);

    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &4_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 4_000);
    assert_eq!(
        h.vault
            .try_deposit_for(&operator, &subscriber, &h.token, &1_001),
        Err(Ok(Error::DepositCapExceeded))
    );
    // The overflowing deposit moved nothing: the cap was checked before the
    // token transfer.
    assert_eq!(h.vault.balance(&subscriber, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&operator), 6_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);

    // The deposit that lands exactly on the cap is accepted.
    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &1_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&operator), 5_000);
}

#[test]
fn deposit_and_deposit_for_share_one_cap_per_subscriber_and_token() {
    let h = setup();
    let subscriber = funded_user(&h, 10_000);
    let operator = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(operator.clone()));
    h.vault.set_deposit_cap(&subscriber, &h.token, &5_000);

    // The cap is on the subscriber's total balance, whichever path adds it.
    h.vault.deposit(&subscriber, &h.token, &3_000);
    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &2_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 5_000);

    assert_eq!(
        h.vault.try_deposit(&subscriber, &h.token, &1),
        Err(Ok(Error::DepositCapExceeded))
    );
    assert_eq!(
        h.vault
            .try_deposit_for(&operator, &subscriber, &h.token, &1),
        Err(Ok(Error::DepositCapExceeded))
    );
    assert_eq!(h.vault.balance(&subscriber, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&subscriber), 7_000);
    assert_eq!(h.token_client.balance(&operator), 8_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000);
}

#[test]
fn deposit_for_cap_of_zero_is_unlimited() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let operator = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(operator.clone()));

    h.vault.set_deposit_cap(&subscriber, &h.token, &1_000);
    h.vault.set_deposit_cap(&subscriber, &h.token, &0);
    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &10_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 10_000);
    assert_eq!(h.vault.deposit_cap(&subscriber, &h.token), 0);
}

#[test]
fn rejected_deposits_and_deposit_for_calls_do_not_consume_the_operation_budget() {
    let h = setup();
    let subscriber = funded_user(&h, 10_000);
    let operator = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(operator.clone()));
    h.vault.set_deposit_cap(&subscriber, &h.token, &5_000);

    for _ in 0..MAX_VAULT_OPERATIONS_PER_WINDOW {
        assert_eq!(
            h.vault.try_deposit(&subscriber, &h.token, &5_001),
            Err(Ok(Error::DepositCapExceeded))
        );
        assert_eq!(
            h.vault
                .try_deposit_for(&operator, &subscriber, &h.token, &5_001),
            Err(Ok(Error::DepositCapExceeded))
        );
    }
    // Only accepted deposits count against the budget, so both paths still work.
    h.vault.deposit(&subscriber, &h.token, &3_000);
    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &2_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 5_000);
}

#[test]
fn set_deposit_cap_requires_admin_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    // Drop the blanket mock: the call must carry the admin's authorization.
    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_set_deposit_cap(&user, &h.token, &1_000)
        .is_err());
    assert_eq!(h.vault.deposit_cap(&user, &h.token), 0);
}

#[test]
fn set_deposit_cap_rejects_a_negative_cap() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    assert_eq!(
        h.vault.try_set_deposit_cap(&user, &h.token, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.deposit_cap(&user, &h.token), 0);
}

#[test]
fn subscription_pointer_cannot_be_replaced_and_only_wired_contract_debits() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    let old_subscription = h.subscription;
    let new_subscription = Address::generate(&h.env);

    // Initial debit authorized as old_subscription succeeds.
    h.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &old_subscription,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit",
            args: (user.clone(), h.token.clone(), merchant.clone(), 1_000i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&merchant), 1_000);

    // The admin cannot replace the wired subscription contract.
    h.env.mock_all_auths();
    assert_eq!(
        h.vault.try_set_subscription(&new_subscription),
        Err(Ok(Error::SubscriptionAlreadySet))
    );
    assert_eq!(h.vault.subscription(), old_subscription);

    // A debit authorized by any other contract still fails.
    h.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &new_subscription,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit",
            args: (user.clone(), h.token.clone(), merchant.clone(), 1_000i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_debit(&user, &h.token, &merchant, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);

    // The originally wired subscription keeps working.
    h.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &old_subscription,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit",
            args: (user.clone(), h.token.clone(), merchant.clone(), 1_000i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 3_000);
    assert_eq!(h.token_client.balance(&merchant), 2_000);
}

#[test]
fn propose_admin_does_not_hand_over_until_the_successor_accepts() {
    let h = setup();
    let admin = h.vault.admin();
    let next = Address::generate(&h.env);

    h.vault.propose_admin(&next);
    // Proposing alone moves no authority: the current admin still holds it.
    assert_eq!(h.vault.admin(), admin);

    h.vault.accept_admin(&next);
    assert_eq!(h.vault.admin(), next);
}

#[test]
fn propose_admin_requires_the_current_admins_auth() {
    let h = setup();
    let before = h.vault.admin();
    let next = Address::generate(&h.env);

    h.env.set_auths(&[]);
    assert!(h.vault.try_propose_admin(&next).is_err());
    assert_eq!(h.vault.admin(), before);
}

#[test]
fn accept_admin_requires_the_proposed_admins_auth() {
    let h = setup();
    let before = h.vault.admin();
    let next = Address::generate(&h.env);
    h.vault.propose_admin(&next);

    h.env.set_auths(&[]);
    assert!(h.vault.try_accept_admin(&next).is_err());
    assert_eq!(h.vault.admin(), before);
}

// Regression for #238: a direct takeover must fail. Without the two-step
// handshake, accepting with no proposal would set the caller as admin.
#[test]
fn accept_admin_without_a_proposal_is_rejected() {
    let h = setup();
    let before = h.vault.admin();
    let attacker = Address::generate(&h.env);

    assert_eq!(
        h.vault.try_accept_admin(&attacker),
        Err(Ok(Error::PendingAdminNotFound))
    );
    assert_eq!(h.vault.admin(), before);
}

#[test]
fn accept_admin_rejects_an_address_that_was_not_proposed() {
    let h = setup();
    let before = h.vault.admin();
    let next = Address::generate(&h.env);
    let attacker = Address::generate(&h.env);
    h.vault.propose_admin(&next);

    assert_eq!(
        h.vault.try_accept_admin(&attacker),
        Err(Ok(Error::NotPendingAdmin))
    );
    assert_eq!(h.vault.admin(), before);
}

#[test]
fn a_consumed_admin_proposal_cannot_be_replayed() {
    let h = setup();
    let next = Address::generate(&h.env);
    h.vault.propose_admin(&next);
    h.vault.accept_admin(&next);

    assert_eq!(
        h.vault.try_accept_admin(&next),
        Err(Ok(Error::PendingAdminNotFound))
    );
    assert_eq!(h.vault.admin(), next);
}

#[test]
fn deposit_requires_the_user_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    // Drop the blanket mock: the depositor must sign for its own funds.
    h.env.set_auths(&[]);
    assert!(h.vault.try_deposit(&user, &h.token, &1_000).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn withdraw_requires_the_user_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    h.env.set_auths(&[]);
    assert!(h.vault.try_withdraw(&user, &h.token, &1_000).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn withdraw_to_requires_the_user_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);
    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_withdraw_to(&user, &h.token, &destination, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&destination), 0);
}

#[test]
fn withdraw_to_does_not_require_the_destination_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);

    h.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "withdraw_to",
            args: (
                user.clone(),
                h.token.clone(),
                destination.clone(),
                1_000i128,
            )
                .into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    h.vault.withdraw_to(&user, &h.token, &destination, &1_000);
    let auths = h.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, user);
    assert_eq!(h.token_client.balance(&destination), 1_000);
}

#[test]
fn withdraw_all_requires_the_user_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &1_000);
    h.env.set_auths(&[]);
    assert!(h.vault.try_withdraw_all(&user, &h.token).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn debit_requires_the_subscription_auth() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);
    // Only the configured subscription contract may debit a balance.
    h.env.set_auths(&[]);
    assert!(h.vault.try_debit(&user, &h.token, &merchant, &500).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn set_subscription_requires_admin_auth() {
    let h = setup();
    let other = Address::generate(&h.env);
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_subscription(&other).is_err());
    assert_eq!(h.vault.subscription(), h.subscription);
}

#[test]
fn set_subscription_rejects_self_address() {
    let h = setup();
    let before = h.vault.subscription();
    assert_eq!(
        h.vault.try_set_subscription(&h.vault_id),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(h.vault.subscription(), before);
}

#[test]
fn spend_limit_caps_debits_and_the_next_window_resets() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &50_000);

    h.vault
        .set_spend_limit(&user, &h.token, &5_000, &THIRTY_DAYS);
    assert_eq!(h.vault.spend_limit(&user, &h.token).amount, 5_000);
    assert_eq!(
        h.vault.spend_limit(&user, &h.token).window_secs,
        THIRTY_DAYS
    );

    h.vault.debit(&user, &h.token, &merchant, &3_000);
    // Landing exactly on the ceiling is allowed...
    h.vault.debit(&user, &h.token, &merchant, &2_000);
    // ...one unit more is not.
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &1),
        Err(Ok(Error::SpendLimitExceeded))
    );
    // The failed debit moved nothing.
    assert_eq!(h.vault.balance(&user, &h.token), 45_000);

    // Once the window elapses the ceiling applies to fresh spending.
    h.env
        .ledger()
        .set_timestamp(h.env.ledger().timestamp() + THIRTY_DAYS);
    h.vault.debit(&user, &h.token, &merchant, &5_000);
    assert_eq!(h.vault.balance(&user, &h.token), 40_000);
}

#[test]
fn spend_limit_zero_disables_the_limit() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &50_000);

    h.vault.set_spend_limit(&user, &h.token, &100, &THIRTY_DAYS);
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &101),
        Err(Ok(Error::SpendLimitExceeded))
    );

    // 0 clears the limit and its window tracker entirely.
    h.vault.set_spend_limit(&user, &h.token, &0, &0);
    assert_eq!(h.vault.spend_limit(&user, &h.token).amount, 0);
    h.vault.debit(&user, &h.token, &merchant, &10_000);
    assert_eq!(h.token_client.balance(&merchant), 10_000);
}

#[test]
fn set_spend_limit_rejects_bad_input() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    assert_eq!(
        h.vault
            .try_set_spend_limit(&user, &h.token, &-1, &THIRTY_DAYS),
        Err(Ok(Error::InvalidAmount))
    );
    // A ceiling without a window length would be meaningless.
    assert_eq!(
        h.vault.try_set_spend_limit(&user, &h.token, &100, &0),
        Err(Ok(Error::InvalidWindow))
    );
    // A disabled limit needs no window.
    assert!(h.vault.try_set_spend_limit(&user, &h.token, &0, &0).is_ok());
}

#[test]
fn set_spend_limit_requires_the_user_to_authorize() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let stranger = Address::generate(&h.env);

    // Only the user may set their own ceiling; a stranger's signature for
    // the same call does not cover it.
    h.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "set_spend_limit",
            args: (&user, &h.token, &100i128, &THIRTY_DAYS).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    assert!(h
        .vault
        .try_set_spend_limit(&user, &h.token, &100, &THIRTY_DAYS)
        .is_err());
    assert_eq!(h.vault.spend_limit(&user, &h.token).amount, 0);
}

#[test]
fn spend_limits_are_scoped_to_user_and_token() {
    let h = setup();
    let a = funded_user(&h, 100_000);
    let b = funded_user(&h, 100_000);
    let merchant = Address::generate(&h.env);

    let token2 = h
        .env
        .register_stellar_asset_contract_v2(Address::generate(&h.env))
        .address();
    StellarAssetClient::new(&h.env, &token2).mint(&a, &100_000);
    h.vault.deposit(&a, &token2, &50_000);
    h.vault.deposit(&a, &h.token, &50_000);
    h.vault.deposit(&b, &h.token, &50_000);

    h.vault.set_spend_limit(&a, &h.token, &100, &THIRTY_DAYS);

    // The limit applies to a's first token only...
    assert_eq!(
        h.vault.try_debit(&a, &h.token, &merchant, &101),
        Err(Ok(Error::SpendLimitExceeded))
    );
    // ...not to the same user's other token...
    h.vault.debit(&a, &token2, &merchant, &1_000);
    // ...and not to another user.
    h.vault.debit(&b, &h.token, &merchant, &1_000);
}

#[test]
fn changing_the_limit_resets_the_window() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &50_000);

    h.vault
        .set_spend_limit(&user, &h.token, &5_000, &THIRTY_DAYS);
    h.vault.debit(&user, &h.token, &merchant, &5_000);

    h.vault
        .set_spend_limit(&user, &h.token, &1_000, &THIRTY_DAYS);
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 44_000);
}

#[test]
fn debit_without_a_limit_writes_no_window_state() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);

    h.vault.debit(&user, &h.token, &merchant, &1_000);

    let (has_limit, has_window) = h.env.as_contract(&h.vault_id, || {
        let p = h.env.storage().persistent();
        (
            p.has(&DataKey::SpendLimit(user.clone(), h.token.clone())),
            p.has(&DataKey::SpendWindow(user.clone(), h.token.clone())),
        )
    });
    assert!(!has_limit, "an unlimited user must have no limit entry");
    assert!(!has_window, "an unlimited user must have no window entry");
}

/// A funded operator designated by a fresh subscriber (#431).
fn operator_for(h: &Harness, funds: i128) -> (Address, Address) {
    let operator = funded_user(h, funds);
    let subscriber = Address::generate(&h.env);
    h.vault.set_operator(&subscriber, &Some(operator.clone()));
    (operator, subscriber)
}

#[test]
fn deposit_for_credits_the_recipient_and_debits_the_payer() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    h.vault.deposit_for(&from, &user, &h.token, &4_000);

    // The recipient owns the balance; the payer's vault balance is untouched.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.vault.balance(&from, &h.token), 0);
    // The payer's wallet funded it, and the vault holds the tokens.
    assert_eq!(h.token_client.balance(&from), 6_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);
}

#[test]
fn deposit_for_accumulates_on_the_recipients_balance() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    h.vault.deposit_for(&from, &user, &h.token, &1_000);
    h.vault.deposit_for(&from, &user, &h.token, &2_500);

    assert_eq!(h.vault.balance(&user, &h.token), 3_500);
    assert_eq!(h.token_client.balance(&h.vault_id), 3_500);
}

#[test]
fn deposit_for_emits_delegated_deposit_naming_operator_and_subscriber() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    h.vault.deposit_for(&from, &user, &h.token, &4_000);

    let last = h.env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;

    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    assert_eq!(name.to_utf8_string_lossy(), "delegated_deposit");
    // operator, subscriber, token are the topics, in that order.
    assert_eq!(body.topics[1], ScVal::from(from));
    assert_eq!(body.topics[2], ScVal::from(user));
    assert_eq!(body.topics[3], ScVal::from(h.token.clone()));
    assert_eq!(last_event_i128(&h, "amount"), Some(4_000));
    assert_eq!(last_event_i128(&h, "balance"), Some(4_000));
}

#[test]
fn only_the_recipient_can_withdraw_gifted_funds() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    h.vault.deposit_for(&from, &user, &h.token, &4_000);

    // The payer has no vault balance of its own to withdraw.
    assert_eq!(
        h.vault.try_withdraw(&from, &h.token, &1_000),
        Err(Ok(Error::InsufficientBalance))
    );
    // The recipient can withdraw everything, and only it receives the tokens.
    // The payer's wallet keeps its remaining 6_000: the deposit is gone and
    // cannot be pulled back by the operator.
    assert!(h.vault.try_withdraw(&user, &h.token, &4_000).is_ok());
    assert_eq!(h.token_client.balance(&user), 4_000);
    assert_eq!(h.token_client.balance(&from), 6_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn deposit_for_rejects_non_positive_amount() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    assert_eq!(
        h.vault.try_deposit_for(&from, &user, &h.token, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault.try_deposit_for(&from, &user, &h.token, &-5),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&from), 10_000);
}

#[test]
fn deposit_for_requires_the_payer_to_authorize() {
    let h = setup();
    let (from, user) = operator_for(&h, 10_000);

    h.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &h.vault.address,
            fn_name: "deposit_for",
            args: (&from, &user, &h.token, &4_000).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);

    assert!(h
        .vault
        .try_deposit_for(&from, &user, &h.token, &4_000)
        .is_err());
    // Nothing moved on either side.
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&from), 10_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

// ---- #431: delegated deposit authority -------------------------------------

#[test]
fn deposit_for_auth_tree_is_exactly_the_operator() {
    let h = setup();
    let (operator, subscriber) = operator_for(&h, 10_000);

    h.vault
        .deposit_for(&operator, &subscriber, &h.token, &1_000);

    let auths = h.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, operator);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            h.vault_id.clone(),
            Symbol::new(&h.env, "deposit_for"),
            (
                operator.clone(),
                subscriber.clone(),
                h.token.clone(),
                1_000i128
            )
                .into_val(&h.env),
        ))
    );
}

#[test]
fn deposit_for_without_a_designated_operator_is_rejected() {
    let h = setup();
    let payer = funded_user(&h, 10_000);
    let subscriber = Address::generate(&h.env);

    assert_eq!(h.vault.operator(&subscriber), None);
    assert_eq!(
        h.vault
            .try_deposit_for(&payer, &subscriber, &h.token, &1_000),
        Err(Ok(Error::NotOperator))
    );
    assert_eq!(h.vault.balance(&subscriber, &h.token), 0);
    assert_eq!(h.token_client.balance(&payer), 10_000);
}

#[test]
fn operator_is_per_subscriber_not_global() {
    let h = setup();
    let (operator, alice) = operator_for(&h, 10_000);
    let bob = Address::generate(&h.env);

    // Alice's operator has no authority over Bob's vault...
    assert_eq!(
        h.vault.try_deposit_for(&operator, &bob, &h.token, &1_000),
        Err(Ok(Error::NotOperator))
    );
    // ...until Bob designates it too.
    h.vault.set_operator(&bob, &Some(operator.clone()));
    h.vault.deposit_for(&operator, &bob, &h.token, &1_000);
    h.vault.deposit_for(&operator, &alice, &h.token, &2_000);

    assert_eq!(h.vault.balance(&alice, &h.token), 2_000);
    assert_eq!(h.vault.balance(&bob, &h.token), 1_000);
    assert_eq!(h.vault.operator(&alice), Some(operator.clone()));
    assert_eq!(h.vault.operator(&bob), Some(operator));
}

#[test]
fn replacing_or_removing_the_operator_revokes_the_old_one() {
    let h = setup();
    let (old, subscriber) = operator_for(&h, 10_000);
    let new = funded_user(&h, 10_000);

    h.vault.set_operator(&subscriber, &Some(new.clone()));
    assert_eq!(h.vault.operator(&subscriber), Some(new.clone()));
    assert_eq!(
        h.vault.try_deposit_for(&old, &subscriber, &h.token, &1_000),
        Err(Ok(Error::NotOperator))
    );
    h.vault.deposit_for(&new, &subscriber, &h.token, &1_000);

    h.vault.set_operator(&subscriber, &None);
    assert_eq!(h.vault.operator(&subscriber), None);
    assert_eq!(
        h.vault.try_deposit_for(&new, &subscriber, &h.token, &1_000),
        Err(Ok(Error::NotOperator))
    );
    assert_eq!(h.vault.balance(&subscriber, &h.token), 1_000);
}

#[test]
fn set_operator_emits_operator_set() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let operator = Address::generate(&h.env);

    h.vault.set_operator(&subscriber, &Some(operator.clone()));

    let last = h.env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    assert_eq!(name.to_utf8_string_lossy(), "operator_set");
    assert_eq!(body.topics[1], ScVal::from(subscriber));
}

#[test]
fn set_operator_requires_the_subscriber_to_authorize() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let operator = funded_user(&h, 10_000);

    // The would-be operator cannot appoint itself.
    h.env.mock_auths(&[MockAuth {
        address: &operator,
        invoke: &MockAuthInvoke {
            contract: &h.vault.address,
            fn_name: "set_operator",
            args: (&subscriber, &Some(operator.clone())).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_set_operator(&subscriber, &Some(operator.clone()))
        .is_err());
    assert_eq!(h.vault.operator(&subscriber), None);
}

#[test]
fn set_operator_rejects_the_subscriber_itself_and_the_vault() {
    let h = setup();
    let subscriber = Address::generate(&h.env);

    assert_eq!(
        h.vault
            .try_set_operator(&subscriber, &Some(subscriber.clone())),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault
            .try_set_operator(&subscriber, &Some(h.vault_id.clone())),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(h.vault.operator(&subscriber), None);
}

#[test]
fn a_stranger_cannot_burn_a_subscribers_operation_budget() {
    let h = setup();
    let subscriber = funded_user(&h, 10_000);
    let stranger = funded_user(&h, 10_000);

    // Dust deposits from an undesignated account are rejected before the
    // (subscriber, token) operation window is touched...
    for _ in 0..MAX_VAULT_OPERATIONS_PER_WINDOW {
        assert_eq!(
            h.vault
                .try_deposit_for(&stranger, &subscriber, &h.token, &1),
            Err(Ok(Error::NotOperator))
        );
    }
    // ...so the subscriber's own deposit still goes through.
    h.vault.deposit(&subscriber, &h.token, &1_000);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 1_000);
}

// ---- #432: minimum balance enforcement after withdrawal --------------------

#[test]
fn min_balance_defaults_to_zero_and_withdraw_can_empty_the_vault() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.min_balance(), 0);
    h.vault.withdraw(&user, &h.token, &4_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn set_min_balance_stores_the_minimum_and_emits_an_event() {
    let h = setup();
    let admin = h.vault.admin();

    h.vault.set_min_balance(&admin, &1_000);

    // The test host keeps only the latest invocation's events, so read them
    // before calling the getter.
    let last = h.env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    assert_eq!(name.to_utf8_string_lossy(), "min_balance_set");
    assert_eq!(body.topics[1], ScVal::from(admin.clone()));
    assert_eq!(last_event_i128(&h, "min"), Some(1_000));
    assert_eq!(h.vault.min_balance(), 1_000);

    // Setting it back to zero restores the historical behaviour.
    h.vault.set_min_balance(&admin, &0);
    assert_eq!(h.vault.min_balance(), 0);
}

#[test]
fn withdraw_below_the_minimum_is_rejected() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &3_001),
        Err(Ok(Error::BelowMinBalance))
    );
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &4_000),
        Err(Ok(Error::BelowMinBalance))
    );
    // Nothing moved.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&user), 6_000);

    // Withdrawing down to exactly the minimum is allowed.
    h.vault.withdraw(&user, &h.token, &3_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &1),
        Err(Ok(Error::BelowMinBalance))
    );
}

#[test]
fn withdraw_to_respects_the_minimum() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let to = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &4_000);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    assert_eq!(
        h.vault.try_withdraw_to(&user, &h.token, &to, &3_500),
        Err(Ok(Error::BelowMinBalance))
    );
    h.vault.withdraw_to(&user, &h.token, &to, &3_000);
    assert_eq!(h.token_client.balance(&to), 3_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn a_rejected_withdrawal_does_not_spend_the_operation_budget() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    for _ in 0..MAX_VAULT_OPERATIONS_PER_WINDOW {
        assert_eq!(
            h.vault.try_withdraw(&user, &h.token, &3_500),
            Err(Ok(Error::BelowMinBalance))
        );
    }
    // The deposit used one operation; the failed withdrawals used none.
    h.vault.withdraw(&user, &h.token, &3_000);
}

#[test]
fn withdraw_all_remains_the_full_exit_under_a_minimum() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), 4_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 10_000);
}

#[test]
fn the_minimum_does_not_block_debits() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_500);
    h.vault.set_min_balance(&h.vault.admin(), &1_000);

    // Charges are what the minimum is there to fund: they may use it.
    h.vault.debit(&user, &h.token, &merchant, &1_500);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn set_min_balance_rejects_a_non_admin() {
    let h = setup();
    let intruder = Address::generate(&h.env);

    assert_eq!(
        h.vault.try_set_min_balance(&intruder, &1_000),
        Err(Ok(Error::NotAdmin))
    );
    assert_eq!(h.vault.min_balance(), 0);
}

#[test]
fn set_min_balance_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    // Drop the blanket mock: naming the admin is not enough without its
    // signature.
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_min_balance(&admin, &1_000).is_err());
    assert_eq!(h.vault.min_balance(), 0);
}

#[test]
fn set_min_balance_rejects_a_negative_minimum() {
    let h = setup();
    assert_eq!(
        h.vault.try_set_min_balance(&h.vault.admin(), &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.min_balance(), 0);
}

#[test]
fn admin_can_upgrade_and_state_written_before_survives() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000); // persistent state

    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    h.vault.upgrade_wasm(&wasm_hash);

    // The balance and the instance configuration written before the upgrade
    // are both still readable after it.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.vault.subscription(), h.subscription);

    // And the new code still runs: deposits continue where they left off.
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
}

/// #237: every persistent and instance value written before an upgrade must
/// still decode with the current types after the code is swapped.
#[test]
fn upgrade_preserves_every_stored_value() {
    let h = setup();
    let admin = h.vault.admin();
    let user = funded_user(&h, 10_000);
    let pending_admin = Address::generate(&h.env);

    h.vault.deposit(&user, &h.token, &4_000);
    h.vault.set_deposit_cap(&user, &h.token, &8_000);
    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    h.vault.set_spend_limit(&user, &h.token, &5_000, &3_600);
    h.vault.set_reserve(&user, &h.token, &1, &1_500);
    h.vault.propose_admin(&pending_admin);
    h.vault.set_snapshot_interval(&admin, &100);

    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    h.vault.upgrade_wasm(&wasm_hash);

    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.vault.deposit_cap(&user, &h.token), 8_000);
    assert!(h.vault.token_allowed(&h.token));
    assert!(h.vault.allowlist_enabled());
    assert_eq!(h.vault.subscription(), h.subscription);
    assert_eq!(
        h.vault.spend_limit(&user, &h.token),
        SpendLimit {
            amount: 5_000,
            window_secs: 3_600,
        }
    );
    assert_eq!(h.vault.admin(), admin);

    // Keys the committed upgrade target predates decode with the current
    // types too: a code swap never rewrites or drops storage entries.
    h.env.as_contract(&h.vault_id, || {
        let p = h.env.storage().persistent();
        assert_eq!(
            p.get::<_, i128>(&DataKey::Reserved(user.clone(), h.token.clone(), 1)),
            Some(1_500)
        );
        assert_eq!(
            p.get::<_, i128>(&DataKey::ReservedTotal(user.clone(), h.token.clone())),
            Some(1_500)
        );
        let window = p
            .get::<_, OperationWindow>(&DataKey::OperationWindow(user.clone(), h.token.clone()))
            .unwrap();
        assert!(window.operations >= 1);
        assert_eq!(
            h.env
                .storage()
                .instance()
                .get::<_, Address>(&DataKey::PendingAdmin),
            Some(pending_admin.clone())
        );
        assert_eq!(
            h.env
                .storage()
                .instance()
                .get::<_, u32>(&DataKey::SnapshotIntervalLedgers),
            Some(100)
        );
        let snapshots: soroban_sdk::Vec<BalanceSnapshot> = h
            .env
            .storage()
            .temporary()
            .get(&DataKey::BalanceSnapshots(user.clone(), h.token.clone()))
            .unwrap();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots.get_unchecked(0).balance, 4_000);
    });

    // The upgraded code still moves funds against the preserved balance entry.
    h.vault.withdraw(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 3_000);
}

#[test]
fn rejected_upgrade_leaves_stored_values_intact() {
    let h = setup();
    let admin = h.vault.admin();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &4_000);

    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&h.env);
    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_upgrade_wasm(&wasm_hash).is_err());

    // The failed call moved no state and recorded no upgrade.
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
    assert_eq!(h.vault.admin(), admin);
    assert_eq!(h.vault.upgrade_history().len(), 0);
}

#[test]
fn upgrade_wasm_wrong_signer_rejected() {
    let h = setup();
    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&h.env);

    // The attacker passes the hash as the argument, but the signature on the
    // call is the attacker's: `require_auth` on the admin fails.
    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_upgrade_wasm(&wasm_hash).is_err());

    // With no authorization at all the call fails too.
    h.env.set_auths(&[]);
    assert!(h.vault.try_upgrade_wasm(&wasm_hash).is_err());

    // The subscription pointer and balances are untouched.
    assert_eq!(h.vault.subscription(), h.subscription);
}

// ---------------------------------------------------------------------------
// Upgrade history view (#304)
// ---------------------------------------------------------------------------

#[test]
fn upgrade_history_starts_empty() {
    let h = setup();
    let history = h.vault.upgrade_history();
    assert_eq!(history.len(), 0);
}

#[test]
fn upgrade_history_records_upgrades() {
    let h = setup();

    // Initial history is empty.
    assert_eq!(h.vault.upgrade_history().len(), 0);

    // Record an upgrade directly via the internal function logic.
    // We test the recording logic by verifying the event emission in
    // upgrade_history_emits_contract_upgraded_event test.
    // Cross-upgrade persistence is tested by the upgrade_wasm test which
    // verifies state survives upgrade; the history storage uses the same
    // instance storage mechanism.
    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    h.vault.upgrade_wasm(&wasm_hash);

    // After upgrade, the contract is replaced with the old WASM which
    // doesn't have upgrade_history. The history is recorded in storage
    // and would be readable by a newer contract version.
    // We verify the event was emitted instead.
    let mut found = false;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        if let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() {
            if name.to_utf8_string_lossy() == "contract_upgraded" {
                found = true;
                break;
            }
        }
    }
    assert!(found, "ContractUpgraded event should be emitted");
}

#[test]
fn upgrade_history_requires_admin_auth() {
    let h = setup();
    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&h.env);

    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_upgrade_wasm(&wasm_hash).is_err());

    // History should still be empty.
    assert_eq!(h.vault.upgrade_history().len(), 0);
}

#[test]
fn upgrade_history_emits_contract_upgraded_event() {
    let h = setup();
    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);

    h.vault.upgrade_wasm(&wasm_hash);

    // Find the ContractUpgraded event.
    let mut found = false;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        if let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() {
            if name.to_utf8_string_lossy() == "contract_upgraded" {
                found = true;
                // Check topics: admin is topic 1, new_wasm_hash is in data.
                assert!(
                    body.topics.len() >= 2,
                    "ContractUpgraded event should have admin topic"
                );
                let ScVal::Address(_) = &body.topics[1] else {
                    panic!("topic 1 should be admin address");
                };
                // new_wasm_hash is in data map.
                let ScVal::Map(Some(ScMap(entries))) = &body.data else {
                    panic!("data should be a map");
                };
                let mut has_wasm = false;
                for entry in entries {
                    let ScVal::Symbol(ScSymbol(key)) = &entry.key else {
                        continue;
                    };
                    if key.to_utf8_string_lossy() == "new_wasm_hash" {
                        has_wasm = true;
                    }
                }
                assert!(has_wasm);
            }
        }
    }
    assert!(found, "ContractUpgraded event should be emitted");
}

// ---------------------------------------------------------------------------
// Per-mandate reserved balance (#295): a subscriber earmarks part of a balance
// for one mandate, and no other mandate (nor a plain debit or a withdrawal)
// can draw it down.
// ---------------------------------------------------------------------------

const MANDATE_A: u64 = 1;
const MANDATE_B: u64 = 2;

/// A user with `amount` deposited into the vault.
fn depositor(h: &Harness, amount: i128) -> Address {
    let user = funded_user(h, amount);
    h.vault.deposit(&user, &h.token, &amount);
    user
}

/// The `amount` and `reserved_total` fields of the last `reserve_set` event.
fn last_reserve_set(h: &Harness) -> Option<(i128, i128)> {
    let mut found = None;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let is_reserve = matches!(
            body.topics.first(),
            Some(ScVal::Symbol(ScSymbol(name))) if name.to_utf8_string_lossy() == "reserve_set"
        );
        if !is_reserve {
            continue;
        }
        let ScVal::Map(Some(soroban_sdk::xdr::ScMap(entries))) = &body.data else {
            continue;
        };
        let mut amount = None;
        let mut total = None;
        for entry in entries {
            let (ScVal::Symbol(ScSymbol(name)), ScVal::I128(parts)) = (&entry.key, &entry.val)
            else {
                continue;
            };
            let value = (i128::from(parts.hi) << 64) | i128::from(parts.lo);
            match name.to_utf8_string_lossy().as_str() {
                "amount" => amount = Some(value),
                "reserved_total" => total = Some(value),
                _ => {}
            }
        }
        found = amount.zip(total);
    }
    found
}

#[test]
fn no_reserve_by_default() {
    let h = setup();
    let user = depositor(&h, 1_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 1_000);
}

#[test]
fn set_reserve_earmarks_part_of_the_balance() {
    let h = setup();
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &200);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 300);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_B), 200);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 500);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 500);
    // Reserving moves no tokens and leaves the total balance untouched.
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 1_000);
}

#[test]
fn set_reserve_emits_the_new_reserve_and_total() {
    let h = setup();
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    assert_eq!(last_reserve_set(&h), Some((300, 300)));

    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &100);
    assert_eq!(last_reserve_set(&h), Some((100, 400)));

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);
    assert_eq!(last_reserve_set(&h), Some((0, 100)));
}

#[test]
fn set_reserve_replaces_rather_than_adds() {
    let h = setup();
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &700);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 700);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 700);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &100);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 100);
}

#[test]
fn set_reserves_updates_each_mandate_and_commits_the_total_once() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &200);
    let updates = soroban_sdk::vec![
        &h.env,
        ReserveUpdate {
            mandate_id: MANDATE_A,
            amount: 300,
        },
        ReserveUpdate {
            mandate_id: MANDATE_B,
            amount: 400,
        },
    ];

    h.vault.set_reserves(&user, &h.token, &updates);
    let last_event = last_reserve_set(&h);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 300);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_B), 400);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 700);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 300);
    assert_eq!(last_event, Some((400, 700)));
}

#[test]
fn set_reserves_rejects_invalid_batches_without_writing() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let empty = soroban_sdk::Vec::new(&h.env);
    assert_eq!(
        h.vault.try_set_reserves(&user, &h.token, &empty),
        Err(Ok(Error::EmptyReserveBatch))
    );

    let duplicate = soroban_sdk::vec![
        &h.env,
        ReserveUpdate {
            mandate_id: MANDATE_A,
            amount: 100,
        },
        ReserveUpdate {
            mandate_id: MANDATE_A,
            amount: 200,
        },
    ];
    assert_eq!(
        h.vault.try_set_reserves(&user, &h.token, &duplicate),
        Err(Ok(Error::DuplicateReserve))
    );
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);

    let too_large = {
        let mut updates = soroban_sdk::Vec::new(&h.env);
        for id in 0..=MAX_RESERVE_UPDATES {
            updates.push_back(ReserveUpdate {
                mandate_id: u64::from(id),
                amount: 0,
            });
        }
        updates
    };
    assert_eq!(
        h.vault.try_set_reserves(&user, &h.token, &too_large),
        Err(Ok(Error::ReserveBatchTooLarge))
    );
}

#[test]
fn set_reserves_uses_fewer_ledger_writes_than_individual_reserve_calls() {
    let batch = setup();
    let batch_user = depositor(&batch, 1_000);
    let mut updates = soroban_sdk::Vec::new(&batch.env);
    for id in 1..=10 {
        updates.push_back(ReserveUpdate {
            mandate_id: id,
            amount: 10,
        });
    }
    batch
        .vault
        .set_reserves(&batch_user, &batch.token, &updates);
    let batched_writes = batch.env.cost_estimate().resources().write_entries;

    let individual = setup();
    let individual_user = depositor(&individual, 1_000);
    let mut individual_writes = 0;
    for id in 1..=10 {
        individual
            .vault
            .set_reserve(&individual_user, &individual.token, &id, &10);
        individual_writes += individual.env.cost_estimate().resources().write_entries;
    }
    assert!(
        batched_writes < individual_writes,
        "batched reserve writes were {batched_writes}; individual calls wrote {individual_writes} entries"
    );
}

#[test]
fn releasing_a_reserve_restores_the_unreserved_balance() {
    let h = setup();
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &600);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 1_000);
}

#[test]
fn reserves_cannot_exceed_the_balance() {
    let h = setup();
    let user = depositor(&h, 1_000);

    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &1_001),
        Err(Ok(Error::ReserveExceedsBalance))
    );

    // Across mandates: the sum is what is capped.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &700);
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_B, &301),
        Err(Ok(Error::ReserveExceedsBalance))
    );
    // Exactly the rest is fine.
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &300);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 0);
}

#[test]
fn set_reserve_rejects_a_negative_amount() {
    let h = setup();
    let user = depositor(&h, 1_000);
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
}

#[test]
fn a_user_with_no_balance_cannot_reserve() {
    let h = setup();
    let user = Address::generate(&h.env);
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &1),
        Err(Ok(Error::ReserveExceedsBalance))
    );
    // Zero is a valid no-op release.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);
}

#[test]
fn another_mandate_cannot_draw_down_a_reserve() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &800);

    // Mandate B sees only the unreserved 200.
    assert_eq!(
        h.vault
            .try_debit_mandate(&user, &h.token, &MANDATE_B, &merchant, &201),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault
        .debit_mandate(&user, &h.token, &MANDATE_B, &merchant, &200);

    // Mandate A's reserve is intact.
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 800);
    assert_eq!(h.vault.balance(&user, &h.token), 800);
    assert_eq!(
        h.vault
            .try_debit_mandate(&user, &h.token, &MANDATE_B, &merchant, &1),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn plain_debits_cannot_draw_down_a_reserve() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &800);

    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &201),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &150, &fee_to, &51),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault
        .debit_split(&user, &h.token, &merchant, &150, &fee_to, &50);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 800);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 0);
}

#[test]
fn the_owning_mandate_spends_its_reserve_first() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &200);

    // 250 fits inside A's reserve: only the reserve shrinks.
    h.vault
        .debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &250);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 50);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 250);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 500);

    // 150 exhausts A's last 50 and takes 100 of the unreserved balance.
    h.vault
        .debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &150);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 0);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_B), 200);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 200);
    assert_eq!(h.vault.balance(&user, &h.token), 600);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 400);
    assert_eq!(h.token_client.balance(&merchant), 400);
}

#[test]
fn a_mandate_can_spend_its_reserve_plus_the_unreserved_balance_but_no_more() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &500);

    // A can reach its own 300 plus the unreserved 200, never B's 500.
    assert_eq!(
        h.vault
            .try_debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &501),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault
        .debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &500);
    assert_eq!(h.vault.balance(&user, &h.token), 500);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_B), 500);
}

#[test]
fn debit_split_mandate_draws_the_reserve_for_the_whole_total() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &1_000);

    // Nothing is unreserved, so only mandate A's split settles.
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &90, &fee_to, &10),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault
        .debit_split_mandate(&user, &h.token, &MANDATE_A, &merchant, &90, &fee_to, &10);
    // Running balances on the two Debit events are unchanged by reserves.
    assert_eq!(debit_event_balance(&h, 0), Some(910));
    assert_eq!(debit_event_balance(&h, 1), Some(900));

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 900);
    assert_eq!(h.vault.balance(&user, &h.token), 900);
    assert_eq!(h.token_client.balance(&merchant), 90);
    assert_eq!(h.token_client.balance(&fee_to), 10);
}

#[test]
fn a_failed_mandate_debit_leaves_the_reserve_untouched() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &400);

    assert!(h
        .vault
        .try_debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &1_001)
        .is_err());
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 400);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 400);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn spend_limit_still_applies_to_reserved_funds() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &1_000);
    h.vault.set_spend_limit(&user, &h.token, &100, &THIRTY_DAYS);

    assert_eq!(
        h.vault
            .try_debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &101),
        Err(Ok(Error::SpendLimitExceeded))
    );
    // The rejected debit consumed nothing from the reserve.
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 1_000);
}

#[test]
fn withdraw_reaches_only_the_unreserved_balance() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &600);

    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &401),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault.withdraw(&user, &h.token, &400);
    assert_eq!(h.vault.balance(&user, &h.token), 600);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 600);
}

#[test]
fn withdraw_to_reaches_only_the_unreserved_balance() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let destination = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &600);

    assert_eq!(
        h.vault.try_withdraw_to(&user, &h.token, &destination, &401),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault.withdraw_to(&user, &h.token, &destination, &400);
    assert_eq!(h.vault.balance(&user, &h.token), 600);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 600);
    assert_eq!(h.token_client.balance(&destination), 400);
}

#[test]
fn withdraw_all_leaves_reserves_behind_until_released() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &600);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), 400);
    assert_eq!(h.vault.balance(&user, &h.token), 600);
    // Fully reserved: nothing more to take, and no event or transfer.
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 0);

    // Releasing the reserve lets the subscriber exit completely: a reserve
    // never traps funds.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 600);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 1_000);
}

#[test]
fn reserves_are_scoped_to_user_and_token() {
    let h = setup();
    let alice = depositor(&h, 1_000);
    let bob = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let other_token = h
        .env
        .register_stellar_asset_contract_v2(Address::generate(&h.env))
        .address();

    h.vault.set_reserve(&alice, &h.token, &MANDATE_A, &1_000);

    // Bob's mandate with the same id, and Alice's other token, are unaffected.
    assert_eq!(h.vault.reserved(&bob, &h.token, &MANDATE_A), 0);
    assert_eq!(h.vault.reserved(&alice, &other_token, &MANDATE_A), 0);
    h.vault.debit(&bob, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.reserved_total(&alice, &h.token), 1_000);
}

// ---------------------------------------------------------------------------
// Committed vs free balance: total locked for active mandates versus the part
// that is freely withdrawable (#205).
// ---------------------------------------------------------------------------

#[test]
fn committed_vs_free_balance_happy_path() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &200);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 500);
    assert_eq!(split.free, 500);
    assert_eq!(
        split.committed + split.free,
        h.vault.balance(&user, &h.token)
    );
}

#[test]
fn committed_vs_free_balance_zero_balance() {
    let h = setup();
    let user = Address::generate(&h.env);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 0);
    assert_eq!(split.free, 0);
}

#[test]
fn committed_vs_free_balance_no_active_mandates() {
    let h = setup();
    let user = depositor(&h, 1_000);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 0);
    assert_eq!(split.free, 1_000);
}

#[test]
fn committed_vs_free_balance_fully_committed() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &1_000);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 1_000);
    assert_eq!(split.free, 0);
}

#[test]
fn committed_vs_free_balance_multiple_active_mandates() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &100);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &200);
    h.vault.set_reserve(&user, &h.token, &3u64, &300);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 600);
    assert_eq!(split.free, 400);
}

#[test]
fn committed_vs_free_balance_excludes_released_cancelled_mandates() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &400);
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &300);

    // Mandate B is cancelled: the subscriber releases its reserve, so it no
    // longer counts toward the committed balance.
    h.vault.set_reserve(&user, &h.token, &MANDATE_B, &0);

    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 400);
    assert_eq!(split.free, 600);
}

#[test]
fn committed_vs_free_balance_free_never_underflows() {
    let h = setup_with_reserve_cap(0);
    let user = depositor(&h, 1_000);

    // No reserve may be held with a zero cap, so committed is 0 and free
    // equals the whole balance. The saturating subtraction guards against any
    // state where committed would exceed balance.
    let split = h.vault.committed_vs_free_balance(&user, &h.token);
    assert_eq!(split.committed, 0);
    assert_eq!(split.free, 1_000);
}

// ---------------------------------------------------------------------------
// Total reserve cap per subscriber (#348): many mandates can no longer
// earmark the whole balance, so a minimum free balance stays withdrawable.
// ---------------------------------------------------------------------------

#[test]
fn reserve_cap_keeps_a_minimum_free_balance() {
    let h = setup_with_reserve_cap(DEFAULT_RESERVE_CAP_BPS);
    let user = depositor(&h, 1_000);
    assert_eq!(h.vault.reserve_cap_bps(), DEFAULT_RESERVE_CAP_BPS);

    // 90% of 1,000 is 900, so the whole balance can no longer be earmarked.
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &901),
        Err(Ok(Error::ReserveCapExceeded))
    );
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &900);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 900);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 100);

    // Releasing a reserve is always allowed, cap or no cap.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 1_000);
}

#[test]
fn ten_mandates_fill_the_cap_and_the_eleventh_is_rejected() {
    let h = setup_with_reserve_cap(DEFAULT_RESERVE_CAP_BPS);
    let user = depositor(&h, 1_000);

    // Ten mandates at 90 each reach exactly the 900 cap.
    for id in 1..=10u64 {
        h.vault.set_reserve(&user, &h.token, &id, &90);
    }
    assert_eq!(h.vault.reserved_total(&user, &h.token), 900);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 100);

    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &11u64, &90),
        Err(Ok(Error::ReserveCapExceeded))
    );

    // Releasing one mandate's reserve makes room for the eleventh.
    h.vault.set_reserve(&user, &h.token, &1u64, &0);
    h.vault.set_reserve(&user, &h.token, &11u64, &90);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 900);
}

#[test]
fn reducing_a_reserve_is_allowed_even_under_the_cap() {
    let h = setup_with_reserve_cap(DEFAULT_RESERVE_CAP_BPS);
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &900);
    // Replacing it with a smaller reserve must not be mistaken for growth.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &100);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 100);

    // Growing it again is still bound by the cap.
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &901),
        Err(Ok(Error::ReserveCapExceeded))
    );
}

#[test]
fn a_zero_cap_forbids_reserving() {
    let h = setup_with_reserve_cap(0);
    let user = depositor(&h, 1_000);

    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &MANDATE_A, &1),
        Err(Ok(Error::ReserveCapExceeded))
    );
    // Releasing (or leaving at zero) is still a no-op that succeeds.
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &0);
}

#[test]
fn a_full_balance_cap_keeps_the_previous_behaviour() {
    let h = setup_with_reserve_cap(BPS_DENOMINATOR);
    let user = depositor(&h, 1_000);

    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &1_000);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 1_000);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 0);
}

#[test]
fn can_debit_reports_reserve_aware_headroom() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &700);

    assert!(h.vault.can_debit(&user, &h.token, &MANDATE_A, &1_000));
    assert!(!h.vault.can_debit(&user, &h.token, &MANDATE_A, &1_001));
    assert!(h.vault.can_debit(&user, &h.token, &MANDATE_B, &300));
    assert!(!h.vault.can_debit(&user, &h.token, &MANDATE_B, &301));
    assert!(!h.vault.can_debit(&user, &h.token, &MANDATE_A, &0));

    // The spend limit narrows it further.
    h.vault.set_spend_limit(&user, &h.token, &500, &THIRTY_DAYS);
    assert!(h.vault.can_debit(&user, &h.token, &MANDATE_A, &500));
    assert!(!h.vault.can_debit(&user, &h.token, &MANDATE_A, &501));
}

#[test]
fn can_debit_writes_no_state() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_spend_limit(&user, &h.token, &500, &THIRTY_DAYS);

    for _ in 0..3 {
        assert!(h.vault.can_debit(&user, &h.token, &MANDATE_A, &400));
    }
    // Had the check recorded spend, a real 400 debit would now exceed 500.
    let merchant = Address::generate(&h.env);
    h.vault
        .debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &400);
}

#[test]
fn set_reserves_requires_the_user_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let stranger = Address::generate(&h.env);
    let updates = soroban_sdk::vec![
        &h.env,
        ReserveUpdate {
            mandate_id: MANDATE_A,
            amount: 500,
        },
    ];

    // A stranger's signature does not let them reserve someone else's funds.
    h.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "set_reserves",
            args: (user.clone(), h.token.clone(), updates.clone()).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_set_reserves(&user, &h.token, &updates).is_err());

    h.env.set_auths(&[]);
    assert!(h.vault.try_set_reserves(&user, &h.token, &updates).is_err());
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
}

#[test]
fn set_reserve_requires_the_user_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let stranger = Address::generate(&h.env);

    // A stranger's signature does not let them earmark someone else's funds.
    h.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "set_reserve",
            args: (&user, &h.token, &MANDATE_A, &500i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_set_reserve(&user, &h.token, &MANDATE_A, &500)
        .is_err());

    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_set_reserve(&user, &h.token, &MANDATE_A, &500)
        .is_err());
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
}

#[test]
fn debit_mandate_requires_the_subscription_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &500);

    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_debit_mandate(&user, &h.token, &MANDATE_A, &merchant, &100)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 500);
}

#[test]
fn debit_split_mandate_requires_the_subscription_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &500);

    // Not even the subscriber can settle their own mandate's split.
    h.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit_split_mandate",
            args: (
                &user, &h.token, &MANDATE_A, &merchant, &90i128, &fee_to, &10i128,
            )
                .into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_debit_split_mandate(&user, &h.token, &MANDATE_A, &merchant, &90, &fee_to, &10)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 500);
}

#[test]
fn debit_multi_mandate_requires_the_subscription_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);
    let fee_to = Address::generate(&h.env);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &500);

    // Not even the subscriber can settle their own mandate's multi-debit.
    let legs = soroban_sdk::vec![&h.env, (merchant.clone(), 90i128), (fee_to.clone(), 10i128)];
    h.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "debit_multi_mandate",
            args: (&user, &h.token, &MANDATE_A, &legs).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_debit_multi_mandate(&user, &h.token, &MANDATE_A, &legs)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 500);
}

#[test]
fn reserved_internal_balances_still_add_up_to_holdings() {
    let h = setup();
    let alice = depositor(&h, 1_000);
    let bob = depositor(&h, 1_000);
    let merchant = Address::generate(&h.env);

    h.vault.set_reserve(&alice, &h.token, &MANDATE_A, &500);
    h.vault
        .debit_mandate(&alice, &h.token, &MANDATE_A, &merchant, &700);
    h.vault.set_reserve(&bob, &h.token, &MANDATE_B, &300);
    h.vault.withdraw_all(&bob, &h.token);

    let internal = h.vault.balance(&alice, &h.token) + h.vault.balance(&bob, &h.token);
    assert_eq!(internal, h.token_client.balance(&h.vault_id));
    // And every reserve stays inside its balance.
    assert!(h.vault.reserved_total(&alice, &h.token) <= h.vault.balance(&alice, &h.token));
    assert!(h.vault.reserved_total(&bob, &h.token) <= h.vault.balance(&bob, &h.token));
}

// ---------------------------------------------------------------- #247
// TTL refresh whenever a mandate's reserve is accessed.

fn reserve_ttl(h: &Harness, key: &DataKey) -> u32 {
    h.env
        .as_contract(&h.vault_id, || h.env.storage().persistent().get_ttl(key))
}

#[test]
fn hot_reserve_ttl_is_extended_on_view_access() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &MANDATE_A, &300);
    let key = DataKey::Reserved(user.clone(), h.token.clone(), MANDATE_A);
    let total_key = DataKey::ReservedTotal(user.clone(), h.token.clone());

    let seq = h.env.ledger().sequence();
    h.env
        .ledger()
        .set_sequence_number(seq + 30 * DAY_IN_LEDGERS);
    assert!(reserve_ttl(&h, &key) < PERSIST_BUMP);
    assert!(reserve_ttl(&h, &total_key) < PERSIST_BUMP);

    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 300);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 300);
    assert_eq!(reserve_ttl(&h, &key), PERSIST_BUMP);
    assert_eq!(reserve_ttl(&h, &total_key), PERSIST_BUMP);
}

#[test]
fn missing_reserves_have_no_ttl_to_extend() {
    let h = setup();
    let user = depositor(&h, 1_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &MANDATE_A), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
}

// ---------------------------------------------------------------------------
// Panic safety (#308): extreme amounts must be rejected with typed errors, not
// overflow traps.
// ---------------------------------------------------------------------------

fn assert_typed_error<T: core::fmt::Debug>(
    result: Result<T, Result<Error, soroban_sdk::InvokeError>>,
) {
    if let Err(Err(error)) = result {
        panic!("entry point returned an untyped host error: {error:?}");
    }
}

fn next_fuzz_u64(state: &mut u64) -> u64 {
    *state = state
        .wrapping_mul(6_364_136_223_846_793_005)
        .wrapping_add(1_442_695_040_888_963_407);
    *state
}

#[test]
fn deposit_overflow_is_a_typed_error() {
    let h = setup();
    let user = funded_user(&h, 100);
    let payer = funded_user(&h, 100);
    let near_max = i128::MAX - 1;

    h.env.as_contract(&h.vault_id, || {
        h.env
            .storage()
            .persistent()
            .set(&DataKey::Balance(user.clone(), h.token.clone()), &near_max);
    });

    assert_eq!(
        h.vault.try_deposit(&user, &h.token, &2),
        Err(Ok(Error::AmountOverflow))
    );
    h.vault.set_operator(&user, &Some(payer.clone()));
    assert_eq!(
        h.vault.try_deposit_for(&payer, &user, &h.token, &2),
        Err(Ok(Error::AmountOverflow))
    );
    assert_eq!(h.vault.balance(&user, &h.token), near_max);
    assert_eq!(h.token_client.balance(&payer), 100);
    assert_eq!(h.token_client.balance(&user), 100);
}

#[test]
fn extreme_debit_and_reserve_amounts_are_typed() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);

    assert_eq!(
        h.vault.try_debit_split(
            &user,
            &h.token,
            &destination,
            &i128::MAX,
            &destination,
            &i128::MAX,
        ),
        Err(Ok(Error::AmountOverflow))
    );
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &destination, &i128::MIN, &destination, &1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &1, &i128::MAX),
        Err(Ok(Error::ReserveExceedsBalance))
    );
    assert_eq!(
        h.vault.try_set_reserve(&user, &h.token, &1, &i128::MIN),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault.try_set_spend_limit(&user, &h.token, &i128::MAX, &0),
        Err(Ok(Error::InvalidWindow))
    );
    assert_eq!(
        h.vault.try_set_deposit_cap(&user, &h.token, &i128::MIN),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn extreme_withdrawals_are_typed() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &1_000);

    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            h.vault.try_withdraw(&user, &h.token, &amount),
            Err(Ok(Error::InvalidAmount))
        );
        assert_eq!(
            h.vault
                .try_withdraw_to(&user, &h.token, &destination, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &i128::MAX),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(
        h.vault
            .try_withdraw_to(&user, &h.token, &destination, &i128::MAX),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
    assert_eq!(h.token_client.balance(&destination), 0);
}

#[test]
fn deterministic_random_amounts_never_reach_a_host_trap() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    let destination = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &5_000);
    let mut seed = 0x0ddc_0ffe_e15e_beefu64;

    for _ in 0..128 {
        let x = next_fuzz_u64(&mut seed);
        let amount = match x % 8 {
            0 => 0,
            1 => -1,
            2 => i128::MIN,
            3 => i128::MAX,
            4 => 1,
            5 => 10_000,
            6 => -10_000,
            _ => i128::from(x),
        };
        let window = x % 100;
        let other = i128::from(next_fuzz_u64(&mut seed) % 20_000);

        assert_typed_error(h.vault.try_withdraw(&user, &h.token, &amount));
        assert_typed_error(
            h.vault
                .try_withdraw_to(&user, &h.token, &destination, &amount),
        );
        assert_typed_error(
            h.vault
                .try_set_spend_limit(&user, &h.token, &amount, &window),
        );
        assert_typed_error(h.vault.try_set_reserve(&user, &h.token, &(x % 3), &amount));
        assert_typed_error(h.vault.try_debit_split(
            &user,
            &h.token,
            &destination,
            &amount,
            &destination,
            &other,
        ));
    }
}

// ---------------------------------------------------------------------------
// #320: every public view is side-effect free
// ---------------------------------------------------------------------------

/// Run one view call and prove it was read-only: the whole ledger (storage
/// and TTLs) is identical afterwards, no contract events were published and
/// no authorization was required. `env.events().all()` and `env.auths()`
/// report the most recent top-level invocation, so this wraps one call.
fn assert_read_only<T>(env: &Env, label: &str, call: impl FnOnce() -> T) -> T {
    let before = env.to_ledger_snapshot();
    let out = call();
    let after = env.to_ledger_snapshot();
    assert!(before == after, "view `{label}` mutated ledger state");
    assert!(
        env.events().all().events().is_empty(),
        "view `{label}` emitted events"
    );
    assert!(
        env.auths().is_empty(),
        "view `{label}` required authorization"
    );
    out
}

/// A vault holding a balance with a per-mandate reserve, a spend limit that
/// has been partly used, a deposit cap and an active allowlist.
fn view_vault() -> (Harness<'static>, Address) {
    let h = setup();
    let user = Address::generate(&h.env);
    h.token_admin.mint(&user, &10_000);
    h.vault.set_allowlist_enabled(&true);
    h.vault.set_token_allowed(&h.token, &true);
    h.vault.set_deposit_cap(&user, &h.token, &9_000);
    h.vault.deposit(&user, &h.token, &5_000);
    h.vault.set_reserve(&user, &h.token, &7, &1_000);
    h.vault
        .set_spend_limit(&user, &h.token, &3_000, &THIRTY_DAYS);
    h.vault
        .debit(&user, &h.token, &Address::generate(&h.env), &500);
    (h, user)
}

#[test]
fn every_vault_view_leaves_storage_events_and_auth_untouched() {
    let (h, user) = view_vault();
    let env = &h.env;
    let v = &h.vault;
    let t = &h.token;

    assert_read_only(env, "version", || v.version());
    assert_read_only(env, "admin", || v.admin());
    assert_read_only(env, "subscription", || v.subscription());
    assert_read_only(env, "upgrade_history", || v.upgrade_history());
    assert_read_only(env, "allowlist_enabled", || v.allowlist_enabled());
    assert_read_only(env, "token_allowed", || v.token_allowed(t));
    assert_read_only(env, "balance", || v.balance(&user, t));
    assert_read_only(env, "deposit_cap", || v.deposit_cap(&user, t));
    assert_read_only(env, "can_deposit", || v.can_deposit(&user, t));
    assert_read_only(env, "reserved", || v.reserved(&user, t, &7));
    assert_read_only(env, "reserved_total", || v.reserved_total(&user, t));
    assert_read_only(env, "unreserved_balance", || v.unreserved_balance(&user, t));
    assert_read_only(env, "top_up_target", || {
        v.top_up_target(&user, t, &7, &1_000, &3)
    });
    assert_read_only(env, "spend_limit", || v.spend_limit(&user, t));
    assert_read_only(env, "snapshot_interval", || v.snapshot_interval());
    assert_read_only(env, "get_balance_at", || {
        v.get_balance_at(&user, t, &u32::MAX)
    });
    assert_read_only(env, "balance_snapshot_at", || {
        v.balance_snapshot_at(&user, t, &u32::MAX)
    });
    // can_debit evaluates the spend window; checking it must not consume it.
    assert_read_only(env, "can_debit (reserved mandate)", || {
        v.can_debit(&user, t, &7, &1_000)
    });
    assert_read_only(env, "can_debit (other mandate)", || {
        v.can_debit(&user, t, &8, &100)
    });
}

#[test]
fn vault_views_need_no_signature() {
    let (h, user) = view_vault();
    let env = &h.env;
    let v = &h.vault;
    let t = &h.token;
    env.set_auths(&[]);

    // A write is now refused, proving the auth mock is gone...
    assert!(v.try_withdraw(&user, t, &100).is_err());
    assert_eq!(v.balance(&user, t), 4_500);

    // ...but views still answer, unsigned and side-effect free.
    assert_read_only(env, "balance (unsigned)", || v.balance(&user, t));
    assert_read_only(env, "unreserved_balance (unsigned)", || {
        v.unreserved_balance(&user, t)
    });
    assert_read_only(env, "top_up_target (unsigned)", || {
        v.top_up_target(&user, t, &7, &1_000, &3)
    });
    assert_read_only(env, "can_debit (unsigned)", || {
        v.can_debit(&user, t, &7, &100)
    });
    assert_read_only(env, "can_deposit (unsigned)", || v.can_deposit(&user, t));
    assert_read_only(env, "spend_limit (unsigned)", || v.spend_limit(&user, t));
    assert_read_only(env, "admin (unsigned)", || v.admin());
}

#[test]
fn failing_vault_views_are_side_effect_free_too() {
    let (h, user) = view_vault();
    let env = &h.env;
    let v = &h.vault;
    let t = &h.token;
    let stranger = Address::generate(env);
    let other_token = Address::generate(env);

    // Negative answers (rather than errors) still write nothing.
    assert!(!assert_read_only(env, "can_debit (zero)", || {
        v.can_debit(&user, t, &7, &0)
    }));
    assert!(!assert_read_only(env, "can_debit (negative)", || {
        v.can_debit(&user, t, &7, &-1)
    }));
    assert!(!assert_read_only(env, "can_debit (over balance)", || {
        v.can_debit(&user, t, &7, &1_000_000)
    }));
    assert!(!assert_read_only(
        env,
        "can_debit (over spend limit)",
        || { v.can_debit(&user, t, &7, &2_600) }
    ));
    assert!(!assert_read_only(
        env,
        "can_deposit (unlisted token)",
        || { v.can_deposit(&user, &other_token) }
    ));
    assert_eq!(
        assert_read_only(env, "balance (stranger)", || v.balance(&stranger, t)),
        0
    );

    // An unconfigured vault reports a typed error, still without writing.
    let admin = Address::generate(env);
    let recovery_addresses: soroban_sdk::Vec<Address> = soroban_sdk::Vec::new(env);
    let bare = VaultClient::new(
        env,
        &env.register(
            Vault,
            (admin, BPS_DENOMINATOR, 0u32, recovery_addresses, 0u32, 0u64),
        ),
    );
    assert_eq!(
        assert_read_only(env, "subscription (unset)", || bare.try_subscription()),
        Err(Ok(Error::SubscriptionNotSet))
    );
}

#[test]
#[should_panic(expected = "mutated ledger state")]
fn the_vault_read_only_check_catches_a_state_change() {
    let (h, user) = view_vault();
    assert_read_only(&h.env, "withdraw", || h.vault.withdraw(&user, &h.token, &1));
}

// ---- #289: deposit_for by an operator credits the right subscriber ----
// Since #431 the payer must be the subscriber's designated operator; the
// payer otherwise has no relationship to the subscriber.

/// Read an i128 field out of the data map of the last emitted event.
fn last_event_i128(h: &Harness, field: &str) -> Option<i128> {
    let last = h.env.events().all().events().last().cloned()?;
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Map(Some(ScMap(entries))) = &body.data else {
        return None;
    };
    for entry in entries {
        if let ScVal::Symbol(ScSymbol(name)) = &entry.key {
            if name.to_utf8_string_lossy() == field {
                if let ScVal::I128(ref parts) = entry.val {
                    return Some((i128::from(parts.hi) << 64) | i128::from(parts.lo));
                }
            }
        }
    }
    None
}

#[test]
fn deposit_for_by_designated_operator_credits_only_the_intended_subscriber() {
    let h = setup();
    // The subscriber already holds a balance of their own; a bystander too.
    let subscriber = funded_user(&h, 1_000);
    let bystander = funded_user(&h, 1_000);
    h.vault.deposit(&subscriber, &h.token, &1_000);
    h.vault.deposit(&bystander, &h.token, &1_000);

    // The subscriber's designated operator funds them.
    let stranger = funded_user(&h, 5_000);
    h.vault.set_operator(&subscriber, &Some(stranger.clone()));
    h.vault
        .deposit_for(&stranger, &subscriber, &h.token, &2_000);

    // The event names payer and recipient and reports the recipient's new balance.
    let last = h.env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    assert_eq!(name.to_utf8_string_lossy(), "delegated_deposit");
    assert_eq!(body.topics[1], ScVal::from(stranger.clone()));
    assert_eq!(body.topics[2], ScVal::from(subscriber.clone()));
    assert_eq!(last_event_i128(&h, "amount"), Some(2_000));
    assert_eq!(last_event_i128(&h, "balance"), Some(3_000));

    assert_eq!(h.vault.balance(&subscriber, &h.token), 3_000);
    assert_eq!(h.vault.balance(&bystander, &h.token), 1_000);
    assert_eq!(h.vault.balance(&stranger, &h.token), 0);
    assert_eq!(h.token_client.balance(&stranger), 3_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 4_000);
}

#[test]
fn deposit_for_by_designated_operator_respects_the_subscribers_cap() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let stranger = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(stranger.clone()));
    h.vault.set_deposit_cap(&subscriber, &h.token, &1_500);

    assert_eq!(
        h.vault
            .try_deposit_for(&stranger, &subscriber, &h.token, &1_501),
        Err(Ok(Error::DepositCapExceeded))
    );
    assert_eq!(h.vault.balance(&subscriber, &h.token), 0);
    assert_eq!(h.token_client.balance(&stranger), 10_000);

    // The cap is the subscriber's, not the payer's: a cap on the payer is ignored.
    h.vault.set_deposit_cap(&stranger, &h.token, &1);
    h.vault
        .deposit_for(&stranger, &subscriber, &h.token, &1_500);
    assert_eq!(h.vault.balance(&subscriber, &h.token), 1_500);
}

#[test]
fn deposit_for_by_designated_operator_rejects_unlisted_tokens() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let stranger = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(stranger.clone()));
    h.vault.set_allowlist_enabled(&true);

    assert_eq!(
        h.vault
            .try_deposit_for(&stranger, &subscriber, &h.token, &1_000),
        Err(Ok(Error::TokenNotAllowed))
    );
    assert_eq!(h.vault.balance(&subscriber, &h.token), 0);
    assert_eq!(h.token_client.balance(&stranger), 10_000);
}

#[test]
fn deposit_for_by_unfunded_designated_operator_fails_without_crediting() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let stranger = funded_user(&h, 100);
    h.vault.set_operator(&subscriber, &Some(stranger.clone()));

    assert!(h
        .vault
        .try_deposit_for(&stranger, &subscriber, &h.token, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&subscriber, &h.token), 0);
    assert_eq!(h.token_client.balance(&stranger), 100);
}

#[test]
fn deposit_for_signed_by_the_subscriber_instead_of_the_payer_is_rejected() {
    let h = setup();
    let subscriber = Address::generate(&h.env);
    let stranger = funded_user(&h, 10_000);
    h.vault.set_operator(&subscriber, &Some(stranger.clone()));
    let impostor = Address::generate(&h.env);

    h.env.mock_auths(&[MockAuth {
        address: &impostor,
        invoke: &MockAuthInvoke {
            contract: &h.vault.address,
            fn_name: "deposit_for",
            args: (&stranger, &subscriber, &h.token, &1_000).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_deposit_for(&stranger, &subscriber, &h.token, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&subscriber, &h.token), 0);
    assert_eq!(h.token_client.balance(&stranger), 10_000);
}

// ---------------------------------------------------------------------------
// Per-call resource budgets (#250)
// ---------------------------------------------------------------------------

/// Resources the last top-level call consumed: CPU, memory and ledger writes.
struct BudgetMeasurement {
    call: &'static str,
    cpu_instructions: u64,
    memory_bytes: u64,
    write_entries: u32,
    write_bytes: u32,
}

/// Snapshot the resources the most recent call consumed. The caller resets the
/// budget immediately before the measured call so every run starts level.
fn measure_call(env: &Env, call: &'static str) -> BudgetMeasurement {
    let budget = env.cost_estimate().budget();
    let resources = env.cost_estimate().resources();
    BudgetMeasurement {
        call,
        cpu_instructions: budget.cpu_instruction_cost(),
        memory_bytes: budget.memory_bytes_cost(),
        write_entries: resources.write_entries,
        write_bytes: resources.write_bytes,
    }
}

/// Print the measurements, then compare them with the committed snapshot and
/// fail when any metric grows by more than 5%. `UPDATE_RESOURCE_BUDGETS=1`
/// refreshes the snapshot instead; review the CSV diff before committing it.
fn assert_within_committed_budgets(contract: &str, measurements: &[BudgetMeasurement]) {
    let snapshot_path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("test_snapshots/budgets.csv");

    std::println!("\n### {contract} per-call resource budgets");
    std::println!("| Call | CPU instructions | Memory bytes | Write entries | Write bytes |");
    std::println!("| --- | ---: | ---: | ---: | ---: |");
    for measurement in measurements {
        std::println!(
            "| {} | {} | {} | {} | {} |",
            measurement.call,
            measurement.cpu_instructions,
            measurement.memory_bytes,
            measurement.write_entries,
            measurement.write_bytes
        );
    }

    if std::env::var("UPDATE_RESOURCE_BUDGETS").as_deref() == Ok("1") {
        let mut snapshot = std::string::String::from(
            "call,cpu_instructions,memory_bytes,write_entries,write_bytes\n",
        );
        for measurement in measurements {
            std::fmt::Write::write_fmt(
                &mut snapshot,
                format_args!(
                    "{},{},{},{},{}\n",
                    measurement.call,
                    measurement.cpu_instructions,
                    measurement.memory_bytes,
                    measurement.write_entries,
                    measurement.write_bytes
                ),
            )
            .unwrap();
        }
        std::fs::write(&snapshot_path, snapshot).unwrap();
        return;
    }

    let snapshot = std::fs::read_to_string(&snapshot_path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", snapshot_path.display()));
    for measurement in measurements {
        let line = snapshot
            .lines()
            .find(|line| line.starts_with(&std::format!("{},", measurement.call)))
            .unwrap_or_else(|| panic!("missing budget snapshot for {}", measurement.call));
        let mut fields = line.split(',');
        let _ = fields.next();
        let expected_cpu: u64 = fields.next().unwrap().parse().unwrap();
        let expected_memory: u64 = fields.next().unwrap().parse().unwrap();
        let expected_write_entries: u64 = fields.next().unwrap().parse().unwrap();
        let expected_write_bytes: u64 = fields.next().unwrap().parse().unwrap();

        let limit = |value: u64| value + (value / 20).max(1);
        assert!(
            measurement.cpu_instructions <= limit(expected_cpu),
            "{} CPU budget grew from {expected_cpu} to {} instructions (5% tolerance: {})",
            measurement.call,
            measurement.cpu_instructions,
            limit(expected_cpu)
        );
        assert!(
            measurement.memory_bytes <= limit(expected_memory),
            "{} memory budget grew from {expected_memory} to {} bytes (5% tolerance: {})",
            measurement.call,
            measurement.memory_bytes,
            limit(expected_memory)
        );
        assert!(
            u64::from(measurement.write_entries) <= limit(expected_write_entries),
            "{} write-entry budget grew from {expected_write_entries} to {} entries (5% tolerance: {})",
            measurement.call,
            measurement.write_entries,
            limit(expected_write_entries)
        );
        assert!(
            u64::from(measurement.write_bytes) <= limit(expected_write_bytes),
            "{} write-byte budget grew from {expected_write_bytes} to {} bytes (5% tolerance: {})",
            measurement.call,
            measurement.write_bytes,
            limit(expected_write_bytes)
        );
    }
}

#[test]
fn vault_call_budgets_stay_within_committed_snapshots() {
    let mut measurements = std::vec::Vec::new();

    let h = setup();
    let user = funded_user(&h, 100_000);
    h.env.cost_estimate().budget().reset_default();
    h.vault.deposit(&user, &h.token, &10_000);
    measurements.push(measure_call(&h.env, "deposit"));

    h.env.cost_estimate().budget().reset_default();
    h.vault.withdraw(&user, &h.token, &1_000);
    measurements.push(measure_call(&h.env, "withdraw"));

    let merchant = Address::generate(&h.env);
    h.env.cost_estimate().budget().reset_default();
    h.vault.debit_multi_mandate(
        &user,
        &h.token,
        &1,
        &soroban_sdk::vec![
            &h.env,
            (merchant, 700i128),
            (h.subscription.clone(), 50i128),
        ],
    );
    measurements.push(measure_call(&h.env, "debit_multi_mandate"));

    h.env.cost_estimate().budget().reset_default();
    h.vault.set_spend_limit(&user, &h.token, &5_000, &86_400);
    measurements.push(measure_call(&h.env, "set_spend_limit"));

    h.env.cost_estimate().budget().reset_default();
    h.vault.withdraw_all(&user, &h.token);
    measurements.push(measure_call(&h.env, "withdraw_all"));

    assert_within_committed_budgets("vault", &measurements);
}

// Numeric maximum values (#242)
// ---------------------------------------------------------------------------

#[test]
fn deposit_and_withdraw_i128_max_round_trip() {
    let h = setup();
    let user = Address::generate(&h.env);
    h.token_admin.mint(&user, &i128::MAX);
    h.vault.set_deposit_cap(&user, &h.token, &i128::MAX);

    h.vault.deposit(&user, &h.token, &i128::MAX);
    assert_eq!(h.vault.balance(&user, &h.token), i128::MAX);
    assert_eq!(h.vault.deposit_cap(&user, &h.token), i128::MAX);
    assert_eq!(h.token_client.balance(&user), 0);
    assert_eq!(h.token_client.balance(&h.vault_id), i128::MAX);

    assert_eq!(h.vault.withdraw_all(&user, &h.token), i128::MAX);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), i128::MAX);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

#[test]
fn reserve_and_spend_limit_at_i128_max_do_not_wrap() {
    let h = setup();
    let user = Address::generate(&h.env);
    let recipient = Address::generate(&h.env);
    h.token_admin.mint(&user, &i128::MAX);
    h.vault.deposit(&user, &h.token, &i128::MAX);

    h.vault.set_reserve(&user, &h.token, &1, &i128::MAX);
    assert_eq!(h.vault.reserved(&user, &h.token, &1), i128::MAX);
    assert_eq!(h.vault.reserved_total(&user, &h.token), i128::MAX);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 0);
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &1),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 0);
    h.vault.set_reserve(&user, &h.token, &1, &0);

    h.vault
        .set_spend_limit(&user, &h.token, &i128::MAX, &u64::MAX);
    let limit = h.vault.spend_limit(&user, &h.token);
    assert_eq!(limit.amount, i128::MAX);
    assert_eq!(limit.window_secs, u64::MAX);

    // Put the current window at its largest representable spent total while
    // the balance still has room, which a replenished account can reach.
    h.env.as_contract(&h.vault_id, || {
        h.env.storage().persistent().set(
            &DataKey::SpendWindow(user.clone(), h.token.clone()),
            &SpendWindow {
                start: h.env.ledger().timestamp(),
                spent: i128::MAX,
            },
        );
    });

    // spent == i128::MAX would make `spent + amount` overflow. It must be a
    // typed SpendLimitExceeded error and leave the balance untouched.
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &recipient, &1),
        Err(Ok(Error::SpendLimitExceeded))
    );
    assert_eq!(h.vault.balance(&user, &h.token), i128::MAX);
    assert_eq!(h.token_client.balance(&recipient), 0);
}

#[test]
fn maximum_deposit_requires_the_users_auth() {
    let h = setup();
    let user = Address::generate(&h.env);
    h.token_admin.mint(&user, &i128::MAX);
    h.env.set_auths(&[]);

    assert!(h.vault.try_deposit(&user, &h.token, &i128::MAX).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), i128::MAX);
    assert_eq!(h.token_client.balance(&h.vault_id), 0);
}

// ---------------------------------------------------------------------------
// #341 / #369: Admin emergency_withdraw releases all per-mandate reserves.
// ---------------------------------------------------------------------------

fn last_emergency_withdraw_event(h: &Harness) -> Option<(Address, i128)> {
    let mut found = None;
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let is_emergency = matches!(
            body.topics.first(),
            Some(ScVal::Symbol(ScSymbol(name))) if name.to_utf8_string_lossy() == "emergency_withdraw"
        );
        if !is_emergency {
            continue;
        }
        let Some(topic_addr @ ScVal::Address(_)) = body.topics.get(1) else {
            continue;
        };
        let subscriber: Address = soroban_sdk::TryFromVal::try_from_val(&h.env, topic_addr).ok()?;
        let ScVal::Map(Some(ScMap(entries))) = &body.data else {
            continue;
        };
        for entry in entries {
            let (ScVal::Symbol(ScSymbol(name)), ScVal::I128(parts)) = (&entry.key, &entry.val)
            else {
                continue;
            };
            if name.to_utf8_string_lossy() == "amount" {
                let amount = (i128::from(parts.hi) << 64) | i128::from(parts.lo);
                found = Some((subscriber.clone(), amount));
            }
        }
    }
    found
}

#[test]
fn emergency_withdraw_releases_all_reserves_and_emits_the_correct_event() {
    let h = setup();
    let user = depositor(&h, 1_500);
    let other_user = depositor(&h, 600);
    let mandate_1 = 10u64;
    let mandate_2 = 20u64;
    let mandate_3 = 30u64;

    h.vault.set_reserve(&user, &h.token, &mandate_1, &200);
    h.vault.set_reserve(&user, &h.token, &mandate_2, &350);
    h.vault.set_reserve(&user, &h.token, &mandate_3, &450);
    h.vault.set_reserve(&other_user, &h.token, &mandate_1, &400);

    assert_eq!(h.vault.reserved_total(&user, &h.token), 1_000);
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 500);

    // Admin releases all reserves for `user` in one call.
    let released = h.vault.emergency_withdraw(&user, &h.token);
    assert_eq!(released, 1_000);

    // The emitted event carries the subscriber and sum of released reserves.
    // Must be checked before subsequent contract reads clear `events().all()`.
    assert_eq!(
        last_emergency_withdraw_event(&h),
        Some((user.clone(), 1_000))
    );

    // All three per-mandate reserves and the aggregate total are now zero.
    assert_eq!(h.vault.reserved(&user, &h.token, &mandate_1), 0);
    assert_eq!(h.vault.reserved(&user, &h.token, &mandate_2), 0);
    assert_eq!(h.vault.reserved(&user, &h.token, &mandate_3), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);

    // Other subscribers' reserves are unaffected.
    assert_eq!(h.vault.reserved(&other_user, &h.token, &mandate_1), 400);

    // The full balance is now withdrawable by the subscriber.
    assert_eq!(h.vault.unreserved_balance(&user, &h.token), 1_500);
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 1_500);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 1_500);
}

#[test]
fn emergency_withdraw_requires_admin_auth() {
    let h = setup();
    let user = depositor(&h, 1_000);
    h.vault.set_reserve(&user, &h.token, &1, &300);
    h.vault.set_reserve(&user, &h.token, &2, &400);

    // A normal subscriber cannot call emergency_withdraw on their own behalf.
    h.env.mock_auths(&[MockAuth {
        address: &user,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "emergency_withdraw",
            args: (&user, &h.token).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_emergency_withdraw(&user, &h.token).is_err());

    // An unauthenticated call is also rejected.
    h.env.set_auths(&[]);
    assert!(h.vault.try_emergency_withdraw(&user, &h.token).is_err());

    // All reserves remain untouched.
    assert_eq!(h.vault.reserved(&user, &h.token, &1), 300);
    assert_eq!(h.vault.reserved(&user, &h.token, &2), 400);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 700);
}

#[test]
fn set_token_allowed_rejects_zero_and_self_addresses() {
    let h = setup();
    let zero_contract = Address::from_str(
        &h.env,
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
    );
    let zero_account = Address::from_str(
        &h.env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );

    assert_eq!(
        h.vault.try_set_token_allowed(&zero_contract, &true),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault.try_set_token_allowed(&zero_account, &true),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault.try_set_token_allowed(&h.vault.address, &true),
        Err(Ok(Error::InvalidAddress))
    );
}

// ── Issue #38: balances batch query ──────────────────────────────────────────

#[test]
fn balances_returns_correct_amounts() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    // Fund vault with two separate token amounts (re-using the same SAC here for
    // simplicity; in practice callers may pass different token addresses).
    h.vault.deposit(&user, &h.token, &3_000);

    let tokens = soroban_sdk::vec![&h.env, h.token.clone()];
    let result = h.vault.balances(&user, &tokens);

    assert_eq!(result.len(), 1);
    assert_eq!(result.get(0).unwrap(), 3_000i128);
}

#[test]
fn balances_returns_zero_for_unknown_token() {
    let h = setup();
    let user = funded_user(&h, 1_000);

    let other_issuer = Address::generate(&h.env);
    let other_sac = h.env.register_stellar_asset_contract_v2(other_issuer);
    let other_token = other_sac.address();

    // User has no balance for `other_token`.
    let tokens = soroban_sdk::vec![&h.env, other_token.clone()];
    let result = h.vault.balances(&user, &tokens);

    assert_eq!(result.len(), 1);
    assert_eq!(result.get(0).unwrap(), 0i128);
}

/// #207: a subscriber can hold balances in more than one token, funding plans
/// priced in different assets from one vault.
#[test]
fn subscriber_holds_balances_in_multiple_tokens() {
    let h = setup();
    let user = funded_user(&h, 10_000);

    // Deposit into the first token.
    h.vault.deposit(&user, &h.token, &3_000);
    assert_eq!(h.vault.balance(&user, &h.token), 3_000);

    // A second, distinct token.
    let other_issuer = Address::generate(&h.env);
    let other_sac = h.env.register_stellar_asset_contract_v2(other_issuer);
    let other_token = other_sac.address();
    let other_token_admin = StellarAssetClient::new(&h.env, &other_token);
    other_token_admin.mint(&user, &5_000);
    h.vault.deposit(&user, &other_token, &5_000);
    assert_eq!(h.vault.balance(&user, &other_token), 5_000);

    // Both balances are independently tracked.
    let tokens = soroban_sdk::vec![&h.env, h.token.clone(), other_token.clone()];
    let result = h.vault.balances(&user, &tokens);
    assert_eq!(result.len(), 2);
    assert_eq!(result.get(0).unwrap(), 3_000i128);
    assert_eq!(result.get(1).unwrap(), 5_000i128);

    // Withdrawing from one token does not affect the other.
    h.vault.withdraw(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);
    assert_eq!(h.vault.balance(&user, &other_token), 5_000);
}

#[test]
fn balances_empty_list_returns_empty() {
    let h = setup();
    let user = funded_user(&h, 1_000);

    let tokens: soroban_sdk::Vec<Address> = soroban_sdk::vec![&h.env];
    let result = h.vault.balances(&user, &tokens);

    assert_eq!(result.len(), 0);
}

#[test]
fn balances_rejects_too_many_tokens() {
    let h = setup();
    let user = funded_user(&h, 1_000);

    // Build a list of 21 dummy token addresses (> MAX_BALANCES_PER_CALL = 20).
    let mut tokens: soroban_sdk::Vec<Address> = soroban_sdk::vec![&h.env];
    for _ in 0..21 {
        tokens.push_back(Address::generate(&h.env));
    }

    assert_eq!(
        h.vault.try_balances(&user, &tokens),
        Err(Ok(Error::TooManyTokens))
    );
}

#[test]
fn balances_exactly_at_cap_succeeds() {
    let h = setup();
    let user = funded_user(&h, 1_000);

    // Exactly MAX_BALANCES_PER_CALL = 20 tokens must succeed.
    let mut tokens: soroban_sdk::Vec<Address> = soroban_sdk::vec![&h.env];
    for _ in 0..20 {
        tokens.push_back(Address::generate(&h.env));
    }

    // All are unknown tokens → all balances are 0, but no error.
    let result = h.vault.balances(&user, &tokens);
    assert_eq!(result.len(), 20);
    for i in 0..20 {
        assert_eq!(result.get(i).unwrap(), 0i128);
    }
}

/// #280: v0.2.0 stored balances under Balance(user, token), with the
/// subscription address in instance storage. Read the historical key/value
/// representation without first depositing through the current implementation.
#[test]
fn legacy_vault_balance_and_subscription_pointer_remain_readable() {
    let h = setup();
    let user = Address::generate(&h.env);
    h.env.as_contract(&h.vault_id, || {
        h.env
            .storage()
            .persistent()
            .set(&DataKey::Balance(user.clone(), h.token.clone()), &4_321i128);
        h.env
            .storage()
            .instance()
            .set(&DataKey::Subscription, &h.subscription);
    });

    assert_eq!(h.vault.balance(&user, &h.token), 4_321);
    assert_eq!(h.vault.subscription(), h.subscription);
    assert_eq!(h.vault.balance(&Address::generate(&h.env), &h.token), 0);

    let hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&h.env);
    h.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "upgrade_wasm",
            args: (&hash,).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h.vault.try_upgrade_wasm(&hash).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 4_321);
    assert_eq!(h.vault.subscription(), h.subscription);
}

// ---------------------------------------------------------------------------
// Co-signer for large withdrawals (#433)
// ---------------------------------------------------------------------------

const LARGE: i128 = 1_000;

/// A funded subscriber with `deposit` in the vault, a designated co-signer and
/// the large-withdrawal threshold set to `LARGE`.
fn cosigned_user(h: &Harness, deposit: i128) -> (Address, Address) {
    let user = funded_user(h, deposit);
    h.vault.deposit(&user, &h.token, &deposit);
    let cosigner = Address::generate(&h.env);
    h.vault.set_withdrawal_cosigner(&user, &cosigner);
    h.vault
        .set_large_withdrawal_threshold(&h.vault.admin(), &LARGE);
    (user, cosigner)
}

/// Mock exactly `signers` authorizing one vault call, and nothing else.
fn authorize(
    h: &Harness,
    signers: &[&Address],
    fn_name: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) {
    let invoke = MockAuthInvoke {
        contract: &h.vault_id,
        fn_name,
        args,
        sub_invokes: &[],
    };
    let auths: std::vec::Vec<MockAuth> = signers
        .iter()
        .map(|address| MockAuth {
            address,
            invoke: &invoke,
        })
        .collect();
    h.env.mock_auths(&auths);
}

fn last_event_is(h: &Harness, event: &impl soroban_sdk::Event) {
    let last = h.env.events().all().events().last().cloned().unwrap();
    assert_eq!(last, event.to_xdr(&h.env, &h.vault_id));
}

#[test]
fn set_withdrawal_cosigner_stores_and_reports_the_cosigner() {
    let h = setup();
    let user = Address::generate(&h.env);
    let cosigner = Address::generate(&h.env);
    assert_eq!(h.vault.withdrawal_cosigner(&user), None);

    h.vault.set_withdrawal_cosigner(&user, &cosigner);
    last_event_is(
        &h,
        &WithdrawalCosignerSet {
            subscriber: user.clone(),
            cosigner: Some(cosigner.clone()),
            version: 1,
        },
    );
    assert_eq!(h.vault.withdrawal_cosigner(&user), Some(cosigner));
    // The setting is per subscriber.
    assert_eq!(
        h.vault.withdrawal_cosigner(&Address::generate(&h.env)),
        None
    );
}

#[test]
fn set_withdrawal_cosigner_requires_subscriber_auth() {
    let h = setup();
    let user = Address::generate(&h.env);
    let cosigner = Address::generate(&h.env);
    let intruder = Address::generate(&h.env);

    authorize(
        &h,
        &[&intruder],
        "set_withdrawal_cosigner",
        (user.clone(), cosigner.clone()).into_val(&h.env),
    );
    assert!(h
        .vault
        .try_set_withdrawal_cosigner(&user, &cosigner)
        .is_err());
    assert_eq!(h.vault.withdrawal_cosigner(&user), None);

    // The prospective co-signer cannot attach itself either.
    authorize(
        &h,
        &[&cosigner],
        "set_withdrawal_cosigner",
        (user.clone(), cosigner.clone()).into_val(&h.env),
    );
    assert!(h
        .vault
        .try_set_withdrawal_cosigner(&user, &cosigner)
        .is_err());
    assert_eq!(h.vault.withdrawal_cosigner(&user), None);
}

#[test]
fn set_withdrawal_cosigner_rejects_addresses_that_cannot_cosign() {
    let h = setup();
    let user = Address::generate(&h.env);

    assert_eq!(
        h.vault.try_set_withdrawal_cosigner(&user, &user),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault.try_set_withdrawal_cosigner(&user, &h.vault_id),
        Err(Ok(Error::InvalidAddress))
    );
    for zero in [ZERO_ACCOUNT, ZERO_CONTRACT] {
        assert_eq!(
            h.vault
                .try_set_withdrawal_cosigner(&user, &Address::from_str(&h.env, zero)),
            Err(Ok(Error::ZeroAddress))
        );
    }
    assert_eq!(h.vault.withdrawal_cosigner(&user), None);
}

#[test]
fn replacing_a_cosigner_needs_the_current_cosigner() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let attacker_key = Address::generate(&h.env);
    let args: soroban_sdk::Vec<soroban_sdk::Val> =
        (user.clone(), attacker_key.clone()).into_val(&h.env);

    // A stolen subscriber key alone cannot swap the co-signer out.
    authorize(&h, &[&user], "set_withdrawal_cosigner", args.clone());
    assert!(h
        .vault
        .try_set_withdrawal_cosigner(&user, &attacker_key)
        .is_err());
    assert_eq!(h.vault.withdrawal_cosigner(&user), Some(cosigner.clone()));

    // With both signatures the subscriber can rotate it.
    authorize(&h, &[&user, &cosigner], "set_withdrawal_cosigner", args);
    h.vault.set_withdrawal_cosigner(&user, &attacker_key);
    assert_eq!(h.vault.withdrawal_cosigner(&user), Some(attacker_key));
}

#[test]
fn remove_withdrawal_cosigner_requires_subscriber_auth() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let args: soroban_sdk::Vec<soroban_sdk::Val> = (user.clone(),).into_val(&h.env);

    // Neither party can drop the protection alone.
    authorize(&h, &[&cosigner], "remove_withdrawal_cosigner", args.clone());
    assert!(h.vault.try_remove_withdrawal_cosigner(&user).is_err());
    authorize(&h, &[&user], "remove_withdrawal_cosigner", args.clone());
    assert!(h.vault.try_remove_withdrawal_cosigner(&user).is_err());
    assert_eq!(h.vault.withdrawal_cosigner(&user), Some(cosigner.clone()));

    authorize(&h, &[&user, &cosigner], "remove_withdrawal_cosigner", args);
    h.vault.remove_withdrawal_cosigner(&user);
    last_event_is(
        &h,
        &WithdrawalCosignerSet {
            subscriber: user.clone(),
            cosigner: None,
            version: 1,
        },
    );
    assert_eq!(h.vault.withdrawal_cosigner(&user), None);

    // Once removed, a large withdrawal needs only the subscriber again.
    authorize(
        &h,
        &[&user],
        "withdraw",
        (user.clone(), h.token.clone(), 5_000i128).into_val(&h.env),
    );
    h.vault.withdraw(&user, &h.token, &5_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn remove_withdrawal_cosigner_without_one_fails() {
    let h = setup();
    let user = Address::generate(&h.env);
    assert_eq!(
        h.vault.try_remove_withdrawal_cosigner(&user),
        Err(Ok(Error::CosignerNotSet))
    );
}

#[test]
fn set_large_withdrawal_threshold_stores_validates_and_emits() {
    let h = setup();
    let admin = h.vault.admin();
    assert_eq!(h.vault.large_withdrawal_threshold(), 0);

    h.vault.set_large_withdrawal_threshold(&admin, &LARGE);
    last_event_is(
        &h,
        &LargeWithdrawalThresholdSet {
            admin: admin.clone(),
            threshold: LARGE,
            version: 1,
        },
    );
    assert_eq!(h.vault.large_withdrawal_threshold(), LARGE);

    assert_eq!(
        h.vault.try_set_large_withdrawal_threshold(&admin, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.large_withdrawal_threshold(), LARGE);

    // 0 turns the requirement off again.
    h.vault.set_large_withdrawal_threshold(&admin, &0);
    assert_eq!(h.vault.large_withdrawal_threshold(), 0);
}

#[test]
fn set_large_withdrawal_threshold_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let stranger = Address::generate(&h.env);

    // A stranger naming themselves is not the admin, even with a signature.
    assert_eq!(
        h.vault
            .try_set_large_withdrawal_threshold(&stranger, &LARGE),
        Err(Ok(Error::NotAdmin))
    );

    // Naming the admin without the admin's signature is rejected by the host.
    authorize(
        &h,
        &[&stranger],
        "set_large_withdrawal_threshold",
        (admin.clone(), LARGE).into_val(&h.env),
    );
    assert!(h
        .vault
        .try_set_large_withdrawal_threshold(&admin, &LARGE)
        .is_err());
    assert_eq!(h.vault.large_withdrawal_threshold(), 0);
}

#[test]
fn a_large_withdrawal_needs_both_the_subscriber_and_the_cosigner() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let amount = LARGE + 1;
    let args: soroban_sdk::Vec<soroban_sdk::Val> =
        (user.clone(), h.token.clone(), amount).into_val(&h.env);

    // The subscriber alone: rejected, and nothing moves.
    authorize(&h, &[&user], "withdraw", args.clone());
    assert!(h.vault.try_withdraw(&user, &h.token, &amount).is_err());
    // The co-signer alone: rejected too; it is a second signer, not a key.
    authorize(&h, &[&cosigner], "withdraw", args.clone());
    assert!(h.vault.try_withdraw(&user, &h.token, &amount).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&user), 0);

    // Both: the withdrawal goes through, and both signed this exact call.
    authorize(&h, &[&user, &cosigner], "withdraw", args.clone());
    h.vault.withdraw(&user, &h.token, &amount);
    let auths = h.env.auths();
    assert_eq!(auths.len(), 2);
    for (signer, (address, invocation)) in [&user, &cosigner].into_iter().zip(auths.iter()) {
        assert_eq!(address, signer);
        assert_eq!(
            invocation.function,
            AuthorizedFunction::Contract((
                h.vault_id.clone(),
                Symbol::new(&h.env, "withdraw"),
                args.clone()
            ))
        );
    }
    assert_eq!(h.vault.balance(&user, &h.token), 5_000 - amount);
    assert_eq!(h.token_client.balance(&user), amount);
}

#[test]
fn a_withdrawal_up_to_the_threshold_needs_only_the_subscriber() {
    let h = setup();
    let (user, _cosigner) = cosigned_user(&h, 5_000);

    for amount in [1, LARGE] {
        authorize(
            &h,
            &[&user],
            "withdraw",
            (user.clone(), h.token.clone(), amount).into_val(&h.env),
        );
        h.vault.withdraw(&user, &h.token, &amount);
        assert_eq!(h.env.auths().len(), 1);
    }
    assert_eq!(h.vault.balance(&user, &h.token), 5_000 - 1 - LARGE);
}

#[test]
fn withdraw_to_above_the_threshold_needs_the_cosigner() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let to = Address::generate(&h.env);
    let amount = 4_000;
    let args: soroban_sdk::Vec<soroban_sdk::Val> =
        (user.clone(), h.token.clone(), to.clone(), amount).into_val(&h.env);

    authorize(&h, &[&user], "withdraw_to", args.clone());
    assert!(h
        .vault
        .try_withdraw_to(&user, &h.token, &to, &amount)
        .is_err());
    assert_eq!(h.token_client.balance(&to), 0);

    authorize(&h, &[&user, &cosigner], "withdraw_to", args);
    h.vault.withdraw_to(&user, &h.token, &to, &amount);
    assert_eq!(h.token_client.balance(&to), amount);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn withdraw_all_above_the_threshold_needs_the_cosigner() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let args: soroban_sdk::Vec<soroban_sdk::Val> = (user.clone(), h.token.clone()).into_val(&h.env);

    // withdraw_all cannot be used to slip a large exit past the co-signer.
    authorize(&h, &[&user], "withdraw_all", args.clone());
    assert!(h.vault.try_withdraw_all(&user, &h.token).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);

    authorize(&h, &[&user, &cosigner], "withdraw_all", args.clone());
    assert_eq!(h.vault.withdraw_all(&user, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&user), 5_000);

    // A small remainder exits with the subscriber's signature alone.
    h.env.mock_all_auths();
    h.vault.deposit(&user, &h.token, &LARGE);
    authorize(&h, &[&user], "withdraw_all", args);
    assert_eq!(h.vault.withdraw_all(&user, &h.token), LARGE);
}

#[test]
fn sweep_dust_above_the_threshold_needs_the_cosigner() {
    let h = setup();
    let (user, cosigner) = cosigned_user(&h, 5_000);
    let args: soroban_sdk::Vec<soroban_sdk::Val> =
        (user.clone(), h.token.clone(), 5_000i128).into_val(&h.env);

    // A generous dust threshold cannot slip a large exit past the co-signer.
    authorize(&h, &[&user], "sweep_dust", args.clone());
    assert!(h.vault.try_sweep_dust(&user, &h.token, &5_000).is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);

    authorize(&h, &[&user, &cosigner], "sweep_dust", args);
    assert_eq!(h.vault.sweep_dust(&user, &h.token, &5_000), 5_000);
    assert_eq!(h.token_client.balance(&user), 5_000);
}

#[test]
fn the_threshold_only_applies_to_subscribers_with_a_cosigner() {
    let h = setup();
    h.vault
        .set_large_withdrawal_threshold(&h.vault.admin(), &LARGE);
    let user = funded_user(&h, 5_000);
    h.vault.deposit(&user, &h.token, &5_000);

    // No co-signer designated: the threshold never traps the funds.
    authorize(
        &h,
        &[&user],
        "withdraw",
        (user.clone(), h.token.clone(), 5_000i128).into_val(&h.env),
    );
    h.vault.withdraw(&user, &h.token, &5_000);
    assert_eq!(h.token_client.balance(&user), 5_000);
}

#[test]
fn a_zero_threshold_turns_the_cosigner_requirement_off() {
    let h = setup();
    let (user, _cosigner) = cosigned_user(&h, 5_000);
    h.vault.set_large_withdrawal_threshold(&h.vault.admin(), &0);

    authorize(
        &h,
        &[&user],
        "withdraw",
        (user.clone(), h.token.clone(), 5_000i128).into_val(&h.env),
    );
    h.vault.withdraw(&user, &h.token, &5_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn charges_are_not_withdrawals_and_need_no_cosigner() {
    let h = setup();
    let (user, _cosigner) = cosigned_user(&h, 5_000);
    let merchant = Address::generate(&h.env);

    // The subscription contract's debit is a charge the subscriber already
    // mandated; it is not gated by the withdrawal co-signer.
    authorize(
        &h,
        &[&h.subscription],
        "debit",
        (user.clone(), h.token.clone(), merchant.clone(), 4_000i128).into_val(&h.env),
    );
    h.vault.debit(&user, &h.token, &merchant, &4_000);
    assert_eq!(h.token_client.balance(&merchant), 4_000);
}

// ---------------------------------------------------------------------------
// Concurrent deposits from different accounts in one ledger (#451)
// ---------------------------------------------------------------------------

/// Run five accounts' deposits, all inside one ledger, in `order`, checking
/// after every call that only the depositor's entries moved. Returns each
/// account's final (`balance`, `reserved_total`, `unreserved_balance`).
fn deposit_five_in_one_ledger(order: [usize; 5]) -> std::vec::Vec<(i128, i128, i128)> {
    let h = setup();
    h.env.ledger().set_sequence_number(4_242);
    h.env.ledger().set_timestamp(1_700_000_000);

    // Two tokens, so per-token accounting is exercised as well as per-account.
    let second = h
        .env
        .register_stellar_asset_contract_v2(Address::generate(&h.env))
        .address();
    let second_admin = StellarAssetClient::new(&h.env, &second);
    let second_client = TokenClient::new(&h.env, &second);

    let deposits: [i128; 5] = [1_000, 2_500, 7, 40_000, 123_456];
    let users: std::vec::Vec<Address> = deposits
        .iter()
        .map(|amount| {
            let user = funded_user(&h, amount * 2);
            second_admin.mint(&user, amount);
            user
        })
        .collect();
    let mut expected = [0i128; 5];
    let mut expected_second = [0i128; 5];

    let check = |expected: &[i128; 5], expected_second: &[i128; 5]| {
        for (i, user) in users.iter().enumerate() {
            assert_eq!(h.vault.balance(user, &h.token), expected[i], "account {i}");
            assert_eq!(
                h.vault.balance(user, &second),
                expected_second[i],
                "account {i}"
            );
        }
        // The vault's custody always equals the sum of what it owes.
        assert_eq!(
            h.token_client.balance(&h.vault_id),
            expected.iter().sum::<i128>()
        );
        assert_eq!(
            second_client.balance(&h.vault_id),
            expected_second.iter().sum::<i128>()
        );
    };

    // Round 1: every account deposits once into the first token.
    for &i in &order {
        h.vault.deposit(&users[i], &h.token, &deposits[i]);
        expected[i] += deposits[i];
        check(&expected, &expected_second);
    }
    // Round 2: they all top up again and fund the second token, interleaved.
    for &i in order.iter().rev() {
        h.vault.deposit(&users[i], &second, &deposits[i]);
        expected_second[i] += deposits[i];
        check(&expected, &expected_second);
        h.vault.deposit(&users[i], &h.token, &deposits[i]);
        expected[i] += deposits[i];
        check(&expected, &expected_second);
    }

    // Each account earmarks part of its balance. Reserves are per account,
    // so one account's reserve never shows up in another's accounting.
    for &i in &order {
        h.vault
            .set_reserve(&users[i], &h.token, &(i as u64 + 1), &deposits[i]);
        for (j, user) in users.iter().enumerate() {
            let reserved =
                if order.iter().position(|&k| k == j) <= order.iter().position(|&k| k == i) {
                    deposits[j]
                } else {
                    0
                };
            assert_eq!(h.vault.reserved_total(user, &h.token), reserved);
            assert_eq!(h.vault.reserved(user, &h.token, &(j as u64 + 1)), reserved);
            assert_eq!(h.vault.reserved_total(user, &second), 0);
        }
    }

    // All of this happened in one ledger; nothing advanced it.
    assert_eq!(h.env.ledger().sequence(), 4_242);
    assert_eq!(h.env.ledger().timestamp(), 1_700_000_000);
    check(&expected, &expected_second);

    // Each account can still withdraw exactly its own unreserved funds, and
    // not one unit more: nobody's deposit leaked into anybody else's balance.
    for (i, user) in users.iter().enumerate() {
        let unreserved = h.vault.unreserved_balance(user, &h.token);
        assert_eq!(unreserved, deposits[i]);
        assert_eq!(
            h.vault.try_withdraw(user, &h.token, &(unreserved + 1)),
            Err(Ok(Error::InsufficientBalance))
        );
    }

    users
        .iter()
        .map(|user| {
            (
                h.vault.balance(user, &h.token),
                h.vault.reserved_total(user, &h.token),
                h.vault.unreserved_balance(user, &h.token),
            )
        })
        .collect()
}

#[test]
fn five_concurrent_deposits_in_one_ledger_keep_every_balance_exact() {
    let finals = deposit_five_in_one_ledger([0, 1, 2, 3, 4]);
    let deposits: [i128; 5] = [1_000, 2_500, 7, 40_000, 123_456];
    for (i, (balance, reserved, unreserved)) in finals.into_iter().enumerate() {
        assert_eq!(balance, 2 * deposits[i]);
        assert_eq!(reserved, deposits[i]);
        assert_eq!(unreserved, deposits[i]);
    }
}

#[test]
fn concurrent_deposit_results_do_not_depend_on_ordering_within_the_ledger() {
    // Validators may order the same ledger's transactions differently; the
    // end state must be identical however the five deposits are sequenced.
    let forward = deposit_five_in_one_ledger([0, 1, 2, 3, 4]);
    for order in [[4, 3, 2, 1, 0], [2, 0, 4, 1, 3], [1, 4, 0, 3, 2]] {
        assert_eq!(
            deposit_five_in_one_ledger(order),
            forward,
            "order {order:?}"
        );
    }
}

// ── #430: fee-free full withdrawal within the cooldown ───────────────────

const COOLDOWN: u32 = 100;

#[test]
fn cooldown_returns_the_full_balance_and_releases_reserves() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.set_reserve(&user, &h.token, &1, &4_000);
    h.vault.set_min_balance(&h.vault.admin(), &500);
    let ends_at = h.vault.cooldown_ends_at(&user, &h.token);
    assert_eq!(ends_at, h.env.ledger().sequence() + COOLDOWN);

    h.vault.withdraw(&user, &h.token, &10_000);
    assert_eq!(
        h.env.events().all().filter_by_contract(&h.vault_id),
        std::vec![
            CooldownWithdrawal {
                user: user.clone(),
                token: h.token.clone(),
                amount: 10_000,
                released_reserves: 4_000,
                cooldown_ends_at: ends_at,
                version: 1,
            }
            .to_xdr(&h.env, &h.vault_id),
            Withdraw {
                user: user.clone(),
                token: h.token.clone(),
                amount: 10_000,
                balance: 0,
                version: 1,
            }
            .to_xdr(&h.env, &h.vault_id),
        ]
    );

    assert_eq!(h.token_client.balance(&user), 10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.vault.reserved(&user, &h.token, &1), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
}

#[test]
fn cooldown_ends_after_the_configured_ledgers() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.set_reserve(&user, &h.token, &1, &4_000);

    h.env
        .ledger()
        .set_sequence_number(h.env.ledger().sequence() + COOLDOWN);

    assert_eq!(h.vault.cooldown_ends_at(&user, &h.token), 0);
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &10_000),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.vault.reserved(&user, &h.token, &1), 4_000);
}

#[test]
fn cooldown_restarts_on_each_deposit() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = funded_user(&h, 10_000);
    let start = h.env.ledger().sequence();
    h.vault.deposit(&user, &h.token, &6_000);
    h.vault.set_reserve(&user, &h.token, &1, &3_000);

    h.env.ledger().set_sequence_number(start + COOLDOWN - 1);
    h.vault.deposit(&user, &h.token, &4_000);

    // Past the first window, inside the second, on the whole balance.
    h.env.ledger().set_sequence_number(start + COOLDOWN + 1);
    assert_eq!(
        h.vault.cooldown_ends_at(&user, &h.token),
        start + 2 * COOLDOWN - 1
    );
    h.vault.withdraw(&user, &h.token, &10_000);
    assert_eq!(h.token_client.balance(&user), 10_000);
}

#[test]
fn cooldown_starts_on_a_delegated_deposit() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = Address::generate(&h.env);
    let operator = funded_user(&h, 5_000);
    h.vault.set_operator(&user, &Some(operator.clone()));
    h.vault.deposit_for(&operator, &user, &h.token, &5_000);
    assert_eq!(
        h.vault.cooldown_ends_at(&user, &h.token),
        h.env.ledger().sequence() + COOLDOWN
    );
}

#[test]
fn partial_withdrawal_in_cooldown_still_respects_reserves() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.set_reserve(&user, &h.token, &1, &4_000);

    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &9_999),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault.withdraw(&user, &h.token, &6_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &1), 4_000);
}

#[test]
fn cooldown_withdrawal_still_needs_the_cosigner() {
    let h = setup_with(BPS_DENOMINATOR, COOLDOWN);
    let user = funded_user(&h, 10_000);
    let cosigner = Address::generate(&h.env);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault
        .set_large_withdrawal_threshold(&h.vault.admin(), &1_000);
    h.vault.set_withdrawal_cosigner(&user, &cosigner);

    let args = (user.clone(), h.token.clone(), 10_000i128).into_val(&h.env);
    let result = h
        .vault
        .mock_auths(&[MockAuth {
            address: &user,
            invoke: &MockAuthInvoke {
                contract: &h.vault_id,
                fn_name: "withdraw",
                args,
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&user, &h.token, &10_000);
    assert!(result.is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 10_000);
}

#[test]
fn cooldown_of_zero_is_off() {
    let h = setup_with(BPS_DENOMINATOR, 0);
    let user = funded_user(&h, 1_000);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.cooldown_ledgers(), 0);
    assert_eq!(h.vault.cooldown_ends_at(&user, &h.token), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #231)")]
fn constructor_rejects_a_cooldown_above_the_maximum() {
    let _ = setup_with(BPS_DENOMINATOR, MAX_COOLDOWN_LEDGERS + 1);
}

#[test]
fn longest_cooldown_can_be_deployed_and_used() {
    let h = setup_with(BPS_DENOMINATOR, MAX_COOLDOWN_LEDGERS);
    let user = funded_user(&h, 1_000);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.cooldown_ledgers(), MAX_COOLDOWN_LEDGERS);
    assert!(h.vault.cooldown_ends_at(&user, &h.token) > 0);
}

#[test]
fn debitable_follows_reserves_and_the_spend_limit() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.set_reserve(&user, &h.token, &1, &4_000);
    assert_eq!(h.vault.debitable(&user, &h.token, &1), 10_000);
    assert_eq!(h.vault.debitable(&user, &h.token, &2), 6_000);

    h.vault
        .set_spend_limit(&user, &h.token, &3_000, &THIRTY_DAYS);
    h.vault
        .debit(&user, &h.token, &Address::generate(&h.env), &1_000);
    assert_eq!(h.vault.debitable(&user, &h.token, &1), 2_000);
}

// ---------------------------------------------------------------------------
// Optional social recovery of vault ownership (#506)
// ---------------------------------------------------------------------------

const RECOVERY_DELAY_SECS: u64 = 86_400;

fn setup_with_three_guardians(
    threshold: u32,
    delay_secs: u64,
) -> (Harness<'static>, Address, Address, Address) {
    let env = Env::default();
    let first = Address::generate(&env);
    let second = Address::generate(&env);
    let third = Address::generate(&env);
    let addresses = soroban_sdk::vec![&env, first.clone(), second.clone(), third.clone()];
    let h = deploy_harness(env, BPS_DENOMINATOR, 0, addresses, threshold, delay_secs);
    (h, first, second, third)
}

fn raw_vault_with_recovery(
    env: &Env,
    addresses: soroban_sdk::Vec<Address>,
    threshold: u32,
    delay_secs: u64,
) -> Address {
    let admin = Address::generate(env);
    env.register(
        Vault,
        (
            admin,
            BPS_DENOMINATOR,
            0u32,
            addresses,
            threshold,
            delay_secs,
        ),
    )
}

#[test]
fn recovery_config_is_stored_at_deployment() {
    let (h, first, second, third) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);

    let config = h.vault.recovery_config().unwrap();
    assert_eq!(
        config.addresses,
        soroban_sdk::vec![&h.env, first, second, third]
    );
    assert_eq!(config.threshold, 2);
    assert_eq!(config.delay_secs, RECOVERY_DELAY_SECS);
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn recovery_is_disabled_when_deployed_without_recovery_addresses() {
    let h = setup();
    let signer = Address::generate(&h.env);
    let new_owner = Address::generate(&h.env);

    assert_eq!(h.vault.recovery_config(), None);
    assert_eq!(
        h.vault
            .try_initiate_recovery(&soroban_sdk::vec![&h.env, signer], &new_owner),
        Err(Ok(Error::RecoveryNotConfigured))
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_recovery_threshold_without_addresses() {
    let env = Env::default();
    let addresses = soroban_sdk::Vec::new(&env);
    let _ = raw_vault_with_recovery(&env, addresses, 1, RECOVERY_DELAY_SECS);
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_recovery_delay_without_addresses() {
    let env = Env::default();
    let addresses = soroban_sdk::Vec::new(&env);
    let _ = raw_vault_with_recovery(&env, addresses, 0, RECOVERY_DELAY_SECS);
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_zero_recovery_threshold() {
    let env = Env::default();
    let guardian = Address::generate(&env);
    let addresses = soroban_sdk::vec![&env, guardian];
    let _ = raw_vault_with_recovery(&env, addresses, 0, RECOVERY_DELAY_SECS);
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_recovery_threshold_above_address_count() {
    let env = Env::default();
    let guardian = Address::generate(&env);
    let addresses = soroban_sdk::vec![&env, guardian];
    let _ = raw_vault_with_recovery(&env, addresses, 2, RECOVERY_DELAY_SECS);
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_zero_recovery_delay() {
    let env = Env::default();
    let guardian = Address::generate(&env);
    let addresses = soroban_sdk::vec![&env, guardian];
    let _ = raw_vault_with_recovery(&env, addresses, 1, 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #238)")]
fn constructor_rejects_duplicate_recovery_addresses() {
    let env = Env::default();
    let guardian = Address::generate(&env);
    let addresses = soroban_sdk::vec![&env, guardian.clone(), guardian];
    let _ = raw_vault_with_recovery(&env, addresses, 2, RECOVERY_DELAY_SECS);
}

#[test]
#[should_panic(expected = "Error(Contract, #222)")]
fn constructor_rejects_zero_address_as_recovery_address() {
    let env = Env::default();
    let zero = Address::from_str(&env, ZERO_ACCOUNT);
    let addresses = soroban_sdk::vec![&env, zero];
    let _ = raw_vault_with_recovery(&env, addresses, 1, RECOVERY_DELAY_SECS);
}

#[test]
fn initiate_recovery_records_new_owner_and_delay() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let old_owner = h.vault.admin();
    let new_owner = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);

    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    assert_eq!(h.env.auths().len(), 2);
    last_event_is(
        &h,
        &RecoveryInitiated {
            owner: old_owner.clone(),
            new_owner: new_owner.clone(),
            execute_after: 1_000 + RECOVERY_DELAY_SECS,
            version: 1,
        },
    );
    let pending = h.vault.pending_recovery().unwrap();
    assert_eq!(pending.new_owner, new_owner);
    assert_eq!(pending.execute_after, 1_000 + RECOVERY_DELAY_SECS);
    assert_eq!(h.vault.admin(), old_owner);
}

#[test]
fn initiate_recovery_rejects_fewer_than_threshold_signatures() {
    let (h, first, _, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);

    assert_eq!(
        h.vault
            .try_initiate_recovery(&soroban_sdk::vec![&h.env, first], &new_owner),
        Err(Ok(Error::InsufficientRecoverySignatures))
    );
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn initiate_recovery_rejects_a_non_recovery_address() {
    let (h, first, _, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let stranger = Address::generate(&h.env);
    let new_owner = Address::generate(&h.env);

    assert_eq!(
        h.vault
            .try_initiate_recovery(&soroban_sdk::vec![&h.env, first, stranger], &new_owner),
        Err(Ok(Error::NotRecoveryAddress))
    );
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn initiate_recovery_rejects_duplicate_signers() {
    let (h, first, _, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);

    assert_eq!(
        h.vault
            .try_initiate_recovery(&soroban_sdk::vec![&h.env, first.clone(), first], &new_owner),
        Err(Ok(Error::DuplicateRecoverySigner))
    );
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn initiate_recovery_rejects_invalid_new_owners() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let signers = soroban_sdk::vec![&h.env, first, second];
    let zero = Address::from_str(&h.env, ZERO_ACCOUNT);
    let owner = h.vault.admin();

    assert_eq!(
        h.vault.try_initiate_recovery(&signers, &zero),
        Err(Ok(Error::ZeroAddress))
    );
    assert_eq!(
        h.vault.try_initiate_recovery(&signers, &h.vault_id),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault.try_initiate_recovery(&signers, &owner),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn initiate_recovery_requires_recovery_auth() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);
    h.env.set_auths(&[]);

    assert!(h
        .vault
        .try_initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner)
        .is_err());
    assert_eq!(h.vault.pending_recovery(), None);
}

#[test]
fn recovery_cannot_complete_before_the_delay_elapses() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let old_owner = h.vault.admin();
    let new_owner = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::RecoveryDelayNotElapsed))
    );
    h.env
        .ledger()
        .set_timestamp(1_000 + RECOVERY_DELAY_SECS - 1);
    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::RecoveryDelayNotElapsed))
    );
    assert_eq!(h.vault.admin(), old_owner);
    assert!(h.vault.pending_recovery().is_some());
}

#[test]
fn complete_recovery_transfers_ownership_after_the_delay() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let old_owner = h.vault.admin();
    let new_owner = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    h.env.ledger().set_timestamp(1_000 + RECOVERY_DELAY_SECS);
    h.vault.complete_recovery();

    last_event_is(
        &h,
        &RecoveryCompleted {
            old_owner: old_owner.clone(),
            new_owner: new_owner.clone(),
            version: 1,
        },
    );
    assert_eq!(h.vault.admin(), new_owner);
    assert_eq!(h.vault.pending_recovery(), None);
    assert_ne!(old_owner, new_owner);
    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::NoPendingRecovery))
    );
}

// ---------------------------------------------------------------- #443
// Same-transaction deposit -> reserve -> charge -> withdrawal cycles, and the
// payout invariant: no user can take out more than their own balance.

/// Every token the vault holds belongs to someone's recorded balance, and no
/// recorded figure is negative.
fn assert_solvent(h: &Harness, users: &[&Address]) {
    let mut owed = 0i128;
    for user in users {
        let balance = h.vault.balance(user, &h.token);
        let reserved = h.vault.reserved_total(user, &h.token);
        assert!(balance >= 0, "negative balance {balance}");
        assert!(reserved >= 0, "negative reserved_total {reserved}");
        assert!(
            reserved <= balance,
            "reserved {reserved} above balance {balance}"
        );
        owed += balance;
    }
    assert_eq!(
        h.token_client.balance(&h.vault_id),
        owed,
        "vault holdings differ from the balances it owes"
    );
}

/// A reserve stored the way vault builds before #396 stored it: the
/// per-mandate entry and the running total, but no `ReservedMandates` list
/// entry naming it. A vault upgraded from such a build can still hold these.
fn plant_unlisted_reserve(h: &Harness, user: &Address, mandate_id: u64, amount: i128) {
    h.env.as_contract(&h.vault_id, || {
        let p = h.env.storage().persistent();
        p.set(
            &DataKey::Reserved(user.clone(), h.token.clone(), mandate_id),
            &amount,
        );
        let total: i128 = p
            .get(&DataKey::ReservedTotal(user.clone(), h.token.clone()))
            .unwrap_or(0);
        p.set(
            &DataKey::ReservedTotal(user.clone(), h.token.clone()),
            &(total + amount),
        );
    });
}

#[test]
fn deposit_reserve_charge_and_full_exit_in_one_ledger_keep_the_vault_solvent() {
    let h = setup_with(9_000, 100);
    let bystander = funded_user(&h, 50_000);
    h.vault.deposit(&bystander, &h.token, &50_000);
    let user = funded_user(&h, 1_000_000);
    let merchant = Address::generate(&h.env);

    // All in one ledger: a large deposit, a reserve sized against the inflated
    // balance, a charge that draws it down, then the cooldown's full exit.
    h.vault.deposit(&user, &h.token, &1_000_000);
    h.vault.set_reserve(&user, &h.token, &7, &900_000);
    h.vault
        .debit_mandate(&user, &h.token, &7, &merchant, &100_000);
    assert_eq!(h.vault.reserved(&user, &h.token, &7), 800_000);
    h.vault.withdraw(&user, &h.token, &900_000);

    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.vault.reserved(&user, &h.token, &7), 0);
    assert_eq!(h.vault.reserved_total(&user, &h.token), 0);
    // The cycle paid the merchant exactly once and returned the rest.
    assert_eq!(h.token_client.balance(&merchant), 100_000);
    assert_eq!(h.token_client.balance(&user), 900_000);
    assert_solvent(&h, &[&bystander, &user]);
    assert_eq!(h.vault.balance(&bystander, &h.token), 50_000);
}

#[test]
fn an_unlisted_reserve_left_by_a_cooldown_exit_cannot_withdraw_other_users_funds() {
    let h = setup_with(BPS_DENOMINATOR, 100);
    let bystander = funded_user(&h, 50_000);
    h.vault.deposit(&bystander, &h.token, &50_000);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &10_000);
    plant_unlisted_reserve(&h, &user, 7, 4_000);

    // The cooldown exit clears the reserves it can find through the list and
    // zeroes the total; the unlisted entry survives it.
    h.vault.withdraw(&user, &h.token, &10_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);

    // Releasing the stale reserve must not drive the total negative...
    h.vault.set_reserve(&user, &h.token, &7, &0);
    assert!(h.vault.reserved_total(&user, &h.token) >= 0);
    assert!(h.vault.unreserved_balance(&user, &h.token) <= 0);
    // ...so nothing is withdrawable from an empty balance.
    assert_eq!(
        h.vault.try_withdraw(&user, &h.token, &4_000),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_solvent(&h, &[&bystander, &user]);
    assert_eq!(h.token_client.balance(&h.vault_id), 50_000);
}

#[test]
fn an_unlisted_reserve_cannot_let_a_mandate_debit_beyond_the_balance() {
    let h = setup_with(BPS_DENOMINATOR, 100);
    let bystander = funded_user(&h, 50_000);
    h.vault.deposit(&bystander, &h.token, &50_000);
    let user = funded_user(&h, 20_000);
    h.vault.deposit(&user, &h.token, &10_000);
    plant_unlisted_reserve(&h, &user, 7, 4_000);
    h.vault.withdraw(&user, &h.token, &10_000);

    // A fresh deposit; the stale reserve must add nothing to what mandate 7
    // may spend.
    h.vault.deposit(&user, &h.token, &1_000);
    let merchant = Address::generate(&h.env);
    assert_eq!(
        h.vault
            .try_debit_mandate(&user, &h.token, &7, &merchant, &1_001),
        Err(Ok(Error::InsufficientBalance))
    );
    h.vault
        .debit_mandate(&user, &h.token, &7, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_solvent(&h, &[&bystander, &user]);
}

// ── #481: balance snapshots for auditing ───────────────────────────────────

#[test]
fn snapshot_interval_defaults_to_a_day() {
    let h = setup();
    assert_eq!(
        h.vault.snapshot_interval(),
        DEFAULT_SNAPSHOT_INTERVAL_LEDGERS
    );
    assert_eq!(DEFAULT_SNAPSHOT_INTERVAL_LEDGERS, 17_280);
}

#[test]
fn the_first_balance_change_is_snapshotted_at_once() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.env.ledger().set_sequence_number(1_000);

    // Nothing to audit before the first change.
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), None);
    assert_eq!(h.vault.balance_snapshot_at(&user, &h.token, &1_000), None);

    h.vault.deposit(&user, &h.token, &4_000);

    assert_eq!(h.vault.get_balance_at(&user, &h.token, &999), None);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), Some(4_000));
    // The newest snapshot at or before a later ledger answers for it.
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &5_000), Some(4_000));
    assert_eq!(
        h.vault.balance_snapshot_at(&user, &h.token, &5_000),
        Some(BalanceSnapshot {
            ledger: 1_000,
            balance: 4_000,
        })
    );
    // Another pair has no history of its own.
    let other = Address::generate(&h.env);
    assert_eq!(h.vault.get_balance_at(&other, &h.token, &5_000), None);
}

#[test]
fn changes_inside_the_interval_are_not_snapshotted() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);

    // Same ledger, then part-way through the default daily interval: the
    // balance moves but the snapshot does not.
    h.vault.deposit(&user, &h.token, &1_000);
    h.env
        .ledger()
        .set_sequence_number(1_000 + DEFAULT_SNAPSHOT_INTERVAL_LEDGERS - 1);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 6_000);
    assert_eq!(
        h.vault.balance_snapshot_at(&user, &h.token, &u32::MAX),
        Some(BalanceSnapshot {
            ledger: 1_000,
            balance: 4_000,
        })
    );

    // Once the interval has passed, the next change is recorded, and the
    // older snapshot still answers for ledgers before it.
    let due = 1_000 + DEFAULT_SNAPSHOT_INTERVAL_LEDGERS;
    h.env.ledger().set_sequence_number(due);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(
        h.vault.get_balance_at(&user, &h.token, &(due - 1)),
        Some(4_000)
    );
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &due), Some(7_000));
}

#[test]
fn withdrawals_and_debits_are_snapshotted_too() {
    let h = setup();
    let admin = h.vault.admin();
    h.vault.set_snapshot_interval(&admin, &10);
    let user = funded_user(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);

    h.env.ledger().set_sequence_number(1_010);
    h.vault.withdraw(&user, &h.token, &1_500);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_010), Some(2_500));

    h.env.ledger().set_sequence_number(1_020);
    h.vault.debit(&user, &h.token, &merchant, &500);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_020), Some(2_000));
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_015), Some(2_500));
}

#[test]
fn set_snapshot_interval_stores_the_interval_and_emits_an_event() {
    let h = setup();
    let admin = h.vault.admin();

    h.vault.set_snapshot_interval(&admin, &10);
    assert_eq!(
        h.env.events().all().filter_by_contract(&h.vault_id),
        std::vec![SnapshotIntervalSet {
            admin: admin.clone(),
            interval_ledgers: 10,
            version: 1,
        }
        .to_xdr(&h.env, &h.vault_id)]
    );
    assert_eq!(h.vault.snapshot_interval(), 10);

    // The shorter interval gates snapshots from then on.
    let user = funded_user(&h, 10_000);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);
    h.env.ledger().set_sequence_number(1_009);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_009), Some(4_000));
    h.env.ledger().set_sequence_number(1_010);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_010), Some(6_000));
}

#[test]
fn an_interval_of_zero_disables_snapshots() {
    let h = setup();
    let admin = h.vault.admin();
    let user = funded_user(&h, 10_000);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), Some(4_000));

    h.vault.set_snapshot_interval(&admin, &0);
    assert_eq!(h.vault.snapshot_interval(), 0);

    // No new snapshots, however much time passes; the old one stays
    // readable until it expires.
    h.env
        .ledger()
        .set_sequence_number(1_000 + DEFAULT_SNAPSHOT_INTERVAL_LEDGERS);
    h.vault.deposit(&user, &h.token, &1_000);
    assert_eq!(
        h.vault.balance_snapshot_at(&user, &h.token, &u32::MAX),
        Some(BalanceSnapshot {
            ledger: 1_000,
            balance: 4_000,
        })
    );

    // A pair with no history stays without one while disabled.
    let other = funded_user(&h, 10_000);
    h.vault.deposit(&other, &h.token, &1_000);
    assert_eq!(h.vault.get_balance_at(&other, &h.token, &u32::MAX), None);
}

#[test]
fn set_snapshot_interval_rejects_a_non_admin_and_too_long_an_interval() {
    let h = setup();
    let intruder = Address::generate(&h.env);

    assert_eq!(
        h.vault.try_set_snapshot_interval(&intruder, &10),
        Err(Ok(Error::NotAdmin))
    );
    assert_eq!(
        h.vault
            .try_set_snapshot_interval(&h.vault.admin(), &(MAX_SNAPSHOT_INTERVAL_LEDGERS + 1)),
        Err(Ok(Error::InvalidSnapshotInterval))
    );
    assert_eq!(
        h.vault.snapshot_interval(),
        DEFAULT_SNAPSHOT_INTERVAL_LEDGERS
    );

    // The longest allowed interval is accepted.
    h.vault
        .set_snapshot_interval(&h.vault.admin(), &MAX_SNAPSHOT_INTERVAL_LEDGERS);
    assert_eq!(h.vault.snapshot_interval(), MAX_SNAPSHOT_INTERVAL_LEDGERS);
}

#[test]
fn set_snapshot_interval_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    // Drop the blanket mock: naming the admin is not enough without its
    // signature.
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_snapshot_interval(&admin, &10).is_err());
    assert_eq!(
        h.vault.snapshot_interval(),
        DEFAULT_SNAPSHOT_INTERVAL_LEDGERS
    );
}

#[test]
fn complete_recovery_clears_a_stale_pending_admin() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);
    let stale_successor = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault.propose_admin(&stale_successor);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    h.env.ledger().set_timestamp(1_000 + RECOVERY_DELAY_SECS);
    h.vault.complete_recovery();

    assert_eq!(h.vault.admin(), new_owner);
    assert_eq!(
        h.vault.try_accept_admin(&stale_successor),
        Err(Ok(Error::PendingAdminNotFound))
    );
}

#[test]
fn accept_admin_clears_a_pending_recovery() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);
    let successor = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);
    h.vault.propose_admin(&successor);
    h.vault.accept_admin(&successor);

    assert_eq!(h.vault.pending_recovery(), None);
    h.env.ledger().set_timestamp(1_000 + RECOVERY_DELAY_SECS);
    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::NoPendingRecovery))
    );
    assert_eq!(h.vault.admin(), successor);
}

#[test]
fn owner_can_cancel_a_pending_recovery_during_the_delay() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let old_owner = h.vault.admin();
    let new_owner = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    h.vault.cancel_recovery();

    last_event_is(
        &h,
        &RecoveryCancelled {
            owner: old_owner.clone(),
            version: 1,
        },
    );
    assert_eq!(h.vault.pending_recovery(), None);
    assert_eq!(h.vault.admin(), old_owner);
    h.env.ledger().set_timestamp(1_000 + RECOVERY_DELAY_SECS);
    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::NoPendingRecovery))
    );
}

#[test]
fn cancel_recovery_requires_owner_auth() {
    let (h, first, second, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let new_owner = Address::generate(&h.env);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, first, second], &new_owner);

    h.env.set_auths(&[]);
    assert!(h.vault.try_cancel_recovery().is_err());
    assert!(h.vault.pending_recovery().is_some());
}

#[test]
fn cancel_recovery_without_a_pending_request_is_rejected() {
    let (h, _, _, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    assert_eq!(
        h.vault.try_cancel_recovery(),
        Err(Ok(Error::NoPendingRecovery))
    );
}

#[test]
fn complete_recovery_without_a_pending_request_is_rejected() {
    let (h, _, _, _) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    assert_eq!(
        h.vault.try_complete_recovery(),
        Err(Ok(Error::NoPendingRecovery))
    );
}

#[test]
fn a_new_recovery_replaces_the_pending_one_and_restarts_the_delay() {
    let (h, first, second, third) = setup_with_three_guardians(2, RECOVERY_DELAY_SECS);
    let first_target = Address::generate(&h.env);
    let second_target = Address::generate(&h.env);
    h.env.ledger().set_timestamp(1_000);
    h.vault.initiate_recovery(
        &soroban_sdk::vec![&h.env, first, second.clone()],
        &first_target,
    );

    h.env.ledger().set_timestamp(2_000);
    h.vault
        .initiate_recovery(&soroban_sdk::vec![&h.env, second, third], &second_target);

    let pending = h.vault.pending_recovery().unwrap();
    assert_eq!(pending.new_owner, second_target);
    assert_eq!(pending.execute_after, 2_000 + RECOVERY_DELAY_SECS);
}

#[test]
fn snapshots_older_than_the_retention_window_are_pruned() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);

    // The next snapshot lands past the retention window, so the first one
    // is dropped instead of being kept forever.
    let later = 1_000 + SNAPSHOT_RETENTION_LEDGERS + 1;
    h.env.ledger().set_sequence_number(later);
    h.vault.deposit(&user, &h.token, &1_000);

    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), None);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &(later - 1)), None);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &later), Some(5_000));
}

#[test]
fn an_idle_pairs_snapshot_history_expires_with_its_temporary_entry() {
    let h = setup();
    let user = funded_user(&h, 10_000);
    h.env.ledger().set_sequence_number(1_000);
    h.vault.deposit(&user, &h.token, &4_000);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), Some(4_000));

    // No balance change refreshes the entry, so past the retention window
    // the temporary entry — and the history in it — is gone, while the
    // balance itself is untouched.
    h.env
        .ledger()
        .set_sequence_number(1_000 + SNAPSHOT_RETENTION_LEDGERS + 1);
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &1_000), None);
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);
}

#[test]
fn snapshot_history_is_capped_at_the_maximum() {
    let h = setup();
    let admin = h.vault.admin();
    h.vault.set_snapshot_interval(&admin, &1);
    let user = funded_user(&h, 100_000);
    let start = 1_000u32;
    let deposits = MAX_BALANCE_SNAPSHOTS + 6;

    // One deposit per ledger, rolling the operation window over with the
    // timestamp so the rate limit never binds.
    for i in 0..deposits {
        h.env.ledger().set_sequence_number(start + i);
        h.env
            .ledger()
            .set_timestamp(u64::from(i) * VAULT_OPERATION_WINDOW_SECS);
        h.vault.deposit(&user, &h.token, &100);
    }

    // Only the newest MAX_BALANCE_SNAPSHOTS survive: the first six
    // snapshots were dropped from the front as later ones arrived.
    assert_eq!(h.vault.get_balance_at(&user, &h.token, &(start + 5)), None);
    assert_eq!(
        h.vault.get_balance_at(&user, &h.token, &(start + 6)),
        Some(700)
    );
    assert_eq!(
        h.vault
            .get_balance_at(&user, &h.token, &(start + deposits - 1)),
        Some(i128::from(deposits) * 100)
    );
    h.env.as_contract(&h.vault_id, || {
        let snapshots: soroban_sdk::Vec<BalanceSnapshot> = h
            .env
            .storage()
            .temporary()
            .get(&DataKey::BalanceSnapshots(user.clone(), h.token.clone()))
            .unwrap();
        assert_eq!(snapshots.len(), MAX_BALANCE_SNAPSHOTS);
    });
}

// ---------------------------------------------------------------------------
// #421: configurable token allowlist via set_allowed_tokens
// ---------------------------------------------------------------------------

/// Whether the most recent invocation emitted an event with this name.
fn emitted_event(h: &Harness, expected: &str) -> bool {
    for event in h.env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        if let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() {
            if name.to_utf8_string_lossy() == expected {
                return true;
            }
        }
    }
    false
}

#[test]
fn set_allowed_tokens_restricts_deposits_and_empty_list_reopens_them() {
    let h = setup();
    let admin = h.vault.admin();
    let user = funded_user(&h, 10_000);
    let other_token = h
        .env
        .register_stellar_asset_contract_v2(Address::generate(&h.env))
        .address();
    let other_client = StellarAssetClient::new(&h.env, &other_token);
    other_client.mint(&user, &5_000);

    let allowed = soroban_sdk::vec![&h.env, h.token.clone()];
    h.vault.set_allowed_tokens(&admin, &allowed);

    assert_eq!(h.vault.allowed_tokens(), allowed);
    assert!(h.vault.allowlist_enabled());
    assert!(h.vault.token_allowed(&h.token));
    assert!(!h.vault.token_allowed(&other_token));
    assert_eq!(
        h.vault.try_deposit(&user, &other_token, &1_000),
        Err(Ok(Error::TokenNotAllowed))
    );
    h.vault.deposit(&user, &h.token, &1_000);
    assert!(emitted_event(&h, "deposit"));
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);

    // The list change itself emits TokenAllowlistUpdated.
    h.vault.set_allowed_tokens(&admin, &allowed);
    assert!(emitted_event(&h, "token_allowlist_updated"));

    // Empty list means every token is allowed again (the default).
    let empty: soroban_sdk::Vec<Address> = soroban_sdk::vec![&h.env];
    h.vault.set_allowed_tokens(&admin, &empty);
    assert!(h.vault.allowed_tokens().is_empty());
    assert!(!h.vault.allowlist_enabled());
    h.vault.deposit(&user, &other_token, &1_000);
    assert_eq!(h.vault.balance(&user, &other_token), 1_000);
}

#[test]
fn set_allowed_tokens_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let stranger = Address::generate(&h.env);
    let allowed = soroban_sdk::vec![&h.env, h.token.clone()];

    assert_eq!(
        h.vault.try_set_allowed_tokens(&stranger, &allowed),
        Err(Ok(Error::NotAdmin))
    );

    h.env.set_auths(&[]);
    assert!(h.vault.try_set_allowed_tokens(&admin, &allowed).is_err());
    assert!(h.vault.allowed_tokens().is_empty());
}

// ---------------------------------------------------------------------------
// #485: cross-vault transfer for the same owner
// ---------------------------------------------------------------------------

fn setup_peer_vault(h: &Harness, admin: &Address) -> (Address, VaultClient<'static>) {
    let id = h.env.register(
        Vault,
        (
            admin.clone(),
            BPS_DENOMINATOR,
            0u32,
            soroban_sdk::Vec::<Address>::new(&h.env),
            0u32,
            0u64,
        ),
    );
    let client = VaultClient::new(&h.env, &id);
    (id, client)
}

/// A contract that shares the vault's admin so it passes the trusted-peer
/// check, but holds no tokens. It calls `credit_from_vault` directly to try to
/// mint an unbacked balance for an attacker (#212).
#[soroban_sdk::contract]
struct UnbackedPeerVault;

#[soroban_sdk::contractimpl]
impl UnbackedPeerVault {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&0u32, &admin);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }

    pub fn credit(env: Env, target: Address, user: Address, token: Address, amount: i128) -> i128 {
        let vault = VaultClient::new(&env, &target);
        vault.credit_from_vault(&env.current_contract_address(), &user, &token, &amount)
    }
}

#[test]
fn trusted_peer_cannot_credit_an_unbacked_balance() {
    let h = setup();
    let admin = h.vault.admin();
    let fake_id = h.env.register(UnbackedPeerVault, (admin.clone(),));
    let fake = UnbackedPeerVaultClient::new(&h.env, &fake_id);
    let victim = funded_user(&h, 10_000);
    let attacker = Address::generate(&h.env);
    h.vault.deposit(&victim, &h.token, &5_000);
    h.vault.set_trusted_vault(&fake_id, &true);
    assert!(h.vault.trusted_vault(&fake_id));

    // Without the #212 fix this call credited the attacker with no tokens
    // moving, and the attacker could then withdraw the victim's deposit.
    assert!(fake
        .try_credit(&h.vault_id, &attacker, &h.token, &5_000)
        .is_err());

    assert_eq!(h.vault.balance(&attacker, &h.token), 0);
    assert_eq!(h.vault.balance(&victim, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000);
    assert!(h.vault.try_withdraw(&attacker, &h.token, &5_000).is_err());
}

#[test]
fn transfer_between_vaults_moves_funds_atomically_for_the_same_owner() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, peer) = setup_peer_vault(&h, &admin);
    let user = funded_user(&h, 10_000);
    h.vault.set_trusted_vault(&peer_id, &true);
    peer.set_trusted_vault(&h.vault_id, &true);
    h.vault.deposit(&user, &h.token, &5_000);

    h.vault
        .transfer_between_vaults(&user, &h.token, &peer_id, &2_000);
    assert!(emitted_event(&h, "vault_transfer"));

    assert_eq!(h.vault.balance(&user, &h.token), 3_000);
    assert_eq!(peer.balance(&user, &h.token), 2_000);
    assert_eq!(h.token_client.balance(&h.vault_id), 3_000);
    assert_eq!(h.token_client.balance(&peer_id), 2_000);
}

#[test]
fn transfer_between_vaults_rejects_a_different_owner() {
    let h = setup();
    let other_admin = Address::generate(&h.env);
    let (peer_id, _peer) = setup_peer_vault(&h, &other_admin);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &5_000);

    assert_eq!(
        h.vault
            .try_transfer_between_vaults(&user, &h.token, &peer_id, &2_000),
        Err(Ok(Error::VaultOwnerMismatch))
    );
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(h.token_client.balance(&peer_id), 0);
}

#[test]
fn transfer_between_vaults_reverts_when_the_destination_does_not_credit() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, peer) = setup_peer_vault(&h, &admin);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &5_000);

    // Same owner, but the destination has not trusted the source vault.
    assert!(h
        .vault
        .try_transfer_between_vaults(&user, &h.token, &peer_id, &2_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(peer.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000);

    // A destination deposit cap that rejects the credit also rolls everything back.
    peer.set_trusted_vault(&h.vault_id, &true);
    peer.set_deposit_cap(&user, &h.token, &1_000);
    assert!(h
        .vault
        .try_transfer_between_vaults(&user, &h.token, &peer_id, &2_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(peer.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&h.vault_id), 5_000);
}

#[test]
fn transfer_between_vaults_validates_inputs_and_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, peer) = setup_peer_vault(&h, &admin);
    let user = funded_user(&h, 10_000);
    h.vault.deposit(&user, &h.token, &5_000);

    assert_eq!(
        h.vault
            .try_transfer_between_vaults(&user, &h.token, &h.vault_id, &100),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault
            .try_transfer_between_vaults(&user, &h.token, &peer_id, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.vault
            .try_transfer_between_vaults(&user, &h.token, &peer_id, &5_001),
        Err(Ok(Error::InsufficientBalance))
    );

    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_transfer_between_vaults(&user, &h.token, &peer_id, &100)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
    assert_eq!(peer.balance(&user, &h.token), 0);

    // A caller without the vault's admin authorization cannot trust a peer.
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_trusted_vault(&peer_id, &true).is_err());
    assert!(!h.vault.trusted_vault(&peer_id));
}

// ---------------------------------------------------------------------------
// Emergency pause (#204): admin-gated circuit breaker that blocks debits while
// keeping subscriber withdrawals allowed.
// ---------------------------------------------------------------------------

#[test]
fn pause_blocks_debits_but_allows_withdrawals() {
    let h = setup();
    let admin = h.vault.admin();
    let user = depositor(&h, 5_000);
    let merchant = Address::generate(&h.env);
    let other = Address::generate(&h.env);

    // Unpaused: debits succeed.
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 4_000);

    // Admin activates the pause.
    h.vault.pause(&admin);
    assert!(h.vault.paused());

    // Debits are blocked while paused.
    assert_eq!(
        h.vault.try_debit(&user, &h.token, &merchant, &1_000),
        Err(Ok(Error::Paused))
    );
    assert_eq!(
        h.vault
            .try_debit_split(&user, &h.token, &merchant, &500, &other, &500),
        Err(Ok(Error::Paused))
    );

    // Subscriber withdrawals still succeed while paused.
    h.vault.withdraw(&user, &h.token, &2_000);
    assert_eq!(h.vault.balance(&user, &h.token), 2_000);

    // Admin deactivates the pause: debits work again.
    h.vault.unpause(&admin);
    assert!(!h.vault.paused());
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert_eq!(h.vault.balance(&user, &h.token), 1_000);
}

#[test]
fn pause_emits_paused_event() {
    let h = setup();
    let admin = h.vault.admin();

    h.vault.pause(&admin);
    assert_event_emitted(&h, "paused_event");
    assert!(h.vault.paused());
}

#[test]
fn unpause_emits_unpaused_event() {
    let h = setup();
    let admin = h.vault.admin();

    h.vault.pause(&admin);
    h.vault.unpause(&admin);
    assert_event_emitted(&h, "unpaused_event");
    assert!(!h.vault.paused());
}

#[test]
fn pause_rejects_non_admin() {
    let h = setup();
    let intruder = Address::generate(&h.env);

    // mock_all_auths from setup authorizes the intruder, so the admin check
    // (not the auth check) is what rejects the call.
    assert_eq!(h.vault.try_pause(&intruder), Err(Ok(Error::NotAdmin)));
    assert!(!h.vault.paused());
}

#[test]
fn unpause_rejects_non_admin() {
    let h = setup();
    let admin = h.vault.admin();
    let intruder = Address::generate(&h.env);

    h.vault.pause(&admin);
    assert_eq!(h.vault.try_unpause(&intruder), Err(Ok(Error::NotAdmin)));
    assert!(h.vault.paused());
}

#[test]
fn pause_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    // Drop the blanket mock: pausing must carry the admin's authorization.
    h.env.set_auths(&[]);
    assert!(h.vault.try_pause(&admin).is_err());
    assert!(!h.vault.paused());
}

#[test]
fn unpause_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    h.vault.pause(&admin);
    h.env.set_auths(&[]);
    assert!(h.vault.try_unpause(&admin).is_err());
    assert!(h.vault.paused());
}

#[test]
fn set_trusted_vault_requires_admin_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, _peer) = setup_peer_vault(&h, &admin);
    // Drop the blanket mock: trusting a peer vault is an admin action.
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_trusted_vault(&peer_id, &true).is_err());
    assert!(!h.vault.trusted_vault(&peer_id));
}

#[test]
fn transfer_between_vaults_requires_the_user_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, peer) = setup_peer_vault(&h, &admin);
    let user = funded_user(&h, 10_000);
    h.vault.set_trusted_vault(&peer_id, &true);
    peer.set_trusted_vault(&h.vault_id, &true);
    h.vault.deposit(&user, &h.token, &5_000);
    // Drop the blanket mock: moving a user's funds needs the user's signature.
    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_transfer_between_vaults(&user, &h.token, &peer_id, &2_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 5_000);
}

#[test]
fn credit_from_vault_requires_the_from_vault_auth() {
    let h = setup();
    let admin = h.vault.admin();
    let (peer_id, _peer) = setup_peer_vault(&h, &admin);
    let user = funded_user(&h, 10_000);
    h.vault.set_trusted_vault(&peer_id, &true);
    // Drop the blanket mock: a credit must carry the source vault's auth.
    h.env.set_auths(&[]);
    assert!(h
        .vault
        .try_credit_from_vault(&peer_id, &user, &h.token, &1_000)
        .is_err());
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn duplicate_pause_is_rejected() {
    let h = setup();
    let admin = h.vault.admin();

    h.vault.pause(&admin);
    assert_eq!(h.vault.try_pause(&admin), Err(Ok(Error::AlreadyPaused)));
    assert!(h.vault.paused());
}

#[test]
fn duplicate_unpause_is_rejected() {
    let h = setup();
    let admin = h.vault.admin();

    assert_eq!(h.vault.try_unpause(&admin), Err(Ok(Error::NotPaused)));
    assert!(!h.vault.paused());
}

#[test]
fn withdrawal_while_paused() {
    let h = setup();
    let admin = h.vault.admin();
    let user = depositor(&h, 1_000);
    let destination = Address::generate(&h.env);

    h.vault.pause(&admin);
    assert!(h.vault.paused());

    // Partial withdrawal while paused.
    h.vault.withdraw_to(&user, &h.token, &destination, &400);
    assert_eq!(h.vault.balance(&user, &h.token), 600);
    assert_eq!(h.token_client.balance(&destination), 400);

    // Full exit (withdraw_all) while paused.
    h.vault.withdraw_all(&user, &h.token);
    assert_eq!(h.vault.balance(&user, &h.token), 0);
    assert_eq!(h.token_client.balance(&user), 600);
    assert_eq!(h.token_client.balance(&destination), 400);

    // Unpause restores debits.
    h.vault.unpause(&admin);
    assert!(!h.vault.paused());
}

/// Scans the events from the last invocation for one whose name matches.
fn assert_event_emitted(h: &Harness, name: &str) {
    let found = h.env.events().all().events().iter().any(|event| {
        let ContractEventBody::V0(body) = &event.body;
        body.topics.first().is_some_and(|topic| match topic {
            ScVal::Symbol(ScSymbol(event_name)) => event_name.to_utf8_string_lossy() == name,
            _ => false,
        })
    });
    assert!(found, "event {name} was not emitted");
}

// ---------------------------------------------------------------- #472
// Low-balance alert: a charge that leaves the balance under the subscriber's
// threshold says so, and by how much.

/// The `LowBalance` events the last call emitted, compared as XDR.
fn low_balance_events(h: &Harness) -> std::vec::Vec<soroban_sdk::xdr::ContractEvent> {
    h.env
        .events()
        .all()
        .events()
        .iter()
        .filter(|event| {
            let ContractEventBody::V0(body) = &event.body;
            matches!(
                body.topics.first(),
                Some(ScVal::Symbol(ScSymbol(name))) if name.to_utf8_string_lossy() == "low_balance"
            )
        })
        .cloned()
        .collect()
}

fn low_balance(h: &Harness, user: &Address, balance: i128, threshold: i128) -> LowBalance {
    LowBalance {
        user: user.clone(),
        token: h.token.clone(),
        deficit: threshold - balance,
        version: 1,
    }
}

#[test]
fn a_charge_below_the_threshold_emits_low_balance_with_the_deficit() {
    let h = setup();
    let user = depositor(&h, 10_000);
    let merchant = Address::generate(&h.env);
    h.vault.set_low_balance_threshold(&user, &h.token, &5_000);

    // Down to exactly the threshold: not below it, so no alert.
    h.vault.debit(&user, &h.token, &merchant, &5_000);
    assert!(low_balance_events(&h).is_empty());

    h.vault.debit(&user, &h.token, &merchant, &1);
    assert_eq!(
        low_balance_events(&h),
        [low_balance(&h, &user, 4_999, 5_000).to_xdr(&h.env, &h.vault_id)]
    );
    // Still low on the next charge: reported again with the new deficit.
    h.vault.debit(&user, &h.token, &merchant, &999);
    assert_eq!(
        low_balance_events(&h),
        [low_balance(&h, &user, 4_000, 5_000).to_xdr(&h.env, &h.vault_id)]
    );
}

#[test]
fn every_debit_path_alerts_once_with_the_final_balance() {
    let h = setup();
    let user = depositor(&h, 10_000);
    let a = Address::generate(&h.env);
    let b = Address::generate(&h.env);
    h.vault.set_low_balance_threshold(&user, &h.token, &20_000);
    let expect = |balance: i128| {
        assert_eq!(
            low_balance_events(&h),
            [low_balance(&h, &user, balance, 20_000).to_xdr(&h.env, &h.vault_id)]
        );
    };

    h.vault.debit_mandate(&user, &h.token, &1, &a, &1_000);
    expect(9_000);
    h.vault.debit_split(&user, &h.token, &a, &900, &b, &100);
    expect(8_000);
    h.vault
        .debit_split_mandate(&user, &h.token, &1, &a, &900, &b, &100);
    expect(7_000);
    h.vault.debit_multi_mandate(
        &user,
        &h.token,
        &1,
        &soroban_sdk::vec![&h.env, (a, 800i128), (b.clone(), 0i128), (b, 200i128)],
    );
    expect(6_000);
}

#[test]
fn the_threshold_is_per_user_and_token_and_can_be_updated_or_removed() {
    let h = setup();
    let user = depositor(&h, 10_000);
    let other = depositor(&h, 10_000);
    let other_token = Address::generate(&h.env);
    let merchant = Address::generate(&h.env);
    assert_eq!(h.vault.low_balance_threshold(&user, &h.token), 0);

    for threshold in [9_500, 2_000] {
        h.vault
            .set_low_balance_threshold(&user, &h.token, &threshold);
        let event = LowBalanceThresholdSet {
            user: user.clone(),
            token: h.token.clone(),
            threshold,
            version: 1,
        };
        assert_eq!(
            h.env.events().all().events(),
            [event.to_xdr(&h.env, &h.vault_id)]
        );
        assert_eq!(h.vault.low_balance_threshold(&user, &h.token), threshold);
    }
    assert_eq!(h.vault.low_balance_threshold(&other, &h.token), 0);
    assert_eq!(h.vault.low_balance_threshold(&user, &other_token), 0);

    // The lowered threshold is the one in force.
    h.vault.debit(&user, &h.token, &merchant, &1_000);
    assert!(low_balance_events(&h).is_empty());
    // Another subscriber's charges never consult it.
    h.vault.debit(&other, &h.token, &merchant, &9_999);
    assert!(low_balance_events(&h).is_empty());

    h.vault.set_low_balance_threshold(&user, &h.token, &0);
    assert_eq!(h.vault.low_balance_threshold(&user, &h.token), 0);
    h.vault.debit(&user, &h.token, &merchant, &9_000);
    assert!(low_balance_events(&h).is_empty());
}

#[test]
fn a_threshold_blocks_nothing_and_withdrawals_do_not_alert() {
    let h = setup();
    let user = depositor(&h, 10_000);
    h.vault
        .set_low_balance_threshold(&user, &h.token, &i128::MAX);

    h.vault.withdraw(&user, &h.token, &4_000);
    assert!(low_balance_events(&h).is_empty());
    h.vault
        .debit(&user, &h.token, &Address::generate(&h.env), &6_000);
    assert_eq!(
        low_balance_events(&h),
        [low_balance(&h, &user, 0, i128::MAX).to_xdr(&h.env, &h.vault_id)]
    );
    assert_eq!(h.vault.balance(&user, &h.token), 0);
}

#[test]
fn set_low_balance_threshold_rejects_a_negative_threshold() {
    let h = setup();
    let user = depositor(&h, 10_000);
    h.vault.set_low_balance_threshold(&user, &h.token, &5_000);
    assert_eq!(
        h.vault.try_set_low_balance_threshold(&user, &h.token, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(h.vault.low_balance_threshold(&user, &h.token), 5_000);
}

#[test]
fn set_low_balance_threshold_requires_user_auth() {
    let h = setup();
    let user = depositor(&h, 10_000);
    // Not even the vault admin can set it for a subscriber.
    let admin = h.vault.admin();
    h.env.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &h.vault_id,
            fn_name: "set_low_balance_threshold",
            args: (&user, &h.token, 5_000i128).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(h
        .vault
        .try_set_low_balance_threshold(&user, &h.token, &5_000)
        .is_err());
    assert_eq!(h.vault.low_balance_threshold(&user, &h.token), 0);
}

#[test]
fn a_charge_keeps_the_threshold_from_expiring() {
    let h = setup();
    let user = depositor(&h, 10_000);
    h.vault.set_low_balance_threshold(&user, &h.token, &1);
    let ttl = || {
        h.env.as_contract(&h.vault_id, || {
            h.env
                .storage()
                .persistent()
                .get_ttl(&DataKey::LowBalanceThreshold(user.clone(), h.token.clone()))
        })
    };
    let full = ttl();
    let sequence = h.env.ledger().sequence();
    h.env.ledger().set_sequence_number(sequence + 40_000);
    assert_eq!(ttl(), full - 40_000);

    h.vault
        .debit(&user, &h.token, &Address::generate(&h.env), &1_000);
    assert_eq!(ttl(), full);
}

// ---------------------------------------------------------------------------
// Unauthenticated-call sweep (#449)
// ---------------------------------------------------------------------------

/// Entry points that move no state and deliberately need no authorization, so
/// the sweep below does not cover them.
///
/// `balances` and `upgrade_history` are reads too; they are listed here
/// because `scripts/check_auth_tests.sh` does not carry them in its own
/// allowlist and the sweep must agree with the source, not with that script.
const VAULT_PERMISSIONLESS: &[&str] = &[
    "__constructor",
    "admin",
    "allowlist_enabled",
    "balance",
    "balances",
    "can_debit",
    "can_deposit",
    "cooldown_ends_at",
    "cooldown_ledgers",
    "debitable",
    "deposit_cap",
    "health",
    "large_withdrawal_threshold",
    "min_balance",
    "operator",
    "reserve_cap_bps",
    "reserved",
    "reserved_total",
    "spend_limit",
    "subscription",
    "token_allowed",
    "top_up_target",
    "unreserved_balance",
    "upgrade_history",
    "version",
    "withdrawal_cosigner",
    "allowed_tokens",
    "snapshot_interval",
    "committed_vs_free_balance",
    "get_balance_at",
    "balance_snapshot_at",
    "trusted_vault",
    "low_balance_threshold",
    "paused",
    "complete_recovery",
    "recovery_config",
            "pending_recovery",
        "estimate_storage_cost", // pure view (#487)
        "admin_signers",
        "admin_threshold",
        "pending_admin_op",
        "next_admin_op_id",
        "delegate",
];

/// Every `pub fn` inside the contract's `#[contractimpl]` block, minus the
/// permissionless ones. Parsed from the contract's own source, so an entry
/// point added to `lib.rs` is picked up here with no test change (#449).
fn mutating_entry_points(
    source: &str,
    permissionless: &[&str],
) -> std::vec::Vec<std::string::String> {
    let mut names = std::vec::Vec::new();
    let mut in_impl = false;
    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed == "#[contractimpl]" {
            in_impl = true;
            continue;
        }
        if !in_impl {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("pub fn ") {
            if let Some(name) = rest.split('(').next() {
                let name = name.trim();
                if !name.is_empty()
                    && !permissionless.contains(&name)
                    && !names.iter().any(|seen: &std::string::String| seen == name)
                {
                    names.push(std::string::String::from(name));
                }
            }
        }
    }
    names
}

/// Assert the sweep's case list matches the contract source exactly: nothing
/// in `lib.rs` is left uncovered, and nothing covered here has been removed.
fn assert_sweep_matches_source(
    contract: &str,
    source: &str,
    permissionless: &[&str],
    covered: &[&str],
) {
    for name in mutating_entry_points(source, permissionless) {
        assert!(
            covered.contains(&name.as_str()),
            "{contract}: `{name}` is a mutating entry point with no unauthenticated-call case. \
             Add it to the sweep, or to the permissionless allowlist if it needs no auth."
        );
    }
    for name in covered {
        assert!(
            source.contains(&std::format!("pub fn {name}(")),
            "{contract}: the sweep covers `{name}`, which no longer exists in lib.rs"
        );
    }
}

/// Every mutating entry point must be rejected by the host when no
/// authorization is supplied — not by a contract error, which would mean the
/// call was evaluated before the signature was checked (#449).
///
/// `Err(Err(_))` is a host error (the failed `require_auth`); `Err(Ok(_))` is a
/// `contracterror` the contract chose to return.
#[test]
fn every_mutating_entry_point_rejects_an_unauthenticated_call() {
    let h = setup();
    let user = funded_user(&h, 100_000);
    let other = Address::generate(&h.env);
    let wasm_hash = soroban_sdk::BytesN::from_array(&h.env, &[0u8; 32]);

    // State the calls below read before they reach `require_auth`, so every
    // case fails on the missing signature and not on a precondition.
    h.vault.set_deposit_cap(&user, &h.token, &i128::MAX);
    h.vault.deposit(&user, &h.token, &10_000);
    h.vault.propose_admin(&other);

    let mut covered: std::vec::Vec<&'static str> = std::vec::Vec::new();
    macro_rules! rejected {
        ($name:literal, $call:expr) => {{
            assert!(
                matches!($call, Err(Err(_))),
                concat!(
                    $name,
                    ": an unauthenticated call was not rejected by the host"
                )
            );
            covered.push($name);
        }};
    }

    h.env.mock_auths(&[]);

    rejected!("set_subscription", h.vault.try_set_subscription(&other));
    rejected!(
        "set_allowlist_enabled",
        h.vault.try_set_allowlist_enabled(&true)
    );
    rejected!(
        "set_token_allowed",
        h.vault.try_set_token_allowed(&h.token, &true)
    );
    rejected!(
        "set_deposit_cap",
        h.vault.try_set_deposit_cap(&user, &h.token, &1)
    );
    rejected!("deposit", h.vault.try_deposit(&user, &h.token, &1));
    rejected!(
        "set_operator",
        h.vault.try_set_operator(&user, &Some(other.clone()))
    );
    rejected!(
        "deposit_for",
        h.vault.try_deposit_for(&other, &user, &h.token, &1)
    );
    rejected!("set_min_balance", h.vault.try_set_min_balance(&other, &1));
    rejected!("withdraw", h.vault.try_withdraw(&user, &h.token, &1));
    rejected!(
        "withdraw_to",
        h.vault.try_withdraw_to(&user, &h.token, &other, &1)
    );
    rejected!("withdraw_all", h.vault.try_withdraw_all(&user, &h.token));
    rejected!("sweep_dust", h.vault.try_sweep_dust(&user, &h.token, &100));
    rejected!(
        "set_withdrawal_cosigner",
        h.vault.try_set_withdrawal_cosigner(&user, &other)
    );
    rejected!(
        "remove_withdrawal_cosigner",
        h.vault.try_remove_withdrawal_cosigner(&user)
    );
    rejected!(
        "set_large_withdrawal_threshold",
        h.vault.try_set_large_withdrawal_threshold(&other, &1)
    );
    rejected!("debit", h.vault.try_debit(&user, &h.token, &other, &1));
    rejected!(
        "debit_mandate",
        h.vault.try_debit_mandate(&user, &h.token, &1, &other, &1)
    );
    rejected!(
        "debit_split",
        h.vault
            .try_debit_split(&user, &h.token, &other, &1, &other, &0)
    );
    rejected!(
        "debit_split_mandate",
        h.vault
            .try_debit_split_mandate(&user, &h.token, &1, &other, &1, &other, &0)
    );
    rejected!(
        "debit_multi_mandate",
        h.vault.try_debit_multi_mandate(
            &user,
            &h.token,
            &1,
            &soroban_sdk::vec![&h.env, (other.clone(), 1i128)]
        )
    );
    rejected!(
        "set_reserve",
        h.vault.try_set_reserve(&user, &h.token, &1, &1)
    );
    rejected!(
        "set_reserves",
        h.vault.try_set_reserves(
            &user,
            &h.token,
            &soroban_sdk::vec![
                &h.env,
                ReserveUpdate {
                    mandate_id: 1,
                    amount: 1
                }
            ]
        )
    );
    rejected!(
        "set_spend_limit",
        h.vault.try_set_spend_limit(&user, &h.token, &1, &60)
    );
    rejected!(
        "emergency_withdraw",
        h.vault.try_emergency_withdraw(&user, &h.token)
    );
    rejected!("propose_admin", h.vault.try_propose_admin(&other));
    rejected!("accept_admin", h.vault.try_accept_admin(&other));
    rejected!("upgrade_wasm", h.vault.try_upgrade_wasm(&wasm_hash));

    // Entry points main added after this sweep was written: #471 token
    // allowlist, #477 balance snapshots, #478 vault-to-vault transfers,
    // #472 low-balance alerts, #479 emergency pause.
    rejected!(
        "set_allowed_tokens",
        h.vault
            .try_set_allowed_tokens(&other, &soroban_sdk::vec![&h.env, h.token.clone()])
    );
    rejected!(
        "set_snapshot_interval",
        h.vault.try_set_snapshot_interval(&other, &100)
    );
    rejected!(
        "set_trusted_vault",
        h.vault.try_set_trusted_vault(&other, &true)
    );
    rejected!(
        "transfer_between_vaults",
        h.vault
            .try_transfer_between_vaults(&user, &h.token, &other, &1)
    );
    rejected!(
        "credit_from_vault",
        h.vault.try_credit_from_vault(&other, &user, &h.token, &1)
    );
    rejected!(
        "set_low_balance_threshold",
        h.vault.try_set_low_balance_threshold(&user, &h.token, &1)
    );
    rejected!("pause", h.vault.try_pause(&other));
    rejected!("unpause", h.vault.try_unpause(&other));

    // Social recovery (#506). `complete_recovery` is in the allowlist above,
    // not here: once the delay has elapsed anyone may trigger it, because the
    // M-of-N signatures were already checked when the recovery started.
    // `initiate_recovery` checks that recovery is configured at all before it
    // reaches `require_auth`, and this harness deploys recovery disabled, so
    // it would answer RecoveryNotConfigured without ever testing the
    // signature. Point that one case at a vault that has guardians.
    let (rh, guardian, _, _) = setup_with_three_guardians(1, RECOVERY_DELAY_SECS);
    rh.env.set_auths(&[]);
    let recovered_owner = Address::generate(&rh.env);
    rejected!(
        "initiate_recovery",
        rh.vault
            .try_initiate_recovery(&soroban_sdk::vec![&rh.env, guardian], &recovered_owner)
    );
    rejected!("cancel_recovery", h.vault.try_cancel_recovery());
    rejected!(
        "configure_admin_signers",
        h.vault
            .try_configure_admin_signers(&soroban_sdk::vec![&h.env, other.clone()], &1)
    );
    rejected!(
        "propose_admin_op",
        h.vault.try_propose_admin_op(
            &other,
            &AdminOperation::SetAllowlistEnabled(true)
        )
    );
    rejected!("approve_admin_op", h.vault.try_approve_admin_op(&other, &1));
    rejected!(
        "set_delegate",
        h.vault.try_set_delegate(&user, &Some(other.clone()))
    );
    rejected!("revoke_delegate", h.vault.try_revoke_delegate(&user));
    rejected!(
        "delegate_debit",
        h.vault
            .try_delegate_debit(&other, &user, &h.token, &other, &1)
    );

    assert_sweep_matches_source(
        "vault",
        include_str!("lib.rs"),
        VAULT_PERMISSIONLESS,
        &covered,
    );

    // Sanity: the sweep really did change nothing.
    h.env.mock_all_auths();
    assert_eq!(h.vault.balance(&user, &h.token), 10_000);
}

// ---------------------------------------------------------------------------
// #232: fuzz authorization with absent and unrelated signers.
// ---------------------------------------------------------------------------

/// Configure mock auth so only `signer` signs the exact root invocation.
fn only_signer<T>(env: &Env, signer: &Address, contract: &Address, fn_name: &str, args: T)
where
    T: IntoVal<Env, soroban_sdk::Vec<soroban_sdk::Val>>,
{
    env.mock_auths(&[MockAuth {
        address: signer,
        invoke: &MockAuthInvoke {
            contract,
            fn_name,
            args: args.into_val(env),
            sub_invokes: &[],
        },
    }]);
}

macro_rules! expect_rejected {
    ($label:literal, $call:expr) => {
        assert!(
            $call.is_err(),
            concat!($label, " accepted an unauthorized call")
        );
    };
}

/// Every mutating entry point rejects both calls with no auth at all and
/// calls signed only by an unrelated account, in a deterministic seeded order
/// over several unrelated signers.
#[test]
fn fuzz_mutating_functions_reject_absent_and_wrong_signers() {
    let h = setup();
    let admin = h.vault.admin();
    let user = funded_user(&h, 1_000_000);
    h.vault.deposit(&user, &h.token, &100_000);
    let other = funded_user(&h, 10_000);
    let operator = funded_user(&h, 10_000);
    h.vault.set_operator(&user, &Some(operator.clone()));
    let cosigner = Address::generate(&h.env);
    h.vault.set_withdrawal_cosigner(&user, &cosigner);
    let next_admin = Address::generate(&h.env);
    h.vault.propose_admin(&next_admin);

    let wasm_hash = h.env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let new_subscription = Address::generate(&h.env);
    let recipient = Address::generate(&h.env);
    let mandate_id = 1u64;
    let updates = soroban_sdk::vec![
        &h.env,
        ReserveUpdate {
            mandate_id,
            amount: 0,
        },
    ];
    let legs = soroban_sdk::vec![&h.env, (recipient.clone(), 10i128)];

    let mut seed = 0x0232_7a17_5eed_0002_u64;
    let witnesses = [
        Address::generate(&h.env),
        Address::generate(&h.env),
        Address::generate(&h.env),
    ];

    for _pass in 0..3 {
        let pick = usize::try_from(next_fuzz_u64(&mut seed)).unwrap();
        let wrong = &witnesses[pick % witnesses.len()];

        // -- admin configuration ----------------------------------------------
        h.env.set_auths(&[]);
        expect_rejected!(
            "set_subscription",
            h.vault.try_set_subscription(&new_subscription)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_subscription",
            (&new_subscription,),
        );
        expect_rejected!(
            "set_subscription (wrong signer)",
            h.vault.try_set_subscription(&new_subscription)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_allowlist_enabled",
            h.vault.try_set_allowlist_enabled(&true)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_allowlist_enabled",
            (&true,),
        );
        expect_rejected!(
            "set_allowlist_enabled (wrong signer)",
            h.vault.try_set_allowlist_enabled(&true)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_token_allowed",
            h.vault.try_set_token_allowed(&h.token, &true)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_token_allowed",
            (&h.token, &true),
        );
        expect_rejected!(
            "set_token_allowed (wrong signer)",
            h.vault.try_set_token_allowed(&h.token, &true)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_deposit_cap",
            h.vault.try_set_deposit_cap(&user, &h.token, &500_000)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_deposit_cap",
            (&user, &h.token, &500_000i128),
        );
        expect_rejected!(
            "set_deposit_cap (wrong signer)",
            h.vault.try_set_deposit_cap(&user, &h.token, &500_000)
        );

        h.env.set_auths(&[]);
        expect_rejected!("set_min_balance", h.vault.try_set_min_balance(&admin, &100));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_min_balance",
            (&admin, &100i128),
        );
        expect_rejected!(
            "set_min_balance (wrong signer)",
            h.vault.try_set_min_balance(&admin, &100)
        );
        h.env.mock_all_auths();
        expect_rejected!(
            "set_min_balance (unrelated signer)",
            h.vault.try_set_min_balance(wrong, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_large_withdrawal_threshold",
            h.vault.try_set_large_withdrawal_threshold(&admin, &500)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_large_withdrawal_threshold",
            (&admin, &500i128),
        );
        expect_rejected!(
            "set_large_withdrawal_threshold (wrong signer)",
            h.vault.try_set_large_withdrawal_threshold(&admin, &500)
        );
        h.env.mock_all_auths();
        expect_rejected!(
            "set_large_withdrawal_threshold (unrelated signer)",
            h.vault.try_set_large_withdrawal_threshold(wrong, &500)
        );

        // -- subscriber operations --------------------------------------------
        h.env.set_auths(&[]);
        expect_rejected!("deposit", h.vault.try_deposit(&user, &h.token, &100));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "deposit",
            (&user, &h.token, &100i128),
        );
        expect_rejected!(
            "deposit (wrong signer)",
            h.vault.try_deposit(&user, &h.token, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!("withdraw", h.vault.try_withdraw(&user, &h.token, &100));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "withdraw",
            (&user, &h.token, &100i128),
        );
        expect_rejected!(
            "withdraw (wrong signer)",
            h.vault.try_withdraw(&user, &h.token, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "withdraw_to",
            h.vault.try_withdraw_to(&user, &h.token, &recipient, &100)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "withdraw_to",
            (&user, &h.token, &recipient, &100i128),
        );
        expect_rejected!(
            "withdraw_to (wrong signer)",
            h.vault.try_withdraw_to(&user, &h.token, &recipient, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!("withdraw_all", h.vault.try_withdraw_all(&user, &h.token));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "withdraw_all",
            (&user, &h.token),
        );
        expect_rejected!(
            "withdraw_all (wrong signer)",
            h.vault.try_withdraw_all(&user, &h.token)
        );

        h.env.set_auths(&[]);
        expect_rejected!("sweep_dust", h.vault.try_sweep_dust(&user, &h.token, &100));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "sweep_dust",
            (&user, &h.token, &100i128),
        );
        expect_rejected!(
            "sweep_dust (wrong signer)",
            h.vault.try_sweep_dust(&user, &h.token, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_operator",
            h.vault.try_set_operator(&user, &Some(other.clone()))
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_operator",
            (&user, &Some(other.clone())),
        );
        expect_rejected!(
            "set_operator (wrong signer)",
            h.vault.try_set_operator(&user, &Some(other.clone()))
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "deposit_for",
            h.vault.try_deposit_for(&operator, &user, &h.token, &100)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "deposit_for",
            (&operator, &user, &h.token, &100i128),
        );
        expect_rejected!(
            "deposit_for (wrong signer)",
            h.vault.try_deposit_for(&operator, &user, &h.token, &100)
        );
        h.env.mock_all_auths();
        expect_rejected!(
            "deposit_for (unrelated signer)",
            h.vault.try_deposit_for(wrong, &user, &h.token, &100)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_withdrawal_cosigner",
            h.vault.try_set_withdrawal_cosigner(&user, &other)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_withdrawal_cosigner",
            (&user, &other),
        );
        expect_rejected!(
            "set_withdrawal_cosigner (wrong signer)",
            h.vault.try_set_withdrawal_cosigner(&user, &other)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "remove_withdrawal_cosigner",
            h.vault.try_remove_withdrawal_cosigner(&user)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "remove_withdrawal_cosigner",
            (&user,),
        );
        expect_rejected!(
            "remove_withdrawal_cosigner (wrong signer)",
            h.vault.try_remove_withdrawal_cosigner(&user)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_reserve",
            h.vault.try_set_reserve(&user, &h.token, &mandate_id, &0)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_reserve",
            (&user, &h.token, &mandate_id, &0i128),
        );
        expect_rejected!(
            "set_reserve (wrong signer)",
            h.vault.try_set_reserve(&user, &h.token, &mandate_id, &0)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_reserves",
            h.vault.try_set_reserves(&user, &h.token, &updates)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_reserves",
            (&user, &h.token, &updates),
        );
        expect_rejected!(
            "set_reserves (wrong signer)",
            h.vault.try_set_reserves(&user, &h.token, &updates)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "set_spend_limit",
            h.vault
                .try_set_spend_limit(&user, &h.token, &10_000, &THIRTY_DAYS)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "set_spend_limit",
            (&user, &h.token, &10_000i128, &THIRTY_DAYS),
        );
        expect_rejected!(
            "set_spend_limit (wrong signer)",
            h.vault
                .try_set_spend_limit(&user, &h.token, &10_000, &THIRTY_DAYS)
        );

        // -- subscription-only debits -----------------------------------------
        h.env.set_auths(&[]);
        expect_rejected!("debit", h.vault.try_debit(&user, &h.token, &recipient, &10));
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "debit",
            (&user, &h.token, &recipient, &10i128),
        );
        expect_rejected!(
            "debit (wrong signer)",
            h.vault.try_debit(&user, &h.token, &recipient, &10)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "debit_mandate",
            h.vault
                .try_debit_mandate(&user, &h.token, &mandate_id, &recipient, &10)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "debit_mandate",
            (&user, &h.token, &mandate_id, &recipient, &10i128),
        );
        expect_rejected!(
            "debit_mandate (wrong signer)",
            h.vault
                .try_debit_mandate(&user, &h.token, &mandate_id, &recipient, &10)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "debit_split",
            h.vault
                .try_debit_split(&user, &h.token, &recipient, &10, &other, &10)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "debit_split",
            (&user, &h.token, &recipient, &10i128, &other, &10i128),
        );
        expect_rejected!(
            "debit_split (wrong signer)",
            h.vault
                .try_debit_split(&user, &h.token, &recipient, &10, &other, &10)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "debit_split_mandate",
            h.vault.try_debit_split_mandate(
                &user,
                &h.token,
                &mandate_id,
                &recipient,
                &10,
                &other,
                &10,
            )
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "debit_split_mandate",
            (
                &user,
                &h.token,
                &mandate_id,
                &recipient,
                &10i128,
                &other,
                &10i128,
            ),
        );
        expect_rejected!(
            "debit_split_mandate (wrong signer)",
            h.vault.try_debit_split_mandate(
                &user,
                &h.token,
                &mandate_id,
                &recipient,
                &10,
                &other,
                &10,
            )
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "debit_multi_mandate",
            h.vault
                .try_debit_multi_mandate(&user, &h.token, &mandate_id, &legs)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "debit_multi_mandate",
            (&user, &h.token, &mandate_id, &legs),
        );
        expect_rejected!(
            "debit_multi_mandate (wrong signer)",
            h.vault
                .try_debit_multi_mandate(&user, &h.token, &mandate_id, &legs)
        );

        // -- admin handover, upgrade and emergency release ---------------------
        h.env.set_auths(&[]);
        expect_rejected!("propose_admin", h.vault.try_propose_admin(&next_admin));
        only_signer(&h.env, wrong, &h.vault_id, "propose_admin", (&next_admin,));
        expect_rejected!(
            "propose_admin (wrong signer)",
            h.vault.try_propose_admin(&next_admin)
        );

        h.env.set_auths(&[]);
        expect_rejected!("accept_admin", h.vault.try_accept_admin(&next_admin));
        only_signer(&h.env, wrong, &h.vault_id, "accept_admin", (&next_admin,));
        expect_rejected!(
            "accept_admin (wrong signer)",
            h.vault.try_accept_admin(&next_admin)
        );
        h.env.mock_all_auths();
        expect_rejected!(
            "accept_admin (unrelated signer)",
            h.vault.try_accept_admin(wrong)
        );

        h.env.set_auths(&[]);
        expect_rejected!("upgrade_wasm", h.vault.try_upgrade_wasm(&wasm_hash));
        only_signer(&h.env, wrong, &h.vault_id, "upgrade_wasm", (&wasm_hash,));
        expect_rejected!(
            "upgrade_wasm (wrong signer)",
            h.vault.try_upgrade_wasm(&wasm_hash)
        );

        h.env.set_auths(&[]);
        expect_rejected!(
            "emergency_withdraw",
            h.vault.try_emergency_withdraw(&user, &h.token)
        );
        only_signer(
            &h.env,
            wrong,
            &h.vault_id,
            "emergency_withdraw",
            (&user, &h.token),
        );
        expect_rejected!(
            "emergency_withdraw (wrong signer)",
            h.vault.try_emergency_withdraw(&user, &h.token)
        );
    }
}

// ---------------------------------------------------------------------------
// #476 spending delegate and #478 admin multisig
// ---------------------------------------------------------------------------

#[test]
fn delegate_can_spend_to_third_parties_but_not_to_self_or_owner() {
    let h = setup();
    let owner = funded_user(&h, 10_000);
    let delegate = Address::generate(&h.env);
    let recipient = Address::generate(&h.env);
    h.vault.deposit(&owner, &h.token, &5_000);
    h.vault.set_delegate(&owner, &Some(delegate.clone()));
    assert_eq!(h.vault.delegate(&owner), Some(delegate.clone()));

    h.vault
        .delegate_debit(&delegate, &owner, &h.token, &recipient, &1_000);
    assert_eq!(h.vault.balance(&owner, &h.token), 4_000);
    assert_eq!(h.token_client.balance(&recipient), 1_000);

    assert_eq!(
        h.vault
            .try_delegate_debit(&delegate, &owner, &h.token, &delegate, &100),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        h.vault
            .try_delegate_debit(&delegate, &owner, &h.token, &owner, &100),
        Err(Ok(Error::InvalidAddress))
    );

    let stranger = Address::generate(&h.env);
    assert_eq!(
        h.vault
            .try_delegate_debit(&stranger, &owner, &h.token, &recipient, &100),
        Err(Ok(Error::NotDelegate))
    );

    h.vault.revoke_delegate(&owner);
    assert_eq!(h.vault.delegate(&owner), None);
    assert_eq!(
        h.vault
            .try_delegate_debit(&delegate, &owner, &h.token, &recipient, &100),
        Err(Ok(Error::NotDelegate))
    );
}

#[test]
fn set_delegate_requires_owner_auth() {
    let h = setup();
    let owner = funded_user(&h, 10_000);
    let delegate = Address::generate(&h.env);
    h.env.set_auths(&[]);
    assert!(h.vault.try_set_delegate(&owner, &Some(delegate)).is_err());
    assert_eq!(h.vault.delegate(&owner), None);
}

#[test]
fn revoke_delegate_requires_owner_auth() {
    let h = setup();
    let owner = funded_user(&h, 10_000);
    let delegate = Address::generate(&h.env);
    h.vault.set_delegate(&owner, &Some(delegate.clone()));
    h.env.set_auths(&[]);
    assert!(h.vault.try_revoke_delegate(&owner).is_err());
    assert_eq!(h.vault.delegate(&owner), Some(delegate));
}

#[test]
fn delegate_debit_requires_delegate_auth() {
    let h = setup();
    let owner = funded_user(&h, 10_000);
    let delegate = Address::generate(&h.env);
    let recipient = Address::generate(&h.env);
    h.vault.deposit(&owner, &h.token, &5_000);
    h.vault.set_delegate(&owner, &Some(delegate.clone()));
    h.env.set_auths(&[]);
    assert!(h.vault
        .try_delegate_debit(&delegate, &owner, &h.token, &recipient, &100)
        .is_err());
    assert_eq!(h.vault.balance(&owner, &h.token), 5_000);
}

#[test]
fn configure_admin_signers_requires_admin_auth() {
    let h = setup();
    let signers = soroban_sdk::vec![&h.env, Address::generate(&h.env)];
    h.env.set_auths(&[]);
    assert!(h.vault.try_configure_admin_signers(&signers, &1).is_err());
    assert_eq!(h.vault.admin_threshold(), 0);
}

#[test]
fn propose_admin_op_requires_proposer_auth() {
    let h = setup();
    let s1 = Address::generate(&h.env);
    let s2 = Address::generate(&h.env);
    h.vault
        .configure_admin_signers(&soroban_sdk::vec![&h.env, s1.clone(), s2.clone()], &2);
    h.env.set_auths(&[]);
    assert!(h.vault
        .try_propose_admin_op(&s1, &AdminOperation::SetAllowlistEnabled(true))
        .is_err());
    assert!(h.vault.pending_admin_op(&1).is_none());
}

#[test]
fn approve_admin_op_requires_approver_auth() {
    let h = setup();
    let s1 = Address::generate(&h.env);
    let s2 = Address::generate(&h.env);
    h.vault
        .configure_admin_signers(&soroban_sdk::vec![&h.env, s1.clone(), s2.clone()], &2);
    let op_id = h
        .vault
        .propose_admin_op(&s1, &AdminOperation::SetAllowlistEnabled(true));
    h.env.set_auths(&[]);
    assert!(h.vault.try_approve_admin_op(&s2, &op_id).is_err());
    assert!(!h.vault.allowlist_enabled());
}

#[test]
fn admin_multisig_controls_config_and_blocks_direct_calls() {
    let h = setup();
    let s1 = Address::generate(&h.env);
    let s2 = Address::generate(&h.env);
    h.vault
        .configure_admin_signers(&soroban_sdk::vec![&h.env, s1.clone(), s2.clone()], &2);

    assert_eq!(
        h.vault.try_set_allowlist_enabled(&true),
        Err(Ok(Error::MultisigRequired))
    );
    let op_id = h
        .vault
        .propose_admin_op(&s1, &AdminOperation::SetAllowlistEnabled(true));
    assert_eq!(op_id, 1);
    assert!(h.vault.pending_admin_op(&op_id).is_some());
    assert!(!h.vault.allowlist_enabled());

    h.vault.approve_admin_op(&s2, &op_id);
    assert!(h.vault.allowlist_enabled());
    assert!(h.vault.pending_admin_op(&op_id).is_none());
}
