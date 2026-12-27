# Economic Terms Frozen at Mandate Sign-Up

When a subscriber opens a mandate, the contract snapshots specific economic
terms from the plan. These frozen values protect the subscriber: a merchant
cannot reprice an open mandate, raise the protocol fee, or change the
settlement token mid-subscription.

This doc explains which terms are snapshotted and which remain flexible.

## Terms Frozen at Subscribe Time

The following values are copied from the plan into the mandate and never
re-read from the plan afterward. A later plan edit cannot alter them for an
open mandate.

| Term | Value | Effect of Later Plan Edit |
|---|---|---|
| **`amount`** (price per period) | Copied from `plan.amount` | Cannot reprice an open mandate. The merchant must create a new plan and upgrade subscribers. |
| **`period`** (billing interval in seconds) | Copied from `plan.period` | Same as above — the mandate keeps its original period. |
| **`token`** (SEP-41 contract address) | Copied from the subscriber's chosen token | The mandate can only be upgraded to another plan that accepts the same frozen token. |
| **`fee_bps`** (protocol fee in basis points) | Copied at subscribe from the plan's override when set, otherwise from the global fee; capped at `MAX_FEE_BPS = 1_000` (10%) | An admin fee change or a `set_plan_fee_bps` change only applies to new mandates. Open mandates keep their frozen `fee_bps`. |
| **`keeper_bps`** (keeper tip in bps of merchant share) | Copied; capped at `MAX_KEEPER_BPS = 500` (5%) | Same as `fee_bps`: an admin change only affects new mandates. |
| **`referral_bps`** (referral share in bps of merchant share) | Copied; capped at `MAX_REFERRAL_BPS = 2_000` (20%) | Same: only new mandates see the updated rate. |
| **`payout`** (address receiving merchant's share) | Copied from `plan.payout` | A plan-owner transfer or `set_payout` change never redirects an open mandate's funds. |
| **`minimum_commitment`** (periods before subscriber may cancel) | Copied from plan at sign-up | A subscriber cannot cancel before this many periods, even if the plan later changes. |
| **`max_charges`** (max recurring charges, 0 = open-ended) | Copied from subscriber choice | Can be lowered by the subscriber, but not increased past `charges_made`. |
| **`max_total`** (max lifetime debit in smallest units, 0 = open-ended) | Copied from subscriber choice | Can be lowered; reaching it completes the mandate. |
| **Grace period** (window after `next_charge` before mandate considers failed) | Copied from `plan` grace at sign-up | The window length is fixed for the mandate. `is_in_grace_period` always uses this frozen window. |
| **Retry window** (ledger count before a failed charge can be flagged) | Copied from `plan.retry_window_ledgers` at sign-up | A later plan edit cannot shorten the window an open mandate was promised. |

## Terms That Can Change (Do Not Affect Open Mandates)

The following are plan-level settings that merchants may edit. They do **not**
affect any open mandates that already exist.

| Term | Can Be Changed | Effect |
|---|---|---|
| `plan.amount` | Yes (via `set_plan_amount`) | New subscribers see the new price; open mandates keep their frozen `amount`. |
| `plan.period` | Yes (via `set_plan_period`) | New subscribers see the new period; open mandates keep their frozen `period`. |
| `plan.token` | Yes (via `set_plan_token` / `create_plan`) | New subscribers pick from the updated `accepted_tokens` list. |
| `plan.payout` | Yes (via `set_plan_payout`) | New subscribers get the new payout address. |
| `plan.retry_window_ledgers` | Yes | Only affects new mandates; existing mandates keep their frozen window. |
| `plan.name` | Yes (via `set_plan_name`) | Purely cosmetic; does not affect mandate economics. |
| `plan.available_until` | Yes | Stops new sign-ups after this time; existing mandates are unaffected. |
| `plan.charges_paused` | Yes (via `set_plan_charges_paused`) | Blocks `charge` for all mandates on the plan **without cancelling** them. Resuming restores the same mandates. |
| `plan.max_subscribers` | Yes (via `set_plan_max_subscribers`) | Affects whether new mandates can be opened; does not evict existing ones. |
| `plan.fee_bps` override | Yes (via `set_plan_fee_bps`) | New mandates use the override (at most `MAX_FEE_BPS`); open mandates keep their frozen `fee_bps`. `None` returns new mandates to the global fee. |
| `set_fee_bps` (admin) | Yes, with `min_fee_delay` | Only applies to mandates opened **from** the effective ledger onward, and only when the plan has no override. |

## Examples

### Example 1 — Merchant raises plan price after subscribers are open

1. Merchant creates plan "Monthly" at 1 XLM/month, period = 30 days.
2. Subscriber opens a mandate. `amount` = 1 XLM, `fee_bps` = 0 (no fee yet), `keeper_bps` = 0.
3. Merchant later edits the plan to 2 XLM/month.
4. The subscriber's mandate still collects exactly 1 XLM per charge. The merchant cannot charge 2 XLM from that subscriber without an explicit `upgrade`.

### Example 2 — Admin changes protocol fee; new mandates see the new rate

1. Admin calls `set_fee_bps(500)` (5%). The change has `effective_at` = 72 hours from now.
2. A subscriber opens a mandate **after** the effective ledger. `fee_bps` = 500 in the mandate.
3. A subscriber who opened **before** the effective ledger keeps `fee_bps` = 0 on their mandate, even though the admin change is active.

### Example 3 — Merchant pauses charges; mandates remain active but unchargeable

1. Merchant calls `set_plan_charges_paused(true)`.
2. All existing mandates on that plan become unchargeable: `charge` returns `PlanChargesPaused`.
3. The subscriber's `max_charges`, `max_total`, `amount`, `period` — everything frozen at subscribe — is unchanged. The subscriber can `resume` charging at any time.

### Example 4 — Upgrade moves a mandate to a new plan, snapshotting new terms

1. Subscriber has a mandate with `amount` = 1 XLM, `fee_bps` = 0, `keeper_bps` = 0, `period` = 30 days.
2. Merchant creates a new "Premium" plan at 2 XLM/month, same token.
3. Subscriber calls `upgrade` to the Premium plan.
4. The mandate's `amount` becomes 2 XLM, `period` stays 30 days (or changes if the new plan has a different period).
5. The **frozen** `fee_bps` = 0 stays 0. The new plan's `keeper_bps` is clamped to `MAX_KEEPER_BPS` and applied to the mandate's `keeper_bps` field.
6. A prorated amount for the remainder of the current period is collected immediately (see ADR 0006).

## Where This Is Documented

- The [`Mandate`](../contracts/subscription/src/types.rs) struct in the subscription contract stores all frozen values. Fields added after v0.2.0 are marked with a comment indicating they are frozen at sign-up.
- [`MandateTerms`](../contracts/subscription/src/types.rs) is a read-only view that exposes exactly these frozen values for wallet UI display.
- The [`Subscribed`](../contracts/subscription/src/events.rs) event carries the most essential frozen fields so indexers can reconstruct the mandate's economics without a contract read.
- [`mandate_terms`](../contracts/subscription/src/views.rs) returns a `MandateTerms` snapshot for any mandate, useful for UI "view mandate details" screens.

## Key Guarantees

- **Price immutability**: `amount` and `period` cannot be changed for an open mandate by editing the plan.
- **Token immutability**: The mandate's token cannot be changed; upgrades require the new plan to accept the same token.
- **Fee immutability**: `fee_bps`, `keeper_bps`, and `referral_bps` are frozen. Admin changes only apply to new mandates.
- **Payout immutability**: The merchant receiving the share is frozen from the plan at sign-up.
- **Grace/retry windows are fixed**: The window lengths promised at sign-up never shorten.
