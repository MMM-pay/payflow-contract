//! Error types returned by the plan registry contract.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

/// Errors returned by the plan registry contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The contract has already been initialized.
    AlreadyInitialized = 101,
    /// The contract or its subscription address has not been initialized.
    NotInitialized = 102,
    /// The requested plan ID does not exist in storage.
    PlanNotFound = 103,
    /// The caller is not the merchant that owns the plan.
    NotPlanOwner = 104,
    /// The plan amount must be positive.
    InvalidAmount = 105,
    /// The billing period must be at least `MIN_PERIOD`.
    InvalidPeriod = 106,
    /// The plan name exceeds `MAX_NAME_LEN` bytes.
    NameTooLong = 107,
    /// A getter found no profile for the merchant.
    ProfileNotFound = 108,
    /// `set_profile` was given a name longer than `MAX_NAME_LEN` bytes.
    ProfileNameTooLong = 109,
    /// `set_profile` was given a URL longer than `MAX_URL_LEN` bytes.
    ProfileUrlTooLong = 110,
    /// `create_plan` was given a keeper tip above `MAX_KEEPER_BPS`.
    KeeperBpsTooHigh = 111,
    /// `set_successor` was given a plan that does not exist.
    SuccessorNotFound = 112,
    /// A plan cannot be its own successor.
    SelfSuccessor = 113,
    /// The replacement plan has no accepted token in common with the plan it
    /// replaces, so a subscriber cannot carry its mandate token to it.
    SuccessorTokenMismatch = 114,
    /// `create_plan` was given a description longer than
    /// `MAX_DESCRIPTION_LEN` bytes.
    DescriptionTooLong = 115,
    /// `set_plan_name` was given a name longer than `MAX_NAME_LEN` bytes.
    PlanNameTooLong = 116,
    /// `create_plan` was given a terms URI longer than `MAX_TERMS_LEN` bytes.
    UriTooLong = 117,
    /// `create_plan` was given a referral rate above `MAX_REFERRAL_BPS`.
    ReferralBpsTooHigh = 118,
    /// `create_plan` was given an amount below `MIN_CHARGE_AMOUNT`.
    AmountTooLow = 119,
    /// `accept_plan_owner` was called for a plan with no pending ownership
    /// proposal, or after the proposal was already accepted.
    PendingOwnershipNotFound = 120,
    /// The address accepting ownership is not the one the current owner
    /// proposed in `propose_plan_owner`.
    NotPendingOwner = 121,
    /// `create_plans` was given no plans.
    EmptyBatch = 122,
    /// `create_plans` was given more plans than `MAX_BATCH_PLANS`.
    BatchTooLarge = 123,
    /// The next plan ID cannot be represented: the counter is at `u64::MAX`,
    /// or a batch would carry it past `u64::MAX`. No plan is written.
    PlanIdOverflow = 124,
    /// `accept_admin` was called with no pending admin handover, or after the
    /// proposal was already accepted (#238).
    PendingAdminNotFound = 125,
    /// The address accepting the admin role is not the one the current admin
    /// proposed in `propose_admin` (#238).
    NotPendingAdmin = 126,
    /// A configured token address is zero/burn or otherwise invalid (#235).
    ///
    /// Every entry point that takes an `Address` and returns a `Result`
    /// refuses the zero account and contract addresses with this, as does a
    /// plan payout (#442).
    InvalidAddress = 127,
    /// The plan token address is a reserved Payflow contract address.
    InvalidToken = 128,
    /// `create_plan` was given no accepted tokens or listed a token more than
    /// once.
    InvalidAcceptedTokens = 129,
    /// A plan was given more than `MAX_CATEGORIES` category tags (#434).
    TooManyCategories = 130,
    /// A category tag is empty, longer than `MAX_CATEGORY_LEN` bytes,
    /// contains a character other than an ASCII letter, digit or hyphen, or
    /// appears twice on the same plan (#434).
    InvalidCategory = 131,
    /// `set_plan_pre_charge_notice` was given more than
    /// `MAX_PRE_CHARGE_NOTICE_LEDGERS` (#437).
    PreChargeNoticeTooLong = 132,
    /// `delete_plan` could not cancel the plan's mandates because the call to
    /// the configured subscription contract failed (#428). Nothing is deleted.
    SubscriptionCallFailed = 133,
    /// `set_plan_expiry` was given an expiry ledger that is not in the
    /// future: the plan would already be expired (#479).
    InvalidExpiryLedger = 134,
    /// A plan setup fee is negative or overflows when added to its charge.
    InvalidSetupFee = 135,
    /// `accept_merchant_owner` was called for a merchant with no pending
    /// catalogue-ownership proposal, or after the proposal was already
    /// consumed (#219).
    MerchantOwnerProposalNotFound = 136,
    /// The address accepting ownership is not the one the merchant proposed
    /// in `propose_merchant_owner` (#219).
    NotPendingMerchantOwner = 137,
    /// The requested plan version does not exist.
    PlanVersionNotFound = 138,
    /// `create_plan` or `create_plans` was given more than
    /// `MAX_ACCEPTED_TOKENS` accepted tokens (#234). Nothing is written.
    TooManyAcceptedTokens = 139,
    /// The requested plan template does not exist (#470).
    TemplateNotFound = 140,
    /// The next template ID cannot be represented: the counter is at
    /// `u64::MAX` (#470). No template is written.
    TemplateIdOverflow = 141,
    /// `soft_delete_plan` was given an empty reason or one longer than
    /// `MAX_TOMBSTONE_REASON_LEN` bytes (#218).
    InvalidTombstoneReason = 142,
    /// `soft_delete_plan` was called for a plan that is already soft-deleted,
    /// or `set_plan_active(true)` tried to reactivate one (#218).
    PlanSoftDeleted = 143,
    /// `set_plan_activation_ledger` was given an activation ledger that is
    /// not in the future (#216).
    InvalidActivationLedger = 144,
    /// `set_plan_fee_bps` or `create_plans` was given a fee above
    /// `MAX_FEE_BPS` (#224). No override is written.
    PlanFeeBpsTooHigh = 145,

    /// A critical admin operation was called directly while an admin multisig
    /// is configured (#478). Propose and approve it instead.
    MultisigRequired = 146,
    /// A multisig operation was proposed before any admin signers were
    /// configured (#478).
    MultisigNotConfigured = 147,
    /// The caller is not in the configured admin signer set (#478).
    NotAdminSigner = 148,
    /// The admin multisig threshold is zero or larger than the signer set
    /// (#478).
    InvalidAdminThreshold = 149,
    /// The admin signer set is empty, too large, or contains duplicates
    /// (#478).
    InvalidAdminSigners = 150,
    /// No pending admin operation exists for the given ID (#478).
    PendingAdminOpNotFound = 151,
    /// This signer has already approved the pending admin operation (#478).
    AdminOpAlreadyApproved = 152,
    /// The pending admin operation ID counter would overflow `u64` (#478).
    AdminOpIdOverflow = 153,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
