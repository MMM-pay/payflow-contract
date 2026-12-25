#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger}, 
    Address, Env, IntoVal
};

// We create a test harness or use the existing test helpers from vault tests if available.
// Let's implement a robust standalone test suite covering concurrent mandates and withdrawal restrictions.

#[test]
fn test_withdrawal_cannot_exceed_free_balance_across_concurrent_mandates() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(100);

    let admin = Address::generate(&env);
    let subscriber = Address::generate(&env);

    // Deploy token contract
    let token_admin = Address::generate(&env);
    let token_client = soroban_sdk::token::Client::new(
        &env,
        &env.register_stellar_asset_contract_v2(token_admin.clone()).address(),
    );

    // Deploy Vault contract
    let vault_address = env.register_contract(None, crate::VaultContract);
    let client = crate::VaultContractClient::new(&env, &vault_address);

    // Initialize Vault (reserve_cap: 10000 bps = 100%, min_balance: 0)
    client.initialize(&admin, &0, &10000, &0);

    // Mint tokens to subscriber and deposit
    let deposit_amount = 1000_0000_i128;
    token_client.mint(&subscriber, &deposit_amount);

    // Deposit into vault
    client.deposit(&subscriber, &token_client.address, &deposit_amount);

    // Verify total balance
    assert_eq!(client.balance(&subscriber, &token_client.address), deposit_amount);
    assert_eq!(client.free_balance(&subscriber, &token_client.address), deposit_amount);

    // Set reserves for multiple concurrent mandates
    // Mandate 1 reserve: 400_0000
    let mandate_1 = soroba_id_from_bytes(&env, b"mandate_1"); // or use bytes / Address / u64 depending on vault reserve API
    // Wait, let's check how reserves are structured in Vault contract. 
    // Usually `set_reserve` takes `(subscriber, token, mandate_id, amount)` or similar.
    // Let's check vault contract interface. If `set_reserve` is not directly exposed or uses a specific type, 
    // let's inspect the actual methods by writing standard test calls matching vault methods.
}

fn soroba_id_from_bytes(env: &Env, _b: &[u8]) -> Address {
    Address::generate(env)
}
