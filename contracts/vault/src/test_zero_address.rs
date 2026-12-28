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
        Vault,
        (
            Address::generate(&env),
            10_000u32,
            0u32,
            soroban_sdk::Vec::<Address>::new(&env),
            0u32,
            0u64,
        ),
    );
    let c = VaultClient::new(&env, &id);
    for strkey in [ZERO_ACCOUNT_STRKEY, ZERO_CONTRACT_STRKEY] {
        let zero = Address::from_str(&env, strkey);
        assert!(
            matches!(c.try_set_subscription(&zero), Err(Ok(Error::ZeroAddress))),
            "set_subscription accepted a zero `subscription` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_token_allowed(&zero, &false),
                Err(Ok(Error::InvalidAddress))
            ),
            "set_token_allowed accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_deposit_cap(&zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_deposit_cap accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_deposit_cap(&real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_deposit_cap accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deposit(&zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "deposit accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deposit(&real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "deposit accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_operator(&zero, &None::<Address>),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_operator accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_operator(&real, &Some(zero.clone())),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_operator accepted a zero `operator` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deposit_for(&zero, &real, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "deposit_for accepted a zero `operator` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deposit_for(&real, &zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "deposit_for accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_deposit_for(&real, &real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "deposit_for accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_min_balance(&zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_min_balance accepted a zero `admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_snapshot_interval(&zero, &0u32),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_snapshot_interval accepted a zero `admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw(&zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw(&real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw_to(&zero, &real, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw_to accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw_to(&real, &zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw_to accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw_to(&real, &real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw_to accepted a zero `to` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw_all(&zero, &real),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw_all accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_withdraw_all(&real, &zero),
                Err(Ok(Error::ZeroAddress))
            ),
            "withdraw_all accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_sweep_dust(&zero, &real, &100i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "sweep_dust accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_sweep_dust(&real, &zero, &100i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "sweep_dust accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_withdrawal_cosigner(&zero, &real),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_withdrawal_cosigner accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_withdrawal_cosigner(&real, &zero),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_withdrawal_cosigner accepted a zero `cosigner` ({strkey})"
        );
        assert!(
            matches!(
                c.try_remove_withdrawal_cosigner(&zero),
                Err(Ok(Error::ZeroAddress))
            ),
            "remove_withdrawal_cosigner accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_large_withdrawal_threshold(&zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_large_withdrawal_threshold accepted a zero `admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit(&zero, &real, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit(&real, &zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit(&real, &real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit accepted a zero `to` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_mandate(&zero, &real, &0u64, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_mandate accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_mandate(&real, &zero, &0u64, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_mandate accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_mandate(&real, &real, &0u64, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_mandate accepted a zero `to` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split(&zero, &real, &real, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split(&real, &zero, &real, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split(&real, &real, &zero, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split accepted a zero `to_a` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split(&real, &real, &real, &0i128, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split accepted a zero `to_b` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split_mandate(&zero, &real, &0u64, &real, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split_mandate accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split_mandate(&real, &zero, &0u64, &real, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split_mandate accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split_mandate(&real, &real, &0u64, &zero, &0i128, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split_mandate accepted a zero `to_a` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_split_mandate(&real, &real, &0u64, &real, &0i128, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_split_mandate accepted a zero `to_b` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_multi_mandate(&zero, &real, &0u64, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_multi_mandate accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_debit_multi_mandate(&real, &zero, &0u64, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::ZeroAddress))
            ),
            "debit_multi_mandate accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_reserve(&zero, &real, &0u64, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_reserve accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_reserve(&real, &zero, &0u64, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_reserve accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_reserves(&zero, &real, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_reserves accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_reserves(&real, &zero, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_reserves accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_balances(&zero, &soroban_sdk::vec![&env, real.clone()]),
                Err(Ok(Error::ZeroAddress))
            ),
            "balances accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_balances(&real, &soroban_sdk::vec![&env, zero.clone()]),
                Err(Ok(Error::ZeroAddress))
            ),
            "balances accepted a zero `tokens` ({strkey})"
        );
        assert!(
            matches!(
                c.try_top_up_target(&zero, &real, &0u64, &0i128, &0u32),
                Err(Ok(Error::ZeroAddress))
            ),
            "top_up_target accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_top_up_target(&real, &zero, &0u64, &0i128, &0u32),
                Err(Ok(Error::ZeroAddress))
            ),
            "top_up_target accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(c.try_propose_admin(&zero), Err(Ok(Error::ZeroAddress))),
            "propose_admin accepted a zero `new_admin` ({strkey})"
        );
        assert!(
            matches!(c.try_accept_admin(&zero), Err(Ok(Error::ZeroAddress))),
            "accept_admin accepted a zero `new_admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_spend_limit(&zero, &real, &0i128, &0u64),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_spend_limit accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_spend_limit(&real, &zero, &0i128, &0u64),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_spend_limit accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_emergency_withdraw(&zero, &real),
                Err(Ok(Error::ZeroAddress))
            ),
            "emergency_withdraw accepted a zero `subscriber` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_low_balance_threshold(&zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_low_balance_threshold accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_low_balance_threshold(&real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_low_balance_threshold accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_emergency_withdraw(&real, &zero),
                Err(Ok(Error::ZeroAddress))
            ),
            "emergency_withdraw accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_allowed_tokens(&zero, &soroban_sdk::Vec::new(&env)),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_allowed_tokens accepted a zero `admin` ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_allowed_tokens(&real, &soroban_sdk::vec![&env, zero.clone()]),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_allowed_tokens accepted a zero token ({strkey})"
        );
        assert!(
            matches!(
                c.try_set_trusted_vault(&zero, &true),
                Err(Ok(Error::ZeroAddress))
            ),
            "set_trusted_vault accepted a zero `vault` ({strkey})"
        );
        assert!(
            matches!(
                c.try_transfer_between_vaults(&zero, &real, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "transfer_between_vaults accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_transfer_between_vaults(&real, &zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "transfer_between_vaults accepted a zero `token` ({strkey})"
        );
        assert!(
            matches!(
                c.try_transfer_between_vaults(&real, &real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "transfer_between_vaults accepted a zero `to_vault` ({strkey})"
        );
        assert!(
            matches!(
                c.try_credit_from_vault(&zero, &real, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "credit_from_vault accepted a zero `from_vault` ({strkey})"
        );
        assert!(
            matches!(
                c.try_credit_from_vault(&real, &zero, &real, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "credit_from_vault accepted a zero `user` ({strkey})"
        );
        assert!(
            matches!(
                c.try_credit_from_vault(&real, &real, &zero, &0i128),
                Err(Ok(Error::ZeroAddress))
            ),
            "credit_from_vault accepted a zero `token` ({strkey})"
        );
    }
}
#[test]
#[should_panic(expected = "Error(Contract, #217)")]
fn constructor_refuses_a_zero_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let zero = Address::from_str(&env, ZERO_ACCOUNT_STRKEY);
    env.register(
        Vault,
        (
            zero.clone(),
            10_000u32,
            0u32,
            soroban_sdk::Vec::<Address>::new(&env),
            0u32,
            0u64,
        ),
    );
}
