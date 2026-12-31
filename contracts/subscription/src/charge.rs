use crate::{Error, Mandate, SkipReason, BPS_DENOMINATOR};
use payflow_shared::{MAX_KEEPER_BPS, MAX_REFERRAL_BPS};

/// The vault's `InsufficientBalance` code. Vault error codes are append-only,
/// so this cannot be renumbered; the tests check it against the real vault.
const VAULT_INSUFFICIENT_BALANCE: u32 = 204;
/// The vault's `SpendLimitExceeded` code.
const VAULT_SPEND_LIMIT_EXCEEDED: u32 = 212;

/// Why a charge did not settle: the error the caller gets, and the reason
/// `charge_batch` reports for a due mandate (#229).
pub(super) struct ChargeStop {
    pub(super) error: Error,
    pub(super) reason: SkipReason,
}

impl From<Error> for ChargeStop {
    fn from(error: Error) -> Self {
        let reason = match error {
            // Ended mandates also return `MandateNotActive`, but they owe no
            // charge, so they are never reported.
            Error::MandateNotActive | Error::PlanChargesPaused => SkipReason::Paused,
            Error::MaxChargesReached | Error::SpendLimitExceeded => SkipReason::Capped,
            _ => SkipReason::Other,
        };
        Self { error, reason }
    }
}

impl ChargeStop {
    /// A debit the vault refused, with the vault's own error if it gave one.
    pub(super) fn from_vault(vault_error: Option<soroban_sdk::Error>) -> Self {
        let is = |code| vault_error == Some(soroban_sdk::Error::from_contract_error(code));
        let reason = if is(VAULT_INSUFFICIENT_BALANCE) {
            SkipReason::InsufficientFunds
        } else if is(VAULT_SPEND_LIMIT_EXCEEDED) {
            SkipReason::Capped
        } else {
            SkipReason::Other
        };
        Self {
            error: Error::VaultCallFailed,
            reason,
        }
    }
}

pub(super) fn split_amount(
    mandate: &Mandate,
    amount: i128,
) -> Result<(i128, i128, i128, i128), Error> {
    let fee = amount
        .checked_mul(i128::from(mandate.fee_bps))
        .ok_or(Error::AmountOverflow)?
        / BPS_DENOMINATOR;
    let merchant_gross = amount - fee;

    let tip = merchant_gross
        .checked_mul(i128::from(mandate.keeper_bps.min(MAX_KEEPER_BPS)))
        .ok_or(Error::AmountOverflow)?
        / BPS_DENOMINATOR;
    let referral = if mandate.referrer.is_some() {
        merchant_gross
            .checked_mul(i128::from(mandate.referral_bps.min(MAX_REFERRAL_BPS)))
            .ok_or(Error::AmountOverflow)?
            / BPS_DENOMINATOR
    } else {
        0
    };

    Ok((fee, tip, referral, merchant_gross - tip - referral))
}

/// What the merchant has collected for this mandate: everything billed so far,
/// less the frozen fee, tip and referral shares.
///
/// `total_spent` moves with every settled charge, so discounted, partial,
/// setup-fee and extra charges all count for what they really paid, and a plan
/// change does not reprice the past. Splitting the total instead of each
/// charge rounds down, so this never exceeds what was received.
pub(super) fn merchant_received(mandate: &Mandate) -> Result<i128, Error> {
    let (_, _, _, merchant_amount) = split_amount(mandate, mandate.total_spent)?;
    Ok(merchant_amount)
}
