//! Events emitted by the treasury contract.

use soroban_sdk::{contractevent, Address};

/// Emitted when governance moves protocol fees out of the treasury.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    /// Token withdrawn.
    #[topic]
    pub token: Address,
    /// Recipient of the withdrawal.
    #[topic]
    pub to: Address,
    /// Amount sent to `to`.
    pub amount: i128,
    /// Treasury balance of `token` left after the withdrawal.
    pub remaining: i128,
}
