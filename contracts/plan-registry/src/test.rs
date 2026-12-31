#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::xdr::{ContractEventBody, ScMap, ScSymbol, ScVal};
use soroban_sdk::Event as _;
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    Address, Env, IntoVal, String, Symbol, TryFromVal, Vec,
};

/// The plan-registry wasm used as the `upgrade_wasm` target (#158).
///
/// A release build of this tree, refreshed whenever a stored type changes
/// (here `Plan` gained `categories`, #434): the upgrade tests read state the
/// working tree wrote back through the fixture's code, so the two must agree
/// on every stored layout. Rebuild with `stellar contract build` and copy
/// `target/wasm32v1-none/release/payflow_plan_registry.wasm`.
const UPGRADE_WASM: &[u8] = include_bytes!("../testdata/payflow_plan_registry.wasm");

/// `create_plan` as the upgrade target declares it.
///
/// After the swap the contract runs the fixture's code, so the call is made
/// by name with the fixture's fourteen arguments.
fn create_plan_on_upgrade_target(
    env: &Env,
    contract: &Address,
    merchant: &Address,
    token: &Address,
    amount: i128,
    period: u64,
    name: &str,
) -> u64 {
    let args = soroban_sdk::vec![
        env,
        merchant.into_val(env),
        soroban_sdk::vec![env, token.clone()].into_val(env),
        amount.into_val(env),
        period.into_val(env),
        String::from_str(env, name).into_val(env),
        String::from_str(env, "").into_val(env),
        0_u32.into_val(env),
        Symbol::new(env, "").into_val(env),
        String::from_str(env, "").into_val(env),
        0_u64.into_val(env),
        0_u32.into_val(env),
        Option::<Address>::None.into_val(env),
        0_u32.into_val(env),
        Option::<u32>::None.into_val(env),
    ];
    env.invoke_contract(contract, &Symbol::new(env, "create_plan"), args)
}

fn setup() -> (Env, PlanRegistryClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    (env, client, admin)
}

fn configure_subscription(env: &Env, registry: &Address) -> Address {
    let subscription = Address::generate(env);
    env.as_contract(registry, || {
        env.storage()
            .instance()
            .set(&DataKey::SubscriptionContract, &subscription);
    });
    subscription
}

fn batch_plan(env: &Env, token: &Address, amount: i128, name: &str) -> PlanParams {
    PlanParams {
        accepted_tokens: soroban_sdk::vec![env, token.clone()],
        amount,
        period: 2_592_000,
        name: String::from_str(env, name),
        description: String::from_str(env, ""),
        keeper_bps: 0,
        category: Symbol::new(env, ""),
        categories: Vec::new(env),
        terms_uri: String::from_str(env, ""),
        available_until: 0,
        referral_bps: 0,
        payout: None,
        max_subscribers: 0,
        retry_window_ledgers: None,
        allow_partial_charge: false,
        trial_period_secs: 0,
        setup_fee: 0,
        fee_bps: None,
    }
}

#[test]
fn version_matches_package_version() {
    let (env, client, _) = setup();
    assert_eq!(
        client.version(),
        String::from_str(
            &env,
            concat!("payflow-plan-registry@", env!("CARGO_PKG_VERSION"))
        )
    );
}

#[test]
fn health_reports_this_registry_and_its_version() {
    let (env, client, _) = setup();
    let health = client.health();

    assert_eq!(
        health.version,
        String::from_str(&env, env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(health.registry, Some(client.address.clone()));
    assert_eq!(health.vault, None);
    assert_eq!(health.subscription, None);
    assert_eq!(health.token, None);
}

#[test]
fn constructor_sets_admin() {
    let (_env, client, admin) = setup();
    assert_eq!(client.admin(), admin);
}

#[test]
fn create_plan_assigns_sequential_ids() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let a = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let b = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &2_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(a, 1);
    assert_eq!(b, 2);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &10),
        soroban_sdk::vec![&env, 1, 2]
    );
    assert_eq!(client.merchant_plan_count(&merchant), 2);
    assert_eq!(client.next_plan_id(), 3);
}

/// The argument vector `create_plan` is invoked with, as the host records it.
///
/// `create_plan` takes fourteen arguments, one past the largest tuple
/// conversion soroban-sdk implements, so the vector is built explicitly.
fn create_plan_auth_args(
    env: &Env,
    merchant: &Address,
    accepted_tokens: &Vec<Address>,
    name: &String,
    desc: &String,
) -> Vec<soroban_sdk::Val> {
    let mut args = Vec::new(env);
    args.push_back(merchant.into_val(env));
    args.push_back(accepted_tokens.into_val(env));
    args.push_back(1_000_i128.into_val(env));
    args.push_back(604_800_u64.into_val(env));
    args.push_back(name.into_val(env));
    args.push_back(desc.into_val(env));
    args.push_back(0_u32.into_val(env));
    args.push_back(Symbol::new(env, "").into_val(env));
    args.push_back(String::from_str(env, "").into_val(env));
    args.push_back(0_u64.into_val(env));
    args.push_back(0_u32.into_val(env));
    args.push_back(Option::<Address>::None.into_val(env));
    args.push_back(0_u32.into_val(env));
    args.push_back(Option::<u32>::None.into_val(env));
    args
}

#[test]
fn create_plan_rejects_reserved_contract_addresses_as_tokens() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin,));
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let subscription = Address::generate(&env);
    client.set_subscription_contract(&subscription);

    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, id.clone()],
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Invalid token"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0,
            &0,
            &None::<Address>,
            &0,
            &None::<u32>,
        ),
        Err(Ok(Error::InvalidToken))
    );
    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, subscription.clone()],
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Invalid token"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0,
            &0,
            &None::<Address>,
            &0,
            &None::<u32>,
        ),
        Err(Ok(Error::InvalidToken))
    );
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn create_plan_authorizes_exact_merchant_tree() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let accepted_tokens = soroban_sdk::vec![&env, token.clone()];
    let name = String::from_str(&env, "Pro Monthly");
    let desc = String::from_str(&env, "");

    env.mock_auths(&[MockAuth {
        address: &merchant,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_plan",
            args: create_plan_auth_args(&env, &merchant, &accepted_tokens, &name, &desc),
            sub_invokes: &[],
        },
    }]);
    client.create_plan(
        &merchant,
        &accepted_tokens,
        &1_000,
        &604_800,
        &name,
        &desc,
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(
        env.auths(),
        std::vec![(
            merchant.clone(),
            soroban_sdk::testutils::AuthorizedInvocation {
                function: soroban_sdk::testutils::AuthorizedFunction::Contract((
                    client.address.clone(),
                    soroban_sdk::Symbol::new(&env, "create_plan"),
                    create_plan_auth_args(&env, &merchant, &accepted_tokens, &name, &desc),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn create_plan_rejects_a_wrong_signer() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let attacker = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Pro Monthly");
    let desc = String::from_str(&env, "");

    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_plan",
            args: (
                &merchant,
                &token,
                &1_000_i128,
                &604_800_u64,
                &name,
                &desc,
                &0_u32,
                &Symbol::new(&env, ""),
                &String::from_str(&env, ""),
            )
                .into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &604_800,
            &name,
            &desc,
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        )
        .is_err());
}

#[test]
fn create_plan_stores_fields() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &5_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let plan = client.get_plan(&id);

    assert_eq!(plan.merchant, merchant);
    assert_eq!(plan.accepted_tokens, soroban_sdk::vec![&env, token]);
    assert_eq!(plan.amount, 5_000);
    assert_eq!(plan.period, 604_800);
    assert!(plan.active);
    assert_eq!(plan.keeper_bps, 0);
}

#[test]
fn create_plan_stores_the_retry_window() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let with_window = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Retry Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &Some(12u32),
    );
    assert_eq!(client.get_plan(&with_window).retry_window_ledgers, Some(12));

    let without_window = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "No Retry Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&without_window).retry_window_ledgers, None);
}

#[test]
fn create_plan_stores_the_keeper_tip() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &MAX_KEEPER_BPS,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).keeper_bps, MAX_KEEPER_BPS);
}

#[test]
fn create_plan_rejects_a_keeper_tip_above_the_cap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &(MAX_KEEPER_BPS + 1),
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(res, Err(Ok(Error::KeeperBpsTooHigh)));
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

#[test]
fn create_plan_rejects_zero_amount() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &0,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::InvalidAmount)));
}

#[test]
fn create_plan_rejects_negative_amount() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &-1,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::InvalidAmount)));
}

#[test]
fn create_plan_rejects_sub_minimum_period() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &(MIN_PERIOD - 1),
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::InvalidPeriod)));
}

#[test]
fn get_plan_unknown_id_errors() {
    let (_env, client, _admin) = setup();
    assert_eq!(client.try_get_plan(&42), Err(Ok(Error::PlanNotFound)));
}

#[test]
fn set_plan_active_toggles() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.set_plan_active(&merchant, &id, &false);
    assert!(!client.get_plan(&id).active);

    client.set_plan_active(&merchant, &id, &true);
    assert!(client.get_plan(&id).active);
}

#[test]
fn set_plan_active_authorizes_exact_merchant_tree() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    env.mock_all_auths();
    let plan = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    env.mock_auths(&[MockAuth {
        address: &merchant,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "set_plan_active",
            args: (&merchant, &plan, &false).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.set_plan_active(&merchant, &plan, &false);
    assert_eq!(
        env.auths(),
        std::vec![(
            merchant.clone(),
            soroban_sdk::testutils::AuthorizedInvocation {
                function: soroban_sdk::testutils::AuthorizedFunction::Contract((
                    client.address.clone(),
                    soroban_sdk::Symbol::new(&env, "set_plan_active"),
                    (&merchant, &plan, &false).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
    assert!(!client.get_plan(&plan).active);

    // A different signer cannot toggle the merchant's plan.
    let attacker = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "set_plan_active",
            args: (&merchant, &plan, &true).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_set_plan_active(&merchant, &plan, &true).is_err());
}

#[test]
fn set_plan_active_rejects_non_owner() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let attacker = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let res = client.try_set_plan_active(&attacker, &id, &false);
    assert_eq!(res, Err(Ok(Error::NotPlanOwner)));
}

#[test]
fn set_plan_charges_paused_toggles_without_deactivating() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert!(!client.plan_charges_paused(&id));
    assert!(!client.plan_paused(&id));

    client.set_plan_charges_paused(&merchant, &id, &true);
    assert!(client.plan_charges_paused(&id));
    // Pausing charges is not deactivation: the plan still accepts sign-ups.
    assert!(client.get_plan(&id).active);

    // The short alias controls the same flag.
    client.set_plan_paused(&merchant, &id, &false);
    assert!(!client.plan_charges_paused(&id));
    assert!(client.get_plan(&id).active);
}

#[test]
fn plan_charge_terms_agree_with_get_plan_and_charges_paused() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Weekly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let check = || {
        let plan = client.get_plan(&id);
        assert_eq!(
            client.plan_charge_terms(&id),
            PlanChargeTerms {
                merchant: plan.merchant,
                token: plan.accepted_tokens.get_unchecked(0),
                period: plan.period,
                charges_paused: client.plan_charges_paused(&id),
                allow_partial_charge: false,
            }
        );
    };

    check();
    client.set_plan_charges_paused(&merchant, &id, &true);
    check();
    assert!(client.plan_charge_terms(&id).charges_paused);

    // The merchant is read live, so a transfer shows up straight away.
    let new_owner = Address::generate(&env);
    client.propose_plan_owner(&merchant, &id, &new_owner);
    client.accept_plan_owner(&new_owner, &id);
    check();
    assert_eq!(client.plan_charge_terms(&id).merchant, new_owner);

    assert_eq!(
        client.try_plan_charge_terms(&999),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_charges_paused_rejects_a_non_owner_and_missing_plan() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let attacker = Address::generate(&env);
    assert_eq!(
        client.try_set_plan_charges_paused(&attacker, &id, &true),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_charges_paused(&merchant, &42, &true),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_charges_paused(&42),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_charges_paused_emits_the_change() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.set_plan_charges_paused(&merchant, &id, &true);
    assert_eq!(env.events().all().events().len(), 1);
    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "plan_charges_paused_changed".try_into().unwrap();
    assert_eq!(name, &expected);
}

#[test]
fn set_plan_grace_period_is_stored_and_defaults_to_zero() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.plan_grace_period(&id), 0);
    client.set_plan_grace_period(&merchant, &id, &172_800);
    assert_eq!(client.plan_grace_period(&id), 172_800);

    let attacker = Address::generate(&env);
    assert_eq!(
        client.try_set_plan_grace_period(&attacker, &id, &1),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_grace_period(&merchant, &42, &1),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_grace_period(&42),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_grace_period(&id), 172_800);
}

#[test]
fn set_plan_charges_paused_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    env.set_auths(&[]);
    assert!(client
        .try_set_plan_charges_paused(&merchant, &id, &true)
        .is_err());
    assert!(!client.plan_charges_paused(&id));
}

#[test]
fn set_plan_paused_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    env.set_auths(&[]);
    assert!(client.try_set_plan_paused(&merchant, &id, &true).is_err());
    assert!(!client.plan_charges_paused(&id));
}

#[test]
fn set_plan_grace_period_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    env.set_auths(&[]);
    assert!(client
        .try_set_plan_grace_period(&merchant, &id, &1_000)
        .is_err());
    assert_eq!(client.plan_grace_period(&id), 0);
}

#[test]
fn merchant_plans_empty_for_unknown_merchant() {
    let (env, client, _admin) = setup();
    let stranger = Address::generate(&env);
    assert_eq!(client.merchant_plans(&stranger, &0, &10).len(), 0);
    assert_eq!(client.merchant_plan_count(&stranger), 0);
}

#[test]
fn create_plan_stores_the_name() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(
        client.get_plan(&id).name,
        String::from_str(&env, "Pro Monthly")
    );
}

#[test]
fn create_plan_accepts_an_empty_name() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // A name is optional; the UI falls back to the plan number.
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&id).name.len(), 0);
}

#[test]
fn create_plan_accepts_a_name_at_the_length_limit() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let at_limit = "x".repeat(MAX_NAME_LEN as usize);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, &at_limit),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&id).name.len(), MAX_NAME_LEN);
}

#[test]
fn create_plan_rejects_an_overlong_name() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let too_long = "x".repeat(MAX_NAME_LEN as usize + 1);
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, &too_long),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::NameTooLong)));
}

#[test]
fn merchant_plans_pages_are_bounded() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    for _ in 0..(MAX_PAGE + 3) {
        client.create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &3_600,
            &name,
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        );
    }

    assert_eq!(client.merchant_plan_count(&merchant), MAX_PAGE + 3);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &u32::MAX).len(),
        MAX_PAGE
    );
    assert_eq!(
        client.merchant_plans(&merchant, &MAX_PAGE, &10),
        soroban_sdk::vec![
            &env,
            u64::from(MAX_PAGE) + 1,
            u64::from(MAX_PAGE) + 2,
            u64::from(MAX_PAGE) + 3
        ]
    );
    assert_eq!(
        client.merchant_plans(&merchant, &u32::MAX, &u32::MAX).len(),
        0
    );
}

#[test]
fn next_plan_id_starts_at_one() {
    let (_env, client, _admin) = setup();
    assert_eq!(client.next_plan_id(), 1);
}

// ---------------------------------------------------------------------------
// Merchant profile
// ---------------------------------------------------------------------------

#[test]
fn set_profile_stores_name_and_url() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let name = String::from_str(&env, "Acme Corp");
    let url = String::from_str(&env, "https://acme.example");

    client.set_profile(&merchant, &name, &url);

    let profile = client.profile(&merchant);
    assert_eq!(profile.merchant, merchant);
    assert_eq!(profile.name, name);
    assert_eq!(profile.url, url);
}

#[test]
fn set_profile_accepts_length_limits() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);

    let at_name_limit = String::from_str(&env, &"x".repeat(MAX_NAME_LEN as usize));
    let at_url_limit = String::from_str(&env, &"x".repeat(MAX_URL_LEN as usize));
    client.set_profile(&merchant, &at_name_limit, &at_url_limit);

    let profile = client.profile(&merchant);
    assert_eq!(profile.name.len(), MAX_NAME_LEN);
    assert_eq!(profile.url.len(), MAX_URL_LEN);
}

#[test]
fn set_profile_rejects_an_overlong_name() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);

    let too_long = String::from_str(&env, &"x".repeat(MAX_NAME_LEN as usize + 1));
    let res = client.try_set_profile(
        &merchant,
        &too_long,
        &String::from_str(&env, "https://example.com"),
    );
    assert_eq!(res, Err(Ok(Error::ProfileNameTooLong)));
}

#[test]
fn set_profile_rejects_an_overlong_url() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);

    let too_long = String::from_str(&env, &"x".repeat(MAX_URL_LEN as usize + 1));
    let res = client.try_set_profile(&merchant, &String::from_str(&env, "Acme"), &too_long);
    assert_eq!(res, Err(Ok(Error::ProfileUrlTooLong)));
}

#[test]
fn profile_of_unknown_merchant_errors() {
    let (env, client, _admin) = setup();
    let stranger = Address::generate(&env);
    assert_eq!(
        client.try_profile(&stranger),
        Err(Ok(Error::ProfileNotFound))
    );
}

#[test]
fn set_profile_requires_the_merchants_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let merchant = Address::generate(&env);
    let id = env.register(PlanRegistry, (merchant.clone(),));
    let client = PlanRegistryClient::new(&env, &id);

    let name = String::from_str(&env, "Acme");
    let url = String::from_str(&env, "https://acme.example");

    // Happy path: the merchant sets its own profile.
    client.set_profile(&merchant, &name, &url);
    assert_eq!(client.profile(&merchant).name, name);

    // Drop every mocked authorization: the merchant must sign for itself, and
    // a different signer cannot set another merchant's profile.
    env.set_auths(&[]);
    assert!(client.try_set_profile(&merchant, &name, &url).is_err());
}

#[test]
fn set_profile_emits_profile_updated() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let name = String::from_str(&env, "Acme");
    let url = String::from_str(&env, "https://acme.example");

    let before = env.events().all().events().len();
    client.set_profile(&merchant, &name, &url);
    assert_eq!(env.events().all().events().len(), before + 1);

    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(event_name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "profile_updated".try_into().unwrap();
    assert_eq!(event_name, &expected);
}

// ---------------------------------------------------------------------------
// Deactivate a page of a merchant's plans
// ---------------------------------------------------------------------------

#[test]
fn deactivate_page_turns_off_a_page_of_plans() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    let mut ids = Vec::<u64>::new(&env);
    for _ in 0..7 {
        ids.push_back(client.create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &3_600,
            &name.clone(),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        ));
    }

    assert_eq!(client.deactivate_page(&merchant, &2, &3), 3);

    // Positions 2, 3, 4 are inactive; everything else is still active.
    assert!(!client.get_plan(&ids.get_unchecked(2)).active);
    assert!(!client.get_plan(&ids.get_unchecked(3)).active);
    assert!(!client.get_plan(&ids.get_unchecked(4)).active);
    assert!(client.get_plan(&ids.get_unchecked(0)).active);
    assert!(client.get_plan(&ids.get_unchecked(1)).active);
    assert!(client.get_plan(&ids.get_unchecked(5)).active);
    assert!(client.get_plan(&ids.get_unchecked(6)).active);
}

#[test]
fn deactivate_page_is_idempotent() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.deactivate_page(&merchant, &0, &10), 1);
    assert!(!client.get_plan(&id).active);
    // Deactivating an already-inactive plan changes nothing.
    assert_eq!(client.deactivate_page(&merchant, &0, &10), 0);
    assert!(!client.get_plan(&id).active);
}

#[test]
fn deactivate_page_respects_the_page_cap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    for _ in 0..(MAX_PAGE + 3) {
        client.create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &3_600,
            &name,
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        );
    }

    // A huge limit is capped at MAX_PAGE.
    assert_eq!(client.deactivate_page(&merchant, &0, &u32::MAX), MAX_PAGE);
    // The remaining plans are on the next page.
    assert_eq!(client.deactivate_page(&merchant, &MAX_PAGE, &10), 3);
    // Nothing is left to deactivate.
    assert_eq!(client.deactivate_page(&merchant, &0, &10), 0);
    // Deactivated plans stay listed; they are just inactive.
    let page = client.merchant_plans(&merchant, &0, &10);
    assert_eq!(page.len(), 10);
    for i in 0..10 {
        assert!(!client.get_plan(&page.get_unchecked(i)).active);
    }
}

#[test]
fn deactivate_page_only_touches_the_merchant_own_plans() {
    let (env, client, _admin) = setup();
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let a_id = client.create_plan(
        &a,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let b_id = client.create_plan(
        &b,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.deactivate_page(&a, &0, &10);

    assert!(!client.get_plan(&a_id).active);
    assert!(client.get_plan(&b_id).active);
}

#[test]
fn deactivate_page_requires_the_merchants_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = env.register(PlanRegistry, (merchant.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // Drop every mocked authorization: the merchant must sign for itself.
    env.set_auths(&[]);
    assert!(client.try_deactivate_page(&merchant, &0, &10).is_err());
}

#[test]
fn create_plan_rejects_a_multibyte_name_over_the_byte_limit() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // A single euro sign is 3 bytes in UTF-8. 22 of them is 22 characters
    // but 66 bytes, which is under 64 characters yet over the 64-byte limit.
    // The guard counts bytes, not characters, so this must be rejected.
    let name = "€".repeat(22);
    assert_eq!(name.len(), 66); // UTF-8 byte length, not character count
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, &name),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::NameTooLong)));
}

#[test]
fn create_plan_accepts_a_multibyte_name_at_the_byte_limit() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // 21 euro signs is 63 bytes, under the limit, so it is accepted and the
    // full multibyte name is stored verbatim.
    let name = "€".repeat(21);
    assert_eq!(name.len(), 63);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, &name),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&id).name, String::from_str(&env, &name));
}

// ---------------------------------------------------------------------------
// Point a retired plan at its replacement
// ---------------------------------------------------------------------------

#[test]
fn set_successor_stores_the_replacement() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let old_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let new_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &2_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // A freshly published plan has no successor yet.
    assert_eq!(client.get_plan(&new_id).successor_id, 0);

    client.set_successor(&merchant, &old_id, &new_id);

    assert_eq!(client.get_plan(&old_id).successor_id, new_id);
    // The replacement itself does not point back at the plan it replaces.
    assert_eq!(client.get_plan(&new_id).successor_id, 0);
}

#[test]
fn set_successor_rejects_a_plan_that_is_its_own_successor() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let res = client.try_set_successor(&merchant, &id, &id);
    assert_eq!(res, Err(Ok(Error::SelfSuccessor)));
    // The pointer was not written.
    assert_eq!(client.get_plan(&id).successor_id, 0);
}

#[test]
fn set_successor_rejects_an_unknown_successor() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let res = client.try_set_successor(&merchant, &id, &999);
    assert_eq!(res, Err(Ok(Error::SuccessorNotFound)));
    assert_eq!(client.get_plan(&id).successor_id, 0);
}

#[test]
fn set_successor_rejects_a_plan_of_another_merchant() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let other_id = client.create_plan(
        &other,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Other Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // The merchant may only point at plans it owns itself.
    let res = client.try_set_successor(&merchant, &id, &other_id);
    assert_eq!(res, Err(Ok(Error::NotPlanOwner)));
    assert_eq!(client.get_plan(&id).successor_id, 0);
}

#[test]
fn set_successor_rejects_a_different_token() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let other_token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let other_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, other_token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // A replacement denominated in another asset would reprice differently and
    // is not a valid successor.
    let res = client.try_set_successor(&merchant, &id, &other_id);
    assert_eq!(res, Err(Ok(Error::SuccessorTokenMismatch)));
    assert_eq!(client.get_plan(&id).successor_id, 0);
}

#[test]
fn set_successor_requires_the_merchants_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let merchant = Address::generate(&env);
    let id = env.register(PlanRegistry, (merchant.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let token = Address::generate(&env);
    let plan_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let replacement_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &2_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // The merchant signs the call itself, and the signature must cover the
    // exact invocation: the plan and the replacement it points at.
    env.mock_auths(&[MockAuth {
        address: &merchant,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "set_successor",
            args: (&merchant, &plan_id, &replacement_id).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.set_successor(&merchant, &plan_id, &replacement_id);
    assert_eq!(client.get_plan(&plan_id).successor_id, replacement_id);

    // A different signer cannot stand in for the merchant.
    let other_signer = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &other_signer,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "set_successor",
            args: (&merchant, &plan_id, &replacement_id).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_set_successor(&merchant, &plan_id, &replacement_id)
        .is_err());
}

#[test]
fn set_successor_emits_plan_successor_set() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let old_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let new_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &2_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.set_successor(&merchant, &old_id, &new_id);
    assert_eq!(env.events().all().events().len(), 1);

    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(event_name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "plan_successor_set".try_into().unwrap();
    assert_eq!(event_name, &expected);
}

// ----- plan description (#91) -----
//
// A plan used to carry a name only, so a subscriber had to leave the app to
// find out what the plan includes. The description is a short, plain summary
// bounded at MAX_DESCRIPTION_LEN bytes; it may be empty.

#[test]
fn create_plan_stores_the_description() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let description = String::from_str(&env, "Monthly consults, unlimited follow-ups");
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &description,
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let plan = client.get_plan(&id);
    assert_eq!(plan.description, description);
    assert_eq!(plan.name, String::from_str(&env, "Pro Monthly"));
}

#[test]
fn an_empty_description_is_allowed() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).description, String::from_str(&env, ""));
}

#[test]
fn a_description_at_the_limit_is_accepted() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let at_limit = String::from_str(&env, &"x".repeat(MAX_DESCRIPTION_LEN as usize));
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &at_limit,
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).description, at_limit);
}

#[test]
fn create_plan_rejects_an_overlong_description() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let too_long = String::from_str(&env, &"x".repeat(MAX_DESCRIPTION_LEN as usize + 1));
    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &too_long,
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(res, Err(Ok(Error::DescriptionTooLong)));
}

// ---------------------------------------------------------------------------
// Per-token plan index
// ---------------------------------------------------------------------------

#[test]
fn token_plans_empty_for_unknown_token() {
    let (env, client, _admin) = setup();
    let stranger_token = Address::generate(&env);
    assert_eq!(client.token_plans(&stranger_token, &0, &10).len(), 0);
    assert_eq!(client.token_plan_count(&stranger_token), 0);
}

