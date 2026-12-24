//! Error types returned by vault contract operations.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 201,
    NotInitialized = 202,
    InvalidAmount = 203,
    InsufficientBalance = 204,
    SubscriptionNotSet = 205,
    TokenNotAllowed = 206,
    DepositCapExceeded = 207,
    AllowanceNotEnabled = 208,
    AllowanceInsufficient = 209,
    AllowanceExpired = 210,
    AmountOverflow = 211,
    SpendLimitExceeded = 212,
    InvalidWindow = 213,
    ReserveExceedsBalance = 214,
    RateLimitExceeded = 215,
    UnexpectedTransferAmount = 216,
    ZeroAddress = 217,
    ReserveCapExceeded = 218,
    InvalidReserveCap = 219,
    PendingAdminNotFound = 220,
    NotPendingAdmin = 221,
    InvalidAddress = 222,
    TooManyTokens = 223,
    EmptyReserveBatch = 224,
    ReserveBatchTooLarge = 225,
    DuplicateReserve = 226,
    BelowMinBalance = 227,
    NotOperator = 228,
    NotAdmin = 229,
    CosignerNotSet = 230,
    VaultOwnerMismatch = 231,
    VaultNotTrusted = 232,
    InvalidSnapshotInterval = 233,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
