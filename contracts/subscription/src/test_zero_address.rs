//! Every entry point that takes an `Address` and returns a `Result` refuses
//! the zero address with a typed error before doing anything else (#442).
//!
//! The check runs first, so every other argument here is a placeholder: a
//! call reaches the check whatever state the contract is in. The cases are
//! generated from the entry points' own signatures, one per address argument,
//! and each runs for both zero strkeys. Arguments validated deeper than the
//! entry point (plan tokens and payouts, debit legs) have their own tests in
//! `test.rs`.
#![cfg(test)]
extern crate std;

use super::*;
use payflow_common::{ZERO_ACCOUNT_STRKEY, ZERO_CONTRACT_STRKEY};
use soroban_sdk::{testutils::Address as _, Address, Env};

#[test]
fn every_address_argument_refuses_the_zero_address() {
    let env = Env::default();
    env.mock_all_auths();
    let real = Address::generate(&env);
    let id = env.register(
        Subscription,
        (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            100u32,
            Address::generate(&env),
            51_840u32,
        ),
    );
    let c = SubscriptionClient::new(&env, &id);
    for strkey in [ZERO_ACCOUNT_STRKEY, ZERO_CONTRACT_STRKEY] {
        let zero = Address::from_str(&env, strkey);
        assert!(
            matches!(
                c.try_subscribe(&zero, &0u64, &real, &0u32, &0i128, &None::<Address>),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe(&real, &0u64, &zero, &0u32, &0i128, &None::<Address>),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe(&real, &0u64, &real, &0u32, &0i128, &Some(zero.clone())),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe accepted a zero `referrer` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_id(
                    &zero,
                    &0u64,
                    &real,
                    &0u64,
                    &0u32,
                    &0i128,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_id accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_id(
                    &real,
                    &0u64,
                    &zero,
                    &0u64,
                    &0u32,
                    &0i128,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_id accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_id(
                    &real,
                    &0u64,
                    &real,
                    &0u64,
                    &0u32,
                    &0i128,
                    &Some(zero.clone())
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_id accepted a zero `referrer` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_deposit(
                    &zero,
                    &0u64,
                    &real,
                    &0u32,
                    &0i128,
                    &0i128,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_deposit accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_deposit(
                    &real,
                    &0u64,
                    &zero,
                    &0u32,
                    &0i128,
                    &0i128,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_deposit accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_with_deposit(
                    &real,
                    &0u64,
                    &real,
                    &0u32,
                    &0i128,
                    &0i128,
                    &Some(zero.clone())
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_with_deposit accepted a zero `referrer` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_at(
                    &zero,
                    &0u64,
                    &real,
                    &0u32,
                    &0i128,
                    &0u64,
                    &None,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_at accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_at(
                    &real,
                    &0u64,
                    &zero,
                    &0u32,
                    &0i128,
                    &0u64,
                    &None,
                    &None::<Address>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_at accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_subscribe_at(
                    &real,
                    &0u64,
                    &real,
                    &0u32,
                    &0i128,
                    &0u64,
                    &None,
                    &Some(zero.clone())
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "subscribe_at accepted a zero `referrer` ({strkey})"
        );
        assert!(
            matches!(c.try_charge(&zero, &0u64), Err(Ok(Error::InvalidAddress))),
            "charge accepted a zero `keeper` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_extra_charge_cap(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_extra_charge_cap accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_charge_extra(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "charge_extra accepted a zero `keeper` ({strkey})"
        );
        assert!(
            matches!(
                c.try_upgrade(&zero, &0u64, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "upgrade accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(c.try_cancel(&zero, &0u64), Err(Ok(Error::InvalidAddress))),
            "cancel accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_cancel_with_reason(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "cancel_with_reason accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_propose_mandate_owner(&zero, &0u64, &real, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "propose_mandate_owner accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_propose_mandate_owner(&real, &0u64, &zero, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "propose_mandate_owner accepted a zero `new_subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_transfer_mandate(&zero, &real, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "transfer_mandate accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_transfer_mandate(&real, &zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "transfer_mandate accepted a zero `new_subscriber` ({strkey})"
        );
        let batch = |last: &Address| soroban_sdk::vec![&env, real.clone(), last.clone()];
        let other = Address::generate(&env);
        for (subscribers, token, referrer, argument) in [
            (batch(&zero), &real, None, "subscriber"),
            (batch(&other), &zero, None, "token"),
            (batch(&other), &real, Some(zero.clone()), "referrer"),
        ] {
            assert!(
                matches!(
                    c.try_subscribe_batch(&subscribers, &0u64, token, &0u32, &0i128, &referrer),
                    Err(Ok(Error::InvalidAddress))
                ),
                "subscribe_batch accepted a zero `{argument}` ({strkey})"
            );
        }
        assert!(
            matches!(
                c.try_accept_mandate_owner(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "accept_mandate_owner accepted a zero `new_subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_end_mandate(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "end_mandate accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_delete_mandate(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "delete_mandate accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_paused(&zero, &0u64, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_paused accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_pause_until(&zero, &0u64, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "pause_until accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_refund(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "refund accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_seats(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_seats accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_cancel_plan_mandates(
                    &0u64,
                    &zero,
                    &soroban_sdk::vec![&env, real.clone()],
                    &0u64
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "cancel_plan_mandates accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_cancel_plan_mandates(
                    &0u64,
                    &real,
                    &soroban_sdk::vec![&env, zero.clone()],
                    &0u64
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "cancel_plan_mandates accepted a zero `tokens` ({strkey})"
        );
        assert!(
            matches!(
                c.try_simulate_charge(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "simulate_charge accepted a zero `keeper` ({strkey})"
        );
        assert!(
            matches!(
                c.try_cancel_page(&zero, &0u32, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "cancel_page accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_committed_per_period(&zero, &real, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "committed_per_period accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_committed_per_period(&real, &zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "committed_per_period accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_max_charges(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_max_charges accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(c.try_propose_admin(&zero), Err(Ok(Error::InvalidAddress))),
            "propose_admin accepted a zero `new_admin` ({strkey})"
        );
        assert!(
            matches!(c.try_accept_admin(&zero), Err(Ok(Error::InvalidAddress))),
            "accept_admin accepted a zero `new_admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_attach_discount(&zero, &0u64, &0u32, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "attach_discount accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_report_usage(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "report_usage accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_spend_limit(&zero, &0u64, &0i128, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_spend_limit accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_dispute_charge(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "dispute_charge accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_resolve_dispute(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "resolve_dispute accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_dispute_timeout(&zero, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_dispute_timeout accepted a zero `admin` ({strkey})"
        );
    }
}
#[test]
#[should_panic(expected = "Error(Contract, #347)")]
fn constructor_refuses_a_zero_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(
        Subscription,
        (
            zero.clone(),
            Address::generate(&env),
            Address::generate(&env),
            100u32,
            Address::generate(&env),
            51_840u32,
        ),
    );
}
#[test]
#[should_panic(expected = "Error(Contract, #347)")]
fn constructor_refuses_a_zero_plan_registry() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(
        Subscription,
        (
            Address::generate(&env),
            zero.clone(),
            Address::generate(&env),
            100u32,
            Address::generate(&env),
            51_840u32,
        ),
    );
}
#[test]
#[should_panic(expected = "Error(Contract, #347)")]
fn constructor_refuses_a_zero_vault() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(
        Subscription,
        (
            Address::generate(&env),
            Address::generate(&env),
            zero.clone(),
            100u32,
            Address::generate(&env),
            51_840u32,
        ),
    );
}
#[test]
#[should_panic(expected = "Error(Contract, #347)")]
fn constructor_refuses_a_zero_fee_to() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(
        Subscription,
        (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            100u32,
            zero.clone(),
            51_840u32,
        ),
    );
}