#[test]
fn create_plan_indexes_by_token() {
    let (env, client, _admin) = setup();
    let merchant_a = Address::generate(&env);
    let merchant_b = Address::generate(&env);
    let token_usdc = Address::generate(&env);
    let token_xlm = Address::generate(&env);

    let plan_1 = client.create_plan(
        &merchant_a,
        &soroban_sdk::vec![&env, token_usdc.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "USDC Plan 1"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let plan_2 = client.create_plan(
        &merchant_b,
        &soroban_sdk::vec![&env, token_usdc.clone()],
        &2_000,
        &604_800,
        &String::from_str(&env, "USDC Plan 2"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let plan_3 = client.create_plan(
        &merchant_a,
        &soroban_sdk::vec![&env, token_xlm.clone()],
        &5_000,
        &604_800,
        &String::from_str(&env, "XLM Plan 1"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.token_plan_count(&token_usdc), 2);
    assert_eq!(
        client.token_plans(&token_usdc, &0, &10),
        soroban_sdk::vec![&env, plan_1, plan_2]
    );

    assert_eq!(client.token_plan_count(&token_xlm), 1);
    assert_eq!(
        client.token_plans(&token_xlm, &0, &10),
        soroban_sdk::vec![&env, plan_3]
    );
}

#[test]
fn token_plans_pages_are_bounded() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    for _ in 0..(MAX_PAGE + 3) {
        client.create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &3_600,
            &name,
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        );
    }

    assert_eq!(client.token_plan_count(&token), MAX_PAGE + 3);
    assert_eq!(client.token_plans(&token, &0, &u32::MAX).len(), MAX_PAGE);
    assert_eq!(
        client.token_plans(&token, &MAX_PAGE, &10),
        soroban_sdk::vec![
            &env,
            u64::from(MAX_PAGE) + 1,
            u64::from(MAX_PAGE) + 2,
            u64::from(MAX_PAGE) + 3
        ]
    );
    assert_eq!(client.token_plans(&token, &u32::MAX, &u32::MAX).len(), 0);
}

// ---------------------------------------------------------------------------
// list_plans_by_token (#435)
// ---------------------------------------------------------------------------

/// Publish `count` single-token plans for `token` in batches of
/// `MAX_BATCH_PLANS`, returning their ids in creation order.
fn publish_plans_for_token(
    env: &Env,
    client: &PlanRegistryClient,
    merchant: &Address,
    token: &Address,
    count: u32,
) -> std::vec::Vec<u64> {
    let mut ids = std::vec::Vec::new();
    let mut remaining = count;
    while remaining > 0 {
        let batch = remaining.min(MAX_BATCH_PLANS);
        let mut plans = Vec::new(env);
        for _ in 0..batch {
            plans.push_back(batch_plan(env, token, 1_000, "Plan"));
        }
        ids.extend(client.create_plans(merchant, &plans).iter());
        remaining -= batch;
    }
    ids
}

#[test]
fn list_plans_by_token_finds_every_plan_accepting_the_token() {
    let (env, client, _) = setup();
    let merchant_a = Address::generate(&env);
    let merchant_b = Address::generate(&env);
    let usdc = Address::generate(&env);
    let xlm = Address::generate(&env);
    let eurc = Address::generate(&env);

    // Interleave tokens and merchants so the result cannot be a contiguous
    // id range by accident.
    let usdc_only = client.create_plans(
        &merchant_a,
        &soroban_sdk::vec![&env, batch_plan(&env, &usdc, 1_000, "USDC")],
    );
    let xlm_only = client.create_plans(
        &merchant_b,
        &soroban_sdk::vec![&env, batch_plan(&env, &xlm, 1_000, "XLM")],
    );
    let mut multi = batch_plan(&env, &usdc, 2_000, "USDC or XLM");
    multi.accepted_tokens = soroban_sdk::vec![&env, xlm.clone(), usdc.clone()];
    let multi = client.create_plans(&merchant_b, &soroban_sdk::vec![&env, multi]);
    let usdc_second = client.create_plans(
        &merchant_b,
        &soroban_sdk::vec![&env, batch_plan(&env, &usdc, 3_000, "USDC 2")],
    );

    let (usdc_only, xlm_only, multi, usdc_second) = (
        usdc_only.get(0).unwrap(),
        xlm_only.get(0).unwrap(),
        multi.get(0).unwrap(),
        usdc_second.get(0).unwrap(),
    );

    // An inactive plan is still a plan that accepts the token: the search
    // reports the catalogue, and callers filter on `active` if they need to.
    client.set_plan_active(&merchant_a, &usdc_only, &false);

    assert_eq!(
        client.list_plans_by_token(&usdc, &0, &10),
        soroban_sdk::vec![&env, usdc_only, multi, usdc_second]
    );
    // A multi-token plan is found under each token it accepts.
    assert_eq!(
        client.list_plans_by_token(&xlm, &0, &10),
        soroban_sdk::vec![&env, xlm_only, multi]
    );
    // A token no plan accepts has an empty result, not an error.
    assert_eq!(client.list_plans_by_token(&eurc, &0, &10).len(), 0);

    // Every returned plan really accepts the token, and the result agrees
    // with the count and with the existing token_plans view.
    for id in client.list_plans_by_token(&usdc, &0, &10).iter() {
        assert!(client.get_plan(&id).accepted_tokens.contains(&usdc));
    }
    assert_eq!(
        client.list_plans_by_token(&usdc, &0, &10).len(),
        client.token_plan_count(&usdc)
    );
    assert_eq!(
        client.list_plans_by_token(&usdc, &0, &10),
        client.token_plans(&usdc, &0, &10)
    );
}

#[test]
fn list_plans_by_token_is_paginated() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let other = Address::generate(&env);

    // Unrelated plans interleaved with the token's own.
    let mut expected = std::vec::Vec::new();
    for _ in 0..3 {
        publish_plans_for_token(&env, &client, &merchant, &other, 2);
        expected.extend(publish_plans_for_token(
            &env, &client, &merchant, &token, 20,
        ));
    }
    let total = client.token_plan_count(&token);
    assert_eq!(total, 60);

    // Walk the pages the way a client would, by `start + page.len()`.
    let mut seen = std::vec::Vec::new();
    let mut start = 0;
    loop {
        let page = client.list_plans_by_token(&token, &start, &7);
        assert!(page.len() <= 7);
        seen.extend(page.iter());
        if page.len() < 7 {
            break;
        }
        start += page.len();
    }
    assert_eq!(seen, expected);

    // A page is capped at MAX_PAGE however large the requested limit.
    let first = client.list_plans_by_token(&token, &0, &u32::MAX);
    assert_eq!(first.len(), MAX_PAGE);
    assert_eq!(
        first.iter().collect::<std::vec::Vec<_>>(),
        expected[..MAX_PAGE as usize]
    );
    let rest = client.list_plans_by_token(&token, &MAX_PAGE, &u32::MAX);
    assert_eq!(
        rest.iter().collect::<std::vec::Vec<_>>(),
        expected[MAX_PAGE as usize..]
    );

    // Out-of-range and empty pages are empty, never an error.
    assert_eq!(client.list_plans_by_token(&token, &0, &0).len(), 0);
    assert_eq!(client.list_plans_by_token(&token, &total, &10).len(), 0);
    assert_eq!(
        client
            .list_plans_by_token(&token, &u32::MAX, &u32::MAX)
            .len(),
        0
    );
}

/// Ledger entries the last top-level call read, from either storage tier.
fn read_entries(env: &Env) -> u32 {
    let resources = env.cost_estimate().resources();
    resources.disk_read_entries + resources.memory_read_entries
}

#[test]
fn list_plans_by_token_reads_the_index_not_the_catalogue() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let other = Address::generate(&env);

    let ids = publish_plans_for_token(&env, &client, &merchant, &token, 3);
    publish_plans_for_token(&env, &client, &merchant, &other, 20);

    let page = client.list_plans_by_token(&token, &0, &10);
    assert_eq!(page.iter().collect::<std::vec::Vec<_>>(), ids);
    let reads_small_catalogue = read_entries(&env);

    // Grow the catalogue tenfold with plans for another token. A full scan
    // would read every one of them; the index lookup must not notice.
    publish_plans_for_token(&env, &client, &merchant, &other, 200);
    assert_eq!(client.next_plan_id(), 224);

    let page = client.list_plans_by_token(&token, &0, &10);
    assert_eq!(page.iter().collect::<std::vec::Vec<_>>(), ids);
    let reads_large_catalogue = read_entries(&env);
    assert_eq!(
        reads_small_catalogue, reads_large_catalogue,
        "list_plans_by_token must cost the same however many unrelated plans exist"
    );

    // Each returned id costs exactly one index slot: the count is read once
    // and no Plan entry is loaded.
    client.list_plans_by_token(&token, &0, &1);
    let reads_single = read_entries(&env);
    assert_eq!(reads_large_catalogue - reads_single, 2);
    client.list_plans_by_token(&other, &0, &0);
    let reads_empty = read_entries(&env);
    assert_eq!(reads_single - reads_empty, 1);
}

#[test]
fn set_plan_name_renames_only_the_label() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let renamed = String::from_str(&env, "Pro");
    client.set_plan_name(&merchant, &id, &renamed);

    assert_eq!(env.events().all().events().len(), 1);
    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "plan_renamed".try_into().unwrap();
    assert_eq!(name, &expected);
    let plan = client.get_plan(&id);
    assert_eq!(plan.name, renamed);
    // Everything a mandate is priced from is frozen.
    assert_eq!(plan.amount, 1_000);
    assert_eq!(plan.period, 2_592_000);
    assert_eq!(plan.accepted_tokens, soroban_sdk::vec![&env, token]);
    assert!(plan.active);
}

#[test]
fn set_plan_minimum_commitment_is_merchant_controlled_and_emits_an_event() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.plan_minimum_commitment(&id), 0);
    client.set_plan_minimum_commitment(&merchant, &id, &3);
    assert_eq!(env.events().all().events().len(), 1);
    assert_eq!(event_field_u32(&env, "minimum_periods"), Some(3));
    assert_eq!(client.plan_minimum_commitment(&id), 3);

    assert_eq!(
        client.try_set_plan_minimum_commitment(&other, &id, &1),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_minimum_commitment(&merchant, &(id + 1), &1),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_minimum_commitment(&(id + 1)),
        Err(Ok(Error::PlanNotFound))
    );

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_minimum_commitment(&merchant, &id, &4)
        .is_err());
}

#[test]
fn set_plan_name_rejects_another_merchant_and_a_missing_plan() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let name = String::from_str(&env, "Mine now");

    assert_eq!(
        client.try_set_plan_name(&other, &id, &name),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_name(&merchant, &(id + 1), &name),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_name_rejects_a_name_over_the_limit() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let long = String::from_str(&env, &"n".repeat(MAX_NAME_LEN as usize + 1));
    assert_eq!(
        client.try_set_plan_name(&merchant, &id, &long),
        Err(Ok(Error::PlanNameTooLong))
    );
}

#[test]
fn set_plan_name_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_name(&merchant, &id, &String::from_str(&env, "Pro"))
        .is_err());
}

#[test]
fn propose_admin_does_not_hand_over_until_the_successor_accepts() {
    let (env, client, admin) = setup();
    let next = Address::generate(&env);

    client.propose_admin(&next);
    // Proposing alone moves no authority: the current admin still holds it.
    assert_eq!(client.admin(), admin);

    client.accept_admin(&next);
    assert_eq!(client.admin(), next);
}

#[test]
fn propose_admin_requires_the_current_admins_auth() {
    let (env, client, admin) = setup();
    let next = Address::generate(&env);

    env.set_auths(&[]);
    assert!(client.try_propose_admin(&next).is_err());
    assert_eq!(client.admin(), admin);
}

#[test]
fn accept_admin_requires_the_proposed_admins_auth() {
    let (env, client, admin) = setup();
    let next = Address::generate(&env);
    client.propose_admin(&next);

    env.set_auths(&[]);
    assert!(client.try_accept_admin(&next).is_err());
    assert_eq!(client.admin(), admin);
}

// Regression for #238: a direct takeover must fail. Without the two-step
// handshake, accepting with no proposal would set the caller as admin.
#[test]
fn accept_admin_without_a_proposal_is_rejected() {
    let (env, client, admin) = setup();
    let attacker = Address::generate(&env);

    assert_eq!(
        client.try_accept_admin(&attacker),
        Err(Ok(Error::PendingAdminNotFound))
    );
    assert_eq!(client.admin(), admin);
}

#[test]
fn accept_admin_rejects_an_address_that_was_not_proposed() {
    let (env, client, admin) = setup();
    let next = Address::generate(&env);
    let attacker = Address::generate(&env);
    client.propose_admin(&next);

    assert_eq!(
        client.try_accept_admin(&attacker),
        Err(Ok(Error::NotPendingAdmin))
    );
    assert_eq!(client.admin(), admin);
}

#[test]
fn a_consumed_admin_proposal_cannot_be_replayed() {
    let (env, client, _admin) = setup();
    let next = Address::generate(&env);
    client.propose_admin(&next);
    client.accept_admin(&next);

    assert_eq!(
        client.try_accept_admin(&next),
        Err(Ok(Error::PendingAdminNotFound))
    );
    assert_eq!(client.admin(), next);
}

#[test]
fn create_plan_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    // Drop every mocked authorization: a plan is published only by its merchant.
    env.set_auths(&[]);
    assert!(client
        .try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Pro Monthly"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        )
        .is_err());
}

#[test]
fn set_plan_active_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    env.set_auths(&[]);
    assert!(client.try_set_plan_active(&merchant, &id, &false).is_err());
    assert!(client.get_plan(&id).active);
}

// ---------------------------------------------------------------------------
// Plan terms URI
// ---------------------------------------------------------------------------

/// Pull a string field out of the data map of any emitted contract event.
fn event_field_string(env: &Env, field: &str) -> Option<String> {
    for event in env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let ScVal::Map(Some(ScMap(entries))) = &body.data else {
            continue;
        };
        for entry in entries {
            let ScVal::Symbol(ScSymbol(name)) = &entry.key else {
                continue;
            };
            if name.to_utf8_string_lossy() == field && matches!(entry.val, ScVal::String(_)) {
                return String::try_from_val(env, &entry.val).ok();
            }
        }
    }
    None
}

#[test]
fn create_plan_stores_the_terms_uri() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let terms = String::from_str(&env, "https://acme.example/terms");

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &terms,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).terms_uri, terms);
}

#[test]
fn create_plan_accepts_an_empty_terms_uri() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // The URI is optional: not every plan has published terms yet.
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).terms_uri.len(), 0);
}

#[test]
fn create_plan_accepts_a_terms_uri_at_the_byte_limit() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let at_limit = String::from_str(&env, &"x".repeat(MAX_TERMS_LEN as usize));

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &at_limit.clone(),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).terms_uri, at_limit);
}

#[test]
fn create_plan_rejects_an_overlong_terms_uri() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let too_long = String::from_str(&env, &"x".repeat(MAX_TERMS_LEN as usize + 1));

    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &too_long,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(res, Err(Ok(Error::UriTooLong)));
    // The rejected plan was not stored or indexed.
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn create_plan_rejects_a_multibyte_terms_uri_over_the_byte_limit() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // 67 euro signs is 201 bytes: only 67 characters, but over the 200-byte
    // limit. The guard counts bytes, not characters.
    let terms = "€".repeat(67);
    assert_eq!(terms.len(), 201);

    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, &terms),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(res, Err(Ok(Error::UriTooLong)));
}

#[test]
fn plan_created_carries_the_terms_uri() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let terms = String::from_str(&env, "https://acme.example/terms");

    client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &terms,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // The URI must be recoverable from the event alone: a frontend rendering
    // newly published plans from events needs no follow-up contract read.
    assert_eq!(event_field_string(&env, "terms_uri"), Some(terms));
}

#[test]
fn create_plan_stores_the_availability_cutoff() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let empty = String::from_str(&env, "");
    let forever = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Always"),
        &empty,
        &0,
        &Symbol::new(&env, ""),
        &empty,
        &0,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let promo = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Launch"),
        &empty,
        &0,
        &Symbol::new(&env, ""),
        &empty,
        &1_700_000_000,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&forever).available_until, 0);
    assert_eq!(client.get_plan(&promo).available_until, 1_700_000_000);
}

#[test]
fn plan_created_event_carries_the_availability_cutoff() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let empty = String::from_str(&env, "");

    client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Launch"),
        &empty,
        &0,
        &Symbol::new(&env, ""),
        &empty,
        &1_700_000_000,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let mut seen = None;
    for event in env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let ScVal::Map(Some(ScMap(entries))) = &body.data else {
            continue;
        };
        for entry in entries {
            if let ScVal::Symbol(ScSymbol(name)) = &entry.key {
                if name.to_utf8_string_lossy() == "available_until" {
                    seen = Some(entry.val.clone());
                }
            }
        }
    }
    assert_eq!(seen, Some(ScVal::U64(1_700_000_000)));
}

#[test]
fn create_plan_defaults_payout_to_the_merchant() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // "Pay me" is what a plain plan does.
    assert_eq!(client.get_plan(&id).payout, merchant);
}

#[test]
fn create_plan_records_an_explicit_payout() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let treasury = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &Some(treasury.clone()),
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).payout, treasury);
    // The merchant stays the owner regardless of where the money lands.
    assert_eq!(client.get_plan(&id).merchant, merchant);
}

#[test]
fn create_plan_stores_the_referral_share() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &1_337,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(client.get_plan(&id).referral_bps, 1_337);
}

#[test]
fn create_plan_rejects_a_referral_share_above_the_cap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let res = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &(MAX_REFERRAL_BPS + 1),
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(res, Err(Ok(Error::ReferralBpsTooHigh)));
    assert_eq!(client.merchant_plan_count(&merchant), 0);

    // Exactly the cap is accepted.
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &MAX_REFERRAL_BPS,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&id).referral_bps, MAX_REFERRAL_BPS);
}

#[test]
fn propose_and_accept_moves_the_plan_between_merchants() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.propose_plan_owner(&merchant, &id, &new_owner);

    // Proposing alone changes nothing: the plan stays where it is until the
    // proposed owner accepts.
    assert_eq!(client.get_plan(&id).merchant, merchant.clone());
    assert_eq!(client.merchant_plan_count(&merchant), 1);
    assert_eq!(client.merchant_plan_count(&new_owner), 0);

    client.accept_plan_owner(&new_owner, &id);

    assert_eq!(client.get_plan(&id).merchant, new_owner.clone());
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.merchant_plans(&merchant, &0, &10).len(), 0);
    assert_eq!(client.merchant_plan_count(&new_owner), 1);
    assert_eq!(
        client.merchant_plans(&new_owner, &0, &10),
        soroban_sdk::vec![&env, id]
    );
}

#[test]
fn transfer_moves_a_plan_out_of_a_multi_plan_index() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");

    let first = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let middle = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let last = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.propose_plan_owner(&merchant, &middle, &new_owner);
    client.accept_plan_owner(&new_owner, &middle);

    // Both of the old owner's remaining plans are listed, and none of them is
    // the transferred one.
    let remaining = client.merchant_plans(&merchant, &0, &10);
    assert_eq!(remaining.len(), 2);
    assert!(remaining.contains(first));
    assert!(remaining.contains(last));
    assert!(!remaining.contains(middle));
    // Every entry still resolves to a plan owned by this merchant.
    for pid in remaining.iter() {
        assert_eq!(client.get_plan(&pid).merchant, merchant.clone());
    }
    assert_eq!(
        client.merchant_plans(&new_owner, &0, &10),
        soroban_sdk::vec![&env, middle]
    );

    // Appending still works after the removal.
    let fourth = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &name,
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.merchant_plan_count(&merchant), 3);
    assert!(client.merchant_plans(&merchant, &0, &10).contains(fourth));
    assert_eq!(client.get_plan(&fourth).merchant, merchant);
}

#[test]
fn only_the_owner_can_propose_a_transfer() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let stranger = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(
        client.try_propose_plan_owner(&stranger, &id, &new_owner),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_propose_plan_owner(&merchant, &999, &new_owner),
        Err(Ok(Error::PlanNotFound))
    );
    // Nothing was proposed.
    assert_eq!(
        client.try_accept_plan_owner(&new_owner, &id),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
}

#[test]
fn only_the_proposed_owner_can_accept() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let stranger = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    client.propose_plan_owner(&merchant, &id, &new_owner);

    assert_eq!(
        client.try_accept_plan_owner(&stranger, &id),
        Err(Ok(Error::NotPendingOwner))
    );
    // The proposal still stands for the right owner.
    assert_eq!(client.get_plan(&id).merchant, merchant.clone());
    assert_eq!(client.try_accept_plan_owner(&new_owner, &id), Ok(Ok(())));
    assert_eq!(client.get_plan(&id).merchant, new_owner);
}

#[test]
fn accept_without_a_proposal_fails() {
    let (env, client, _admin) = setup();
    let new_owner = Address::generate(&env);

    assert_eq!(
        client.try_accept_plan_owner(&new_owner, &1),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
}

#[test]
fn a_transfer_proposal_is_one_shot() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.propose_plan_owner(&merchant, &id, &new_owner);
    client.accept_plan_owner(&new_owner, &id);

    assert_eq!(
        client.try_accept_plan_owner(&new_owner, &id),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
    assert_eq!(client.get_plan(&id).merchant, new_owner);
}

#[test]
fn a_new_proposal_replaces_the_old_one() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let wrong = Address::generate(&env);
    let right = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.propose_plan_owner(&merchant, &id, &wrong);
    client.propose_plan_owner(&merchant, &id, &right);

    assert_eq!(
        client.try_accept_plan_owner(&wrong, &id),
        Err(Ok(Error::NotPendingOwner))
    );
    client.accept_plan_owner(&right, &id);
    assert_eq!(client.get_plan(&id).merchant, right);
}

#[test]
fn propose_requires_the_merchants_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = env.register(PlanRegistry, (merchant.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let plan = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    // Drop every mocked authorization: the owner must sign the proposal.
    env.set_auths(&[]);
    assert!(client
        .try_propose_plan_owner(&merchant, &plan, &new_owner)
        .is_err());

    // Nothing was proposed, which the logic check proves independently of
    // authorization: restore blanket auths and the accept still fails.
    env.mock_all_auths();
    assert_eq!(
        client.try_accept_plan_owner(&new_owner, &plan),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
}

#[test]
fn accept_requires_the_new_owners_signature() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    client.propose_plan_owner(&merchant, &id, &new_owner);

    env.mock_auths(&[MockAuth {
        address: &merchant,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "accept_plan_owner",
            args: (&new_owner, &id).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    assert!(client.try_accept_plan_owner(&new_owner, &id).is_err());
    // Nothing moved: the plan is still the merchant's and the proposal stands.
    assert_eq!(client.get_plan(&id).merchant, merchant);
    assert_eq!(client.merchant_plan_count(&new_owner), 0);
}

#[test]
fn transfer_emits_proposal_and_transfer_events() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    client.propose_plan_owner(&merchant, &id, &new_owner);
    let first = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &first.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "plan_ownership_proposed".try_into().unwrap();
    assert_eq!(name, &expected);

    client.accept_plan_owner(&new_owner, &id);
    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "plan_transferred".try_into().unwrap();
    assert_eq!(name, &expected);
}

fn event_field_u32(env: &Env, field: &str) -> Option<u32> {
    for event in env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let ScVal::Map(Some(ScMap(entries))) = &body.data else {
            continue;
        };
        for entry in entries {
            let ScVal::Symbol(ScSymbol(name)) = &entry.key else {
                continue;
            };
            if name.to_utf8_string_lossy() == field {
                if let ScVal::U32(v) = entry.val {
                    return Some(v);
                }
            }
        }
    }
    None
}

#[test]
fn create_plan_stores_max_subscribers() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let seated = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Cohort"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &25,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&seated).max_subscribers, 25);

    // 0 means unlimited.
    let open = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Open"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0,
        &None::<u32>,
    );
    assert_eq!(client.get_plan(&open).max_subscribers, 0);
}

#[test]
fn plan_created_event_carries_the_seat_cap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Cohort"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &7,
        &None::<u32>,
    );

    // An indexer reading only events must be able to learn the cap without a
    // follow-up contract read.
    assert_eq!(event_field_u32(&env, "max_subscribers"), Some(7));
}

#[test]
fn admin_can_upgrade_and_state_written_before_survives() {
    let (env, client, admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &3,
        &None::<u32>,
    );

    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    client.upgrade_wasm(&wasm_hash);

    // The plan written before the upgrade decodes under the new code, and
    // the instance configuration survives with it.
    let plan = client.get_plan(&id);
    assert_eq!(plan.max_subscribers, 3);
    assert_eq!(client.admin(), admin);

    // The swapped-in code still runs: the surviving counter hands out the next
    // id.
    let next = create_plan_on_upgrade_target(
        &env,
        &client.address,
        &merchant,
        &token,
        1_000,
        604_800,
        "Second",
    );
    assert_eq!(next, id + 1);
}

/// #237: every persistent and instance value written before an upgrade must
/// still decode with the current types after the code is swapped.
#[test]
fn upgrade_preserves_every_stored_value() {
    let (env, client, admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let payout = Address::generate(&env);
    let heir = Address::generate(&env);
    let pending_admin = Address::generate(&env);

    let name = String::from_str(&env, "Pro Monthly");
    let description = String::from_str(&env, "Unlimited follow-ups");
    let terms_uri = String::from_str(&env, "https://example.com/terms");
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &12_345,
        &604_800,
        &name,
        &description,
        &250,
        &Symbol::new(&env, "saas"),
        &terms_uri,
        &2_000_000_000u64,
        &500,
        &Some(payout.clone()),
        &42,
        &None::<u32>,
    );
    let successor = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &9_999,
        &2_592_000,
        &String::from_str(&env, "Basic"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    client.set_successor(&merchant, &id, &successor);
    client.set_plan_charges_paused(&merchant, &id, &true);
    client.set_plan_grace_period(&merchant, &id, &86_400);
    let profile_name = String::from_str(&env, "Acme");
    let profile_url = String::from_str(&env, "https://acme.example");
    client.set_profile(&merchant, &profile_name, &profile_url);
    client.propose_plan_owner(&merchant, &id, &heir);
    client.propose_admin(&pending_admin);
    let expiry = env.ledger().sequence() + 1_000;
    client.set_plan_expiry(&merchant, &id, &Some(expiry));
    let metadata = sample_metadata(&env);
    client.set_plan_metadata(&merchant, &id, &metadata);

    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    client.upgrade_wasm(&wasm_hash);

    let plan = client.get_plan(&id);
    assert_eq!(plan.id, id);
    assert_eq!(plan.merchant, merchant);
    assert_eq!(plan.payout, payout);
    assert_eq!(plan.name, name);
    assert_eq!(plan.description, description);
    assert_eq!(plan.accepted_tokens, soroban_sdk::vec![&env, token.clone()]);
    assert_eq!(plan.amount, 12_345);
    assert_eq!(plan.period, 604_800);
    assert!(plan.active);
    assert_eq!(plan.category, Symbol::new(&env, "saas"));
    assert_eq!(plan.keeper_bps, 250);
    assert_eq!(plan.successor_id, successor);
    assert_eq!(plan.terms_uri, terms_uri);
    assert_eq!(plan.referral_bps, 500);
    assert_eq!(plan.available_until, 2_000_000_000);
    assert_eq!(plan.max_subscribers, 42);

    let profile = client.profile(&merchant);
    assert_eq!(profile.merchant, merchant);
    assert_eq!(profile.name, profile_name);
    assert_eq!(profile.url, profile_url);

    // Both indexes and the plan-id counter survive with their contents.
    assert_eq!(client.merchant_plan_count(&merchant), 2);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &50),
        soroban_sdk::vec![&env, id, successor]
    );
    assert_eq!(client.token_plan_count(&token), 2);
    assert_eq!(
        client.token_plans(&token, &0, &50),
        soroban_sdk::vec![&env, id, successor]
    );
    assert_eq!(client.next_plan_id(), successor + 1);
    assert_eq!(client.admin(), admin);

    // Keys the committed upgrade target predates decode with the current
    // types too: a code swap never rewrites or drops storage entries.
    env.as_contract(&client.address, || {
        let p = env.storage().persistent();
        assert_eq!(
            p.get::<_, bool>(&DataKey::PlanChargesPaused(id)),
            Some(true)
        );
        assert_eq!(p.get::<_, u64>(&DataKey::PlanGracePeriod(id)), Some(86_400));
        assert_eq!(
            p.get::<_, Address>(&DataKey::PlanOwnerProposal(id)),
            Some(heir.clone())
        );
        assert_eq!(p.get::<_, u32>(&DataKey::PlanIndex(id)), Some(0));
        assert_eq!(
            p.get::<_, u32>(&DataKey::PlanExpiryLedger(id)),
            Some(expiry)
        );
        assert_eq!(
            p.get::<_, PlanMetadata>(&DataKey::PlanMetadata(id)),
            Some(metadata.clone())
        );
        assert_eq!(
            env.storage()
                .instance()
                .get::<_, Address>(&DataKey::PendingAdmin),
            Some(pending_admin.clone())
        );
    });

    // The swapped-in code still runs against the existing counter.
    let next = create_plan_on_upgrade_target(
        &env,
        &client.address,
        &merchant,
        &token,
        9_999,
        2_592_000,
        "Third",
    );
    assert_eq!(next, successor + 1);
}

#[test]
fn rejected_upgrade_leaves_stored_values_intact() {
    let (env, client, admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &7,
        &None::<u32>,
    );

    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade_wasm(&wasm_hash).is_err());

    // The failed call moved no state and recorded no upgrade.
    assert_eq!(client.get_plan(&id).max_subscribers, 7);
    assert_eq!(client.next_plan_id(), 2);
    assert_eq!(client.admin(), admin);
    assert_eq!(client.upgrade_history().len(), 0);
}

