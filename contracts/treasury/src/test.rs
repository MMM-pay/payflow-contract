#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Event as _, IntoVal, Symbol,
};

struct Setup<'a> {
    env: Env,
    treasury: TreasuryClient<'a>,
    governance: Address,
    token: Address,
    token_client: TokenClient<'a>,
}

/// A treasury holding 10_000 units of fees, as if collected from charges.
fn setup() -> Setup<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let governance = Address::generate(&env);
    let treasury_id = env.register(Treasury, (governance.clone(),));
    let treasury = TreasuryClient::new(&env, &treasury_id);

    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    // Fees arrive as plain token transfers from the vault.
    StellarAssetClient::new(&env, &token).mint(&treasury_id, &10_000);

    Setup {
        token_client: TokenClient::new(&env, &token),
        env,
        treasury,
        governance,
        token,
    }
}

#[test]
fn constructor_records_governance() {
    let s = setup();
    assert_eq!(s.treasury.governance(), s.governance);
    assert_eq!(s.treasury.balance(&s.token), 10_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #5003)")]
fn constructor_rejects_self_governance() {
    let env = Env::default();
    let id = Address::generate(&env);
    env.register_at(&id, Treasury, (id.clone(),));
}

#[test]
fn governance_withdraws_fees() {
    let s = setup();
    let to = Address::generate(&s.env);
    s.treasury.withdraw(&s.token, &to, &2_500);

    assert_eq!(
        s.env.auths(),
        std::vec![(
            s.governance.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    s.treasury.address.clone(),
                    Symbol::new(&s.env, "withdraw"),
                    (s.token.clone(), to.clone(), 2_500i128).into_val(&s.env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
    assert_eq!(s.token_client.balance(&to), 2_500);
    assert_eq!(s.treasury.balance(&s.token), 7_500);
}

#[test]
fn withdraw_emits_withdrawn() {
    let s = setup();
    let to = Address::generate(&s.env);
    s.treasury.withdraw(&s.token, &to, &1_000);

    let event = Withdrawn {
        token: s.token.clone(),
        to: to.clone(),
        amount: 1_000,
        remaining: 9_000,
    };
    let events = s.env.events().all();
    let last = events.events().last().unwrap().clone();
    assert_eq!(last, event.to_xdr(&s.env, &s.treasury.address));
}

#[test]
fn withdraw_requires_governance_auth() {
    let s = setup();
    // Drop the blanket mock: the call must carry governance's authorization.
    s.env.set_auths(&[]);
    let to = Address::generate(&s.env);
    assert!(s.treasury.try_withdraw(&s.token, &to, &1).is_err());
    assert_eq!(s.treasury.balance(&s.token), 10_000);
}

#[test]
fn withdraw_rejects_non_positive_amounts() {
    let s = setup();
    let to = Address::generate(&s.env);
    assert_eq!(
        s.treasury.try_withdraw(&s.token, &to, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.treasury.try_withdraw(&s.token, &to, &-1),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn withdraw_rejects_the_treasury_as_recipient() {
    let s = setup();
    let this = s.treasury.address.clone();
    assert_eq!(
        s.treasury.try_withdraw(&s.token, &this, &1),
        Err(Ok(Error::InvalidAddress))
    );
}

#[test]
fn withdraw_rejects_more_than_the_balance() {
    let s = setup();
    let to = Address::generate(&s.env);
    assert_eq!(
        s.treasury.try_withdraw(&s.token, &to, &10_001),
        Err(Ok(Error::InsufficientBalance))
    );
    // The whole balance is fine.
    s.treasury.withdraw(&s.token, &to, &10_000);
    assert_eq!(s.treasury.balance(&s.token), 0);
}

#[test]
fn error_codes_are_in_the_treasury_range() {
    use payflow_shared::{ErrorCode, ErrorDomain};
    for error in [
        Error::NotInitialized,
        Error::InvalidAmount,
        Error::InvalidAddress,
        Error::InsufficientBalance,
    ] {
        let code = ErrorCode::from(error);
        assert_eq!(code.domain(), Some(ErrorDomain::Treasury));
    }
}
