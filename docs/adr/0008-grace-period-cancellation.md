# ADR 0008: Grace period cancellation for failed charges

## Context

Two earlier changes left the grace window as separate pieces. #34 added the
`PastDue` lifecycle: a permissionless `mark_past_due` moves an unpaid mandate
past due, and a permissionless `expire_past_due` cancels it after a grace
window. #312 added a per-plan grace window that is frozen into each mandate
and exposed by `is_in_grace_period`, but that view explicitly did not change
or cancel a mandate. A subscriber therefore had a warning window, but nothing
started or ended a lapse automatically when a charge failed.

## Decision

The plan's grace window now drives the past-due lifecycle end to end:

- `plan-registry:set_plan_grace_period` remains the per-plan setting (in
  seconds, matching ledger timestamps), and `subscribe` freezes it into the
  mandate under `MandateGracePeriod`.
- When `mark_past_due` moves a due, unpaid mandate to `PastDue` and the frozen
  window is non-zero, it emits `GracePeriodStarted` with `past_due_since`,
  `grace_period_secs` and `expires_at = past_due_since + grace_period_secs`.
- The deadline is measured from `PastDueSince`, not `next_charge`, so late
  failure detection never shortens the time the subscriber was promised.
- A successful `charge` before the deadline clears `PastDueSince` and restores
  `Active`, as before.
- After the deadline, `charge` and `charge_extra` reject with
  `MandatePastDue` instead of letting a late top-up revive a lapsed mandate.
- Cancellation is idempotent and permissionless: `expire_past_due`, a
  repeated `mark_past_due`, and `flag_failed_charge` all call the same helper
  when the window has elapsed. Each cancels the mandate and emits
  `MandateUpdated`, `PastDueExpired` and `Cancelled`.
- A zero window keeps the historical behaviour: no `GracePeriodStarted` event
  and no automatic cancellation by `expire_past_due` or the keeper paths.

## Consequences

- No scheduler or privileged caller is needed. A keeper that already retries a
  failing charge with `mark_past_due` or `flag_failed_charge` finishes the
  lapse on its next call, and anyone can still call `expire_past_due`.
- `GracePeriodStarted`, `MandatePastDue` as a `charge` error, and lapsed
  cancellation are externally visible. Indexers and wallets must handle the
  new event; bindings regenerate from the contract spec.
- The grace period is stored in seconds rather than ledgers so it stays
  consistent with the existing `PlanGracePeriod`/`MandateGracePeriod` keys,
  `is_in_grace_period`, and the `PastDueSince` timestamp.