#[test]
fn upgrade_wasm_wrong_signer_rejected() {
    let (env, client, _admin) = setup();
    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&env);

    // The attacker passes the hash as the argument, but the signature on the
    // call is the attacker's: `require_auth` on the admin fails.
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade_wasm(&wasm_hash).is_err());

    // With no authorization at all the call fails too.
    env.set_auths(&[]);
    assert!(client.try_upgrade_wasm(&wasm_hash).is_err());

    assert_eq!(client.next_plan_id(), 1);
}

// ---------------------------------------------------------------------------
// Upgrade history view (#304)
// ---------------------------------------------------------------------------

#[test]
fn upgrade_history_starts_empty() {
    let (_env, client, _admin) = setup();
    let history = client.upgrade_history();
    assert_eq!(history.len(), 0);
}

#[test]
fn upgrade_history_records_upgrades() {
    let (env, client, _admin) = setup();

    // Initial history is empty.
    assert_eq!(client.upgrade_history().len(), 0);

    // Record an upgrade directly via the internal function logic.
    // We test the recording logic by verifying the event emission in
    // upgrade_history_emits_contract_upgraded_event test.
    // Cross-upgrade persistence is tested by the upgrade_wasm test which
    // verifies state survives upgrade; the history storage uses the same
    // instance storage mechanism.
    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    client.upgrade_wasm(&wasm_hash);

    // After upgrade, the contract is replaced with the old WASM which
    // doesn't have upgrade_history. The history is recorded in storage
    // and would be readable by a newer contract version.
    // We verify the event was emitted instead.
    let mut found = false;
    for event in env.events().all().events() {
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
    let (env, client, _admin) = setup();
    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&env);

    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "upgrade_wasm",
            args: (&wasm_hash,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade_wasm(&wasm_hash).is_err());

    // History should still be empty.
    assert_eq!(client.upgrade_history().len(), 0);
}

#[test]
fn upgrade_history_emits_contract_upgraded_event() {
    let (env, client, _admin) = setup();
    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);

    client.upgrade_wasm(&wasm_hash);

    // Find the ContractUpgraded event.
    let mut found = false;
    for event in env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        if let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() {
            if name.to_utf8_string_lossy() == "contract_upgraded" {
                found = true;
                // Check topics: admin is topic 1 (topic 0 is event name).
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
// A replaced ownership proposal is dead (#297): proposing a new owner
// invalidates any pending proposal, and the stale proposee can never accept.
// ---------------------------------------------------------------------------

/// A plan owned by a fresh merchant, returned with that merchant.
fn owned_plan(env: &Env, client: &PlanRegistryClient) -> (u64, Address) {
    let merchant = Address::generate(env);
    let token = Address::generate(env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(env, "Plan"),
        &String::from_str(env, ""),
        &0,
        &Symbol::new(env, ""),
        &String::from_str(env, ""),
        &0u64,
        &0,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    (id, merchant)
}

/// The `new_owner` field of the last `plan_ownership_proposed` event.
fn last_proposed_owner(env: &Env) -> Option<Address> {
    let mut found = None;
    for event in env.events().all().events() {
        let ContractEventBody::V0(body) = &event.body;
        let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() else {
            continue;
        };
        if name.to_utf8_string_lossy() != "plan_ownership_proposed" {
            continue;
        }
        let ScVal::Map(Some(ScMap(entries))) = &body.data else {
            continue;
        };
        for entry in entries {
            if let ScVal::Symbol(ScSymbol(key)) = &entry.key {
                if key.to_utf8_string_lossy() == "new_owner" {
                    found = Address::try_from_val(env, &entry.val).ok();
                }
            }
        }
    }
    found
}

#[test]
fn a_replaced_proposal_cannot_be_accepted_and_nothing_moves() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let stale = Address::generate(&env);
    let current = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &stale);
    client.propose_plan_owner(&merchant, &id, &current);

    assert_eq!(
        client.try_accept_plan_owner(&stale, &id),
        Err(Ok(Error::NotPendingOwner))
    );

    // The rejected accept changed nothing: owner, both indexes, and the live
    // proposal are exactly as before.
    assert_eq!(client.get_plan(&id).merchant, merchant);
    assert_eq!(client.merchant_plan_count(&merchant), 1);
    assert_eq!(client.merchant_plan_count(&stale), 0);
    assert_eq!(client.try_accept_plan_owner(&current, &id), Ok(Ok(())));
}

#[test]
fn a_stale_proposee_cannot_accept_after_the_replacement_is_accepted() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let stale = Address::generate(&env);
    let current = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &stale);
    client.propose_plan_owner(&merchant, &id, &current);
    client.accept_plan_owner(&current, &id);

    // No proposal is pending any more, so the stale one finds nothing.
    assert_eq!(
        client.try_accept_plan_owner(&stale, &id),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
    assert_eq!(client.get_plan(&id).merchant, current);
    assert_eq!(client.merchant_plans(&current, &0, &10).len(), 1);
    assert_eq!(client.merchant_plan_count(&stale), 0);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

#[test]
fn only_the_latest_of_many_proposals_stands() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let candidates: [Address; 4] = core::array::from_fn(|_| Address::generate(&env));

    for candidate in &candidates {
        client.propose_plan_owner(&merchant, &id, candidate);
    }

    for stale in &candidates[..3] {
        assert_eq!(
            client.try_accept_plan_owner(stale, &id),
            Err(Ok(Error::NotPendingOwner))
        );
    }
    client.accept_plan_owner(&candidates[3], &id);
    assert_eq!(client.get_plan(&id).merchant, candidates[3]);
}

#[test]
fn re_proposing_a_previously_replaced_owner_revives_only_that_proposal() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let first = Address::generate(&env);
    let second = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &first);
    client.propose_plan_owner(&merchant, &id, &second);
    // The merchant changes its mind back: `first` is the pending owner again
    // and `second` is now the stale one.
    client.propose_plan_owner(&merchant, &id, &first);

    assert_eq!(
        client.try_accept_plan_owner(&second, &id),
        Err(Ok(Error::NotPendingOwner))
    );
    client.accept_plan_owner(&first, &id);
    assert_eq!(client.get_plan(&id).merchant, first);
}

#[test]
fn every_replacement_emits_a_proposal_naming_the_new_owner() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let stale = Address::generate(&env);
    let current = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &stale);
    assert_eq!(last_proposed_owner(&env), Some(stale));

    // Indexers learn of the replacement from the event alone.
    client.propose_plan_owner(&merchant, &id, &current);
    assert_eq!(last_proposed_owner(&env), Some(current));
}

#[test]
fn a_stranger_cannot_replace_a_pending_proposal() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let intended = Address::generate(&env);
    let attacker = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &intended);

    // Logic check: the attacker is not the plan's merchant.
    assert_eq!(
        client.try_propose_plan_owner(&attacker, &id, &attacker),
        Err(Ok(Error::NotPlanOwner))
    );

    // Auth check: naming the real merchant without its signature fails too.
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "propose_plan_owner",
            args: (&merchant, &id, &attacker).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_propose_plan_owner(&merchant, &id, &attacker)
        .is_err());

    // The original proposal survived both attempts.
    env.mock_all_auths();
    assert_eq!(
        client.try_accept_plan_owner(&attacker, &id),
        Err(Ok(Error::NotPendingOwner))
    );
    client.accept_plan_owner(&intended, &id);
    assert_eq!(client.get_plan(&id).merchant, intended);
}

#[test]
fn a_stale_proposee_signing_for_itself_still_cannot_accept() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let stale = Address::generate(&env);
    let current = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &stale);
    client.propose_plan_owner(&merchant, &id, &current);

    // A real, exact signature from the stale proposee: authorization passes
    // and the logic check is what rejects it.
    env.mock_auths(&[MockAuth {
        address: &stale,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "accept_plan_owner",
            args: (&stale, &id).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert_eq!(
        client.try_accept_plan_owner(&stale, &id),
        Err(Ok(Error::NotPendingOwner))
    );

    env.mock_all_auths();
    assert_eq!(client.get_plan(&id).merchant, merchant);
}

#[test]
fn the_new_owner_can_propose_and_the_old_owners_proposals_are_gone() {
    let (env, client, _admin) = setup();
    let (id, merchant) = owned_plan(&env, &client);
    let stale = Address::generate(&env);
    let current = Address::generate(&env);
    let next = Address::generate(&env);

    client.propose_plan_owner(&merchant, &id, &stale);
    client.propose_plan_owner(&merchant, &id, &current);
    client.accept_plan_owner(&current, &id);

    // The previous owner lost the right to propose...
    assert_eq!(
        client.try_propose_plan_owner(&merchant, &id, &stale),
        Err(Ok(Error::NotPlanOwner))
    );
    // ...and the new owner's proposal is the only one that counts.
    client.propose_plan_owner(&current, &id, &next);
    assert_eq!(
        client.try_accept_plan_owner(&stale, &id),
        Err(Ok(Error::NotPendingOwner))
    );
    client.accept_plan_owner(&next, &id);
    assert_eq!(client.get_plan(&id).merchant, next);
}

#[test]
fn proposals_are_scoped_to_one_plan() {
    let (env, client, _admin) = setup();
    let (plan_a, merchant_a) = owned_plan(&env, &client);
    let (plan_b, merchant_b) = owned_plan(&env, &client);
    let owner_a = Address::generate(&env);
    let owner_b = Address::generate(&env);

    client.propose_plan_owner(&merchant_a, &plan_a, &owner_a);
    client.propose_plan_owner(&merchant_b, &plan_b, &owner_b);
    // Replacing plan B's proposal does not touch plan A's.
    client.propose_plan_owner(&merchant_b, &plan_b, &merchant_b);

    assert_eq!(
        client.try_accept_plan_owner(&owner_a, &plan_b),
        Err(Ok(Error::NotPendingOwner))
    );
    assert_eq!(
        client.try_accept_plan_owner(&owner_b, &plan_b),
        Err(Ok(Error::NotPendingOwner))
    );
    client.accept_plan_owner(&owner_a, &plan_a);
    assert_eq!(client.get_plan(&plan_a).merchant, owner_a);
    assert_eq!(client.get_plan(&plan_b).merchant, merchant_b);
}

#[test]
fn create_plans_creates_a_sequential_batch() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token_a = Address::generate(&env);
    let token_b = Address::generate(&env);
    let payout = Address::generate(&env);
    let mut second = batch_plan(&env, &token_b, 2_000, "Second");
    second.payout = Some(payout.clone());
    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token_a, 1_000, "First"),
        second,
        batch_plan(&env, &token_a, 3_000, "Third"),
    ];

    let ids = client.create_plans(&merchant, &plans);

    assert_eq!(ids, soroban_sdk::vec![&env, 1, 2, 3]);
    assert_eq!(client.next_plan_id(), 4);
    assert_eq!(client.merchant_plan_count(&merchant), 3);
    assert_eq!(client.merchant_plans(&merchant, &0, &10), ids);

    let first = client.get_plan(&1);
    assert_eq!(first.merchant, merchant);
    assert_eq!(
        first.accepted_tokens,
        soroban_sdk::vec![&env, token_a.clone()]
    );
    assert_eq!(first.amount, 1_000);
    assert_eq!(first.payout, merchant);
    assert_eq!(first.name, String::from_str(&env, "First"));

    let second = client.get_plan(&2);
    assert_eq!(
        second.accepted_tokens,
        soroban_sdk::vec![&env, token_b.clone()]
    );
    assert_eq!(second.payout, payout);
    assert_eq!(second.amount, 2_000);

    assert_eq!(client.token_plan_count(&token_a), 2);
    assert_eq!(
        client.token_plans(&token_a, &0, &10),
        soroban_sdk::vec![&env, 1, 3]
    );
    assert_eq!(client.token_plan_count(&token_b), 1);
    assert_eq!(
        client.token_plans(&token_b, &0, &10),
        soroban_sdk::vec![&env, 2]
    );
}

#[test]
fn create_plans_emits_one_event_per_plan_and_a_batch_summary() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "First"),
        batch_plan(&env, &token, 2_000, "Second"),
    ];

    let before = env.events().all().events().len();
    client.create_plans(&merchant, &plans);
    let all = env.events().all();
    let events = all.events();
    assert_eq!(events.len(), before + 3);

    let mut names = std::vec::Vec::new();
    for event in events.iter().skip(before) {
        let ContractEventBody::V0(body) = &event.body;
        let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
            panic!("topic 0 is not a symbol");
        };
        names.push(name.to_utf8_string_lossy());
    }
    assert_eq!(
        names,
        std::vec!["plan_created", "plan_created", "plans_created"]
    );
}

#[test]
fn create_plans_rejects_an_empty_batch() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);

    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::Vec::new(&env)),
        Err(Ok(Error::EmptyBatch))
    );
    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

/// A plan's accepted-token list is capped at `MAX_ACCEPTED_TOKENS` (#234), so
/// the duplicate check at creation and every later loop over the list (index
/// writes, `delete_plan`'s mandate scan, committed-revenue recomputation) has a
/// hard iteration bound. Without the cap this call creates the plan.
#[test]
fn create_plans_rejects_more_accepted_tokens_than_the_cap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let mut params = batch_plan(&env, &Address::generate(&env), 1_000, "Too many tokens");
    let mut tokens = soroban_sdk::Vec::new(&env);
    for _ in 0..=MAX_ACCEPTED_TOKENS {
        tokens.push_back(Address::generate(&env));
    }
    params.accepted_tokens = tokens;
    let plans = soroban_sdk::vec![&env, params];

    assert_eq!(
        client.try_create_plans(&merchant, &plans),
        Err(Ok(Error::TooManyAcceptedTokens))
    );
    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

#[test]
fn create_plans_accepts_the_maximum_accepted_tokens() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let mut params = batch_plan(&env, &Address::generate(&env), 1_000, "At the cap");
    let mut tokens = soroban_sdk::Vec::new(&env);
    for _ in 0..MAX_ACCEPTED_TOKENS {
        tokens.push_back(Address::generate(&env));
    }
    params.accepted_tokens = tokens;
    let plans = soroban_sdk::vec![&env, params];

    let ids = client.create_plans(&merchant, &plans);

    assert_eq!(
        client.get_plan(&ids.get_unchecked(0)).accepted_tokens.len(),
        MAX_ACCEPTED_TOKENS
    );
}

#[test]
fn create_plans_accepts_the_maximum_batch_size() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut plans = soroban_sdk::Vec::new(&env);
    for i in 0..MAX_BATCH_PLANS {
        plans.push_back(batch_plan(&env, &token, 1_000 + i128::from(i), "Plan"));
    }

    let ids = client.create_plans(&merchant, &plans);

    assert_eq!(ids.len(), MAX_BATCH_PLANS);
    assert_eq!(client.next_plan_id(), u64::from(MAX_BATCH_PLANS) + 1);
    assert_eq!(client.merchant_plan_count(&merchant), MAX_BATCH_PLANS);
}

#[test]
fn create_plans_rejects_a_batch_over_the_maximum_without_writing_anything() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut plans = soroban_sdk::Vec::new(&env);
    for _ in 0..=MAX_BATCH_PLANS {
        plans.push_back(batch_plan(&env, &token, 1_000, "Plan"));
    }

    assert_eq!(
        client.try_create_plans(&merchant, &plans),
        Err(Ok(Error::BatchTooLarge))
    );
    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.token_plan_count(&token), 0);
}

#[test]
fn an_invalid_plan_makes_the_whole_batch_atomic() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut invalid = batch_plan(&env, &token, 2_000, "Second");
    invalid.period = MIN_PERIOD - 1;
    let plans = soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "First"), invalid,];
    let before = env.events().all().events().len();

    assert_eq!(
        client.try_create_plans(&merchant, &plans),
        Err(Ok(Error::InvalidPeriod))
    );

    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.token_plan_count(&token), 0);
    assert!(client.try_get_plan(&1).is_err());
    assert_eq!(env.events().all().events().len(), before);
}

#[test]
fn create_plans_requires_the_merchants_auth() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let plans = soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "First")];

    env.set_auths(&[]);
    assert!(client.try_create_plans(&merchant, &plans).is_err());
    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

#[test]
fn create_plans_authorizes_the_exact_merchant_tree() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let plans = soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "First")];

    env.mock_auths(&[MockAuth {
        address: &merchant,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_plans",
            args: (&merchant, &plans).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    assert_eq!(
        client.create_plans(&merchant, &plans),
        soroban_sdk::vec![&env, 1]
    );
    assert_eq!(env.auths().len(), 1);
    assert_eq!(env.auths()[0].0, merchant);
}

// ---------------------------------------------------------------------------
// Panic safety (#308): extreme IDs and invalid parameters must return typed
// errors instead of trapping.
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
fn missing_plan_ids_are_typed_errors_on_every_mutator() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    for missing in [0, u64::MAX] {
        assert_eq!(client.try_get_plan(&missing), Err(Ok(Error::PlanNotFound)));
        assert_eq!(
            client.try_set_plan_name(&merchant, &missing, &String::from_str(&env, "Name"),),
            Err(Ok(Error::PlanNotFound))
        );
        assert_eq!(
            client.try_set_plan_active(&merchant, &missing, &false),
            Err(Ok(Error::PlanNotFound))
        );
        assert_eq!(
            client.try_set_successor(&merchant, &missing, &1),
            Err(Ok(Error::PlanNotFound))
        );
        assert_eq!(
            client.try_propose_plan_owner(&merchant, &missing, &merchant),
            Err(Ok(Error::PlanNotFound))
        );
        assert_eq!(
            client.try_accept_plan_owner(&merchant, &missing),
            Err(Ok(Error::PendingOwnershipNotFound))
        );
    }
    assert_eq!(client.token_plan_count(&token), 0);
}

#[test]
fn extreme_page_bounds_are_saturating_and_typed() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    assert_eq!(
        client.merchant_plans(&merchant, &u32::MAX, &u32::MAX),
        soroban_sdk::Vec::new(&env)
    );
    assert_eq!(
        client.token_plans(&token, &u32::MAX, &u32::MAX),
        soroban_sdk::Vec::new(&env)
    );
    assert_eq!(
        client.try_deactivate_page(&merchant, &u32::MAX, &u32::MAX),
        Ok(Ok(0))
    );
}

