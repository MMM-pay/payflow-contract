use crate::{Mandate, MandateStatus};

/// Whether the mandate's activation ledger has been reached (#508).
/// A mandate without a `start_ledger` is active from creation.
pub(super) fn ledger_active(mandate: &Mandate, ledger: u32) -> bool {
    mandate.start_ledger.is_none_or(|start| ledger >= start)
}

pub(super) fn active_at(mandate: &Mandate, now: u64) -> bool {
    match mandate.status {
        MandateStatus::Active | MandateStatus::PastDue => true,
        MandateStatus::Paused => mandate.paused_until != 0 && now >= mandate.paused_until,
        _ => false,
    }
}

pub(super) fn in_grace_period_at(
    mandate: &Mandate,
    grace_period_secs: u64,
    now: u64,
    ledger: u32,
) -> bool {
    grace_period_secs != 0
        && active_at(mandate, now)
        && ledger_active(mandate, ledger)
        && now >= mandate.next_charge
        && now < mandate.next_charge.saturating_add(grace_period_secs)
}
