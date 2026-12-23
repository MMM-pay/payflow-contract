use super::*;
use soroban_sdk::{Env, Address, testutils::Address as _};

#[test]
fn test_concurrent_charge_attempts() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(SubscriptionContract, ());
    let client = SubscriptionContractClient::new(&env, &contract_id);

    let merchant = Address::generate(&env);
    let subscriber = Address::generate(&env);
    let token = Address::generate(&env);

    // Initialize mandate
    client.initialize(
        &merchant,
        &subscriber,
        &token,
        &1000, // amount
        &86400, // period
        &100, // fee_bps
        &0, // keeper_bps
        &0, // referral_bps
        &None,
        &10, // total_charges
    );

    // Simulate parallel / sequential rapid charge attempts in Soroban single-threaded test env.
    // In Soroban, state updates are serialized by storage, so a second charge attempt should fail
    // because the period has not yet elapsed.
    
    let res1 = client.try_charge(&merchant);
    assert!(res1.is_ok());

    // Immediate second charge should fail due to mandate state / period check.
    let res2 = client.try_charge(&merchant);
    assert!(res2.is_err());
}