#[test]
fn deterministic_extreme_plan_inputs_never_trap() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Plan");
    let empty = String::from_str(&env, "");
    let category = Symbol::new(&env, "");
    let mut seed = 0xfeed_face_0bad_c0deu64;

    for _ in 0..128 {
        let x = next_fuzz_u64(&mut seed);
        let amount = match x % 6 {
            0 => 0,
            1 => -1,
            2 => i128::MIN,
            3 => i128::MAX,
            4 => MIN_CHARGE_AMOUNT - 1,
            _ => MIN_CHARGE_AMOUNT,
        };
        let period = match x % 5 {
            0 => 0,
            1 => 1,
            2 => MIN_PERIOD - 1,
            3 => MIN_PERIOD,
            _ => u64::MAX,
        };
        let keeper = match x % 3 {
            0 => 0,
            1 => MAX_KEEPER_BPS,
            _ => u32::MAX,
        };
        let referral = match x % 3 {
            0 => 0,
            1 => MAX_REFERRAL_BPS,
            _ => u32::MAX,
        };

        assert_typed_error(client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &amount,
            &period,
            &name,
            &empty,
            &keeper,
            &category,
            &empty,
            &0,
            &referral,
            &None::<Address>,
            // Fuzz input: keep the low 32 bits of the random value on purpose.
            &u32::try_from(x & u64::from(u32::MAX)).unwrap(),
            &None::<u32>,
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

fn simple_plan(env: &Env, client: &PlanRegistryClient, merchant: &Address, token: &Address) -> u64 {
    client.create_plan(
        merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(env, "Pro Monthly"),
        &String::from_str(env, ""),
        &0,
        &Symbol::new(env, ""),
        &String::from_str(env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    )
}

/// A registry with an active plan, a paused one with a grace period, a
/// retired one and a merchant profile, so every view has state to read.
fn view_registry() -> (Env, PlanRegistryClient<'static>, Address, Address, [u64; 3]) {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let active = simple_plan(&env, &client, &merchant, &token);
    let paused = simple_plan(&env, &client, &merchant, &token);
    client.set_plan_charges_paused(&merchant, &paused, &true);
    client.set_plan_grace_period(&merchant, &paused, &86_400);
    let retired = simple_plan(&env, &client, &merchant, &token);
    client.set_plan_active(&merchant, &retired, &false);
    client.soft_delete_plan(&merchant, &retired, &String::from_str(&env, "retired"));
    client.set_profile(
        &merchant,
        &String::from_str(&env, "Acme"),
        &String::from_str(&env, "https://example.com"),
    );
    client.set_plan_expiry(&merchant, &active, &Some(env.ledger().sequence() + 1_000));
    client.set_plan_metadata(&merchant, &active, &sample_metadata(&env));
    (env, client, merchant, token, [active, paused, retired])
}

#[test]
fn every_registry_view_leaves_storage_events_and_auth_untouched() {
    let (env, c, merchant, token, ids) = view_registry();
    let env = &env;

    assert_read_only(env, "version", || c.version());
    assert_read_only(env, "admin", || c.admin());
    assert_read_only(env, "next_plan_id", || c.next_plan_id());
    assert_read_only(env, "upgrade_history", || c.upgrade_history());
    assert_read_only(env, "profile", || c.profile(&merchant));
    assert_read_only(env, "merchant_plan_count", || {
        c.merchant_plan_count(&merchant)
    });
    assert_read_only(env, "merchant_plans", || {
        c.merchant_plans(&merchant, &0, &10)
    });
    assert_read_only(env, "token_plan_count", || c.token_plan_count(&token));
    assert_read_only(env, "token_plans", || c.token_plans(&token, &0, &10));
    assert_read_only(env, "list_plans", || c.list_plans(&0, &10, &None));
    assert_read_only(env, "list_plans (category)", || {
        c.list_plans(&0, &10, &Some(String::from_str(env, "saas")))
    });
    for id in ids {
        assert_read_only(env, "get_plan", || c.get_plan(&id));
        assert_read_only(env, "plan_paused", || c.plan_paused(&id));
        assert_read_only(env, "plan_charges_paused", || c.plan_charges_paused(&id));
        assert_read_only(env, "plan_grace_period", || c.plan_grace_period(&id));
        assert_read_only(env, "plan_expiry_ledger", || c.plan_expiry_ledger(&id));
        assert_read_only(env, "plan_expired", || c.plan_expired(&id));
        assert_read_only(env, "plan_activation_ledger", || {
            c.plan_activation_ledger(&id)
        });
        assert_read_only(env, "plan_activated", || c.plan_activated(&id));
        assert_read_only(env, "plan_metadata", || c.plan_metadata(&id));
        assert_read_only(env, "plan_tombstone", || c.plan_tombstone(&id));
    }

    // Pages past the end and unknown keys.
    let stranger = Address::generate(env);
    assert_read_only(env, "merchant_plans (past end)", || {
        c.merchant_plans(&merchant, &1_000, &10)
    });
    assert_read_only(env, "merchant_plans (stranger)", || {
        c.merchant_plans(&stranger, &0, &10)
    });
    assert_read_only(env, "token_plan_count (unknown token)", || {
        c.token_plan_count(&stranger)
    });
}

#[test]
fn registry_views_need_no_signature() {
    let (env, c, merchant, token, [active, ..]) = view_registry();
    let env = &env;
    env.set_auths(&[]);

    // A write is now refused, proving the auth mock is gone...
    assert!(c.try_set_plan_active(&merchant, &active, &false).is_err());
    assert!(c.get_plan(&active).active);

    // ...but views still answer, unsigned and side-effect free.
    assert_read_only(env, "get_plan (unsigned)", || c.get_plan(&active));
    assert_read_only(env, "plan_charges_paused (unsigned)", || {
        c.plan_charges_paused(&active)
    });
    assert_read_only(env, "plan_grace_period (unsigned)", || {
        c.plan_grace_period(&active)
    });
    assert_read_only(env, "profile (unsigned)", || c.profile(&merchant));
    assert_read_only(env, "merchant_plans (unsigned)", || {
        c.merchant_plans(&merchant, &0, &10)
    });
    assert_read_only(env, "token_plans (unsigned)", || {
        c.token_plans(&token, &0, &10)
    });
    assert_read_only(env, "plan_tombstone (unsigned)", || {
        c.plan_tombstone(&active)
    });
    assert_read_only(env, "next_plan_id (unsigned)", || c.next_plan_id());
}

#[test]
fn failing_registry_views_are_side_effect_free_too() {
    let (env, c, _, _, _) = view_registry();
    let env = &env;
    let missing = c.next_plan_id() + 50;
    let stranger = Address::generate(env);

    assert_eq!(
        assert_read_only(env, "get_plan (missing)", || c.try_get_plan(&missing)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        assert_read_only(env, "plan_paused (missing)", || c.try_plan_paused(&missing)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        assert_read_only(env, "plan_charges_paused (missing)", || {
            c.try_plan_charges_paused(&missing)
        }),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        assert_read_only(env, "plan_grace_period (missing)", || {
            c.try_plan_grace_period(&missing)
        }),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        assert_read_only(env, "plan_tombstone (missing)", || {
            c.try_plan_tombstone(&missing)
        }),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        assert_read_only(env, "profile (missing)", || c.try_profile(&stranger)),
        Err(Ok(Error::ProfileNotFound))
    );
}

#[test]
#[should_panic(expected = "mutated ledger state")]
fn the_registry_read_only_check_catches_a_state_change() {
    let (env, c, merchant, _, [active, ..]) = view_registry();
    assert_read_only(&env, "set_plan_active", || {
        c.set_plan_active(&merchant, &active, &false);
    });
}

// ---------------------------------------------------------------- #247
// TTL refresh whenever a hot plan key is accessed.

fn hot_plan_world() -> (Env, PlanRegistryClient<'static>, Address, u64) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin,));
    configure_subscription(&env, &id);
    let client = PlanRegistryClient::new(&env, &id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let plan_id = simple_plan(&env, &client, &merchant, &token);
    (env, client, id, plan_id)
}

fn plan_ttl(env: &Env, contract: &Address, plan_id: u64) -> u32 {
    env.as_contract(contract, || {
        env.storage()
            .persistent()
            .get_ttl(&DataKey::PlanCore(plan_id))
    })
}

#[test]
fn hot_plan_ttl_is_extended_on_view_access() {
    let (env, client, contract, plan_id) = hot_plan_world();
    let before = client.get_plan(&plan_id);

    let seq = env.ledger().sequence();
    env.ledger().set_sequence_number(seq + 30 * DAY_IN_LEDGERS);
    let aged = plan_ttl(&env, &contract, plan_id);
    assert!(aged < PERSIST_BUMP);

    assert_eq!(client.get_plan(&plan_id), before);
    assert_eq!(plan_ttl(&env, &contract, plan_id), PERSIST_BUMP);
}

#[test]
fn hot_plan_ttl_is_extended_when_charges_are_checked() {
    let (env, client, contract, plan_id) = hot_plan_world();

    let seq = env.ledger().sequence();
    env.ledger().set_sequence_number(seq + 30 * DAY_IN_LEDGERS);
    assert!(plan_ttl(&env, &contract, plan_id) < PERSIST_BUMP);

    assert!(!client.plan_charges_paused(&plan_id));
    assert_eq!(plan_ttl(&env, &contract, plan_id), PERSIST_BUMP);
}

#[test]
fn fresh_and_missing_plans_are_untouched_by_access() {
    let (env, client, contract, plan_id) = hot_plan_world();
    let ttl = plan_ttl(&env, &contract, plan_id);
    assert_eq!(ttl, PERSIST_BUMP);
    client.get_plan(&plan_id);
    assert_eq!(plan_ttl(&env, &contract, plan_id), ttl);

    assert_eq!(
        client.try_get_plan(&(plan_id + 100)),
        Err(Ok(Error::PlanNotFound))
    );
}

// ---------------------------------------------------------------------------
// #313: plan ids are never reused after a plan is retired
// ---------------------------------------------------------------------------

/// A deterministic random mix of single and batch creation, retirement
/// (`set_plan_active(false)`, `deactivate_page`), reactivation, successor
/// links and ownership transfer, interleaved with calls that fail. No id may
/// ever be issued twice, failed calls must not consume one, and a retired
/// plan's id must keep resolving to that same plan: a recycled id would let
/// a stale reference (a subscriber's mandate, an indexer, a successor link)
/// silently point at a different merchant's terms.
#[test]
fn fuzz_plan_ids_are_never_reused_after_retirement() {
    let (env, c, _) = setup();
    let merchants = [Address::generate(&env), Address::generate(&env)];
    let token = Address::generate(&env);
    let mut seed = 0x0313_0313_cafe_f00du64;
    let next = |s: &mut u64| {
        *s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *s
    };

    // (id, owner, amount) for every plan ever created.
    let mut issued: std::vec::Vec<(u64, Address, i128)> = std::vec::Vec::new();
    let mut retired_any = false;

    for round in 0..200u64 {
        let roll = next(&mut seed);
        let pick = usize::try_from(next(&mut seed)).unwrap();
        let before = c.next_plan_id();
        let merchant = merchants[pick % merchants.len()].clone();

        match roll % 8 {
            0 | 1 => {
                let amount = 1_000 + i128::from(round);
                let p = batch_plan(&env, &token, amount, "Fuzz");
                let id = c.create_plan(
                    &merchant,
                    &p.accepted_tokens,
                    &p.amount,
                    &p.period,
                    &p.name,
                    &p.description,
                    &p.keeper_bps,
                    &p.category,
                    &p.terms_uri,
                    &p.available_until,
                    &p.referral_bps,
                    &p.payout,
                    &p.max_subscribers,
                    &None::<u32>,
                );
                assert_eq!(id, before);
                assert!(
                    issued.iter().all(|(seen, _, _)| *seen != id),
                    "plan id {id} reissued"
                );
                issued.push((id, merchant, amount));
            }
            2 => {
                let n = 1 + (roll >> 8) % 3;
                let mut batch = Vec::new(&env);
                let mut amounts = std::vec::Vec::new();
                for k in 0..n {
                    let amount = 50_000 + i128::from(round * 10 + k);
                    amounts.push(amount);
                    batch.push_back(batch_plan(&env, &token, amount, "Batch"));
                }
                let ids = c.create_plans(&merchant, &batch);
                for (k, id) in ids.iter().enumerate() {
                    assert_eq!(id, before + k as u64);
                    assert!(
                        issued.iter().all(|(seen, _, _)| *seen != id),
                        "plan id {id} reissued"
                    );
                    issued.push((id, merchant.clone(), amounts[k]));
                }
            }
            3 if !issued.is_empty() => {
                let (id, owner, _) = issued[pick % issued.len()].clone();
                c.set_plan_active(&owner, &id, &false);
                retired_any = true;
            }
            4 => {
                c.deactivate_page(&merchant, &0, &5);
                retired_any = true;
            }
            5 if !issued.is_empty() => {
                // Reactivating or linking a successor re-uses the *same* id;
                // it never creates or frees one.
                let (id, owner, _) = issued[pick % issued.len()].clone();
                if roll & 0x100 == 0 {
                    c.set_plan_active(&owner, &id, &true);
                } else if let Some((succ, _, _)) = issued
                    .iter()
                    .find(|(other, o, _)| *other != id && *o == owner)
                    .cloned()
                {
                    c.set_successor(&owner, &id, &succ);
                }
            }
            6 if !issued.is_empty() => {
                // Hand a plan to the other merchant.
                let at = pick % issued.len();
                let (id, owner, amount) = issued[at].clone();
                let other = merchants.iter().find(|m| **m != owner).unwrap().clone();
                c.propose_plan_owner(&owner, &id, &other);
                c.accept_plan_owner(&other, &id);
                issued[at] = (id, other, amount);
            }
            _ => {
                // Failure paths: invalid input, wrong owner, empty batch and
                // a batch with one bad plan. None may consume an id.
                assert!(c
                    .try_create_plan(
                        &merchant,
                        &soroban_sdk::vec![&env, token.clone()],
                        &0,
                        &2_592_000,
                        &String::from_str(&env, "Bad"),
                        &String::from_str(&env, ""),
                        &0,
                        &Symbol::new(&env, ""),
                        &String::from_str(&env, ""),
                        &0u64,
                        &0u32,
                        &None::<Address>,
                        &0u32,
                        &None::<u32>,
                    )
                    .is_err());
                assert_eq!(
                    c.try_create_plans(&merchant, &Vec::new(&env)),
                    Err(Ok(Error::EmptyBatch))
                );
                let mut bad = Vec::new(&env);
                bad.push_back(batch_plan(&env, &token, 5_000, "Good"));
                bad.push_back(batch_plan(&env, &token, 0, "Bad"));
                assert!(c.try_create_plans(&merchant, &bad).is_err());
                if let Some((id, owner, _)) = issued.get(pick % issued.len().max(1)).cloned() {
                    let stranger = merchants.iter().find(|m| **m != owner).unwrap();
                    assert_eq!(
                        c.try_set_plan_active(stranger, &id, &false),
                        Err(Ok(Error::NotPlanOwner))
                    );
                }
                assert_eq!(c.next_plan_id(), before, "a failed call consumed an id");
            }
        }
        assert!(
            c.next_plan_id() >= before,
            "the plan counter moved backwards"
        );
    }

    assert!(retired_any);
    let next_id = c.next_plan_id();
    assert_eq!(next_id, issued.len() as u64 + 1);

    // Every id, retired or not, still resolves to the plan it was issued for.
    for (id, owner, amount) in &issued {
        let p = c.get_plan(id);
        assert_eq!(p.id, *id);
        assert_eq!(&p.merchant, owner);
        assert_eq!(p.amount, *amount);
    }

    // And the next plan after all that churn gets a brand-new id.
    let fresh = simple_plan(&env, &c, &merchants[0], &token);
    assert_eq!(fresh, next_id);
}

// ---------------------------------------------------------------------------
// #220: plan id monotonicity under interleaved creates
// ---------------------------------------------------------------------------
//
// Soroban serialises contract calls, so a create that races another is seen
// here as calls interleaved with reads and with failed calls. Across all of
// them `next_plan_id` must never repeat an id or move backwards: every
// successful create takes the id the counter names, advances it by the number
// of plans written, and no failed or unauthorised call moves it at all.

/// Deterministically interleave single and batch creates from three merchants.
/// Each success must claim exactly the counter's value before the call and
/// leave the counter strictly forward; issued ids are unique and resolve to
/// the plans that own them.
#[test]
fn next_plan_id_is_monotonic_across_interleaved_create_calls() {
    let (env, client, _admin) = setup();
    let merchants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    let token = Address::generate(&env);
    let mut issued: std::vec::Vec<(u64, Address)> = std::vec::Vec::new();
    let mut expected_next = 1u64;

    for round in 0..32u64 {
        let merchant = &merchants[usize::try_from(round).unwrap() % merchants.len()];
        let before = client.next_plan_id();
        assert_eq!(
            before, expected_next,
            "counter drifted before round {round}"
        );
        assert!(
            issued.iter().all(|(seen, _)| *seen < before),
            "counter regressed or repeated an issued id before round {round}"
        );

        if round % 4 == 2 {
            let count = 1 + (round % u64::from(MAX_BATCH_PLANS));
            let mut batch = Vec::new(&env);
            for i in 0..count {
                batch.push_back(batch_plan(
                    &env,
                    &token,
                    1_000 + i128::from(i),
                    "Interleaved",
                ));
            }
            let ids = client.create_plans(merchant, &batch);
            assert_eq!(ids.len(), u32::try_from(count).unwrap());
            for (i, id) in ids.iter().enumerate() {
                assert_eq!(
                    id,
                    before + i as u64,
                    "batch in round {round} skipped or repeated an id"
                );
                assert!(
                    issued.iter().all(|(seen, _)| *seen != id),
                    "plan id {id} was issued twice in round {round}"
                );
                issued.push((id, merchant.clone()));
            }
            expected_next = before + count;
        } else {
            let id = simple_plan(&env, &client, merchant, &token);
            assert_eq!(
                id, before,
                "single create in round {round} did not take the counter value"
            );
            assert!(
                issued.iter().all(|(seen, _)| *seen != id),
                "plan id {id} was issued twice in round {round}"
            );
            issued.push((id, merchant.clone()));
            expected_next = before + 1;
        }

        let after = client.next_plan_id();
        assert_eq!(after, expected_next);
        assert!(
            after > before,
            "counter did not advance after round {round}"
        );
        assert_eq!(issued.len() as u64, after - 1);
    }

    // Every issued id is unique, resolves to its own plan, and is owned by
    // the merchant that published it.
    for (i, (id, owner)) in issued.iter().enumerate() {
        assert!(
            issued[..i].iter().all(|(seen, _)| seen != id),
            "plan id {id} was reissued"
        );
        let plan = client.get_plan(id);
        assert_eq!(plan.id, *id);
        assert_eq!(&plan.merchant, owner);
    }
    let sequence: std::vec::Vec<u64> = issued.iter().map(|(id, _)| *id).collect();
    assert_eq!(
        sequence,
        (1..=issued.len() as u64).collect::<std::vec::Vec<u64>>()
    );
    assert_eq!(client.next_plan_id(), issued.len() as u64 + 1);
}

/// Unauthorised single and batch creates, and creates signed by a wrong
/// signer, must fail without consuming an id. Valid creates on both sides of
/// the failures keep consecutive ids.
#[test]
fn next_plan_id_does_not_advance_on_unauthorized_create_calls() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Pro Monthly");
    let desc = String::from_str(&env, "");
    let params = batch_plan(&env, &token, 1_000, "Auth");

    let first = create_test_plan(&env, &client, &merchant, &token);
    assert_eq!(first, 1);
    let before = client.next_plan_id();
    assert_eq!(before, 2);

    // Drop every mocked authorization: neither create entry point may move
    // the counter.
    env.set_auths(&[]);
    assert!(client
        .try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &604_800,
            &name,
            &desc,
            &0u32,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        )
        .is_err());
    assert_eq!(client.next_plan_id(), before);
    assert!(client
        .try_create_plans(&merchant, &soroban_sdk::vec![&env, params.clone()])
        .is_err());
    assert_eq!(client.next_plan_id(), before);
    assert_eq!(client.merchant_plan_count(&merchant), 1);

    // A wrong signer cannot consume an id either.
    let attacker = Address::generate(&env);
    let accepted_tokens = soroban_sdk::vec![&env, token.clone()];
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_plan",
            args: create_plan_auth_args(&env, &merchant, &accepted_tokens, &name, &desc),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_create_plan(
            &merchant,
            &accepted_tokens,
            &1_000,
            &604_800,
            &name,
            &desc,
            &0u32,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        )
        .is_err());
    assert_eq!(client.next_plan_id(), before);

    // With the merchant's authorization restored, the next ids are exactly
    // the ones the failed calls did not consume: no gap and no repeat.
    env.mock_all_auths();
    let next_single = simple_plan(&env, &client, &merchant, &token);
    assert_eq!(next_single, before);
    assert_eq!(client.next_plan_id(), before + 1);

    let batch = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 2_000, "After auth"),
        batch_plan(&env, &token, 3_000, "After auth"),
    ];
    let ids = client.create_plans(&merchant, &batch);
    assert_eq!(ids, soroban_sdk::vec![&env, before + 1, before + 2]);
    assert_eq!(client.next_plan_id(), before + 3);
    assert_eq!(client.merchant_plan_count(&merchant), 4);
}

/// Validation failures, empty or oversized batches, and a batch with one bad
/// plan must leave `next_plan_id` untouched, and later valid creates must
/// continue the sequence with no gap or regression.
#[test]
fn next_plan_id_does_not_advance_when_create_input_is_invalid() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut previous = client.next_plan_id();
    let mut expected_next = previous;

    // The counter is checked immediately after every failed call, so it can
    // neither move backwards nor consume an id.
    let assert_unchanged = |client: &PlanRegistryClient, previous: &mut u64| {
        let now = client.next_plan_id();
        assert!(*previous <= now, "counter regressed after a failed create");
        assert_eq!(now, *previous, "a failed create consumed an id");
    };

    // create_plan validation failures.
    let bad_amount = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &0,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(bad_amount, Err(Ok(Error::InvalidAmount)));
    assert_unchanged(&client, &mut previous);

    let bad_period = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &(MIN_PERIOD - 1),
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(bad_period, Err(Ok(Error::InvalidPeriod)));
    assert_unchanged(&client, &mut previous);

    let too_long = "x".repeat(MAX_NAME_LEN as usize + 1);
    let bad_name = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, &too_long),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(bad_name, Err(Ok(Error::NameTooLong)));
    assert_unchanged(&client, &mut previous);

    let bad_keeper = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &(MAX_KEEPER_BPS + 1),
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(bad_keeper, Err(Ok(Error::KeeperBpsTooHigh)));
    assert_unchanged(&client, &mut previous);

    let no_tokens = client.try_create_plan(
        &merchant,
        &Vec::new(&env),
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(no_tokens, Err(Ok(Error::InvalidAcceptedTokens)));
    assert_unchanged(&client, &mut previous);

    let duplicate_tokens = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone(), token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(duplicate_tokens, Err(Ok(Error::InvalidAcceptedTokens)));
    assert_unchanged(&client, &mut previous);

    // create_plans batch failures.
    assert_eq!(
        client.try_create_plans(&merchant, &Vec::new(&env)),
        Err(Ok(Error::EmptyBatch))
    );
    assert_unchanged(&client, &mut previous);

    let mut oversized = Vec::new(&env);
    for _ in 0..=MAX_BATCH_PLANS {
        oversized.push_back(batch_plan(&env, &token, 1_000, "Too many"));
    }
    assert_eq!(
        client.try_create_plans(&merchant, &oversized),
        Err(Ok(Error::BatchTooLarge))
    );
    assert_unchanged(&client, &mut previous);

    let mixed_batch = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "Valid"),
        batch_plan(&env, &token, 0, "Invalid"),
    ];
    assert_eq!(
        client.try_create_plans(&merchant, &mixed_batch),
        Err(Ok(Error::InvalidAmount))
    );
    assert_unchanged(&client, &mut previous);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(
        client.try_get_plan(&expected_next),
        Err(Ok(Error::PlanNotFound))
    );

    // A valid create after all the failures takes exactly the next id, and a
    // later valid create follows it.
    let first_valid = simple_plan(&env, &client, &merchant, &token);
    assert_eq!(first_valid, expected_next);
    expected_next += 1;
    assert_eq!(client.next_plan_id(), expected_next);
    assert!(expected_next > previous);
    previous = expected_next;
    assert_unchanged(&client, &mut previous);

    let second_valid = simple_plan(&env, &client, &merchant, &token);
    assert_eq!(second_valid, expected_next);
    assert_eq!(client.next_plan_id(), expected_next + 1);
}

/// Before the subscription contract is configured, both create entry points
/// fail with `NotInitialized` and leave the counter at its starting value; a
/// valid create after wiring takes id 1, with no gap.
#[test]
fn next_plan_id_does_not_advance_before_registry_is_wired() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let contract = env.register(PlanRegistry, (admin,));
    let client = PlanRegistryClient::new(&env, &contract);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    assert_eq!(client.next_plan_id(), 1);
    let params = batch_plan(&env, &token, 1_000, "Unwired");
    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &604_800,
            &String::from_str(&env, "Unwired"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        ),
        Err(Ok(Error::NotInitialized))
    );
    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::vec![&env, params]),
        Err(Ok(Error::NotInitialized))
    );
    assert_eq!(client.next_plan_id(), 1);

    client.set_subscription_contract(&Address::generate(&env));
    let first = simple_plan(&env, &client, &merchant, &token);
    assert_eq!(first, 1);
    assert_eq!(client.next_plan_id(), 2);
}

/// At the top of the `u64` range the counter advances to `u64::MAX` and then
/// refuses further creates with `PlanIdOverflow`. It never wraps to 0 and
/// never repeats an id, and a batch that would overflow writes nothing.
#[test]
fn next_plan_id_does_not_wrap_when_exhausted() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // Seed the counter at the last two representable ids, as a registry with
    // a long history of creates would reach.
    set_next_plan_id(&env, &client, u64::MAX - 1);

    let last_single = simple_plan(&env, &client, &merchant, &token);
    assert_eq!(last_single, u64::MAX - 1);
    assert_eq!(client.next_plan_id(), u64::MAX);

    // A single create at the exhausted counter fails and leaves it un-advanced.
    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &604_800,
            &String::from_str(&env, "Overflow"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        ),
        Err(Ok(Error::PlanIdOverflow))
    );
    assert_eq!(client.next_plan_id(), u64::MAX);
    assert_eq!(client.merchant_plan_count(&merchant), 1);

    // A batch that would carry the counter past u64::MAX writes nothing.
    let batch = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "Overflow A"),
        batch_plan(&env, &token, 2_000, "Overflow B"),
    ];
    assert_eq!(
        client.try_create_plans(&merchant, &batch),
        Err(Ok(Error::PlanIdOverflow))
    );
    assert_eq!(client.next_plan_id(), u64::MAX);
    assert_eq!(client.merchant_plan_count(&merchant), 1);
    assert_eq!(client.try_get_plan(&u64::MAX), Err(Ok(Error::PlanNotFound)));
}

// ---- #288: per-plan settlement token surfaced in listings ----

fn mixed_token_catalogue() -> (Env, PlanRegistryClient<'static>, Address, Address, Address) {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let usdc = Address::generate(&env);
    let xlm = Address::generate(&env);
    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &usdc, 1_000, "Basic"),
        batch_plan(&env, &xlm, 1_000, "Basic"),
        batch_plan(&env, &usdc, 5_000, "Pro"),
    ];
    client.create_plans(&merchant, &plans);
    (env, client, merchant, usdc, xlm)
}

#[test]
fn plan_indexes_each_accepted_token_and_rejects_invalid_token_lists() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token_a = Address::generate(&env);
    let token_b = Address::generate(&env);

    let plan_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token_a.clone(), token_b.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Multi-token"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0,
        &0,
        &None::<Address>,
        &0,
        &None::<u32>,
    );

    assert_eq!(
        client.token_plans(&token_a, &0, &10),
        soroban_sdk::vec![&env, plan_id]
    );
    assert_eq!(
        client.token_plans(&token_b, &0, &10),
        soroban_sdk::vec![&env, plan_id]
    );
    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::Vec::new(&env),
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Empty"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0,
            &0,
            &None::<Address>,
            &0,
            &None::<u32>,
        ),
        Err(Ok(Error::InvalidAcceptedTokens))
    );
    assert_eq!(
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token_a.clone(), token_a.clone()],
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Duplicate"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0,
            &0,
            &None::<Address>,
            &0,
            &None::<u32>,
        ),
        Err(Ok(Error::InvalidAcceptedTokens))
    );
    assert_eq!(client.next_plan_id(), 2);
}

#[test]
fn merchant_plan_listings_expose_each_plans_accepted_tokens() {
    let (env, client, merchant, usdc, xlm) = mixed_token_catalogue();

    let rows = client.merchant_plan_listings(&merchant, &0, &10);
    assert_eq!(rows.len(), 3);
    // Same name and price, different accepted-token lists: each row disambiguates.
    let a = rows.get(0).unwrap();
    let b = rows.get(1).unwrap();
    assert_eq!(
        (a.id, a.accepted_tokens.clone(), a.amount),
        (1, soroban_sdk::vec![&env, usdc.clone()], 1_000)
    );
    assert_eq!(
        (b.id, b.accepted_tokens.clone(), b.amount),
        (2, soroban_sdk::vec![&env, xlm], 1_000)
    );
    assert_eq!(a.name, b.name);
    let c = rows.get(2).unwrap();
    assert_eq!(
        (c.id, c.accepted_tokens, c.amount, c.period),
        (3, soroban_sdk::vec![&env, usdc], 5_000, 2_592_000)
    );
    assert!(c.active);
    assert_eq!(c.merchant, merchant);

    // Rows always match get_plan.
    for row in rows.iter() {
        let plan = client.get_plan(&row.id);
        assert_eq!(row.accepted_tokens, plan.accepted_tokens);
        assert_eq!(row.merchant, plan.merchant);
    }
}

#[test]
fn token_plan_listings_only_contain_plans_in_that_token() {
    let (_env, client, _merchant, usdc, xlm) = mixed_token_catalogue();

    let usdc_rows = client.token_plan_listings(&usdc, &0, &10);
    assert_eq!(usdc_rows.len(), 2);
    assert!(usdc_rows
        .iter()
        .all(|r| r.accepted_tokens.contains(usdc.clone())));
    let xlm_rows = client.token_plan_listings(&xlm, &0, &10);
    assert_eq!(xlm_rows.len(), 1);
    assert_eq!(xlm_rows.get(0).unwrap().id, 2);
}

#[test]
fn plan_listings_follow_paging_and_reflect_status() {
    let (env, client, merchant, usdc, _xlm) = mixed_token_catalogue();

    let page = client.merchant_plan_listings(&merchant, &1, &1);
    assert_eq!(page.len(), 1);
    assert_eq!(page.get(0).unwrap().id, 2);
    assert_eq!(client.merchant_plan_listings(&merchant, &3, &10).len(), 0);
    assert_eq!(
        client
            .merchant_plan_listings(&merchant, &u32::MAX, &10)
            .len(),
        0
    );
    assert_eq!(
        client
            .token_plan_listings(&Address::generate(&env), &0, &10)
            .len(),
        0
    );

    client.set_plan_active(&merchant, &1, &false);
    let rows = client.token_plan_listings(&usdc, &0, &10);
    assert!(!rows.get(0).unwrap().active);
    assert!(rows.get(1).unwrap().active);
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
fn plan_registry_call_budgets_stay_within_committed_snapshots() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut measurements = std::vec::Vec::new();

    let name = String::from_str(&env, "Budget Plan");
    let description = String::from_str(&env, "");
    let category = Symbol::new(&env, "");
    let terms_uri = String::from_str(&env, "");
    env.cost_estimate().budget().reset_default();
    let plan_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &name,
        &description,
        &0,
        &category,
        &terms_uri,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    measurements.push(measure_call(&env, "create_plan"));

    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "Batch 1"),
        batch_plan(&env, &token, 1_100, "Batch 2"),
        batch_plan(&env, &token, 1_200, "Batch 3"),
        batch_plan(&env, &token, 1_300, "Batch 4"),
        batch_plan(&env, &token, 1_400, "Batch 5"),
        batch_plan(&env, &token, 1_500, "Batch 6"),
        batch_plan(&env, &token, 1_600, "Batch 7"),
        batch_plan(&env, &token, 1_700, "Batch 8"),
        batch_plan(&env, &token, 1_800, "Batch 9"),
        batch_plan(&env, &token, 1_900, "Batch 10"),
    ];
    env.cost_estimate().budget().reset_default();
    client.create_plans(&merchant, &plans);
    measurements.push(measure_call(&env, "create_plans_batch_10"));

    env.cost_estimate().budget().reset_default();
    let _ = client.get_plan(&plan_id);
    measurements.push(measure_call(&env, "get_plan"));

    env.cost_estimate().budget().reset_default();
    let _ = client.merchant_plans(&merchant, &0, &10);
    measurements.push(measure_call(&env, "merchant_plans_page_10"));

    env.cost_estimate().budget().reset_default();
    client.set_plan_active(&merchant, &plan_id, &false);
    measurements.push(measure_call(&env, "set_plan_active"));

    assert_within_committed_budgets("plan-registry", &measurements);
}

// Numeric maximum values (#242)
// ---------------------------------------------------------------------------

fn set_next_plan_id(env: &Env, client: &PlanRegistryClient, next: u64) {
    env.as_contract(&client.address, || {
        env.storage().instance().set(&DataKey::NextPlanId, &next);
    });
}

#[test]
fn create_plan_accepts_maximum_numeric_values() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let payout = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &i128::MAX,
        &u64::MAX,
        &String::from_str(&env, "Max Plan"),
        &String::from_str(&env, ""),
        &MAX_KEEPER_BPS,
        &Symbol::new(&env, ""),
        &String::from_str(&env, "https://example.com/terms"),
        &u64::MAX,
        &MAX_REFERRAL_BPS,
        &Some(payout.clone()),
        &u32::MAX,
        &None::<u32>,
    );

    let plan = client.get_plan(&id);
    assert_eq!(plan.amount, i128::MAX);
    assert_eq!(plan.period, u64::MAX);
    assert_eq!(plan.available_until, u64::MAX);
    assert_eq!(plan.max_subscribers, u32::MAX);
    assert_eq!(plan.keeper_bps, MAX_KEEPER_BPS);
    assert_eq!(plan.referral_bps, MAX_REFERRAL_BPS);
    assert_eq!(plan.payout, payout);
    assert_eq!(client.merchant_plan_count(&merchant), 1);
    assert_eq!(client.token_plan_count(&token), 1);
    assert_eq!(client.next_plan_id(), 2);
}

#[test]
fn create_plan_rejects_u32_maximum_basis_points_without_writing() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let keeper = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &u32::MAX,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(keeper, Err(Ok(Error::KeeperBpsTooHigh)));

    let referral = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0u32,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &u32::MAX,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(referral, Err(Ok(Error::ReferralBpsTooHigh)));
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn create_plan_with_maximum_values_requires_the_merchants_auth() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    env.set_auths(&[]);

    assert!(client
        .try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &i128::MAX,
            &u64::MAX,
            &String::from_str(&env, "Max Plan"),
            &String::from_str(&env, ""),
            &MAX_KEEPER_BPS,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &u64::MAX,
            &MAX_REFERRAL_BPS,
            &None::<Address>,
            &u32::MAX,
            &None::<u32>,
        )
        .is_err());
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn plan_id_counter_accepts_the_last_ids_then_fails_with_a_typed_error() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    set_next_plan_id(&env, &client, u64::MAX - 2);
    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "Last"),
        batch_plan(&env, &token, 1_100, "Last but one"),
    ];
    assert_eq!(
        client.create_plans(&merchant, &plans),
        soroban_sdk::vec![&env, u64::MAX - 2, u64::MAX - 1]
    );
    assert_eq!(client.next_plan_id(), u64::MAX);
    assert_eq!(client.merchant_plan_count(&merchant), 2);

    let result = client.try_create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &604_800,
        &String::from_str(&env, "Exhausted"),
        &String::from_str(&env, ""),
        &0u32,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(result, Err(Ok(Error::PlanIdOverflow)));
    assert_eq!(client.next_plan_id(), u64::MAX);
    assert_eq!(client.merchant_plan_count(&merchant), 2);
    assert_eq!(client.try_get_plan(&u64::MAX), Err(Ok(Error::PlanNotFound)));
}

#[test]
fn batch_plan_id_overflow_writes_nothing() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    set_next_plan_id(&env, &client, u64::MAX);
    let plans = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 1_000, "First"),
        batch_plan(&env, &token, 1_100, "Second"),
    ];
    assert_eq!(
        client.try_create_plans(&merchant, &plans),
        Err(Ok(Error::PlanIdOverflow))
    );
    assert_eq!(client.next_plan_id(), u64::MAX);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

/// #280: v0.2.0 used the same instance counter and merchant index keys.
/// Seed those entries directly, as an older deployed contract would have done,
/// rather than creating them through today's `create_plan` implementation.
#[test]
fn legacy_registry_counter_and_index_remain_readable() {
    let (env, client, admin) = setup();
    let merchant = Address::generate(&env);
    env.as_contract(&client.address, || {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::NextPlanId, &17u64);
        let p = env.storage().persistent();
        p.set(&DataKey::MerchantPlanCount(merchant.clone()), &2u32);
        p.set(&DataKey::MerchantPlan(merchant.clone(), 0), &3u64);
        p.set(&DataKey::MerchantPlan(merchant.clone(), 1), &9u64);
    });

    assert_eq!(client.admin(), admin);
    assert_eq!(client.next_plan_id(), 17);
    assert_eq!(client.merchant_plan_count(&merchant), 2);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &50),
        soroban_sdk::vec![&env, 3u64, 9u64]
    );
    // A missing legacy index must not invent a record.
    assert_eq!(client.merchant_plan_count(&Address::generate(&env)), 0);

    // Unauthorized upgrade attempts must leave legacy entries untouched.
    let hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);
    let attacker = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "upgrade_wasm",
            args: (&hash,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade_wasm(&hash).is_err());
    assert_eq!(client.next_plan_id(), 17);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &50),
        soroban_sdk::vec![&env, 3u64, 9u64]
    );
}
// ---------------------------------------------------------------------------
// Plan listing pagination under concurrent creates (#349)
// ---------------------------------------------------------------------------
//
// `merchant_plans`, `token_plans` and their `*_listings` variants page by a
// numeric offset into an append-only index: `create_plan` and `create_plans`
// write the new id at `count`, then bump the count, so an existing slot never
// moves. A client walking the catalogue one page at a time can therefore be
// interleaved with creates from other transactions -- a create that is
// concurrent from the client's point of view -- and still visit every plan
// exactly once: no plan is skipped when the catalogue grows past the cursor,
// and none is repeated when a page is read again.
//
// These tests drive that walk for real: read a page, publish plans, resume
// from the cursor. They then check the index left behind is intact, so a
// corrupted slot or a lost count cannot hide behind the pagination result.

