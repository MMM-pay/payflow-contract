//! Cross-contract interface of the subscription contract.

use soroban_sdk::{contractclient, Address, Env, Vec};

/// The part of `payflow-subscription` the registry calls.
#[allow(dead_code)]
#[contractclient(name = "SubscriptionContractClient")]
pub trait SubscriptionInterface {
    /// Cancel the first page of mandates on a plan being deleted (#428) and
    /// return how many index positions are still to be scanned.
    fn cancel_plan_mandates(
        env: Env,
        plan_id: u64,
        merchant: Address,
        tokens: Vec<Address>,
        period: u64,
    ) -> u32;
}
