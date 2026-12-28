use crate::{lifecycle, Mandate, SECONDS_PER_LEDGER};

/// Estimated ledger sequence at which timestamp `at` arrives, given the
/// current `now` timestamp and `ledger` sequence. Never earlier than `ledger`
/// and saturates at `u32::MAX`, matching `estimated_end_detail` (#287, #360).
pub(super) fn next_charge_ledger(next_charge: u64, now: u64, ledger: u32) -> u32 {
    let ahead = next_charge.saturating_sub(now);
    let ledgers_ahead = ahead.div_ceil(SECONDS_PER_LEDGER);
    u32::try_from(
        u64::from(ledger)
            .saturating_add(ledgers_ahead)
            .min(u64::from(u32::MAX)),
    )
    .unwrap_or(u32::MAX)
}

pub(super) fn mandate_is_due(mandate: &Mandate, now: u64, ledger: u32) -> bool {
    lifecycle::active_at(mandate, now)
        && lifecycle::ledger_active(mandate, ledger)
        && (mandate.max_charges == 0 || mandate.charges_made < mandate.max_charges)
        && (mandate.max_total == 0
            || mandate.total_spent.saturating_add(mandate.amount) <= mandate.max_total)
        && now >= mandate.next_charge
}
