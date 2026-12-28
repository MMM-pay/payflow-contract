//! Error types returned by vault contract operations.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

/// Errors returned by the vault contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The contract has already been initialized.
    AlreadyInitialized = 201,
    /// The contract has not been initialized with an admin.
    NotInitialized = 202,
    /// An amount was zero or negative, or an invalid parameter was given.
    InvalidAmount = 203,
    /// The user's spendable vault balance is insufficient for the requested amount.
    InsufficientBalance = 204,
    /// No subscription contract address has been configured.
    SubscriptionNotSet = 205,
    /// The allowlist is enabled and this token is not on it. Deposits of
    /// unlisted tokens are rejected; withdrawals never are.
    TokenNotAllowed = 206,
    /// The deposit would take the subscriber's balance for this token above
    /// the cap the admin set. A cap of 0 means unlimited, so this error only
    /// fires while a cap is in force. Withdrawals are never blocked.
    DepositCapExceeded = 207,
    /// The subscriber has not opted in to allowance top-up for this mandate.
    /// Allowance fallback is disabled by default and must be enabled per subscriber.
    AllowanceNotEnabled = 208,
    /// The shortfall could not be covered by the SEP-41 allowance granted to the vault,
    /// either because the allowance is too small or the subscriber never granted one.
    AllowanceInsufficient = 209,
    /// The SEP-41 allowance granted to the vault has expired (its expiration ledger has passed).
    AllowanceExpired = 210,
    /// An amount calculation would overflow `i128`. `debit_split` rejects a
    /// wrapped total rather than under-charging; `top_up_target` rejects a
    /// wrapped funding target rather than reporting an incorrect shortfall.
    AmountOverflow = 211,
    /// The debit would take the user over their per-window spend limit.
    /// New variants go at the end so existing codes keep their numbers.
    SpendLimitExceeded = 212,
    /// `set_spend_limit` was given a positive amount with a zero window.
    InvalidWindow = 213,
    /// `set_reserve` would earmark more than the subscriber's balance for
    /// this token across all of their mandates (#295).
    ReserveExceedsBalance = 214,
    /// The (user, token) pair has reached the per-window limit on
    /// deposit/withdraw operations (#314). The limit bounds rapid cycling that
    /// repeatedly rewrites balances and emits events; it resets when the
    /// window rolls over.
    RateLimitExceeded = 215,
    /// A token transfer did not move exactly the requested amount, so the
    /// token is not safe for the vault's exact-amount accounting (for example
    /// a fee-on-transfer token). The whole operation is rolled back.
    UnexpectedTransferAmount = 216,
    /// A transfer destination is the zero/unset address: the all-zero contract
    /// or account strkey. Sending funds there would burn them (#236).
    ///
    /// Every entry point that takes an `Address` and returns a `Result`
    /// refuses the zero addresses with this (#442), except
    /// `set_token_allowed`, which keeps its `InvalidAddress`.
    ZeroAddress = 217,
    /// The reserve would take the subscriber's total reserve above the cap the
    /// vault was deployed with (#348). A minimum free balance therefore stays
    /// withdrawable no matter how many mandates the subscriber reserves for.
    ReserveCapExceeded = 218,
    /// `__constructor` was given a reserve cap above 10,000 basis points
    /// (100% of the balance), which is not a meaningful cap (#348).
    InvalidReserveCap = 219,
    /// `accept_admin` was called with no pending admin handover, or after the
    /// proposal was already accepted (#238).
    PendingAdminNotFound = 220,
    /// The address accepting the admin role is not the one the current admin
    /// proposed in `propose_admin` (#238).
    NotPendingAdmin = 221,
    /// A configured address is the contract itself or otherwise invalid for
    /// this role (#282).
    InvalidAddress = 222,
    /// `balances` was given more than 20 tokens in a single call (#38).
    TooManyTokens = 223,
    /// A bulk reserve update contains no entries.
    EmptyReserveBatch = 224,
    /// A bulk reserve update exceeds `MAX_RESERVE_UPDATES`.
    ReserveBatchTooLarge = 225,
    /// A bulk reserve update contains the same mandate more than once.
    DuplicateReserve = 226,
    /// A `withdraw` or `withdraw_to` would leave the subscriber's balance for
    /// the token below the admin-configured minimum (#432). `withdraw_all`,
    /// the deliberate full exit, is not subject to the minimum.
    BelowMinBalance = 227,
    /// `deposit_for` was called by an account that is not the subscriber's
    /// designated operator (#431).
    NotOperator = 228,
    /// The `admin` passed to an admin entry point is not the configured
    /// admin (#432).
    NotAdmin = 229,
    /// `remove_withdrawal_cosigner` was called for a subscriber who has no
    /// co-signer (#433).
    CosignerNotSet = 230,
    /// `__constructor` was given a cooldown above `MAX_COOLDOWN_LEDGERS`
    /// (#430).
    InvalidCooldown = 231,
    /// A cross-vault transfer was attempted between vaults that do not share
    /// the same admin/owner (#485).
    VaultOwnerMismatch = 232,
    /// The source vault of a `credit_from_vault` call is not registered as a
    /// trusted peer vault by the destination vault's admin (#485).
    VaultNotTrusted = 233,
    /// `set_snapshot_interval` was given an interval above
    /// `MAX_SNAPSHOT_INTERVAL_LEDGERS` (#481).
    InvalidSnapshotInterval = 234,
    /// A debit was attempted while the vault is in emergency pause (#204).
    /// Withdrawals stay allowed while paused.
    Paused = 235,
    /// `pause` was called while the vault is already paused (#204).
    AlreadyPaused = 236,
    /// `unpause` was called while the vault is not paused (#204).
    NotPaused = 237,
    /// `__constructor` was given a social-recovery configuration that cannot
    /// hold: a threshold of 0 or above the number of recovery addresses, a
    /// zero delay, a duplicate address, or a threshold or delay set while no
    /// recovery addresses were given (#506).
    InvalidRecoveryConfig = 238,
    /// A recovery entry point was called on a vault deployed without any
    /// recovery addresses, which disables the feature entirely (#506).
    RecoveryNotConfigured = 239,
    /// A signer offered to `initiate_recovery` is not one of the addresses
    /// configured at deployment (#506).
    NotRecoveryAddress = 240,
    /// `initiate_recovery` was given fewer signers than the configured
    /// M-of-N threshold (#506).
    InsufficientRecoverySignatures = 241,
    /// The same recovery address appears more than once in one
    /// `initiate_recovery` call, which would let N-1 keys meet an N
    /// threshold (#506).
    DuplicateRecoverySigner = 242,
    /// `complete_recovery` or `cancel_recovery` was called with no recovery
    /// pending (#506).
    NoPendingRecovery = 243,
    /// `complete_recovery` was called before the configured delay elapsed,
    /// the window in which the current owner may still cancel (#506).
    RecoveryDelayNotElapsed = 244,
    /// `set_subscription` was called after the subscription contract was
    /// already configured. The pointer is fixed once set so the admin cannot
    /// redirect debits to another contract (#212).
    SubscriptionAlreadySet = 245,
    /// `sweep_dust` was called while the subscriber's unreserved balance
    /// for the token is above the threshold they called dust (#206). The
    /// sweep refuses rather than taking a meaningful balance, so a caller
    /// sweeping leftovers cannot accidentally exit a funded vault.
    BalanceAboveDustThreshold = 246,
    /// The caller is not the stored spending delegate for the vault owner
    /// (#476).
    NotDelegate = 247,
    /// A critical admin operation was called directly while an admin multisig
    /// is configured (#478). Propose and approve it instead.
    MultisigRequired = 248,
    /// A multisig operation was proposed before any admin signers were
    /// configured (#478).
    MultisigNotConfigured = 249,
    /// The caller is not in the configured admin signer set (#478).
    NotAdminSigner = 250,
    /// The admin multisig threshold is zero or larger than the signer set
    /// (#478).
    InvalidAdminThreshold = 251,
    /// The admin signer set is empty, too large, or contains duplicates
    /// (#478).
    InvalidAdminSigners = 252,
    /// No pending admin operation exists for the given ID (#478).
    PendingAdminOpNotFound = 253,
    /// This signer has already approved the pending admin operation (#478).
    AdminOpAlreadyApproved = 254,
    /// The pending admin operation ID counter would overflow `u64` (#478).
    AdminOpIdOverflow = 255,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