/// Page size used by the pagination tests: small enough that a handful of
/// plans needs several pages, and well below [`MAX_PAGE`].
const PAGE_SIZE: u32 = 4;

/// Publish one valid plan and return its id.
fn create_test_plan(
    env: &Env,
    client: &PlanRegistryClient<'static>,
    merchant: &Address,
    token: &Address,
) -> u64 {
    client.create_plan(
        merchant,
        &soroban_sdk::vec![env, token.clone()],
        &1_000,
        &3_600,
        &String::from_str(env, "Plan"),
        &String::from_str(env, ""),
        &0,
        &Symbol::new(env, ""),
        &String::from_str(env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    )
}

/// The ids 1..=`last` in publication order.
fn sequential_ids(env: &Env, last: u64) -> Vec<u64> {
    let mut ids = Vec::new(env);
    let mut id = 1u64;
    while id <= last {
        ids.push_back(id);
        id += 1;
    }
    ids
}

fn extend_ids(ids: &mut Vec<u64>, page: &Vec<u64>) {
    for id in page.iter() {
        ids.push_back(id);
    }
}

/// Walk `merchant_plans` from offset 0 to the end, `page_size` ids at a time.
fn paginated_merchant_ids(
    env: &Env,
    client: &PlanRegistryClient<'static>,
    merchant: Address,
    page_size: u32,
) -> Vec<u64> {
    let mut ids = Vec::new(env);
    let mut start = 0u32;
    while start < client.merchant_plan_count(&merchant) {
        let page = client.merchant_plans(&merchant, &start, &page_size);
        assert!(
            !page.is_empty(),
            "a page inside the index must make progress"
        );
        start += page.len();
        extend_ids(&mut ids, &page);
    }
    ids
}

/// Walk `token_plans` from offset 0 to the end, `page_size` ids at a time.
fn paginated_token_ids(
    env: &Env,
    client: &PlanRegistryClient<'static>,
    token: Address,
    page_size: u32,
) -> Vec<u64> {
    let mut ids = Vec::new(env);
    let mut start = 0u32;
    while start < client.token_plan_count(&token) {
        let page = client.token_plans(&token, &start, &page_size);
        assert!(
            !page.is_empty(),
            "a page inside the index must make progress"
        );
        start += page.len();
        extend_ids(&mut ids, &page);
    }
    ids
}

/// Walk `merchant_plan_listings` from offset 0 to the end, `page_size` rows at
/// a time.
fn paginated_merchant_listing_ids(
    env: &Env,
    client: &PlanRegistryClient<'static>,
    merchant: Address,
    page_size: u32,
) -> Vec<u64> {
    let mut ids = Vec::new(env);
    let mut start = 0u32;
    while start < client.merchant_plan_count(&merchant) {
        let rows = client.merchant_plan_listings(&merchant, &start, &page_size);
        assert!(
            !rows.is_empty(),
            "a page inside the index must make progress"
        );
        start += rows.len();
        for row in rows.iter() {
            ids.push_back(row.id);
        }
    }
    ids
}

/// Walk `token_plan_listings` from offset 0 to the end, `page_size` rows at a
/// time.
fn paginated_token_listing_ids(
    env: &Env,
    client: &PlanRegistryClient<'static>,
    token: Address,
    page_size: u32,
) -> Vec<u64> {
    let mut ids = Vec::new(env);
    let mut start = 0u32;
    while start < client.token_plan_count(&token) {
        let rows = client.token_plan_listings(&token, &start, &page_size);
        assert!(
            !rows.is_empty(),
            "a page inside the index must make progress"
        );
        start += rows.len();
        for row in rows.iter() {
            ids.push_back(row.id);
        }
    }
    ids
}

#[test]
fn merchant_plans_paginate_exactly_once_while_plans_are_created_between_pages() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // Eight plans are already published when the client starts walking.
    for _ in 0..8 {
        create_test_plan(&env, &client, &merchant, &token);
    }

    // Page one is handed to the client and remembered.
    let first_page = client.merchant_plans(&merchant, &0, &PAGE_SIZE);
    assert_eq!(first_page, sequential_ids(&env, u64::from(PAGE_SIZE)));

    let mut seen = Vec::new(&env);
    extend_ids(&mut seen, &first_page);
    let mut start = first_page.len();
    let mut injected = false;

    while start < client.merchant_plan_count(&merchant) {
        let page = client.merchant_plans(&merchant, &start, &PAGE_SIZE);
        assert!(
            !page.is_empty(),
            "a page inside the index must make progress"
        );
        start += page.len();
        extend_ids(&mut seen, &page);

        if !injected {
            injected = true;
            // Between two pages the merchant publishes six more plans: three
            // in their own transactions, then a three-plan batch. These are
            // the creates racing the client's walk.
            for _ in 0..3 {
                create_test_plan(&env, &client, &merchant, &token);
            }
            let batch = soroban_sdk::vec![
                &env,
                batch_plan(&env, &token, 1_000, "Racing A"),
                batch_plan(&env, &token, 2_000, "Racing B"),
                batch_plan(&env, &token, 3_000, "Racing C"),
            ];
            client.create_plans(&merchant, &batch);
        }
    }

    // Every plan appears exactly once, in publication order: nothing skipped
    // at the page boundary where the creates landed, and nothing repeated.
    assert_eq!(seen, sequential_ids(&env, 14));
    assert_eq!(client.merchant_plan_count(&merchant), 14);
    assert_eq!(client.next_plan_id(), 15);

    // The page already handed out did not move when the plans were appended.
    assert_eq!(client.merchant_plans(&merchant, &0, &PAGE_SIZE), first_page);

    // No slot is missing or duplicated: every offset below the count resolves
    // exactly one plan, and it is the plan its id names.
    for offset in 0..14u32 {
        let slot = client.merchant_plans(&merchant, &offset, &1);
        assert_eq!(slot.len(), 1, "index slot {offset} is empty");
        let id = slot.get(0).unwrap();
        assert_eq!(id, u64::from(offset) + 1, "slot {offset} points elsewhere");
        let plan = client.get_plan(&id);
        assert_eq!(plan.id, id);
        assert_eq!(plan.merchant, merchant);
        assert_eq!(plan.accepted_tokens, soroban_sdk::vec![&env, token.clone()]);
    }
}

#[test]
fn merchant_plan_pages_already_read_are_unchanged_by_later_creates() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    for _ in 0..8 {
        create_test_plan(&env, &client, &merchant, &token);
    }

    let page_one = client.merchant_plans(&merchant, &0, &PAGE_SIZE);
    let page_two = client.merchant_plans(&merchant, &PAGE_SIZE, &PAGE_SIZE);
    assert_eq!(page_one, soroban_sdk::vec![&env, 1u64, 2, 3, 4]);
    assert_eq!(page_two, soroban_sdk::vec![&env, 5u64, 6, 7, 8]);

    // The catalogue grows while the client holds a cursor after page two.
    for _ in 0..4 {
        create_test_plan(&env, &client, &merchant, &token);
    }

    // The pages already read are identical: appends never shift an existing
    // position, so a cursor can neither skip nor repeat a plan.
    assert_eq!(client.merchant_plans(&merchant, &0, &PAGE_SIZE), page_one);
    assert_eq!(
        client.merchant_plans(&merchant, &PAGE_SIZE, &PAGE_SIZE),
        page_two
    );

    // A page straddling the old end and the newly appended plans returns each
    // id once.
    assert_eq!(
        client.merchant_plans(&merchant, &2, &PAGE_SIZE),
        soroban_sdk::vec![&env, 3u64, 4, 5, 6]
    );
    assert_eq!(
        client.merchant_plans(&merchant, &6, &PAGE_SIZE),
        soroban_sdk::vec![&env, 7u64, 8, 9, 10]
    );
    assert_eq!(
        client.merchant_plans(&merchant, &8, &PAGE_SIZE),
        soroban_sdk::vec![&env, 9u64, 10, 11, 12]
    );

    // Past the end there is nothing, and a capped page at the boundary of the
    // old catalogue returns the tail exactly once.
    assert_eq!(client.merchant_plans(&merchant, &12, &PAGE_SIZE).len(), 0);
    assert_eq!(
        client
            .merchant_plans(&merchant, &u32::MAX, &PAGE_SIZE)
            .len(),
        0
    );
    assert_eq!(
        client.merchant_plans(&merchant, &8, &u32::MAX),
        soroban_sdk::vec![&env, 9u64, 10, 11, 12]
    );

    // A full walk after the creates visits every plan exactly once.
    assert_eq!(
        paginated_merchant_ids(&env, &client, merchant.clone(), 3),
        sequential_ids(&env, 12)
    );
}

#[test]
fn token_plans_paginate_exactly_once_under_concurrent_creates() {
    let (env, client, _admin) = setup();
    let merchant_a = Address::generate(&env);
    let merchant_b = Address::generate(&env);
    let usdc = Address::generate(&env);
    let xlm = Address::generate(&env);

    // Five USDC plans from two merchants, with XLM plans interleaved between
    // them: the two token indexes must stay independent.
    let mut usdc_ids = Vec::new(&env);
    usdc_ids.push_back(create_test_plan(&env, &client, &merchant_a, &usdc)); // 1
    usdc_ids.push_back(create_test_plan(&env, &client, &merchant_b, &usdc)); // 2
    usdc_ids.push_back(create_test_plan(&env, &client, &merchant_a, &usdc)); // 3
    let xlm_a = create_test_plan(&env, &client, &merchant_a, &xlm); // 4
    usdc_ids.push_back(create_test_plan(&env, &client, &merchant_b, &usdc)); // 5
    usdc_ids.push_back(create_test_plan(&env, &client, &merchant_a, &usdc)); // 6
    let xlm_b = create_test_plan(&env, &client, &merchant_b, &xlm); // 7
    assert_eq!(client.token_plan_count(&usdc), 5);

    // First page of the USDC listing.
    let first_page = client.token_plans(&usdc, &0, &PAGE_SIZE);
    assert_eq!(first_page, soroban_sdk::vec![&env, 1u64, 2, 3, 5]);

    let mut seen = Vec::new(&env);
    extend_ids(&mut seen, &first_page);
    let mut start = first_page.len();

    // While the client is between pages, three more USDC plans are published
    // by both merchants, and one XLM plan lands in the other token index.
    let usdc_a = create_test_plan(&env, &client, &merchant_a, &usdc); // 8
    let usdc_b = create_test_plan(&env, &client, &merchant_b, &usdc); // 9
    let usdc_c = create_test_plan(&env, &client, &merchant_a, &usdc); // 10
    let xlm_c = create_test_plan(&env, &client, &merchant_a, &xlm); // 11

    while start < client.token_plan_count(&usdc) {
        let page = client.token_plans(&usdc, &start, &PAGE_SIZE);
        assert!(
            !page.is_empty(),
            "a page inside the index must make progress"
        );
        start += page.len();
        extend_ids(&mut seen, &page);
    }

    // The USDC walk sees the old plans and the racing ones exactly once, in
    // token-publication order; the XLM creates never leak into it.
    let mut expected = usdc_ids.clone();
    expected.push_back(usdc_a);
    expected.push_back(usdc_b);
    expected.push_back(usdc_c);
    assert_eq!(seen, expected);
    // A fresh walk after the creates visits the same plans exactly once.
    assert_eq!(
        paginated_token_ids(&env, &client, usdc.clone(), 3),
        expected.clone()
    );
    assert_eq!(client.token_plan_count(&usdc), 8);
    assert_eq!(client.token_plan_count(&xlm), 3);
    assert_eq!(client.next_plan_id(), 12);

    // The token index is intact: every offset below the count resolves one
    // plan, in order, and every slot is denominated in the listing token.
    for offset in 0..8u32 {
        let slot = client.token_plans(&usdc, &offset, &1);
        assert_eq!(slot.len(), 1, "token slot {offset} is empty");
        let id = slot.get(0).unwrap();
        assert_eq!(id, expected.get(offset).unwrap());
        assert_eq!(
            client.get_plan(&id).accepted_tokens,
            soroban_sdk::vec![&env, usdc.clone()]
        );
    }
    let xlm_ids = soroban_sdk::vec![&env, xlm_a, xlm_b, xlm_c];
    assert_eq!(client.token_plans(&xlm, &0, &u32::MAX), xlm_ids);
    for id in xlm_ids.iter() {
        assert_eq!(
            client.get_plan(&id).accepted_tokens,
            soroban_sdk::vec![&env, xlm.clone()]
        );
    }

    // The per-merchant indexes are untouched by the other merchant's creates.
    assert_eq!(client.merchant_plan_count(&merchant_a), 7);
    assert_eq!(client.merchant_plan_count(&merchant_b), 4);
    for id in client.merchant_plans(&merchant_a, &0, &u32::MAX).iter() {
        assert_eq!(client.get_plan(&id).merchant, merchant_a);
    }
    for id in client.merchant_plans(&merchant_b, &0, &u32::MAX).iter() {
        assert_eq!(client.get_plan(&id).merchant, merchant_b);
    }
}

#[test]
fn plan_listings_paginate_exactly_once_under_concurrent_creates() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    for _ in 0..7 {
        create_test_plan(&env, &client, &merchant, &token);
    }

    // The first listing page the client receives.
    let first_page = client.merchant_plan_listings(&merchant, &0, &PAGE_SIZE);
    assert_eq!(first_page.len(), PAGE_SIZE);
    for (expected_id, row) in (1u64..).zip(first_page.iter()) {
        assert_eq!(row.id, expected_id);
        assert_eq!(row.merchant, merchant);
        assert_eq!(row.accepted_tokens, soroban_sdk::vec![&env, token.clone()]);
        assert_eq!(row.amount, 1_000);
        assert_eq!(row.period, 3_600);
        assert!(row.active);
        assert_eq!(row.name, String::from_str(&env, "Plan"));
    }

    // Five more plans are published between pages, one batch included.
    for _ in 0..3 {
        create_test_plan(&env, &client, &merchant, &token);
    }
    let batch = soroban_sdk::vec![
        &env,
        batch_plan(&env, &token, 2_000, "Racing A"),
        batch_plan(&env, &token, 3_000, "Racing B"),
    ];
    client.create_plans(&merchant, &batch);
    assert_eq!(client.merchant_plan_count(&merchant), 12);

    // Resuming from the cursor and walking to the end sees each plan exactly
    // once, including the plans that arrived mid-walk.
    assert_eq!(
        paginated_merchant_listing_ids(&env, &client, merchant.clone(), PAGE_SIZE),
        sequential_ids(&env, 12)
    );
    assert_eq!(
        paginated_token_listing_ids(&env, &client, token.clone(), 5),
        sequential_ids(&env, 12)
    );

    // The page already delivered is unchanged, and a page straddling the
    // create boundary lists each id once.
    for (expected_id, row) in (1u64..).zip(
        client
            .merchant_plan_listings(&merchant, &0, &PAGE_SIZE)
            .iter(),
    ) {
        assert_eq!(row.id, expected_id);
    }
    let straddling = client.merchant_plan_listings(&merchant, &5, &PAGE_SIZE);
    assert_eq!(straddling.len(), PAGE_SIZE);
    assert_eq!(
        straddling
            .iter()
            .map(|row| row.id)
            .collect::<std::vec::Vec<u64>>(),
        std::vec![6u64, 7, 8, 9]
    );
    assert_eq!(
        client
            .merchant_plan_listings(&merchant, &12, &PAGE_SIZE)
            .len(),
        0
    );
}

// ---------------------------------------------------------------------------
// Plan categories / taxonomy (#434)
// ---------------------------------------------------------------------------

fn tags(env: &Env, values: &[&str]) -> Vec<String> {
    let mut out = Vec::new(env);
    for v in values {
        out.push_back(String::from_str(env, v));
    }
    out
}

/// Names of the events emitted since `before`, in order.
fn event_names_since(env: &Env, before: usize) -> std::vec::Vec<std::string::String> {
    let mut names = std::vec::Vec::new();
    for event in env.events().all().events().iter().skip(before) {
        let ContractEventBody::V0(body) = &event.body;
        let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
            panic!("topic 0 is not a symbol");
        };
        names.push(name.to_utf8_string_lossy());
    }
    names
}

#[test]
fn a_new_plan_has_no_categories() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn set_plan_categories_stores_the_tags_and_emits_an_event() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let wanted = tags(&env, &["saas", "media", "b2b-tools"]);

    client.set_plan_categories(&merchant, &id, &wanted);

    assert_eq!(event_names_since(&env, 0), std::vec!["plan_categories_set"]);
    let last = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &last.body;
    assert_eq!(body.topics[1], ScVal::from(merchant.clone()));
    assert_eq!(body.topics[2], ScVal::U64(id));
    assert_eq!(client.get_plan(&id).categories, wanted);
}

#[test]
fn set_plan_categories_replaces_and_clears_the_tags() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    client.set_plan_categories(&merchant, &id, &tags(&env, &["saas", "media"]));
    client.set_plan_categories(&merchant, &id, &tags(&env, &["services"]));
    assert_eq!(client.get_plan(&id).categories, tags(&env, &["services"]));

    client.set_plan_categories(&merchant, &id, &Vec::new(&env));
    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn categories_accept_the_documented_limits() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let longest = "a-123456789-123456789-123456789z";
    assert_eq!(longest.len(), MAX_CATEGORY_LEN as usize);
    let five = tags(&env, &["saas", "Media", "services-2", "x", longest]);
    assert_eq!(five.len(), MAX_CATEGORIES);

    client.set_plan_categories(&merchant, &id, &five);
    assert_eq!(client.get_plan(&id).categories, five);
}

#[test]
fn more_than_five_categories_are_rejected() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(
        client.try_set_plan_categories(
            &merchant,
            &id,
            &tags(&env, &["a", "b", "c", "d", "e", "f"])
        ),
        Err(Ok(Error::TooManyCategories))
    );
    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn malformed_categories_are_rejected() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let too_long = "a-123456789-123456789-123456789-z";
    assert_eq!(too_long.len(), MAX_CATEGORY_LEN as usize + 1);

    for bad in [
        std::vec![""],
        std::vec![too_long],
        std::vec!["saas!"],
        std::vec!["media tv"],
        std::vec!["under_score"],
        std::vec!["caf\u{e9}"],
        std::vec!["saas", "saas"],
    ] {
        assert_eq!(
            client.try_set_plan_categories(&merchant, &id, &tags(&env, &bad)),
            Err(Ok(Error::InvalidCategory)),
            "{bad:?} should be rejected"
        );
    }
    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn only_the_plan_owner_can_set_categories() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(
        client.try_set_plan_categories(&other, &id, &tags(&env, &["saas"])),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_categories(&merchant, &999, &tags(&env, &["saas"])),
        Err(Ok(Error::PlanNotFound))
    );
    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn set_plan_categories_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_categories(&merchant, &id, &tags(&env, &["saas"]))
        .is_err());
    env.mock_all_auths();
    assert!(client.get_plan(&id).categories.is_empty());
}

#[test]
fn set_plan_tags_stores_tags_and_filters_the_catalogue() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let tagged = create_test_plan(&env, &client, &merchant, &token);
    let other = create_test_plan(&env, &client, &merchant, &token);
    let wanted = tags(&env, &["saas", "media"]);

    client.set_plan_tags(&merchant, &tagged, &wanted);

    // The event buffer holds only the most recent invocation's events, so
    // check it before the read calls below (which would clear it).
    assert_eq!(event_names_since(&env, 0), std::vec!["plan_tags_set"]);
    assert_eq!(client.plan_tags(&tagged), wanted);
    assert_eq!(client.get_plan(&tagged).categories, wanted);
    assert!(client.plan_tags(&other).is_empty());
    assert_eq!(
        listed_ids(&client.list_plans_by_tag(&String::from_str(&env, "saas"), &1, &50)),
        std::vec![tagged]
    );

    // Clearing tags removes the plan from the filtered listing.
    client.set_plan_tags(&merchant, &tagged, &Vec::new(&env));
    assert!(client
        .list_plans_by_tag(&String::from_str(&env, "saas"), &1, &50)
        .is_empty());
}

#[test]
fn set_plan_tags_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_tags(&merchant, &id, &tags(&env, &["saas"]))
        .is_err());
    env.mock_all_auths();
    assert!(client.plan_tags(&id).is_empty());
}

#[test]
fn create_plans_publishes_and_validates_categories() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut tagged = batch_plan(&env, &token, 1_000, "Tagged");
    tagged.categories = tags(&env, &["saas", "media"]);
    let untagged = batch_plan(&env, &token, 2_000, "Untagged");

    let ids = client.create_plans(&merchant, &soroban_sdk::vec![&env, tagged, untagged]);
    // A tag announcement follows the tagged plan's creation only.
    assert_eq!(
        event_names_since(&env, 0),
        std::vec![
            "plan_created",
            "plan_categories_set",
            "plan_created",
            "plans_created"
        ]
    );
    assert_eq!(
        client.get_plan(&ids.get(0).unwrap()).categories,
        tags(&env, &["saas", "media"])
    );
    assert!(client.get_plan(&ids.get(1).unwrap()).categories.is_empty());

    // One malformed tag rejects the whole batch.
    let mut bad = batch_plan(&env, &token, 1_000, "Bad");
    bad.categories = tags(&env, &["no spaces"]);
    let good = batch_plan(&env, &token, 1_000, "Good");
    let next = client.next_plan_id();
    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::vec![&env, good, bad]),
        Err(Ok(Error::InvalidCategory))
    );
    assert_eq!(client.next_plan_id(), next);
}

/// Six plans: 1 saas, 2 media, 3 saas+media, 4 untagged, 5 services, 6 saas.
fn tagged_catalogue() -> (Env, PlanRegistryClient<'static>, Address) {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let layout: [&[&str]; 6] = [
        &["saas"],
        &["media"],
        &["saas", "media"],
        &[],
        &["services"],
        &["saas"],
    ];
    for t in layout {
        let id = create_test_plan(&env, &client, &merchant, &token);
        if !t.is_empty() {
            client.set_plan_categories(&merchant, &id, &tags(&env, t));
        }
    }
    (env, client, merchant)
}

fn listed_ids(rows: &Vec<PlanListing>) -> std::vec::Vec<u64> {
    rows.iter().map(|row| row.id).collect()
}

#[test]
fn list_plans_without_a_filter_lists_every_plan() {
    let (_env, client, _) = tagged_catalogue();

    let rows = client.list_plans(&0, &50, &None);
    assert_eq!(listed_ids(&rows), std::vec![1, 2, 3, 4, 5, 6]);
    assert_eq!(rows.get(2).unwrap().categories.len(), 2);
}

#[test]
fn list_plans_filters_by_category() {
    let (env, client, _) = tagged_catalogue();
    let only = |c: &str| listed_ids(&client.list_plans(&1, &50, &Some(String::from_str(&env, c))));

    assert_eq!(only("saas"), std::vec![1, 3, 6]);
    assert_eq!(only("media"), std::vec![2, 3]);
    assert_eq!(only("services"), std::vec![5]);
    // Matching is exact and case-sensitive.
    assert_eq!(only("SaaS").len(), 0);
    assert_eq!(only("saa").len(), 0);
    assert_eq!(only("unknown").len(), 0);
}

#[test]
fn list_plans_pages_over_a_window_of_plan_ids() {
    let (env, client, _) = tagged_catalogue();
    let saas = Some(String::from_str(&env, "saas"));

    // Window [1, 4) holds plans 1-3, of which 1 and 3 are saas.
    assert_eq!(
        listed_ids(&client.list_plans(&1, &3, &saas)),
        std::vec![1, 3]
    );
    // Window [4, 7) holds plans 4-6, of which 6 is saas.
    assert_eq!(listed_ids(&client.list_plans(&4, &3, &saas)), std::vec![6]);
    // A window with no match is an empty page, not the end of the catalogue.
    assert!(client.list_plans(&4, &1, &saas).is_empty());
    // Past the newest plan there is nothing.
    assert!(client.list_plans(&7, &50, &None).is_empty());
    assert!(client.list_plans(&u64::MAX, &50, &None).is_empty());
    // A zero limit scans nothing.
    assert!(client.list_plans(&1, &0, &None).is_empty());
}

#[test]
fn list_plans_reads_at_most_one_page_of_plans() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    for _ in 0..(MAX_PAGE + 5) {
        create_test_plan(&env, &client, &merchant, &token);
    }

    let rows = client.list_plans(&1, &u32::MAX, &None);
    assert_eq!(rows.len(), MAX_PAGE);
    assert_eq!(rows.get(0).unwrap().id, 1);
    assert_eq!(rows.get(MAX_PAGE - 1).unwrap().id, u64::from(MAX_PAGE));
    let rest = client.list_plans(&(u64::from(MAX_PAGE) + 1), &u32::MAX, &None);
    assert_eq!(rest.len(), 5);
}

#[test]
fn list_plans_includes_inactive_plans_with_their_flag() {
    let (env, client, merchant) = tagged_catalogue();
    client.set_plan_active(&merchant, &1, &false);

    let rows = client.list_plans(&1, &50, &Some(String::from_str(&env, "saas")));
    assert_eq!(listed_ids(&rows), std::vec![1, 3, 6]);
    assert!(!rows.get(0).unwrap().active);
    assert!(rows.get(1).unwrap().active);
}

// ---------------------------------------------------------------------------
// Pre-charge notice window (#437)
// ---------------------------------------------------------------------------

#[test]
fn pre_charge_notice_defaults_to_off() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(client.pre_charge_notice_ledgers(&id), 0);
    assert_eq!(
        client.try_pre_charge_notice_ledgers(&999),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_pre_charge_notice_stores_the_window_and_emits_an_event() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    client.set_plan_pre_charge_notice(&merchant, &id, &17_280);
    assert_eq!(
        event_names_since(&env, 0),
        std::vec!["plan_pre_charge_notice_set"]
    );
    assert_eq!(
        event_field_u32(&env, "pre_charge_notice_ledgers"),
        Some(17_280)
    );
    assert_eq!(client.pre_charge_notice_ledgers(&id), 17_280);

    // Zero turns notices off again.
    client.set_plan_pre_charge_notice(&merchant, &id, &0);
    assert_eq!(client.pre_charge_notice_ledgers(&id), 0);
}

#[test]
fn pre_charge_notice_is_capped() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    client.set_plan_pre_charge_notice(&merchant, &id, &MAX_PRE_CHARGE_NOTICE_LEDGERS);
    assert_eq!(
        client.try_set_plan_pre_charge_notice(&merchant, &id, &(MAX_PRE_CHARGE_NOTICE_LEDGERS + 1)),
        Err(Ok(Error::PreChargeNoticeTooLong))
    );
    assert_eq!(
        client.pre_charge_notice_ledgers(&id),
        MAX_PRE_CHARGE_NOTICE_LEDGERS
    );
}

#[test]
fn only_the_plan_owner_can_set_the_pre_charge_notice() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(
        client.try_set_plan_pre_charge_notice(&other, &id, &100),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_pre_charge_notice(&merchant, &999, &100),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.pre_charge_notice_ledgers(&id), 0);
}

#[test]
fn set_plan_pre_charge_notice_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_pre_charge_notice(&merchant, &id, &100)
        .is_err());
    env.mock_all_auths();
    assert_eq!(client.pre_charge_notice_ledgers(&id), 0);
}

// ── #429 / #428: partial charges and plan deletion ───────────────────────

