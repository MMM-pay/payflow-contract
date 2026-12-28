//! Error types returned by the treasury contract.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

/// Errors returned by the treasury contract. Codes live in the treasury's
/// reserved range, starting at `TREASURY_ERROR_BASE` (5000).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The governance address has not been configured.
    NotInitialized = 5001,
    /// A withdrawal amount was zero or negative.
    InvalidAmount = 5002,
    /// The address is the treasury itself, which can neither govern itself
    /// nor be a withdrawal recipient.
    InvalidAddress = 5003,
    /// The treasury holds less of the token than the withdrawal asks for.
    InsufficientBalance = 5004,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
