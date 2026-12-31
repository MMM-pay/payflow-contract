use crate::{Error, Mandate, BPS_DENOMINATOR};
use payflow_shared::{MAX_KEEPER_BPS, MAX_REFERRAL_BPS};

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
