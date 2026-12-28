//! Property-based fuzz tests for the numeric helpers a charge depends on
//! (#488).
//!
//! The contracts carry no floating point and no external fuzz crate: the
//! ranges below are driven by a deterministic xorshift generator, so every run
//! checks the same valid input range and any failure can be replayed from its
//! seed. Each property is the invariant the contract relies on, not a snapshot
//! of one calculation:
//!
//! - fee splitting never invents or loses money: the four shares add up to the
//!   gross amount, and a refused split (overflow) never wraps;
//! - proration never charges more than the price difference and never refunds a
//!   downgrade;
//! - period arithmetic is checked: a schedule either advances by exactly one
//!   period or reports an overflow instead of wrapping;
//! - extreme values (zero, one, `i128::MAX`, `i128::MIN`, `u64::MAX`) never
//!   panic on the valid input range.

// The generator draws raw bit patterns on purpose, so the numeric platform
// casts below are the point of the test rather than a lossy conversion of a
// domain value.
#![allow(
    clippy::cast_lossless,
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss
)]

extern crate std;

use payflow_common::{
    estimated_last_due, next_due_at, prorated_upgrade, split_mandate_fee, BPS_DENOMINATOR,
};

/// Checks per property. Large enough to walk the interesting corners, small
/// enough that the whole module stays a few milliseconds under `cargo test`.
const ROUNDS: u32 = 2_000;

/// Fee, keeper and referral ceilings the contracts enforce.
///
/// `split_mandate_fee` clamps the keeper and referral rates itself, so those
/// two are passed in as ceilings and may be drawn freely. It does *not* clamp
/// `fee_bps` - its documentation puts that on the caller, and the subscription
/// contract enforces `MAX_FEE_BPS` at sign-up and again at charge time. So the
/// fee rate is drawn inside its real domain: above `BPS_DENOMINATOR` the fee
/// exceeds the gross, the merchant gross goes negative, and the tip and
/// referral computed from it follow it negative. That is out of the function's
/// documented domain, not a defect in it.
const MAX_FEE_BPS: u32 = 1_000;
const MAX_KEEPER_BPS: u32 = 500;
const MAX_REFERRAL_BPS: u32 = 1_000;

/// Deterministic xorshift64* generator: reproducible from its seed.
struct Fuzz(u64);

impl Fuzz {
    fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn u32(&mut self) -> u32 {
        (self.next_u64() >> 32) as u32
    }

    /// A non-negative value in `0..=max`.
    fn bounded(&mut self, max: i128) -> i128 {
        assert!(max >= 0, "the fuzz range must be non-negative");
        let span = (max as u128).wrapping_add(1);
        let raw = (u128::from(self.next_u64()) << 64) | u128::from(self.next_u64());
        (raw % span) as i128
    }
}

/// Draw an amount biased towards the extremes and the stroop boundary.
fn amount(fuzz: &mut Fuzz) -> i128 {
    match fuzz.u32() % 8 {
        0 => 0,
        1 => 1,
        2 => i128::from(u64::MAX),
        3 => i128::MAX,
        4 => i128::MAX >> 32,
        5 => fuzz.bounded(i128::from(u32::MAX)),
        _ => fuzz.bounded(i128::MAX >> 16),
    }
}

/// Fee math: the four shares add up to the gross, no share is negative, and
/// every share matches its own basis-point calculation.
#[test]
fn fuzz_fee_math_conserves_the_gross_amount() {
    let mut fuzz = Fuzz::new(0x0F_EE_00_01);
    for _ in 0..ROUNDS {
        let gross = amount(&mut fuzz);
        let fee_bps = fuzz.bounded(i128::from(MAX_FEE_BPS)) as u32;
        let keeper_bps = fuzz.bounded(i128::from(u32::MAX)) as u32;
        let referral_bps = fuzz.bounded(i128::from(u32::MAX)) as u32;
        let has_referrer = fuzz.u32().is_multiple_of(2);

        // An overflowing split is refused, never wrapped; the branch below
        // skips it.
        if let Some((fee, tip, referral, merchant)) = split_mandate_fee(
            gross,
            fee_bps,
            keeper_bps,
            referral_bps,
            has_referrer,
            MAX_KEEPER_BPS,
            MAX_REFERRAL_BPS,
        ) {
            assert!(fee >= 0, "fee went negative");
            assert!(tip >= 0, "tip went negative");
            assert!(referral >= 0, "referral went negative");
            assert!(merchant >= 0, "merchant share went negative");
            assert_eq!(
                fee + tip + referral + merchant,
                gross,
                "the split must add back up to the gross amount"
            );
            assert_eq!(
                fee,
                gross.checked_mul(i128::from(fee_bps)).unwrap() / BPS_DENOMINATOR
            );

            let merchant_gross = gross - fee;
            assert_eq!(
                tip,
                merchant_gross
                    .checked_mul(i128::from(keeper_bps.min(MAX_KEEPER_BPS)))
                    .unwrap()
                    / BPS_DENOMINATOR
            );
            if has_referrer {
                assert_eq!(
                    referral,
                    merchant_gross
                        .checked_mul(i128::from(referral_bps.min(MAX_REFERRAL_BPS)))
                        .unwrap()
                        / BPS_DENOMINATOR
                );
            } else {
                assert_eq!(referral, 0);
            }
        }
    }
}

