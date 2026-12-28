use crate::{Error, Mandate};
use payflow_common::split_mandate_fee;
use payflow_shared::{MAX_KEEPER_BPS, MAX_REFERRAL_BPS};

/// Split `amount` into `(fee, tip, referral, merchant)` at the rates frozen
/// into `mandate`.
///
/// This is the one split `charge`, `charge_extra`, `quote_charge` and
/// `simulate_charge` share, and it delegates to
/// [`payflow_common::split_mandate_fee`] (#441): every step is
/// `checked_mul`/`checked_div`/`checked_sub`, and the shares are computed
/// without forming `amount * bps`, so they are exact for every `i128` amount.
///
/// Safe input range: any `amount` at the rates a mandate can carry
/// (`fee_bps <= MAX_FEE_BPS` = 1 000, tip <= 500, referral <= 2 000). The
/// only `Err(AmountOverflow)` left is a rate combination above 100%, which no
/// contract-created mandate has.
pub(super) fn split_amount(
    mandate: &Mandate,
    amount: i128,
) -> Result<(i128, i128, i128, i128), Error> {
    split_mandate_fee(
        amount,
        mandate.fee_bps,
        mandate.keeper_bps,
        mandate.referral_bps,
        mandate.referrer.is_some(),
        MAX_KEEPER_BPS,
        MAX_REFERRAL_BPS,
    )
    .ok_or(Error::AmountOverflow)
}

pub(super) fn split(mandate: &Mandate) -> Result<(i128, i128, i128, i128), Error> {
    split_amount(mandate, mandate.amount)
}

pub(super) fn merchant_received(mandate: &Mandate) -> Result<i128, Error> {
    let (_, _, _, merchant_amount) = split(mandate)?;
    let recurring_charges = mandate
        .charges_made
        .saturating_sub(u32::from(mandate.extra_charge_used));
    merchant_amount
        .checked_mul(i128::from(recurring_charges))
        .and_then(|amount| amount.checked_add(mandate.extra_charge_merchant_received))
        .ok_or(Error::AmountOverflow)
}