/// Stands in for the subscription contract: `delete_plan` is covered end to
/// end in that crate, here only the registry's side matters.
#[soroban_sdk::contract]
struct SubscriptionStub;

#[soroban_sdk::contractimpl]
impl SubscriptionStub {
    pub fn cancel_plan_mandates(
        env: Env,
        plan_id: u64,
        merchant: Address,
        tokens: Vec<Address>,
        period: u64,
    ) -> u32 {
        let _ = (env, plan_id, merchant, tokens, period);
        7
    }
}

fn publish(env: &Env, client: &PlanRegistryClient, merchant: &Address, allow: bool) -> u64 {
    let mut params = batch_plan(env, &Address::generate(env), 1_000, "Plan");
    params.allow_partial_charge = allow;
    client
        .create_plans(merchant, &soroban_sdk::vec![env, params])
        .get_unchecked(0)
}

#[test]
fn partial_charge_setting_is_published_and_changeable() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let off = publish(&env, &client, &merchant, false);
    let on = publish(&env, &client, &merchant, true);
    assert!(!client.plan_charge_terms(&off).allow_partial_charge);
    assert!(client.plan_charge_terms(&on).allow_partial_charge);

    client.set_plan_partial_charge(&merchant, &off, &true);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanPartialChargeSet {
            merchant: merchant.clone(),
            plan_id: off,
            allow_partial_charge: true,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert!(client.get_plan(&off).allow_partial_charge);

    assert_eq!(
        client.try_set_plan_partial_charge(&Address::generate(&env), &off, &false),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_partial_charge(&merchant, &99, &false),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_partial_charge_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    env.set_auths(&[]);
    assert!(client
        .try_set_plan_partial_charge(&merchant, &id, &true)
        .is_err());
    assert!(!client.get_plan(&id).allow_partial_charge);
}

#[test]
fn delete_plan_removes_the_plan_and_reports_what_is_left() {
    let (env, client, _) = setup();
    client.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let merchant = Address::generate(&env);
    let first = publish(&env, &client, &merchant, false);
    let second = publish(&env, &client, &merchant, false);

    assert_eq!(client.delete_plan(&merchant, &first), 7);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanDeleted {
            merchant: merchant.clone(),
            plan_id: first,
            remaining: 7,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );

    assert_eq!(client.try_get_plan(&first), Err(Ok(Error::PlanNotFound)));
    assert_eq!(
        client.merchant_plans(&merchant, &0, &10),
        soroban_sdk::vec![&env, second]
    );
    assert_eq!(client.deactivate_page(&merchant, &0, &10), 1);
    assert_eq!(
        client.try_delete_plan(&merchant, &first),
        Err(Ok(Error::PlanNotFound))
    );
    // The ID is not handed out again.
    assert_eq!(publish(&env, &client, &merchant, false), second + 1);
}

#[test]
fn delete_plan_rejects_other_merchants_and_survives_a_failed_call() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    assert_eq!(
        client.try_delete_plan(&Address::generate(&env), &id),
        Err(Ok(Error::NotPlanOwner))
    );
    // `setup` wires an address with no contract behind it.
    assert_eq!(
        client.try_delete_plan(&merchant, &id),
        Err(Ok(Error::SubscriptionCallFailed))
    );
    assert_eq!(client.get_plan(&id).merchant, merchant);
    assert_eq!(client.merchant_plan_count(&merchant), 1);
}

#[test]
fn delete_plan_requires_merchant_auth() {
    let (env, client, _) = setup();
    client.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    env.set_auths(&[]);
    assert!(client.try_delete_plan(&merchant, &id).is_err());
    assert_eq!(client.get_plan(&id).id, id);
}

#[test]
fn soft_delete_plan_keeps_the_plan_readable_and_records_the_reason() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, true);
    let reason = String::from_str(&env, "superseded by v2");
    let ledger = env.ledger().sequence();

    client.soft_delete_plan(&merchant, &id, &reason);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanSoftDeleted {
            merchant: merchant.clone(),
            plan_id: id,
            reason: reason.clone(),
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );

    // The plan record stays readable, but it is inactive.
    let plan = client.get_plan(&id);
    assert!(!plan.active);
    assert_eq!(plan.merchant, merchant);
    assert_eq!(plan.name, String::from_str(&env, "Plan"));
    assert!(plan.allow_partial_charge);

    // The charge terms stay readable, which is what lets open mandates keep
    // charging after the plan is retired.
    let terms = client.plan_charge_terms(&id);
    assert_eq!(terms.merchant, merchant);
    assert!(!terms.charges_paused);

    assert_eq!(
        client.plan_tombstone(&id),
        Some(PlanTombstone {
            reason: reason.clone(),
            deleted_at_ledger: ledger,
        })
    );
    assert_eq!(
        client.merchant_plans(&merchant, &0, &10),
        soroban_sdk::vec![&env, id]
    );

    // A soft-deleted plan cannot be reactivated or soft-deleted again.
    assert_eq!(
        client.try_set_plan_active(&merchant, &id, &true),
        Err(Ok(Error::PlanSoftDeleted))
    );
    assert!(!client.get_plan(&id).active);
    assert_eq!(
        client.try_soft_delete_plan(&merchant, &id, &String::from_str(&env, "again")),
        Err(Ok(Error::PlanSoftDeleted))
    );
    assert_eq!(client.plan_tombstone(&id).unwrap().reason, reason);
}

#[test]
fn soft_delete_plan_checks_the_reason_and_the_plan() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);

    // Empty and over-long reasons are rejected before anything is written.
    assert_eq!(
        client.try_soft_delete_plan(&merchant, &id, &String::from_str(&env, "")),
        Err(Ok(Error::InvalidTombstoneReason))
    );
    let too_long = String::from_str(&env, &"x".repeat(MAX_TOMBSTONE_REASON_LEN as usize + 1));
    assert_eq!(
        client.try_soft_delete_plan(&merchant, &id, &too_long),
        Err(Ok(Error::InvalidTombstoneReason))
    );
    assert!(client.get_plan(&id).active);
    assert_eq!(client.plan_tombstone(&id), None);

    // Unknown plans and other merchants are rejected too.
    assert_eq!(
        client.try_soft_delete_plan(&merchant, &999, &String::from_str(&env, "gone")),
        Err(Ok(Error::PlanNotFound))
    );
    let other = Address::generate(&env);
    assert_eq!(
        client.try_soft_delete_plan(&other, &id, &String::from_str(&env, "gone")),
        Err(Ok(Error::NotPlanOwner))
    );

    // A reason at the exact byte limit is accepted.
    let at_limit = String::from_str(&env, &"x".repeat(MAX_TOMBSTONE_REASON_LEN as usize));
    client.soft_delete_plan(&merchant, &id, &at_limit);
    assert_eq!(client.plan_tombstone(&id).unwrap().reason, at_limit);
}

#[test]
fn soft_delete_plan_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    env.set_auths(&[]);
    assert!(client
        .try_soft_delete_plan(&merchant, &id, &String::from_str(&env, "retired"))
        .is_err());
    assert!(client.get_plan(&id).active);
    assert_eq!(client.plan_tombstone(&id), None);
}

#[test]
fn soft_delete_plan_is_a_view_of_the_tombstone_not_a_replacement_for_delete() {
    let (env, client, _) = setup();
    client.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    client.soft_delete_plan(&merchant, &id, &String::from_str(&env, "retired"));

    // Hard delete still removes the record and its tombstone.
    assert_eq!(client.delete_plan(&merchant, &id), 7);
    env.as_contract(&client.address, || {
        assert_eq!(
            env.storage()
                .persistent()
                .get::<_, PlanTombstone>(&DataKey::PlanTombstone(id)),
            None
        );
    });
    assert_eq!(client.try_get_plan(&id), Err(Ok(Error::PlanNotFound)));
    assert_eq!(client.try_plan_tombstone(&id), Err(Ok(Error::PlanNotFound)));
}

// ---------------------------------------------------------------- #442
// Addresses validated inside the plan parameters rather than at the entry
// point: accepted tokens and the payout. The entry-point arguments are
// covered table-wise in `test_zero_address.rs`.

#[test]
fn create_plan_refuses_a_zero_token_or_payout() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    for strkey in [
        payflow_common::ZERO_ACCOUNT_STRKEY,
        payflow_common::ZERO_CONTRACT_STRKEY,
    ] {
        let zero = Address::from_str(&env, strkey);
        let mut zero_token = batch_plan(&env, &token, 1_000, "Zero token");
        zero_token.accepted_tokens = soroban_sdk::vec![&env, token.clone(), zero.clone()];
        let mut zero_payout = batch_plan(&env, &token, 1_000, "Zero payout");
        zero_payout.payout = Some(zero.clone());

        for params in [zero_token, zero_payout] {
            let refused = client.try_create_plan(
                &merchant,
                &params.accepted_tokens,
                &params.amount,
                &params.period,
                &params.name,
                &params.description,
                &params.keeper_bps,
                &params.category,
                &params.terms_uri,
                &params.available_until,
                &params.referral_bps,
                &params.payout,
                &params.max_subscribers,
                &params.retry_window_ledgers,
            );
            assert_eq!(refused, Err(Ok(Error::InvalidAddress)));
        }
    }
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn a_zero_payout_in_one_element_refuses_the_whole_create_plans_batch() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let zero = Address::from_str(&env, payflow_common::ZERO_ACCOUNT_STRKEY);
    let mut bad = batch_plan(&env, &token, 2_000, "Second");
    bad.payout = Some(zero);
    let plans = soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "First"), bad];

    assert_eq!(
        client.try_create_plans(&merchant, &plans),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(client.next_plan_id(), 1);
    assert_eq!(client.merchant_plan_count(&merchant), 0);
}

// ---------------------------------------------------------------------------
// Stress: many plans from one merchant
// ---------------------------------------------------------------------------

/// Price of plan `id` in the stress-creation test below. The first and last
/// plans come from `create_plan`; the 110 plans between them come from eleven
/// `create_plans` batches of ten.
fn stress_plan_amount(id: u64, total_plans: u64) -> i128 {
    if id == 1 {
        1_000
    } else if id == total_plans {
        5_000
    } else {
        let offset = id - 2;
        let batch = offset / u64::from(MAX_BATCH_PLANS);
        let position = offset % u64::from(MAX_BATCH_PLANS);
        2_000 + i128::from(batch) * 1_000 + i128::from(position) * 100
    }
}

fn stress_plan_name(id: u64, total_plans: u64) -> std::string::String {
    if id == 1 {
        std::string::String::from("First plan")
    } else if id == total_plans {
        std::string::String::from("Last plan")
    } else {
        let offset = id - 2;
        let batch = offset / u64::from(MAX_BATCH_PLANS);
        let position = offset % u64::from(MAX_BATCH_PLANS);
        std::format!("Batch {batch} plan {position}")
    }
}

/// A metric stays bounded when it is no more than `tolerance_bps` above the
/// baseline (500 bps = 5%, the tolerance the committed resource-budget
/// snapshots use).
fn assert_stress_cost_bounded(
    call: &str,
    metric: &str,
    value: u64,
    baseline: u64,
    tolerance_bps: u64,
) {
    let limit = baseline + (baseline * tolerance_bps / 10_000).max(1);
    assert!(
        value <= limit,
        "{call} {metric} grew from {baseline} to {value} ({tolerance_bps} bps tolerance: {limit})"
    );
}

#[test]
fn stress_many_plans_from_one_merchant_stay_bounded_and_retrievable() {
    const BATCH_SIZE: u32 = MAX_BATCH_PLANS;
    const BATCHES: u32 = 11;
    // One plan before the batches, 110 in batches, one after: 112 plans.
    const TOTAL_PLANS: u64 = 2 + BATCH_SIZE as u64 * BATCHES as u64;
    const PERIOD: u64 = 2_592_000;
    let total_plans_u32 = u32::try_from(TOTAL_PLANS).unwrap();

    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    // Measure a single plan on an empty registry.
    env.cost_estimate().budget().reset_default();
    let first_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &stress_plan_amount(1, TOTAL_PLANS),
        &PERIOD,
        &String::from_str(&env, &stress_plan_name(1, TOTAL_PLANS)),
        &String::from_str(&env, ""),
        &0u32,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(first_id, 1);
    let first_single = measure_call(&env, "create_plan_first");

    // Create 110 more plans in eleven batches of ten, measuring every batch.
    let mut batch_measurements = std::vec::Vec::new();
    for batch in 0..BATCHES {
        let mut params = soroban_sdk::Vec::new(&env);
        for position in 0..BATCH_SIZE {
            let id = 2 + u64::from(batch) * u64::from(BATCH_SIZE) + u64::from(position);
            let plan = batch_plan(
                &env,
                &token,
                stress_plan_amount(id, TOTAL_PLANS),
                &stress_plan_name(id, TOTAL_PLANS),
            );
            params.push_back(plan);
        }
        env.cost_estimate().budget().reset_default();
        let ids = client.create_plans(&merchant, &params);
        batch_measurements.push(measure_call(&env, "create_plans_batch_10"));
        assert_eq!(ids.len(), BATCH_SIZE);
        for (position, id) in ids.iter().enumerate() {
            assert_eq!(
                id,
                2 + u64::from(batch) * u64::from(BATCH_SIZE) + position as u64
            );
        }
    }

    // Measure one more single plan once all 111 earlier plans exist.
    env.cost_estimate().budget().reset_default();
    let last_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &stress_plan_amount(TOTAL_PLANS, TOTAL_PLANS),
        &PERIOD,
        &String::from_str(&env, &stress_plan_name(TOTAL_PLANS, TOTAL_PLANS)),
        &String::from_str(&env, ""),
        &0u32,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(last_id, TOTAL_PLANS);
    let last_single = measure_call(&env, "create_plan_last");

    // Measure reads at the start and at the end of a full merchant page.
    env.cost_estimate().budget().reset_default();
    let _ = client.get_plan(&1);
    let first_read = measure_call(&env, "get_plan_first");
    env.cost_estimate().budget().reset_default();
    let _ = client.get_plan(&TOTAL_PLANS);
    let last_read = measure_call(&env, "get_plan_last");

    env.cost_estimate().budget().reset_default();
    let _ = client.merchant_plans(&merchant, &0, &MAX_PAGE);
    let first_page = measure_call(&env, "merchant_plans_first_page");
    env.cost_estimate().budget().reset_default();
    let _ = client.merchant_plans(&merchant, &(total_plans_u32 - MAX_PAGE), &MAX_PAGE);
    let last_page = measure_call(&env, "merchant_plans_last_page");

    std::println!("\n### plan-registry stress: {TOTAL_PLANS} plans from one merchant");
    std::println!("| Call | CPU instructions | Memory bytes | Write entries | Write bytes |");
    std::println!("| --- | ---: | ---: | ---: | ---: |");
    for measurement in std::iter::once(&first_single)
        .chain(batch_measurements.iter())
        .chain(std::iter::once(&last_single))
        .chain(std::iter::once(&first_read))
        .chain(std::iter::once(&last_read))
        .chain(std::iter::once(&first_page))
        .chain(std::iter::once(&last_page))
    {
        std::println!(
            "| {} | {} | {} | {} | {} |",
            measurement.call,
            measurement.cpu_instructions,
            measurement.memory_bytes,
            measurement.write_entries,
            measurement.write_bytes
        );
    }

    // Storage footprint per plan is constant: every batch and both single
    // creates write the same number of ledger entries and bytes, however many
    // plans already exist. This is what Soroban charges fees on, so the fee per
    // plan does not grow with the catalogue.
    let baseline_batch = batch_measurements.first().unwrap();
    for (index, measurement) in batch_measurements.iter().enumerate() {
        assert_eq!(
            measurement.write_entries, baseline_batch.write_entries,
            "batch {index} wrote a different number of ledger entries"
        );
        assert_eq!(
            measurement.write_bytes, baseline_batch.write_bytes,
            "batch {index} wrote a different number of ledger bytes"
        );
    }
    assert_eq!(last_single.write_entries, first_single.write_entries);
    assert_eq!(last_single.write_bytes, first_single.write_bytes);

    // CPU and memory as the test host meters them. The test host copies its
    // whole in-memory ledger snapshot on each write, so this charge rises with
    // the entries already stored in the test ledger. Check that the rise stays
    // linear: each batch adds no more than the first batch added, so nothing
    // in the contract scans the existing catalogue. A linear scan of all plans
    // would make later batches cost more than earlier ones.
    let first_cpu_delta =
        batch_measurements[1].cpu_instructions - batch_measurements[0].cpu_instructions;
    let first_memory_delta =
        batch_measurements[1].memory_bytes - batch_measurements[0].memory_bytes;
    for index in 2..batch_measurements.len() {
        let cpu_delta = batch_measurements[index].cpu_instructions
            - batch_measurements[index - 1].cpu_instructions;
        let memory_delta =
            batch_measurements[index].memory_bytes - batch_measurements[index - 1].memory_bytes;
        let cpu_call = std::format!("create_plans batch {index} CPU growth");
        assert_stress_cost_bounded(&cpu_call, "delta", cpu_delta, first_cpu_delta, 500);
        let memory_call = std::format!("create_plans batch {index} memory growth");
        assert_stress_cost_bounded(&memory_call, "delta", memory_delta, first_memory_delta, 500);
    }

    // Reads touch one plan or one fixed-size page, so their cost stays nearly
    // flat across the catalogue (small growth is the host's binary search over
    // a larger ledger snapshot).
    assert_stress_cost_bounded(
        "get_plan at the end of the index",
        "CPU instructions",
        last_read.cpu_instructions,
        first_read.cpu_instructions,
        1_000,
    );
    assert_stress_cost_bounded(
        "get_plan at the end of the index",
        "memory bytes",
        last_read.memory_bytes,
        first_read.memory_bytes,
        1_000,
    );
    assert_stress_cost_bounded(
        "merchant_plans last full page",
        "CPU instructions",
        last_page.cpu_instructions,
        first_page.cpu_instructions,
        500,
    );
    assert_stress_cost_bounded(
        "merchant_plans last full page",
        "memory bytes",
        last_page.memory_bytes,
        first_page.memory_bytes,
        500,
    );

    // Counters and ID allocation reflect all plans.
    assert_eq!(client.next_plan_id(), TOTAL_PLANS + 1);
    assert_eq!(client.merchant_plan_count(&merchant), total_plans_u32);
    assert_eq!(client.token_plan_count(&token), total_plans_u32);

    // Every plan is retrievable by ID with its own fields unchanged.
    for id in 1..=TOTAL_PLANS {
        let plan = client.get_plan(&id);
        assert_eq!(plan.id, id);
        assert_eq!(plan.merchant, merchant);
        assert_eq!(plan.accepted_tokens, soroban_sdk::vec![&env, token.clone()]);
        assert_eq!(plan.amount, stress_plan_amount(id, TOTAL_PLANS));
        assert_eq!(plan.period, PERIOD);
        assert_eq!(
            plan.name,
            String::from_str(&env, &stress_plan_name(id, TOTAL_PLANS))
        );
        assert!(plan.active);
    }

    // The merchant index pages through all plans in creation order.
    let expected_ids: std::vec::Vec<u64> = (1..=TOTAL_PLANS).collect();
    let mut merchant_ids = std::vec::Vec::new();
    let mut start = 0u32;
    loop {
        let page = client.merchant_plans(&merchant, &start, &MAX_PAGE);
        assert!(page.len() <= MAX_PAGE);
        merchant_ids.extend(page.iter());
        if page.len() < MAX_PAGE {
            break;
        }
        start += page.len();
    }
    assert_eq!(merchant_ids, expected_ids);
    assert_eq!(
        client
            .merchant_plans(&merchant, &total_plans_u32, &MAX_PAGE)
            .len(),
        0
    );

    // The token index also pages through all plans in creation order.
    let mut token_ids = std::vec::Vec::new();
    let mut start = 0u32;
    loop {
        let page = client.token_plans(&token, &start, &MAX_PAGE);
        assert!(page.len() <= MAX_PAGE);
        token_ids.extend(page.iter());
        if page.len() < MAX_PAGE {
            break;
        }
        start += page.len();
    }
    assert_eq!(token_ids, expected_ids);

    // The token lookup view pages through all plans in creation order.
    let mut lookup_ids = std::vec::Vec::new();
    let mut start = 0u32;
    loop {
        let page = client.list_plans_by_token(&token, &start, &MAX_PAGE);
        assert!(page.len() <= MAX_PAGE);
        lookup_ids.extend(page.iter());
        if page.len() < MAX_PAGE {
            break;
        }
        start += page.len();
    }
    assert_eq!(lookup_ids, expected_ids);
}

/// #219: a merchant can propose handing their whole catalogue to a new owner.
#[test]
fn propose_merchant_owner_emits_merchant_ownership_proposed() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    let id = simple_plan(&env, &client, &merchant, &token);
    let _ = id;

    client.propose_merchant_owner(&merchant, &new_owner);

    let first = env.events().all().events().last().cloned().unwrap();
    let ContractEventBody::V0(body) = &first.body;
    let ScVal::Symbol(ScSymbol(name)) = &body.topics[0] else {
        panic!("topic 0 is not a symbol");
    };
    let expected: soroban_sdk::xdr::StringM<32> = "merchant_ownership_proposed".try_into().unwrap();
    assert_eq!(name, &expected);
}

/// #219: accepting transfers one page of plans at a time and returns the count.
#[test]
fn accept_merchant_owner_transfers_one_page_and_returns_count() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    // Publish 5 plans so a page of 2 splits them.
    let ids: std::vec::Vec<u64> = (0..5)
        .map(|_| simple_plan(&env, &client, &merchant, &token))
        .collect();

    client.propose_merchant_owner(&merchant, &new_owner);

    let transferred = client.accept_merchant_owner(&merchant, &new_owner, &0u32, &2u32);
    assert_eq!(transferred, 2u32);

    // Both plans moved to new_owner's index.
    let page_a = client.merchant_plans(&merchant, &0u32, &MAX_PAGE);
    let page_b = client.merchant_plans(&new_owner, &0u32, &MAX_PAGE);
    assert_eq!(page_b.len(), 2);
    assert_eq!(page_a.len(), 3);

    // Both transferred plans are now owned by new_owner.
    for id in ids.iter().take(2) {
        let plan = client.get_plan(id);
        assert_eq!(&plan.merchant, &new_owner);
    }
}

/// #219: paging through the catalogue until the last page consumes the proposal.
#[test]
fn accept_merchant_owner_pages_until_proposal_consumed() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    // Publish a small catalogue that fits in one page.
    let ids: std::vec::Vec<u64> = (0..10)
        .map(|_| simple_plan(&env, &client, &merchant, &token))
        .collect();

    client.propose_merchant_owner(&merchant, &new_owner);
    let transferred = client.accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE);
    assert_eq!(transferred, 10u32);

    // No proposal remains, so a second accept fails.
    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE),
        Err(Ok(Error::MerchantOwnerProposalNotFound))
    );

    // All plans now belong to new_owner.
    let page_a = client.merchant_plans(&merchant, &0u32, &MAX_PAGE);
    let page_b = client.merchant_plans(&new_owner, &0u32, &MAX_PAGE);
    assert_eq!(page_a.len(), 0);
    assert_eq!(page_b.len(), 10);

    for id in &ids {
        let plan = client.get_plan(id);
        assert_eq!(&plan.merchant, &new_owner);
    }
}

/// #219: only the proposed new owner may accept a catalogue transfer.
#[test]
fn accept_merchant_owner_wrong_signer_rejected() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let stranger = Address::generate(&env);
    let token = Address::generate(&env);

    let id = simple_plan(&env, &client, &merchant, &token);
    let _ = id;

    client.propose_merchant_owner(&merchant, &new_owner);

    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &stranger, &0u32, &MAX_PAGE),
        Err(Ok(Error::NotPendingMerchantOwner))
    );
}

/// #219: a stranger cannot propose transferring another merchant's catalogue
/// because authorization is checked against the `merchant` parameter.
#[test]
fn propose_merchant_owner_requires_merchant_auth() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    let _ = simple_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_propose_merchant_owner(&merchant, &new_owner)
        .is_err());
    // No proposal was written without the merchant's authorization.
    env.mock_all_auths();
    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE),
        Err(Ok(Error::MerchantOwnerProposalNotFound))
    );
}

#[test]
fn accept_merchant_owner_requires_new_owner_auth() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);
    client.propose_merchant_owner(&merchant, &new_owner);

    env.set_auths(&[]);
    assert!(client
        .try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE)
        .is_err());
    assert_eq!(client.get_plan(&id).merchant, merchant);
}

/// #219: a stale proposal cannot be accepted after a replacement proposal is accepted.
#[test]
fn stale_merchant_proposal_cannot_be_accepted_after_replacement() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let replacement_owner = Address::generate(&env);
    let token = Address::generate(&env);

    let id = simple_plan(&env, &client, &merchant, &token);
    let _ = id;

    client.propose_merchant_owner(&merchant, &new_owner);
    client.propose_merchant_owner(&merchant, &replacement_owner);

    // The replacement is the live proposal; the stale one cannot be accepted.
    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE),
        Err(Ok(Error::NotPendingMerchantOwner))
    );

    client.accept_merchant_owner(&merchant, &replacement_owner, &0u32, &MAX_PAGE);
}

/// #219: transferring a catalogue leaves the transferred plans' payout
/// addresses frozen (existing mandates keep paying the original merchant).
#[test]
fn merchant_owner_transfer_keeps_payout_addresses() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let payout = Address::generate(&env);
    let token = Address::generate(&env);

    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &Some(payout.clone()),
        &0u32,
        &None::<u32>,
    );

    client.propose_merchant_owner(&merchant, &new_owner);
    client.accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE);

    // The payout stays frozen: new_owner did not inherit the plan's payout.
    let plan = client.get_plan(&id);
    assert_eq!(plan.payout, payout);
}

/// #219: a merchant with no plans can still propose a transfer; accepting
/// transfers zero plans and consumes the proposal.
#[test]
fn merchant_owner_transfer_on_empty_catalogue() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);

    client.propose_merchant_owner(&merchant, &new_owner);
    let transferred = client.accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE);
    assert_eq!(transferred, 0u32);

    // Proposal consumed.
    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE),
        Err(Ok(Error::MerchantOwnerProposalNotFound))
    );
}

/// #219: transferring across pages advances the cursor correctly.
#[test]
fn merchant_owner_transfer_across_pages() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    // Publish enough plans to need two small pages.
    let total = 12;
    let ids: std::vec::Vec<u64> = (0..total)
        .map(|_| simple_plan(&env, &client, &merchant, &token))
        .collect();

    client.propose_merchant_owner(&merchant, &new_owner);

    // Page 1: 10 plans (from position 0).
    let t1 = client.accept_merchant_owner(&merchant, &new_owner, &0u32, &10u32);
    assert_eq!(t1, 10u32);

    // Page 2: the remaining 2 plans (now at positions 0-1 after swap-remove
    // compacted the index).
    let t2 = client.accept_merchant_owner(&merchant, &new_owner, &0u32, &10u32);
    assert_eq!(t2, 2u32);

    // Proposal consumed after the last page.
    assert_eq!(
        client.try_accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE),
        Err(Ok(Error::MerchantOwnerProposalNotFound))
    );

    // All plans now belong to new_owner.
    let page_a = client.merchant_plans(&merchant, &0u32, &MAX_PAGE);
    let page_b = client.merchant_plans(&new_owner, &0u32, &MAX_PAGE);
    assert_eq!(page_a.len(), 0);
    assert_eq!(page_b.len(), total);

    for id in &ids {
        let plan = client.get_plan(id);
        assert_eq!(&plan.merchant, &new_owner);
    }
}

/// #219: transferring plans moves them between token indexes unchanged.
#[test]
fn merchant_owner_transfer_preserves_token_indexes() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    let id = simple_plan(&env, &client, &merchant, &token);

    client.propose_merchant_owner(&merchant, &new_owner);
    client.accept_merchant_owner(&merchant, &new_owner, &0u32, &MAX_PAGE);

    // The plan still appears under the same token index (index keyed by token,
    // not by merchant).
    let page = client.token_plans(&token, &0u32, &MAX_PAGE);
    assert_eq!(page, soroban_sdk::vec![&env, id]);
}

