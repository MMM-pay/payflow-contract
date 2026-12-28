//! On-chain treasury that collects the Payflow protocol fee (#439).
//!
//! The subscription contract used to pay the protocol fee straight to a
//! configured address, which in practice defaulted to the admin's own
//! account. Fees now settle into this contract instead: every charge's fee
//! leg is a vault transfer to the treasury's address, and the tokens stay
//! here until a governance vote releases them.
//!
//! The treasury has no admin. The only account that can move funds out is
//! the `governance` address fixed at deployment, which in production is the
//! `payflow-governance` contract: a withdrawal therefore needs a passed,
//! timelocked token-holder vote. Moving the fees to a new treasury is the
//! same operation, a governance withdrawal to the new treasury's address.
//!
//! ## Resource costs
//!
//! | Entry point | Instance reads | Instance writes | Persistent reads | Persistent writes | Notes |
//! |---|---|---|---|---|---|
//! | `__constructor` | 0 | 1 (Governance) | 0 | 0 | Extends instance TTL |
//! | `withdraw` | 1 (Governance) | 0 | 0 | 0 | Governance auth, one token transfer |
//! | `balance` | 0 | 0 | 0 | 0 | One token `balance` call |
//! | `governance` | 1 (Governance) | 0 | 0 | 0 | |

#![no_std]
#![deny(missing_docs)]
#![deny(unsafe_code)]

#[allow(missing_docs)]
mod error;
#[allow(missing_docs)]
mod events;

#[cfg(test)]
mod test;

pub use error::Error;
pub use events::Withdrawn;

use soroban_sdk::{contract, contractimpl, token, Address, Env, String};

#[allow(missing_docs)]
mod storage_keys {
    use soroban_sdk::contracttype;

    /// Storage keys used by the treasury contract.
    #[contracttype]
    #[derive(Clone)]
    pub enum DataKey {
        /// The only address allowed to withdraw: the governance contract.
        Governance,
    }
}

pub use storage_keys::DataKey;

#[allow(missing_docs)]
mod contract {
    use super::{contract, contractimpl, token, Address, DataKey, Env, Error, String, Withdrawn};
    use payflow_common::{extend_instance_ttl, load_instance_or_err};

    /// Custody for collected protocol fees, released only by governance.
    #[contract]
    pub struct Treasury;

    #[contractimpl]
    impl Treasury {
        /// The version of this contract's crate.
        pub fn version(env: Env) -> String {
            String::from_str(&env, env!("CARGO_PKG_VERSION"))
        }

        /// Runs once, in the deploying transaction, so no one can front-run
        /// an `initialize` call and install their own governance address.
        ///
        /// # Errors
        /// Returns [`Error::InvalidAddress`] if `governance` is this contract:
        /// a treasury that governs itself could never authorize a withdrawal.
        pub fn __constructor(env: Env, governance: Address) -> Result<(), Error> {
            if governance == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            env.storage()
                .instance()
                .set(&DataKey::Governance, &governance);
            extend_instance_ttl(&env);
            Ok(())
        }

        /// Address allowed to withdraw from the treasury.
        pub fn governance(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Governance, Error::NotInitialized)
        }

        /// Protocol fees currently held in `token`.
        pub fn balance(env: Env, token: Address) -> i128 {
            token::TokenClient::new(&env, &token).balance(&env.current_contract_address())
        }

        /// Send `amount` of `token` from the treasury to `to`.
        ///
        /// # Auth
        /// Requires authorization from the governance address. When that is
        /// the governance contract, the call can only happen from inside its
        /// `enact_proposal`, i.e. after a passed vote and its timelock.
        ///
        /// # Events
        /// Emits [`Withdrawn`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`,
        /// [`Error::InvalidAddress`] if `to` is the treasury itself, or
        /// [`Error::InsufficientBalance`] if the treasury holds less than
        /// `amount` of `token`.
        pub fn withdraw(env: Env, token: Address, to: Address, amount: i128) -> Result<(), Error> {
            let governance: Address =
                load_instance_or_err(&env, &DataKey::Governance, Error::NotInitialized)?;
            governance.require_auth();

            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            let this = env.current_contract_address();
            if to == this {
                return Err(Error::InvalidAddress);
            }

            let client = token::TokenClient::new(&env, &token);
            let held = client.balance(&this);
            if held < amount {
                return Err(Error::InsufficientBalance);
            }
            client.transfer(&this, &to, &amount);
            extend_instance_ttl(&env);

            Withdrawn {
                token,
                to,
                amount,
                // `held >= amount > 0`, so this cannot underflow.
                remaining: held.checked_sub(amount).ok_or(Error::InvalidAmount)?,
            }
            .publish(&env);
            Ok(())
        }
    }
}

pub use contract::{Treasury, TreasuryClient};
