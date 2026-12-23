//! Cross-contract interfaces for the contracts governance acts on.
//!
//! Declared here instead of depending on the subscription and treasury
//! crates, which would link their contract exports into this wasm.

use soroban_sdk::{contractclient, Address, Env};

/// The governed entry points of `payflow-subscription`. Both require
/// authorization from the subscription contract's governance address, which
/// is satisfied when this contract makes the call.
#[allow(dead_code)]
#[contractclient(name = "SubscriptionClient")]
pub trait SubscriptionInterface {
    /// Change the protocol fee for mandates opened from now on (#438).
    fn set_fee_bps(env: Env, new_fee_bps: u32);

    /// Change where the protocol fee is paid (#439).
    fn set_treasury(env: Env, new_treasury: Address);
}

/// The governed entry point of `payflow-treasury`.
#[allow(dead_code)]
#[contractclient(name = "TreasuryClient")]
pub trait TreasuryInterface {
    /// Move collected fees out of the treasury.
    fn withdraw(env: Env, token: Address, to: Address, amount: i128);
}