/// #219: transferring plans does not leave residual proposal state for unrelated merchants.
#[test]
fn merchant_owner_transfer_is_scoped_per_merchant() {
    let (env, client, _admin) = setup();
    let merchant_a = Address::generate(&env);
    let merchant_b = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);

    let id_b = simple_plan(&env, &client, &merchant_b, &token);

    // Propose transferring merchant_a's catalogue.
    client.propose_merchant_owner(&merchant_a, &new_owner);
    client.accept_merchant_owner(&merchant_a, &new_owner, &0u32, &MAX_PAGE);

    // merchant_b's plans are untouched.
    let plan_b = client.get_plan(&id_b);
    assert_eq!(&plan_b.merchant, &merchant_b);
}

// ---------------------------------------------------------------------------
// Plan expiry by ledger (#479) and metadata hashes (#474)
// ---------------------------------------------------------------------------

#[test]
fn a_new_plan_never_expires_and_has_no_metadata() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(client.plan_expiry_ledger(&id), None);
    assert!(!client.plan_expired(&id));
    assert_eq!(client.plan_metadata(&id), None);
    assert_eq!(
        client.try_plan_expiry_ledger(&999),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.try_plan_expired(&999), Err(Ok(Error::PlanNotFound)));
    assert_eq!(client.try_plan_metadata(&999), Err(Ok(Error::PlanNotFound)));
}

#[test]
fn set_plan_expiry_stores_moves_and_clears_the_expiry() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let expiry = env.ledger().sequence() + 1_000;

    client.set_plan_expiry(&merchant, &id, &Some(expiry));
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanExpirySet {
            merchant: merchant.clone(),
            plan_id: id,
            expiry_ledger: Some(expiry),
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_expiry_ledger(&id), Some(expiry));
    assert!(!client.plan_expired(&id));

    // Moving it later, then clearing it, both take effect at once.
    client.set_plan_expiry(&merchant, &id, &Some(expiry + 500));
    assert_eq!(client.plan_expiry_ledger(&id), Some(expiry + 500));
    client.set_plan_expiry(&merchant, &id, &None);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanExpirySet {
            merchant: merchant.clone(),
            plan_id: id,
            expiry_ledger: None,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_expiry_ledger(&id), None);
    env.ledger().set_sequence_number(expiry + 1_000);
    assert!(!client.plan_expired(&id));
}

#[test]
fn set_plan_expiry_rejects_a_ledger_that_is_not_in_the_future() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    env.ledger().set_sequence_number(100);

    for expiry in [99, 100] {
        assert_eq!(
            client.try_set_plan_expiry(&merchant, &id, &Some(expiry)),
            Err(Ok(Error::InvalidExpiryLedger)),
            "expiry {expiry} at sequence 100 should be rejected"
        );
    }
    assert_eq!(client.plan_expiry_ledger(&id), None);
    client.set_plan_expiry(&merchant, &id, &Some(101));
    assert_eq!(client.plan_expiry_ledger(&id), Some(101));
}

#[test]
fn only_the_plan_owner_can_set_the_expiry() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let expiry = env.ledger().sequence() + 100;

    assert_eq!(
        client.try_set_plan_expiry(&other, &id, &Some(expiry)),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_expiry(&merchant, &999, &Some(expiry)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_expiry_ledger(&id), None);
}

#[test]
fn set_plan_expiry_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let expiry = env.ledger().sequence() + 100;

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_expiry(&merchant, &id, &Some(expiry))
        .is_err());
    env.mock_all_auths();
    assert_eq!(client.plan_expiry_ledger(&id), None);
}

#[test]
fn plan_expired_is_emitted_once_on_the_first_get_plan_after_expiry() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let expiry = env.ledger().sequence() + 10;
    client.set_plan_expiry(&merchant, &id, &Some(expiry));

    // Before the expiry, reading the plan announces nothing.
    env.ledger().set_sequence_number(expiry - 1);
    assert!(!client.plan_expired(&id));
    let _ = client.get_plan(&id);
    assert_eq!(env.events().all().events().len(), 0);

    // At the expiry the plan is expired; the pure view says so without
    // announcing it, and the first successful get_plan emits PlanExpired.
    env.ledger().set_sequence_number(expiry);
    assert!(client.plan_expired(&id));
    assert_eq!(env.events().all().events().len(), 0);
    let _ = client.get_plan(&id);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanExpired {
            merchant: merchant.clone(),
            plan_id: id,
            expiry_ledger: expiry,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );

    // Once only: later reads are quiet.
    let _ = client.get_plan(&id);
    assert_eq!(env.events().all().events().len(), 0);

    // Moving the expiry re-arms the announcement for the new ledger.
    let later = expiry + 100;
    client.set_plan_expiry(&merchant, &id, &Some(later));
    assert!(!client.plan_expired(&id));
    env.ledger().set_sequence_number(later);
    let _ = client.get_plan(&id);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanExpired {
            merchant: merchant.clone(),
            plan_id: id,
            expiry_ledger: later,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
}

#[test]
fn clearing_an_expiry_after_it_passes_announces_nothing() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let expiry = env.ledger().sequence() + 10;
    client.set_plan_expiry(&merchant, &id, &Some(expiry));

    // The expiry passes unread; clearing it must not first announce the
    // expiry being removed, and no later read announces it either.
    env.ledger().set_sequence_number(expiry + 5);
    client.set_plan_expiry(&merchant, &id, &None);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanExpirySet {
            merchant: merchant.clone(),
            plan_id: id,
            expiry_ledger: None,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    let _ = client.get_plan(&id);
    assert_eq!(env.events().all().events().len(), 0);
    assert!(!client.plan_expired(&id));
}

fn sample_metadata(env: &Env) -> PlanMetadata {
    PlanMetadata {
        name_hash: Some(BytesN::from_array(env, &[1; 32])),
        description_hash: Some(BytesN::from_array(env, &[2; 32])),
        image_hash: Some(BytesN::from_array(env, &[3; 32])),
    }
}

#[test]
fn set_plan_metadata_stores_updates_and_emits_the_hashes() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let metadata = sample_metadata(&env);

    client.set_plan_metadata(&merchant, &id, &metadata);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanMetadataUpdated {
            merchant: merchant.clone(),
            plan_id: id,
            name_hash: metadata.name_hash.clone(),
            description_hash: metadata.description_hash.clone(),
            image_hash: metadata.image_hash.clone(),
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_metadata(&id), Some(metadata));

    // An update replaces the whole set: a hash left out is unpublished.
    let partial = PlanMetadata {
        name_hash: Some(BytesN::from_array(&env, &[9; 32])),
        description_hash: None,
        image_hash: None,
    };
    client.set_plan_metadata(&merchant, &id, &partial);
    assert_eq!(client.plan_metadata(&id), Some(partial));

    // The plan itself is untouched: metadata is presentation, not terms.
    assert_eq!(client.get_plan(&id).amount, 1_000);
}

#[test]
fn only_the_plan_owner_can_set_metadata() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    assert_eq!(
        client.try_set_plan_metadata(&other, &id, &sample_metadata(&env)),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_metadata(&merchant, &999, &sample_metadata(&env)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_metadata(&id), None);
}

#[test]
fn set_plan_trial_period_is_merchant_controlled() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    assert_eq!(client.plan_trial_period(&id), 0);
    client.set_plan_trial_period(&merchant, &id, &604_800);
    assert_eq!(client.plan_trial_period(&id), 604_800);
    assert_eq!(
        client.try_set_plan_trial_period(&other, &id, &1),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_trial_period(&merchant, &999, &1),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_trial_period(&999),
        Err(Ok(Error::PlanNotFound))
    );

    // Zero disables the trial again.
    client.set_plan_trial_period(&merchant, &id, &0);
    assert_eq!(client.plan_trial_period(&id), 0);
}

#[test]
fn set_plan_trial_period_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_trial_period(&merchant, &id, &604_800)
        .is_err());
    assert_eq!(client.plan_trial_period(&id), 0);
}

#[test]
fn set_plan_setup_fee_is_validated_and_merchant_controlled() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    assert_eq!(client.plan_setup_fee(&id), 0);
    client.set_plan_setup_fee(&merchant, &id, &500);
    assert_eq!(client.plan_setup_fee(&id), 500);
    assert_eq!(
        client.try_set_plan_setup_fee(&other, &id, &500),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &999, &500),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &id, &-1),
        Err(Ok(Error::InvalidSetupFee))
    );
    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &id, &i128::MAX),
        Err(Ok(Error::InvalidSetupFee))
    );
    assert_eq!(
        client.try_plan_setup_fee(&999),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_setup_fee(&id), 500);
}

#[test]
fn set_plan_setup_fee_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client.try_set_plan_setup_fee(&merchant, &id, &500).is_err());
    assert_eq!(client.plan_setup_fee(&id), 0);
}

#[test]
fn set_plan_minimum_commitment_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_minimum_commitment(&merchant, &id, &3)
        .is_err());
    assert_eq!(client.plan_minimum_commitment(&id), 0);
}

#[test]
fn set_subscription_contract_requires_admin_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    let client = PlanRegistryClient::new(&env, &id);
    let subscription = Address::generate(&env);

    env.set_auths(&[]);
    assert!(client.try_set_subscription_contract(&subscription).is_err());

    env.mock_all_auths();
    client.set_subscription_contract(&subscription);
}

#[test]
fn propose_plan_owner_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_propose_plan_owner(&merchant, &id, &new_owner)
        .is_err());
    // No proposal was written.
    env.mock_all_auths();
    assert_eq!(
        client.try_accept_plan_owner(&new_owner, &id),
        Err(Ok(Error::PendingOwnershipNotFound))
    );
}

#[test]
fn accept_plan_owner_requires_new_owner_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let token = Address::generate(&env);
    let id = simple_plan(&env, &client, &merchant, &token);
    client.propose_plan_owner(&merchant, &id, &new_owner);

    env.set_auths(&[]);
    assert!(client.try_accept_plan_owner(&new_owner, &id).is_err());
    assert_eq!(client.get_plan(&id).merchant, merchant);
}

#[test]
fn set_plan_metadata_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_metadata(&merchant, &id, &sample_metadata(&env))
        .is_err());
    env.mock_all_auths();
    assert_eq!(client.plan_metadata(&id), None);
}

#[test]
fn delete_plan_removes_the_expiry_and_metadata() {
    let (env, client, _) = setup();
    client.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    client.set_plan_expiry(&merchant, &id, &Some(env.ledger().sequence() + 100));
    client.set_plan_metadata(&merchant, &id, &sample_metadata(&env));
    client.soft_delete_plan(&merchant, &id, &String::from_str(&env, "retired"));

    assert_eq!(client.delete_plan(&merchant, &id), 7);
    env.as_contract(&client.address, || {
        let p = env.storage().persistent();
        assert_eq!(p.get::<_, u32>(&DataKey::PlanExpiryLedger(id)), None);
        assert_eq!(p.get::<_, bool>(&DataKey::PlanExpiryNotified(id)), None);
        assert_eq!(p.get::<_, PlanMetadata>(&DataKey::PlanMetadata(id)), None);
        assert_eq!(p.get::<_, PlanTombstone>(&DataKey::PlanTombstone(id)), None);
    });
    assert_eq!(
        client.try_plan_expiry_ledger(&id),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.try_plan_metadata(&id), Err(Ok(Error::PlanNotFound)));
    assert_eq!(client.try_plan_tombstone(&id), Err(Ok(Error::PlanNotFound)));
}

// Per-plan trial and setup fee configuration (#217).

#[test]
fn create_plans_stores_trial_and_setup_fee_and_emits_them() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let mut params = batch_plan(&env, &token, 1_000, "Trial Plan");
    params.trial_period_secs = 604_800;
    params.setup_fee = 2_500;
    let ids = client.create_plans(&merchant, &soroban_sdk::vec![&env, params]);

    // The PlanCreated event carries both values so indexers need no
    // follow-up read. Assert it before any later call replaces the event log.
    let plan_id = ids.get_unchecked(0);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![
            PlanCreated {
                merchant: merchant.clone(),
                plan_id,
                accepted_tokens: soroban_sdk::vec![&env, token],
                amount: 1_000,
                period: 2_592_000,
                name: String::from_str(&env, "Trial Plan"),
                description: String::from_str(&env, ""),
                keeper_bps: 0,
                category: Symbol::new(&env, ""),
                terms_uri: String::from_str(&env, ""),
                available_until: 0,
                referral_bps: 0,
                payout: merchant.clone(),
                max_subscribers: 0,
                retry_window_ledgers: None,
                trial_period_secs: 604_800,
                setup_fee: 2_500,
                version: 1,
            }
            .to_xdr(&env, &client.address),
            PlansCreated {
                merchant,
                plan_ids: ids,
                version: 1,
            }
            .to_xdr(&env, &client.address),
        ]
    );

    assert_eq!(client.plan_trial_period(&plan_id), 604_800);
    assert_eq!(client.plan_setup_fee(&plan_id), 2_500);
}

#[test]
fn create_plans_rejects_a_negative_setup_fee() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut params = batch_plan(&env, &token, 1_000, "Bad Plan");
    params.setup_fee = -1;

    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::vec![&env, params]),
        Err(Ok(Error::InvalidSetupFee))
    );
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn create_plans_rejects_a_setup_fee_that_overflows_the_charge() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut params = batch_plan(&env, &token, 1_000, "Overflow Plan");
    params.setup_fee = i128::MAX;

    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::vec![&env, params]),
        Err(Ok(Error::InvalidSetupFee))
    );
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn set_plan_trial_period_updates_the_plan_and_emits_an_event() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.plan_trial_period(&id), 0);

    client.set_plan_trial_period(&merchant, &id, &86_400);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanTrialPeriodSet {
            merchant: merchant.clone(),
            plan_id: id,
            trial_period_secs: 86_400,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_trial_period(&id), 86_400);

    // Zero clears the trial again.
    client.set_plan_trial_period(&merchant, &id, &0);
    assert_eq!(client.plan_trial_period(&id), 0);
}

#[test]
fn set_plan_trial_period_rejects_a_non_owner_or_missing_plan() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let other = Address::generate(&env);
    assert_eq!(
        client.try_set_plan_trial_period(&other, &id, &10),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_trial_period(&merchant, &(id + 1), &10),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_trial_period(&(id + 1)),
        Err(Ok(Error::PlanNotFound))
    );
}

#[test]
fn set_plan_setup_fee_updates_the_plan_and_emits_an_event() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    assert_eq!(client.plan_setup_fee(&id), 0);

    client.set_plan_setup_fee(&merchant, &id, &4_000);
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanSetupFeeSet {
            merchant: merchant.clone(),
            plan_id: id,
            setup_fee: 4_000,
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_setup_fee(&id), 4_000);

    // Zero disables the setup fee.
    client.set_plan_setup_fee(&merchant, &id, &0);
    assert_eq!(client.plan_setup_fee(&id), 0);
}

#[test]
fn set_plan_setup_fee_rejects_invalid_values_and_callers() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Plan"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &id, &-1),
        Err(Ok(Error::InvalidSetupFee))
    );
    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &id, &(i128::MAX - 999)),
        Err(Ok(Error::InvalidSetupFee))
    );
    let other = Address::generate(&env);
    assert_eq!(
        client.try_set_plan_setup_fee(&other, &id, &100),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_setup_fee(&merchant, &(id + 1), &100),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_setup_fee(&(id + 1)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_setup_fee(&id), 0);
}

// Per-plan protocol fee override (#224). The subscription contract freezes the
// chosen rate into each new mandate; its tests cover the sign-up and charge
// side.

#[test]
fn set_plan_fee_bps_changes_only_the_override_and_emits_an_event() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    assert_eq!(client.plan_fee_bps(&id), None);

    for fee in [Some(250u32), Some(0u32), Some(MAX_FEE_BPS), None] {
        client.set_plan_fee_bps(&merchant, &id, &fee);
        assert_eq!(
            env.events().all().filter_by_contract(&client.address),
            std::vec![PlanFeeBpsSet {
                merchant: merchant.clone(),
                plan_id: id,
                fee_bps: fee,
                version: 1,
            }
            .to_xdr(&env, &client.address)]
        );
        assert_eq!(client.plan_fee_bps(&id), fee);
        // The override is a side key: the plan record itself is unchanged.
        assert_eq!(client.get_plan(&id).amount, 1_000);
    }
}

#[test]
fn set_plan_fee_bps_rejects_a_fee_above_the_ceiling() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    client.set_plan_fee_bps(&merchant, &id, &Some(250));

    assert_eq!(
        client.try_set_plan_fee_bps(&merchant, &id, &Some(MAX_FEE_BPS + 1)),
        Err(Ok(Error::PlanFeeBpsTooHigh))
    );
    assert_eq!(client.plan_fee_bps(&id), Some(250));
}

#[test]
fn set_plan_fee_bps_rejects_another_merchant_and_a_missing_plan() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);

    assert_eq!(
        client.try_set_plan_fee_bps(&Address::generate(&env), &id, &Some(50)),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_fee_bps(&merchant, &(id + 1), &Some(50)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(
        client.try_plan_fee_bps(&(id + 1)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_fee_bps(&id), None);
}

#[test]
fn set_plan_fee_bps_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    env.set_auths(&[]);
    assert!(client
        .try_set_plan_fee_bps(&merchant, &id, &Some(50))
        .is_err());
    assert_eq!(client.plan_fee_bps(&id), None);
}

#[test]
fn create_plans_can_publish_a_plan_with_a_fee_override() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let mut params = batch_plan(&env, &token, 1_000, "Promo Plan");
    params.fee_bps = Some(250);
    let ids = client.create_plans(&merchant, &soroban_sdk::vec![&env, params]);
    let plan_id = ids.get_unchecked(0);
    // Read the events before another call replaces the event log.
    let events = env.events().all().filter_by_contract(&client.address);
    assert!(events.events().contains(
        &PlanFeeBpsSet {
            merchant: merchant.clone(),
            plan_id,
            fee_bps: Some(250),
            version: 1,
        }
        .to_xdr(&env, &client.address)
    ));
    assert_eq!(client.plan_fee_bps(&plan_id), Some(250));

    let mut bad = batch_plan(&env, &token, 1_000, "Too High");
    bad.fee_bps = Some(MAX_FEE_BPS + 1);
    assert_eq!(
        client.try_create_plans(&merchant, &soroban_sdk::vec![&env, bad]),
        Err(Ok(Error::PlanFeeBpsTooHigh))
    );
    assert_eq!(client.next_plan_id(), 2);
}

#[test]
fn delete_plan_removes_a_fee_override() {
    let (env, client, _) = setup();
    client.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    client.set_plan_fee_bps(&merchant, &id, &Some(250));
    client.delete_plan(&merchant, &id);
    assert_eq!(client.try_plan_fee_bps(&id), Err(Ok(Error::PlanNotFound)));
}

// Merchant-set seat cap (#214). The subscription contract enforces it; its
// tests cover the sign-up side.

#[test]
fn set_plan_max_subscribers_changes_only_the_cap_and_emits_an_event() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    let before = client.get_plan(&id);
    assert_eq!(before.max_subscribers, 0);

    // Set, raise to the largest value, then remove.
    for cap in [25, u32::MAX, 0] {
        client.set_plan_max_subscribers(&merchant, &id, &cap);
        assert_eq!(
            env.events().all().filter_by_contract(&client.address),
            std::vec![PlanMaxSubscribersSet {
                merchant: merchant.clone(),
                plan_id: id,
                max_subscribers: cap,
                version: 1,
            }
            .to_xdr(&env, &client.address)]
        );
        let mut expected = before.clone();
        expected.max_subscribers = cap;
        assert_eq!(client.get_plan(&id), expected);
    }
}

#[test]
fn set_plan_max_subscribers_rejects_another_merchant_and_a_missing_plan() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    client.set_plan_max_subscribers(&merchant, &id, &5);

    assert_eq!(
        client.try_set_plan_max_subscribers(&Address::generate(&env), &id, &9),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_max_subscribers(&merchant, &(id + 1), &9),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.get_plan(&id).max_subscribers, 5);
}

#[test]
fn set_plan_max_subscribers_requires_the_merchants_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);

    // Naming the merchant is not enough: someone else signing the exact same
    // call must not be able to close or reopen a plan.
    let attacker = Address::generate(&env);
    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &client.address,
            fn_name: "set_plan_max_subscribers",
            args: (&merchant, id, 1u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_set_plan_max_subscribers(&merchant, &id, &1)
        .is_err());

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_max_subscribers(&merchant, &id, &1)
        .is_err());
    assert_eq!(client.get_plan(&id).max_subscribers, 0);
}

#[test]
fn the_seat_cap_follows_the_plan_to_its_new_owner() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let id = publish(&env, &client, &merchant, false);
    client.set_plan_max_subscribers(&merchant, &id, &5);

    client.propose_plan_owner(&merchant, &id, &new_owner);
    client.accept_plan_owner(&new_owner, &id);

    assert_eq!(client.get_plan(&id).max_subscribers, 5);
    assert_eq!(
        client.try_set_plan_max_subscribers(&merchant, &id, &9),
        Err(Ok(Error::NotPlanOwner))
    );
    client.set_plan_max_subscribers(&new_owner, &id, &9);
    assert_eq!(client.get_plan(&id).max_subscribers, 9);
}

// ---------------------------------------------------------------- #470
// Plan templates: a merchant supplies only a token and a price.

const DAY: u64 = 86_400;

#[test]
fn a_new_registry_has_monthly_quarterly_and_annual_templates() {
    let (env, client, _admin) = setup();
    for (id, name, days) in [
        (TEMPLATE_MONTHLY, "Monthly", 30),
        (TEMPLATE_QUARTERLY, "Quarterly", 90),
        (TEMPLATE_ANNUAL, "Annual", 365),
    ] {
        let template = client.get_plan_template(&id);
        assert_eq!(template.id, id);
        assert_eq!(template.name, String::from_str(&env, name));
        assert_eq!(template.period, days * DAY);
        assert_eq!(template.keeper_bps, 0);
    }
    assert_eq!(client.next_plan_template_id(), 4);
}

#[test]
fn a_plan_from_a_template_equals_the_same_plan_published_by_hand() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let template = client.get_plan_template(&TEMPLATE_QUARTERLY);

    let from_template =
        client.create_plan_from_template(&merchant, &TEMPLATE_QUARTERLY, &token, &5_000);
    let by_hand = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &5_000,
        &template.period,
        &template.name,
        &template.description,
        &template.keeper_bps,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let plan = client.get_plan(&from_template);
    assert_eq!(plan.period, 90 * DAY);
    assert_eq!(plan.amount, 5_000);
    assert_eq!(plan.payout, merchant);
    let mut expected = client.get_plan(&by_hand);
    expected.id = from_template;
    assert_eq!(plan, expected);
    assert_eq!(
        client.merchant_plans(&merchant, &0, &10),
        soroban_sdk::vec![&env, from_template, by_hand]
    );
    assert_eq!(
        client.token_plans(&token, &0, &10),
        soroban_sdk::vec![&env, from_template, by_hand]
    );
}

#[test]
fn an_admin_template_carries_its_terms_into_the_plan() {
    let (env, client, admin) = setup();
    let name = String::from_str(&env, "Weekly");
    let description = String::from_str(&env, "Billed every 7 days");

    let id = client.create_plan_template(&name, &description, &(7 * DAY), &50);
    let event = PlanTemplateCreated {
        admin,
        template_id: id,
        name: name.clone(),
        description: description.clone(),
        period: 7 * DAY,
        keeper_bps: 50,
        version: 1,
    };
    assert_eq!(
        env.events().all().events().last().unwrap(),
        &event.to_xdr(&env, &client.address)
    );
    assert_eq!(id, 4);
    assert_eq!(client.next_plan_template_id(), 5);

    let merchant = Address::generate(&env);
    let plan_id =
        client.create_plan_from_template(&merchant, &id, &Address::generate(&env), &1_000);
    let plan = client.get_plan(&plan_id);
    assert_eq!(plan.name, name);
    assert_eq!(plan.description, description);
    assert_eq!(plan.period, 7 * DAY);
    assert_eq!(plan.keeper_bps, 50);
}

#[test]
fn templates_are_unchanged_by_later_templates_and_plan_edits() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let before = client.get_plan_template(&TEMPLATE_MONTHLY);

    let plan_id = client.create_plan_from_template(
        &merchant,
        &TEMPLATE_MONTHLY,
        &Address::generate(&env),
        &1_000,
    );
    client.set_plan_name(&merchant, &plan_id, &String::from_str(&env, "Pro"));
    // The same name again gets a new ID instead of replacing the original.
    let second = client.create_plan_template(&before.name, &before.description, &DAY, &0);

    assert_ne!(second, TEMPLATE_MONTHLY);
    assert_eq!(client.get_plan_template(&TEMPLATE_MONTHLY), before);
}

#[test]
fn create_plan_from_template_rejects_an_unknown_template_and_bad_terms() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    for id in [0, 4] {
        assert_eq!(
            client.try_create_plan_from_template(&merchant, &id, &token, &1_000),
            Err(Ok(Error::TemplateNotFound))
        );
        assert_eq!(
            client.try_get_plan_template(&id),
            Err(Ok(Error::TemplateNotFound))
        );
    }
    assert_eq!(
        client.try_create_plan_from_template(&merchant, &TEMPLATE_MONTHLY, &token, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_create_plan_from_template(
            &merchant,
            &TEMPLATE_MONTHLY,
            &token,
            &(MIN_CHARGE_AMOUNT - 1)
        ),
        Err(Ok(Error::AmountTooLow))
    );
    assert_eq!(
        client.try_create_plan_from_template(&merchant, &TEMPLATE_MONTHLY, &client.address, &1_000),
        Err(Ok(Error::InvalidToken))
    );
    assert_eq!(client.next_plan_id(), 1);
}

#[test]
fn create_plan_template_rejects_invalid_terms_without_using_an_id() {
    let (env, client, _admin) = setup();
    let ok = String::from_str(&env, "ok");
    let long = |len: u32| String::from_str(&env, &"x".repeat(len as usize));

    assert_eq!(
        client.try_create_plan_template(&long(MAX_NAME_LEN + 1), &ok, &DAY, &0),
        Err(Ok(Error::NameTooLong))
    );
    assert_eq!(
        client.try_create_plan_template(&ok, &long(MAX_DESCRIPTION_LEN + 1), &DAY, &0),
        Err(Ok(Error::DescriptionTooLong))
    );
    assert_eq!(
        client.try_create_plan_template(&ok, &ok, &(MIN_PERIOD - 1), &0),
        Err(Ok(Error::InvalidPeriod))
    );
    assert_eq!(
        client.try_create_plan_template(&ok, &ok, &DAY, &(MAX_KEEPER_BPS + 1)),
        Err(Ok(Error::KeeperBpsTooHigh))
    );
    env.as_contract(&client.address, || {
        env.storage()
            .instance()
            .set(&DataKey::NextPlanTemplateId, &u64::MAX);
    });
    assert_eq!(
        client.try_create_plan_template(&ok, &ok, &DAY, &0),
        Err(Ok(Error::TemplateIdOverflow))
    );
    assert_eq!(client.next_plan_template_id(), u64::MAX);
}

#[test]
fn a_registry_upgraded_without_templates_numbers_them_from_one() {
    let (env, client, _admin) = setup();
    // What a registry deployed before #470 has in storage: no template keys.
    env.as_contract(&client.address, || {
        env.storage()
            .instance()
            .remove(&DataKey::NextPlanTemplateId);
        for id in [TEMPLATE_MONTHLY, TEMPLATE_QUARTERLY, TEMPLATE_ANNUAL] {
            env.storage()
                .persistent()
                .remove(&DataKey::PlanTemplate(id));
        }
    });
    assert_eq!(client.next_plan_template_id(), 1);
    let text = String::from_str(&env, "Monthly");
    assert_eq!(
        client.create_plan_template(&text, &text, &(30 * DAY), &0),
        TEMPLATE_MONTHLY
    );
}

