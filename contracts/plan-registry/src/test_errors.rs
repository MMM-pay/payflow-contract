#![cfg(test)]
extern crate std;

use super::*;
use payflow_shared::{ErrorCode, ErrorDomain};

#[test]
fn every_error_code_is_in_the_plan_registry_range() {
    let errors = [
        (Error::AlreadyInitialized, 1),
        (Error::NotInitialized, 2),
        (Error::PlanNotFound, 3),
        (Error::NotPlanOwner, 4),
        (Error::InvalidAmount, 5),
        (Error::InvalidPeriod, 6),
        (Error::NameTooLong, 7),
        (Error::ProfileNotFound, 8),
        (Error::ProfileNameTooLong, 9),
        (Error::ProfileUrlTooLong, 10),
        (Error::KeeperBpsTooHigh, 11),
        (Error::SuccessorNotFound, 12),
        (Error::SelfSuccessor, 13),
        (Error::SuccessorTokenMismatch, 14),
        (Error::DescriptionTooLong, 15),
        (Error::PlanNameTooLong, 16),
        (Error::UriTooLong, 17),
        (Error::ReferralBpsTooHigh, 18),
        (Error::AmountTooLow, 19),
        (Error::PendingOwnershipNotFound, 20),
        (Error::NotPendingOwner, 21),
        (Error::EmptyBatch, 22),
        (Error::BatchTooLarge, 23),
        (Error::PlanIdOverflow, 24),
        (Error::PendingAdminNotFound, 25),
        (Error::NotPendingAdmin, 26),
        (Error::InvalidAddress, 27),
        (Error::InvalidToken, 28),
        (Error::InvalidAcceptedTokens, 29),
        (Error::TooManyCategories, 30),
        (Error::InvalidCategory, 31),
        (Error::PreChargeNoticeTooLong, 32),
        (Error::SubscriptionCallFailed, 33),
        (Error::InvalidExpiryLedger, 34),
        (Error::InvalidSetupFee, 35),
        (Error::MerchantOwnerProposalNotFound, 36),
        (Error::NotPendingMerchantOwner, 37),
        (Error::TemplateNotFound, 40),
        (Error::TemplateIdOverflow, 41),
        (Error::InvalidTombstoneReason, 42),
        (Error::PlanSoftDeleted, 43),
        (Error::InvalidActivationLedger, 44),
        (Error::PlanFeeBpsTooHigh, 45),
        (Error::MultisigRequired, 46),
        (Error::MultisigNotConfigured, 47),
        (Error::NotAdminSigner, 48),
        (Error::InvalidAdminThreshold, 49),
        (Error::InvalidAdminSigners, 50),
        (Error::PendingAdminOpNotFound, 51),
        (Error::AdminOpAlreadyApproved, 52),
        (Error::AdminOpIdOverflow, 53),
    ];

    let mut seen = std::vec::Vec::new();
    for (error, local) in errors {
        let code = ErrorCode::from(error);
        assert_eq!(code.code(), ErrorDomain::PlanRegistry.code(local));
        assert_eq!(code.domain(), Some(ErrorDomain::PlanRegistry));
        assert_eq!(code.local(), Some(local));
        assert!(!seen.contains(&code.code()));
        seen.push(code.code());
    }
}