/// Proration: never more than the price difference, always zero for a
/// downgrade, an elapsed period or a zero period.
#[test]
fn fuzz_proration_never_exceeds_the_price_difference() {
    let mut fuzz = Fuzz::new(0x9A_02_C1);
    for _ in 0..ROUNDS {
        let old_amount = fuzz.bounded(i128::MAX >> 16);
        let new_amount = fuzz.bounded(i128::MAX >> 16);
        let old_period = fuzz.next_u64();
        let now = fuzz.next_u64();
        let next_charge = fuzz.next_u64();

        let Some(charged) = prorated_upgrade(old_amount, new_amount, old_period, next_charge, now)
        else {
            // Overflow is reported, never wrapped.
            continue;
        };

        assert!(charged >= 0, "proration charged a negative amount");
        if new_amount <= old_amount || old_period == 0 || next_charge <= now {
            assert_eq!(charged, 0, "a downgrade or elapsed period pays nothing");
        } else {
            assert!(
                charged <= new_amount - old_amount,
                "proration charged more than the price difference"
            );
        }
    }
}

/// Period boundaries: a schedule either advances by exactly one period or
/// reports an overflow.
#[test]
fn fuzz_period_arithmetic_is_checked_and_monotonic() {
    let mut fuzz = Fuzz::new(0x7E_71_0D);
    for _ in 0..ROUNDS {
        let now = fuzz.next_u64();
        let period = fuzz.next_u64();

        match next_due_at(now, period) {
            Some(next) => {
                assert_eq!(next, now + period);
                assert!(next >= now);
            }
            None => assert!(now.checked_add(period).is_none()),
        }

        let remaining = fuzz.u32();
        if remaining == 0 {
            continue;
        }
        match estimated_last_due(now, period, remaining) {
            Some(last) => {
                assert!(last >= now);
                assert_eq!(
                    last,
                    now + u64::from(remaining - 1) * period,
                    "the last due date must be the remaining periods apart"
                );
            }
            None => assert!(u64::from(remaining - 1)
                .checked_mul(period)
                .and_then(|offset| now.checked_add(offset))
                .is_none()),
        }
    }
}

/// Extreme fixed values: no helper may panic on any of them, and a split that
/// succeeds always balances.
#[test]
fn fuzz_extreme_values_never_panic() {
    let amounts = [0i128, 1, -1, i128::MAX, i128::MIN, i128::MAX / 2];
    let rates = [0u32, 1, 999, 1_000, MAX_KEEPER_BPS, u32::MAX];
    let periods = [0u64, 1, 5, u64::MAX];

    for gross in amounts {
        for fee_bps in rates {
            for keeper_bps in rates {
                for has_referrer in [false, true] {
                    if let Some((fee, tip, referral, merchant)) = split_mandate_fee(
                        gross,
                        fee_bps,
                        keeper_bps,
                        keeper_bps,
                        has_referrer,
                        MAX_KEEPER_BPS,
                        MAX_REFERRAL_BPS,
                    ) {
                        assert_eq!(fee + tip + referral + merchant, gross);
                    }
                }
            }
        }

        for period in periods {
            if gross > 0 {
                // A price drop pays nothing, however much of the period is left.
                let downgrade = prorated_upgrade(gross, gross / 2, period, u64::MAX, 0);
                assert!(downgrade.is_none_or(|v| v == 0));
                // A raise is prorated and never exceeds the difference.
                if let Some(charged) = prorated_upgrade(gross / 2, gross, period, u64::MAX, 0) {
                    assert!(charged >= 0);
                    assert!(charged <= gross - gross / 2);
                }
            }
            let _ = next_due_at(u64::MAX, period);
            let _ = estimated_last_due(u64::MAX, period, u32::MAX);
            let _ = estimated_last_due(0, period, u32::MAX);
        }
    }
}