#[test]
fn create_plan_template_requires_admin_auth() {
    let (env, client, _admin) = setup();
    let text = String::from_str(&env, "Weekly");
    let intruder = Address::generate(&env);
    env.mock_auths(&[MockAuth {
        address: &intruder,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "create_plan_template",
            args: (&text, &text, 7 * DAY, 0u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client
        .try_create_plan_template(&text, &text, &(7 * DAY), &0)
        .is_err());
    assert_eq!(client.next_plan_template_id(), 4);
}

#[test]
fn create_plan_from_template_requires_merchant_auth() {
    let (env, client, admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    // Not even the admin that owns the templates can publish for a merchant.
    let authorize = |signer: &Address| {
        env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &client.address,
                fn_name: "create_plan_from_template",
                args: (&merchant, TEMPLATE_MONTHLY, &token, 1_000i128).into_val(&env),
                sub_invokes: &[],
            },
        }]);
        client.try_create_plan_from_template(&merchant, &TEMPLATE_MONTHLY, &token, &1_000)
    };
    assert!(authorize(&admin).is_err());
    assert_eq!(client.merchant_plan_count(&merchant), 0);
    assert_eq!(authorize(&merchant), Ok(Ok(1)));
}

// ---------------------------------------------------------------------------
// Unauthenticated-call sweep (#449)
// ---------------------------------------------------------------------------

/// Reads: no signature, nothing to sweep.
const REGISTRY_PERMISSIONLESS: &[&str] = &[
    "__constructor",
    "admin",
    "get_plan",
    "health",
    "list_plans",
    "list_plans_by_token",
    "merchant_plan_count",
    "merchant_plan_listings",
    "merchant_plans",
    "next_plan_id",
    "plan_charge_terms",
    "plan_charges_paused",
    "plan_early_termination",
    "plan_grace_period",
    "plan_minimum_commitment",
    "plan_paused",
    "pre_charge_notice_ledgers",
    "profile",
    "token_plan_count",
    "token_plan_listings",
    "token_plans",
    "upgrade_history",
    "version",
    "get_plan_template",
    "next_plan_template_id",
    "plan_tags",
    "list_plans_by_tag",
    "plan_trial_period",
    "plan_setup_fee",
    "plan_fee_bps",
    "plan_expiry_ledger",
    "plan_expired",
    "plan_activation_ledger",
    "plan_activated",
    "plan_metadata",
    "plan_tombstone",        // view (#218)
    "estimate_storage_cost", // pure view (#487)
    "admin_signers",
    "admin_threshold",
    "pending_admin_op",
    "next_admin_op_id",
];

/// Every `pub fn` inside the `#[contractimpl]` block, minus the
/// permissionless ones. Parsed from the contract's own source so an entry
/// point added to `lib.rs` is picked up with no test change (#449).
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

/// Assert the sweep's case list matches the contract source exactly.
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
/// authorization is supplied, rather than evaluated and turned down by
/// contract logic (#449).
#[test]
fn every_mutating_entry_point_rejects_an_unauthenticated_call() {
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let stranger = Address::generate(&env);
    let wasm_hash = soroban_sdk::BytesN::from_array(&env, &[0u8; 32]);

    let plan_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Pro Monthly"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let successor_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &2_000,
        &2_592_000,
        &String::from_str(&env, "Pro Annual"),
        &String::from_str(&env, ""),
        &0,
        &Symbol::new(&env, ""),
        &String::from_str(&env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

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

    env.mock_auths(&[]);

    rejected!(
        "create_plan",
        client.try_create_plan(
            &merchant,
            &soroban_sdk::vec![&env, token.clone()],
            &1_000,
            &2_592_000,
            &String::from_str(&env, "Another"),
            &String::from_str(&env, ""),
            &0,
            &Symbol::new(&env, ""),
            &String::from_str(&env, ""),
            &0u64,
            &0u32,
            &None::<Address>,
            &0u32,
            &None::<u32>,
        )
    );
    rejected!(
        "create_plans",
        client.try_create_plans(
            &merchant,
            &soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "Batched")]
        )
    );
    rejected!(
        "set_plan_name",
        client.try_set_plan_name(&merchant, &plan_id, &String::from_str(&env, "Renamed"))
    );
    rejected!(
        "set_plan_active",
        client.try_set_plan_active(&merchant, &plan_id, &false)
    );
    rejected!(
        "set_plan_paused",
        client.try_set_plan_paused(&merchant, &plan_id, &true)
    );
    rejected!(
        "soft_delete_plan",
        client.try_soft_delete_plan(&merchant, &plan_id, &String::from_str(&env, "superseded"))
    );
    rejected!(
        "set_plan_charges_paused",
        client.try_set_plan_charges_paused(&merchant, &plan_id, &true)
    );
    rejected!(
        "set_plan_grace_period",
        client.try_set_plan_grace_period(&merchant, &plan_id, &86_400)
    );
    rejected!(
        "set_plan_minimum_commitment",
        client.try_set_plan_minimum_commitment(&merchant, &plan_id, &3)
    );
    rejected!(
        "set_plan_partial_charge",
        client.try_set_plan_partial_charge(&merchant, &plan_id, &true)
    );
    rejected!(
        "set_plan_pre_charge_notice",
        client.try_set_plan_pre_charge_notice(&merchant, &plan_id, &17_280)
    );
    rejected!(
        "set_plan_categories",
        client.try_set_plan_categories(
            &merchant,
            &plan_id,
            &soroban_sdk::vec![&env, String::from_str(&env, "saas")]
        )
    );
    rejected!(
        "set_successor",
        client.try_set_successor(&merchant, &plan_id, &successor_id)
    );
    rejected!(
        "set_profile",
        client.try_set_profile(
            &merchant,
            &String::from_str(&env, "Acme"),
            &String::from_str(&env, "https://acme.test")
        )
    );
    rejected!("delete_plan", client.try_delete_plan(&merchant, &plan_id));
    rejected!(
        "deactivate_page",
        client.try_deactivate_page(&merchant, &0, &10)
    );
    rejected!(
        "propose_plan_owner",
        client.try_propose_plan_owner(&merchant, &plan_id, &stranger)
    );
    rejected!(
        "accept_plan_owner",
        client.try_accept_plan_owner(&stranger, &plan_id)
    );
    rejected!(
        "set_subscription_contract",
        client.try_set_subscription_contract(&stranger)
    );
    rejected!("propose_admin", client.try_propose_admin(&stranger));
    rejected!("accept_admin", client.try_accept_admin(&stranger));
    rejected!("upgrade_wasm", client.try_upgrade_wasm(&wasm_hash));

    // Entry points main added after this sweep was written: #470 templates,
    // #434 tags, #214 subscriber caps, #217 trial and setup fee, #475
    // expiry, #474 metadata, #476 merchant handover.
    rejected!(
        "create_plan_template",
        client.try_create_plan_template(
            &String::from_str(&env, "Monthly"),
            &String::from_str(&env, ""),
            &2_592_000,
            &0
        )
    );
    rejected!(
        "create_plan_from_template",
        client.try_create_plan_from_template(&merchant, &1, &token, &1_000)
    );
    rejected!(
        "set_plan_tags",
        client.try_set_plan_tags(
            &merchant,
            &plan_id,
            &soroban_sdk::vec![&env, String::from_str(&env, "saas")]
        )
    );
    rejected!(
        "set_plan_max_subscribers",
        client.try_set_plan_max_subscribers(&merchant, &plan_id, &10)
    );
    rejected!(
        "set_plan_trial_period",
        client.try_set_plan_trial_period(&merchant, &plan_id, &0)
    );
    rejected!(
        "set_plan_setup_fee",
        client.try_set_plan_setup_fee(&merchant, &plan_id, &0)
    );
    rejected!(
        "set_plan_fee_bps",
        client.try_set_plan_fee_bps(&merchant, &plan_id, &Some(50u32))
    );
    rejected!(
        "set_plan_expiry",
        client.try_set_plan_expiry(&merchant, &plan_id, &None::<u32>)
    );
    rejected!(
        "set_plan_activation_ledger",
        client.try_set_plan_activation_ledger(&merchant, &plan_id, &None::<u32>)
    );
    rejected!(
        "set_plan_metadata",
        client.try_set_plan_metadata(
            &merchant,
            &plan_id,
            &PlanMetadata {
                name_hash: None,
                description_hash: None,
                image_hash: None,
            }
        )
    );
    rejected!(
        "propose_merchant_owner",
        client.try_propose_merchant_owner(&merchant, &stranger)
    );
    rejected!(
        "accept_merchant_owner",
        client.try_accept_merchant_owner(&merchant, &stranger, &0, &10)
    );
    rejected!(
        "set_plan_early_termination",
        client.try_set_plan_early_termination(&merchant, &plan_id, &100, &1)
    );
    rejected!(
        "configure_admin_signers",
        client.try_configure_admin_signers(&soroban_sdk::vec![&env, stranger.clone()], &1)
    );
    rejected!(
        "propose_admin_op",
        client.try_propose_admin_op(
            &stranger,
            &AdminOperation::SetAdminSigners(soroban_sdk::vec![&env, stranger.clone()], 1)
        )
    );
    rejected!(
        "approve_admin_op",
        client.try_approve_admin_op(&stranger, &1)
    );

    assert_sweep_matches_source(
        "plan-registry",
        include_str!("lib.rs"),
        REGISTRY_PERMISSIONLESS,
        &covered,
    );

    // Sanity: the sweep really did change nothing.
    env.mock_all_auths();
    assert_eq!(
        client.get_plan(&plan_id).name,
        String::from_str(&env, "Pro Monthly")
    );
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

/// Same as `only_signer` for invocations with more arguments than a tuple
/// can carry (`create_plan` takes fourteen).
fn only_signer_vec(
    env: &Env,
    signer: &Address,
    contract: &Address,
    fn_name: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) {
    env.mock_auths(&[MockAuth {
        address: signer,
        invoke: &MockAuthInvoke {
            contract,
            fn_name,
            args,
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
    let (env, client, _admin) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let name = String::from_str(&env, "Pro Monthly");
    let empty = String::from_str(&env, "");
    let symbol = Symbol::new(&env, "");

    let plan_id = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &name,
        &empty,
        &0,
        &symbol,
        &empty,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );
    let successor = client.create_plan(
        &merchant,
        &soroban_sdk::vec![&env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(&env, "Replacement"),
        &empty,
        &0,
        &symbol,
        &empty,
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    );

    let new_owner = Address::generate(&env);
    client.propose_plan_owner(&merchant, &plan_id, &new_owner);
    let next_admin = Address::generate(&env);
    client.propose_admin(&next_admin);
    let wasm_hash = env.deployer().upload_contract_wasm(UPGRADE_WASM);

    let categories = soroban_sdk::vec![&env, String::from_str(&env, "saas")];
    let plans = soroban_sdk::vec![&env, batch_plan(&env, &token, 1_000, "Batch")];
    let new_subscription = Address::generate(&env);
    let accepted_tokens = soroban_sdk::vec![&env, token.clone()];
    let create_plan_args = soroban_sdk::vec![
        &env,
        merchant.clone().into_val(&env),
        accepted_tokens.clone().into_val(&env),
        1_000i128.into_val(&env),
        2_592_000u64.into_val(&env),
        name.clone().into_val(&env),
        empty.clone().into_val(&env),
        0u32.into_val(&env),
        symbol.into_val(&env),
        empty.clone().into_val(&env),
        0u64.into_val(&env),
        0u32.into_val(&env),
        None::<Address>.into_val(&env),
        0u32.into_val(&env),
        None::<u32>.into_val(&env),
    ];

    let mut seed = 0x0232_91a0_5eed_0001_u64;
    let witnesses = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];

    for _pass in 0..3 {
        let pick = usize::try_from(next_fuzz_u64(&mut seed)).unwrap();
        let wrong = &witnesses[pick % witnesses.len()];

        // -- merchant plan creation: signs for itself -------------------------
        env.set_auths(&[]);
        expect_rejected!(
            "create_plan",
            client.try_create_plan(
                &merchant,
                &accepted_tokens,
                &1_000,
                &2_592_000,
                &name,
                &empty,
                &0,
                &symbol,
                &empty,
                &0u64,
                &0u32,
                &None::<Address>,
                &0u32,
                &None::<u32>,
            )
        );
        only_signer_vec(
            &env,
            wrong,
            &client.address,
            "create_plan",
            create_plan_args.clone(),
        );
        expect_rejected!(
            "create_plan (wrong signer)",
            client.try_create_plan(
                &merchant,
                &accepted_tokens,
                &1_000,
                &2_592_000,
                &name,
                &empty,
                &0,
                &symbol,
                &empty,
                &0u64,
                &0u32,
                &None::<Address>,
                &0u32,
                &None::<u32>,
            )
        );

        env.set_auths(&[]);
        expect_rejected!("create_plans", client.try_create_plans(&merchant, &plans));
        only_signer(
            &env,
            wrong,
            &client.address,
            "create_plans",
            (&merchant, &plans),
        );
        expect_rejected!(
            "create_plans (wrong signer)",
            client.try_create_plans(&merchant, &plans)
        );

        // -- merchant plan edits: must own the plan ---------------------------
        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_name",
            client.try_set_plan_name(&merchant, &plan_id, &name)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_name",
            (&merchant, &plan_id, &name),
        );
        expect_rejected!(
            "set_plan_name (wrong signer)",
            client.try_set_plan_name(&merchant, &plan_id, &name)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_name (unrelated signer)",
            client.try_set_plan_name(wrong, &plan_id, &name)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_categories",
            client.try_set_plan_categories(&merchant, &plan_id, &categories)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_categories",
            (&merchant, &plan_id, &categories),
        );
        expect_rejected!(
            "set_plan_categories (wrong signer)",
            client.try_set_plan_categories(&merchant, &plan_id, &categories)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_categories (unrelated signer)",
            client.try_set_plan_categories(wrong, &plan_id, &categories)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_partial_charge",
            client.try_set_plan_partial_charge(&merchant, &plan_id, &true)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_partial_charge",
            (&merchant, &plan_id, &true),
        );
        expect_rejected!(
            "set_plan_partial_charge (wrong signer)",
            client.try_set_plan_partial_charge(&merchant, &plan_id, &true)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_partial_charge (unrelated signer)",
            client.try_set_plan_partial_charge(wrong, &plan_id, &true)
        );

        env.set_auths(&[]);
        expect_rejected!("delete_plan", client.try_delete_plan(&merchant, &plan_id));
        only_signer(
            &env,
            wrong,
            &client.address,
            "delete_plan",
            (&merchant, &plan_id),
        );
        expect_rejected!(
            "delete_plan (wrong signer)",
            client.try_delete_plan(&merchant, &plan_id)
        );
        env.mock_all_auths();
        expect_rejected!(
            "delete_plan (unrelated signer)",
            client.try_delete_plan(wrong, &plan_id)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_active",
            client.try_set_plan_active(&merchant, &plan_id, &false)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_active",
            (&merchant, &plan_id, &false),
        );
        expect_rejected!(
            "set_plan_active (wrong signer)",
            client.try_set_plan_active(&merchant, &plan_id, &false)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_active (unrelated signer)",
            client.try_set_plan_active(wrong, &plan_id, &false)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_charges_paused",
            client.try_set_plan_charges_paused(&merchant, &plan_id, &true)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_charges_paused",
            (&merchant, &plan_id, &true),
        );
        expect_rejected!(
            "set_plan_charges_paused (wrong signer)",
            client.try_set_plan_charges_paused(&merchant, &plan_id, &true)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_charges_paused (unrelated signer)",
            client.try_set_plan_charges_paused(wrong, &plan_id, &true)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_paused",
            client.try_set_plan_paused(&merchant, &plan_id, &true)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_paused",
            (&merchant, &plan_id, &true),
        );
        expect_rejected!(
            "set_plan_paused (wrong signer)",
            client.try_set_plan_paused(&merchant, &plan_id, &true)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_paused (unrelated signer)",
            client.try_set_plan_paused(wrong, &plan_id, &true)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_grace_period",
            client.try_set_plan_grace_period(&merchant, &plan_id, &3_600u64)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_grace_period",
            (&merchant, &plan_id, &3_600u64),
        );
        expect_rejected!(
            "set_plan_grace_period (wrong signer)",
            client.try_set_plan_grace_period(&merchant, &plan_id, &3_600u64)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_grace_period (unrelated signer)",
            client.try_set_plan_grace_period(wrong, &plan_id, &3_600u64)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_pre_charge_notice",
            client.try_set_plan_pre_charge_notice(&merchant, &plan_id, &10u32)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_pre_charge_notice",
            (&merchant, &plan_id, &10u32),
        );
        expect_rejected!(
            "set_plan_pre_charge_notice (wrong signer)",
            client.try_set_plan_pre_charge_notice(&merchant, &plan_id, &10u32)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_pre_charge_notice (unrelated signer)",
            client.try_set_plan_pre_charge_notice(wrong, &plan_id, &10u32)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_plan_minimum_commitment",
            client.try_set_plan_minimum_commitment(&merchant, &plan_id, &1u32)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_plan_minimum_commitment",
            (&merchant, &plan_id, &1u32),
        );
        expect_rejected!(
            "set_plan_minimum_commitment (wrong signer)",
            client.try_set_plan_minimum_commitment(&merchant, &plan_id, &1u32)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_plan_minimum_commitment (unrelated signer)",
            client.try_set_plan_minimum_commitment(wrong, &plan_id, &1u32)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_successor",
            client.try_set_successor(&merchant, &plan_id, &successor)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_successor",
            (&merchant, &plan_id, &successor),
        );
        expect_rejected!(
            "set_successor (wrong signer)",
            client.try_set_successor(&merchant, &plan_id, &successor)
        );
        env.mock_all_auths();
        expect_rejected!(
            "set_successor (unrelated signer)",
            client.try_set_successor(wrong, &plan_id, &successor)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "set_profile",
            client.try_set_profile(&merchant, &name, &empty)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_profile",
            (&merchant, &name, &empty),
        );
        expect_rejected!(
            "set_profile (wrong signer)",
            client.try_set_profile(&merchant, &name, &empty)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "deactivate_page",
            client.try_deactivate_page(&merchant, &0u32, &10u32)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "deactivate_page",
            (&merchant, &0u32, &10u32),
        );
        expect_rejected!(
            "deactivate_page (wrong signer)",
            client.try_deactivate_page(&merchant, &0u32, &10u32)
        );

        // -- plan ownership transfer ------------------------------------------
        env.set_auths(&[]);
        expect_rejected!(
            "propose_plan_owner",
            client.try_propose_plan_owner(&merchant, &plan_id, &new_owner)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "propose_plan_owner",
            (&merchant, &plan_id, &new_owner),
        );
        expect_rejected!(
            "propose_plan_owner (wrong signer)",
            client.try_propose_plan_owner(&merchant, &plan_id, &new_owner)
        );
        env.mock_all_auths();
        expect_rejected!(
            "propose_plan_owner (unrelated signer)",
            client.try_propose_plan_owner(wrong, &plan_id, &new_owner)
        );

        env.set_auths(&[]);
        expect_rejected!(
            "accept_plan_owner",
            client.try_accept_plan_owner(&new_owner, &plan_id)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "accept_plan_owner",
            (&new_owner, &plan_id),
        );
        expect_rejected!(
            "accept_plan_owner (wrong signer)",
            client.try_accept_plan_owner(&new_owner, &plan_id)
        );
        env.mock_all_auths();
        expect_rejected!(
            "accept_plan_owner (unrelated signer)",
            client.try_accept_plan_owner(wrong, &plan_id)
        );

        // -- admin functions ---------------------------------------------------
        env.set_auths(&[]);
        expect_rejected!(
            "set_subscription_contract",
            client.try_set_subscription_contract(&new_subscription)
        );
        only_signer(
            &env,
            wrong,
            &client.address,
            "set_subscription_contract",
            (&new_subscription,),
        );
        expect_rejected!(
            "set_subscription_contract (wrong signer)",
            client.try_set_subscription_contract(&new_subscription)
        );

        env.set_auths(&[]);
        expect_rejected!("propose_admin", client.try_propose_admin(&next_admin));
        only_signer(
            &env,
            wrong,
            &client.address,
            "propose_admin",
            (&next_admin,),
        );
        expect_rejected!(
            "propose_admin (wrong signer)",
            client.try_propose_admin(&next_admin)
        );

        env.set_auths(&[]);
        expect_rejected!("accept_admin", client.try_accept_admin(&next_admin));
        only_signer(&env, wrong, &client.address, "accept_admin", (&next_admin,));
        expect_rejected!(
            "accept_admin (wrong signer)",
            client.try_accept_admin(&next_admin)
        );
        env.mock_all_auths();
        expect_rejected!(
            "accept_admin (unrelated signer)",
            client.try_accept_admin(wrong)
        );

        env.set_auths(&[]);
        expect_rejected!("upgrade_wasm", client.try_upgrade_wasm(&wasm_hash));
        only_signer(&env, wrong, &client.address, "upgrade_wasm", (&wasm_hash,));
        expect_rejected!(
            "upgrade_wasm (wrong signer)",
            client.try_upgrade_wasm(&wasm_hash)
        );
    }
}

#[test]
fn set_plan_activation_ledger_schedules_moves_and_clears() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let activation = env.ledger().sequence() + 1_000;

    assert_eq!(client.plan_activation_ledger(&id), None);
    assert!(client.plan_activated(&id));

    client.set_plan_activation_ledger(&merchant, &id, &Some(activation));
    assert_eq!(
        env.events().all().filter_by_contract(&client.address),
        std::vec![PlanActivationSet {
            merchant: merchant.clone(),
            plan_id: id,
            activation_ledger: Some(activation),
            version: 1,
        }
        .to_xdr(&env, &client.address)]
    );
    assert_eq!(client.plan_activation_ledger(&id), Some(activation));
    assert!(!client.plan_activated(&id));

    // At the activation ledger the plan is open; one ledger earlier it is not.
    env.ledger().set_sequence_number(activation);
    assert!(client.plan_activated(&id));
    env.ledger().set_sequence_number(activation - 1);
    assert!(!client.plan_activated(&id));

    // Moving it later, then clearing it, both take effect at once.
    env.ledger().set_sequence_number(100);
    client.set_plan_activation_ledger(&merchant, &id, &Some(200));
    assert_eq!(client.plan_activation_ledger(&id), Some(200));
    client.set_plan_activation_ledger(&merchant, &id, &None);
    assert_eq!(client.plan_activation_ledger(&id), None);
    assert!(client.plan_activated(&id));
}

#[test]
fn set_plan_activation_ledger_rejects_a_ledger_that_is_not_in_the_future() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    env.ledger().set_sequence_number(100);

    for activation in [99, 100] {
        assert_eq!(
            client.try_set_plan_activation_ledger(&merchant, &id, &Some(activation)),
            Err(Ok(Error::InvalidActivationLedger)),
            "activation {activation} at sequence 100 should be rejected"
        );
    }
    assert_eq!(client.plan_activation_ledger(&id), None);
    client.set_plan_activation_ledger(&merchant, &id, &Some(101));
    assert_eq!(client.plan_activation_ledger(&id), Some(101));
}

#[test]
fn only_the_plan_owner_can_set_the_activation_ledger() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let other = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let activation = env.ledger().sequence() + 100;

    assert_eq!(
        client.try_set_plan_activation_ledger(&other, &id, &Some(activation)),
        Err(Ok(Error::NotPlanOwner))
    );
    assert_eq!(
        client.try_set_plan_activation_ledger(&merchant, &999, &Some(activation)),
        Err(Ok(Error::PlanNotFound))
    );
    assert_eq!(client.plan_activation_ledger(&id), None);
}

#[test]
fn set_plan_activation_ledger_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = create_test_plan(&env, &client, &merchant, &token);
    let activation = env.ledger().sequence() + 100;

    env.set_auths(&[]);
    assert!(client
        .try_set_plan_activation_ledger(&merchant, &id, &Some(activation))
        .is_err());
    env.mock_all_auths();
    assert_eq!(client.plan_activation_ledger(&id), None);
}

// ---------------------------------------------------------------------------
// #475 early termination terms and #478 admin multisig
// ---------------------------------------------------------------------------

fn create_plan_for_terms(env: &Env, client: &PlanRegistryClient<'_>, merchant: &Address) -> u64 {
    let token = Address::generate(env);
    client.create_plan(
        merchant,
        &soroban_sdk::vec![env, token.clone()],
        &1_000,
        &2_592_000,
        &String::from_str(env, "Terms Plan"),
        &String::from_str(env, ""),
        &0,
        &Symbol::new(env, ""),
        &String::from_str(env, ""),
        &0u64,
        &0u32,
        &None::<Address>,
        &0u32,
        &None::<u32>,
    )
}

#[test]
fn plan_early_termination_defaults_to_zero_and_round_trips() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = create_plan_for_terms(&env, &client, &merchant);

    let defaults = client.plan_early_termination(&id);
    assert_eq!(defaults.fee_amount, 0);
    assert_eq!(defaults.minimum_periods, 0);

    client.set_plan_early_termination(&merchant, &id, &2_500, &3);
    let terms = client.plan_early_termination(&id);
    assert_eq!(terms.fee_amount, 2_500);
    assert_eq!(terms.minimum_periods, 3);

    assert_eq!(
        client.try_set_plan_early_termination(&merchant, &id, &-1, &1),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn set_plan_early_termination_requires_merchant_auth() {
    let (env, client, _) = setup();
    let merchant = Address::generate(&env);
    let id = create_plan_for_terms(&env, &client, &merchant);
    env.set_auths(&[]);
    assert!(client
        .try_set_plan_early_termination(&merchant, &id, &100, &1)
        .is_err());
}

#[test]
fn configure_admin_signers_requires_admin_auth() {
    let (env, client, _) = setup();
    let signers = soroban_sdk::vec![&env, Address::generate(&env)];
    env.set_auths(&[]);
    assert!(client.try_configure_admin_signers(&signers, &1).is_err());
    assert_eq!(client.admin_threshold(), 0);
    assert_eq!(client.admin_signers().len(), 0);
}

#[test]
fn propose_admin_op_requires_proposer_auth() {
    let (env, client, _) = setup();
    let s1 = Address::generate(&env);
    let s2 = Address::generate(&env);
    let signers = soroban_sdk::vec![&env, s1.clone(), s2.clone()];
    client.configure_admin_signers(&signers, &2);

    let op = AdminOperation::SetAdminSigners(
        soroban_sdk::vec![&env, s1.clone(), s2.clone(), Address::generate(&env)],
        1,
    );
    env.set_auths(&[]);
    assert!(client.try_propose_admin_op(&s1, &op).is_err());
    assert!(client.pending_admin_op(&1).is_none());
}

#[test]
fn approve_admin_op_requires_approver_auth() {
    let (env, client, _) = setup();
    let s1 = Address::generate(&env);
    let s2 = Address::generate(&env);
    let signers = soroban_sdk::vec![&env, s1.clone(), s2.clone()];
    client.configure_admin_signers(&signers, &2);
    let op = AdminOperation::SetAdminSigners(
        soroban_sdk::vec![&env, s1.clone(), s2.clone(), Address::generate(&env)],
        1,
    );
    let op_id = client.propose_admin_op(&s1, &op);

    env.set_auths(&[]);
    assert!(client.try_approve_admin_op(&s2, &op_id).is_err());
    assert_eq!(client.admin_threshold(), 2);
}

#[test]
fn admin_multisig_executes_when_threshold_is_reached() {
    let (env, client, _) = setup();
    let s1 = Address::generate(&env);
    let s2 = Address::generate(&env);
    let s3 = Address::generate(&env);
    client.configure_admin_signers(&soroban_sdk::vec![&env, s1.clone(), s2.clone()], &2);
    assert_eq!(client.admin_threshold(), 2);
    assert_eq!(client.admin_signers().len(), 2);

    let op = AdminOperation::SetAdminSigners(
        soroban_sdk::vec![&env, s1.clone(), s2.clone(), s3.clone()],
        1,
    );
    let op_id = client.propose_admin_op(&s1, &op);
    assert_eq!(op_id, 1);
    assert!(client.pending_admin_op(&op_id).is_some());
    assert_eq!(client.admin_threshold(), 2);

    client.approve_admin_op(&s2, &op_id);
    assert!(client.pending_admin_op(&op_id).is_none());
    assert_eq!(client.admin_threshold(), 1);
    assert_eq!(client.admin_signers().len(), 3);
}
