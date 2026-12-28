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
use soroban_sdk::{testutils::Address as _, Address, Env, String, Symbol};

#[test]
fn every_address_argument_refuses_the_zero_address() {
    let env = Env::default();
    env.mock_all_auths();
    let real = Address::generate(&env);
    let id = env.register(PlanRegistry, (Address::generate(&env),));
    let c = PlanRegistryClient::new(&env, &id);
    for strkey in [ZERO_ACCOUNT_STRKEY, ZERO_CONTRACT_STRKEY] {
        let zero = Address::from_str(&env, strkey);
        assert!(
            matches!(
                c.try_set_subscription_contract(&zero),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_subscription_contract accepted a zero `subscription` ({strkey})"
        );
        assert!(
            matches!(
                c.try_create_plan(
                    &zero,
                    &soroban_sdk::vec![&env, real.clone()],
                    &0i128,
                    &0u64,
                    &String::from_str(&env, ""),
                    &String::from_str(&env, ""),
                    &0u32,
                    &Symbol::new(&env, "x"),
                    &String::from_str(&env, ""),
                    &0u64,
                    &0u32,
                    &None::<Address>,
                    &0u32,
                    &None::<u32>
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "create_plan accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_create_plans(&zero, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::InvalidAddress))
            ),
            "create_plans accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_name(&zero, &0u64, &String::from_str(&env, "")),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_name accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_categories(&zero, &0u64, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_categories accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_partial_charge(&zero, &0u64, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_partial_charge accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_max_subscribers(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_max_subscribers accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_trial_period(&zero, &0u64, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_trial_period accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_setup_fee(&zero, &0u64, &0i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_setup_fee accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_fee_bps(&zero, &0u64, &Some(50u32)),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_fee_bps accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_delete_plan(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "delete_plan accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_active(&zero, &0u64, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_active accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_soft_delete_plan(&zero, &0u64, &String::from_str(&env, "")),
                Err(Ok(Error::InvalidAddress))
            ),
            "soft_delete_plan accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_charges_paused(&zero, &0u64, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_charges_paused accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_paused(&zero, &0u64, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_paused accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_grace_period(&zero, &0u64, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_grace_period accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_pre_charge_notice(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_pre_charge_notice accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_minimum_commitment(&zero, &0u64, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_minimum_commitment accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_expiry(&zero, &0u64, &None::<u32>),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_expiry accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_plan_metadata(
                    &zero,
                    &0u64,
                    &PlanMetadata {
                        name_hash: None,
                        description_hash: None,
                        image_hash: None,
                    }
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_plan_metadata accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_successor(&zero, &0u64, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_successor accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_profile(
                    &zero,
                    &String::from_str(&env, ""),
                    &String::from_str(&env, "")
                ),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_profile accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(c.try_profile(&zero), Err(Ok(Error::InvalidAddress))),
            "profile accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deactivate_page(&zero, &0u32, &0u32),
                Err(Ok(Error::InvalidAddress))
            ),
            "deactivate_page accepted a zero `merchant` ({strkey})"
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
                c.try_propose_plan_owner(&zero, &0u64, &real),
                Err(Ok(Error::InvalidAddress))
            ),
            "propose_plan_owner accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_propose_plan_owner(&real, &0u64, &zero),
                Err(Ok(Error::InvalidAddress))
            ),
            "propose_plan_owner accepted a zero `new_owner` ({strkey})"
        );
        assert!(
            matches!(
                c.try_create_plan_from_template(&zero, &1u64, &real, &1_000i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "create_plan_from_template accepted a zero `merchant` ({strkey})"
        );
        assert!(
            matches!(
                c.try_create_plan_from_template(&real, &1u64, &zero, &1_000i128),
                Err(Ok(Error::InvalidAddress))
            ),
            "create_plan_from_template accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_accept_plan_owner(&zero, &0u64),
                Err(Ok(Error::InvalidAddress))
            ),
            "accept_plan_owner accepted a zero `new_owner` ({strkey})"
        );
    }
}
#[test]
#[should_panic(expected = "Error(Contract, #127)")]
fn constructor_refuses_a_zero_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(PlanRegistry, (zero.clone(),));
}
