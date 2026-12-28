# Plan Lifecycle

A plan is a template in
[`PlanRegistry`](../contracts/plan-registry/src/lib.rs). A mandate copies the
plan's economic terms at subscribe time and never re-reads them, so lifecycle
changes only gate new sign-ups and future charges. They never reprice, redirect
or cancel an open mandate by themselves.

See [plan upgrade and downgrade semantics](plan-changes.md) for how a mandate
moves between plans, and [`docs/events.md`](events.md) for the exact event
payloads named below.

## States

A plan's lifecycle is not one enum: three independent facts decide which calls
are valid.

| State | Stored condition | Entered by | Effect |
|---|---|---|---|
| **Active** | `Plan.active == true` | `create_plan`, `create_plans`, `set_plan_active(true)` | Accepts new subscriptions while the deadlines below allow it |
| **Deactivated** (`retired` is a convention, not a stored flag) | `Plan.active == false` | `set_plan_active(false)`, `deactivate_page` | No new subscriptions (`PlanInactive`); open mandates keep charging |
| **Availability-closed** | `Plan.available_until != 0 && now >= available_until` | Time passing; the cutoff is set at creation and cannot be moved | No new subscriptions (`PlanInactive`); `active` is unchanged |
| **Scheduled** | `plan_activation_ledger(id) == Some(ledger)` and current ledger `< ledger` (`plan_activated(id) == false`) | `set_plan_activation_ledger` | No new subscriptions or upgrades (`PlanNotYetActive`); `active` is unchanged |
| **Expired** | `plan_expired(id) == true` (ledger sequence `>=` expiry ledger) | `set_plan_expiry` plus time passing | No new subscriptions (`PlanExpired`); `active` is unchanged |
| **Charging paused** (orthogonal flag) | `plan_charges_paused(id) == true` | `set_plan_charges_paused(true)` / alias `set_plan_paused(true)` | Settling charges is refused (`PlanChargesPaused`); new sign-ups are still allowed |
| **Deleted** (terminal) | Plan record removed | `delete_plan` | Plan ID is never reused; every plan read returns `PlanNotFound`; one page of mandates is cancelled in the same call |

A merchant **retires** a plan by deactivating it and pointing it at its
replacement with `set_successor`. The pointer is informational: `set_successor`
writes `Plan.successor_id` but does **not** change `active`, so deactivate the
old plan separately with `set_plan_active(false)` (or `deactivate_page`) if it
should stop accepting subscribers.

```mermaid
stateDiagram-v2
    [*] --> Active: create_plan / create_plans

    Active --> Deactivated: set_plan_active(false) / deactivate_page
    Deactivated --> Active: set_plan_active(true)
    Active --> Retired: set_successor (pointer only, active stays true)
    Retired --> Deactivated: set_plan_active(false) / deactivate_page
    Deactivated --> Retired: set_successor

    Active --> Deleted: delete_plan
    Deactivated --> Deleted: delete_plan
    Retired --> Deleted: delete_plan
    Deleted --> [*]

    note right of Active
        subscribe also requires now < available_until
        and ledger < expiry. set_plan_charges_paused
        is orthogonal: the plan stays active and
        accepts sign-ups, but charges are refused.
    end note

    note right of Deactivated
        Existing mandates keep charging unless
        charges are paused or the plan is deleted.
    end note
```

Availability-closed and Expired are not stored states: they are computed from
`Plan.available_until` and the expiry ledger, so any plan (active, deactivated
or retired) can also be closed or expired at the same time. `active` never
changes because a deadline passed. Clearing or moving the expiry re-opens new
sign-ups only if `active` is `true` and `available_until` still allows it.

## Transitions

Every transition requires authorization from the plan's current `merchant`
(or, for `accept_plan_owner` / `accept_merchant_owner`, the proposed new
owner). An unknown plan ID returns `Error::PlanNotFound` (103), and a signer
that does not own the plan returns `Error::NotPlanOwner` (104).

| Call | Auth | Preconditions | Writes | Events |
|---|---|---|---|---|
| `create_plan` / `create_plans` | `merchant` | Valid terms and token list; registry wired to subscription | New record with `active = true`, `successor_id = 0`, stored `available_until` | `PlanCreated` / `PlansCreated` |
| `set_plan_active(active)` | `merchant` | Plan exists | `Plan.active = active` | `PlanStatusChanged` |
| `deactivate_page(start, limit)` | `merchant` | Scans the merchant's own plan index at most `MAX_PAGE` entries; already-inactive plans are skipped | `Plan.active = false` for each active plan in the page; returns how many changed | `PlanStatusChanged` per deactivated plan |
| `set_successor(successor_id)` | `merchant` | Both plans exist, belong to `merchant`, share a token, and `successor_id != plan_id` | `Plan.successor_id`; does not change `active` | `PlanSuccessorSet` |
| `set_plan_charges_paused(paused)` / `set_plan_paused` | `merchant` | Plan exists | Pause flag (cleared by deletion) | `PlanChargesPausedChanged` |
| `set_plan_expiry(Some(ledger))` / `set_plan_expiry(None)` | `merchant` | `Some(ledger)` must be greater than the current ledger (`InvalidExpiryLedger`); `None` clears it | Expiry ledger; every change removes the notified flag, re-arming `PlanExpired` | `PlanExpirySet` |
| `delete_plan` | `merchant` | Plan exists and a subscription contract is wired; the subscription call must succeed or the whole call reverts with `SubscriptionCallFailed` | Removes the plan record and its lifecycle settings; asks subscription to cancel one page of mandates | `PlanDeleted` with `remaining`; `MandateCancelled` per cancelled mandate |
| `propose_plan_owner` / `accept_plan_owner` | Current merchant, then new owner | Two-step handshake; pending proposal must exist | Moves one plan between merchant indexes and updates `Plan.merchant`; lifecycle flags unchanged | `PlanOwnershipProposed`, `PlanTransferred` |
| `propose_merchant_owner` / `accept_merchant_owner` | Current merchant, then new owner | Two-step handshake; `accept_merchant_owner` transfers one index page at a time, capped at `MAX_PAGE` | Moves every plan in the catalogue between indexes; lifecycle flags unchanged | `MerchantOwnershipProposed`, `MerchantPlanTransferred` per plan |

Errors specific to transitions:

- **`set_successor`:** `SuccessorNotFound` (the target plan is missing),
  `SelfSuccessor` (a plan cannot replace itself), `SuccessorTokenMismatch` (the
  two plans accept no common token).
- **`set_plan_expiry`:** `InvalidExpiryLedger` if the new ledger is not after
  the current sequence.
- **`delete_plan`:** `NotInitialized` if no subscription contract is wired,
  `SubscriptionCallFailed` if the subscription contract rejects the
  cancellation call.

### Deleting a plan

`delete_plan` is the only terminal transition. It removes the plan from the
merchant's index and deletes the plan storage, then synchronously calls
`Subscription::cancel_plan_mandates(plan_id, merchant, accepted_tokens, period)`
because the subscription contract cannot read the plan back while the registry
call is on the stack.

- `cancel_plan_mandates` cancels up to `MAX_PLAN_CANCEL_PAGE` mandates and
  returns how many index positions remain to scan. `delete_plan` returns that
  count as `remaining` in `PlanDeleted`.
- When `remaining > 0`, anyone may finish the job by calling
  `Subscription::cancel_deleted_plan_page(plan_id)` until it returns `0`
  (permissionless: it only completes the deletion the merchant authorized). It
  returns `PlanNotDeleted` if the plan was never deleted.
- Minimum commitments do not block these cancellations: they bind the
  subscriber, not the merchant.
- The deleted plan ID is never reused. `get_plan` returns `PlanNotFound`.
  `token_plans` and `list_plans_by_token` may still contain the ID of a deleted
  plan, and row-based listings skip missing records; `merchant_plans` and
  `merchant_plan_count` no longer include it.
- A mandate whose plan no longer exists cannot be charged even before its page
  is cancelled, because charge-time plan lookups fail with `PlanNotFound`.

## Calls valid in each state

`subscribe`, `subscribe_at`, `subscribe_with_id` and `subscribe_with_deposit`
all share the same plan gates:

1. The plan must exist (`PlanNotFound` otherwise).
2. The token must be accepted (`TokenNotAccepted`).
3. `Plan.active` must be `true` **and** `available_until` must be `0` or in the
   future (`PlanInactive` otherwise).
4. The expiry ledger must not be reached (`PlanExpired` otherwise).
5. A seat must be free when `max_subscribers != 0` (`PlanFull`).

`get_plan` is the one read that runs on both sides of the expiry boundary. The
first successful `get_plan` at or after the expiry ledger emits `PlanExpired`
once and records that it did. A subscribe attempt against an expired plan calls
`get_plan`, then fails with `PlanExpired` and rolls back the whole transaction,
announcement included, so the event fires on the first later read that
succeeds.

| Call | Active | Deactivated / Retired | Availability-closed | Expired | Charging paused | Deleted |
|---|---|---|---|---|---|---|
| `subscribe*` | Allowed if token accepted, before deadlines, seat free | `PlanInactive` | `PlanInactive` | `PlanExpired` | Allowed (pausing does not block sign-up) | `PlanNotFound` |
| `upgrade` / `quote_upgrade` **target** | Allowed if same merchant/token, not paused, seat free | `PlanInactive` | Allowed if `active` is still `true` (see note) | Allowed if `active` is still `true` (see note) | `PlanChargesPaused` | `PlanNotFound` |
| `charge`, `charge_extra`, `flag_failed_charge`, `quote_charge` | Allowed if due and funded | Allowed: `active` is not re-checked | Allowed: deadline is not re-checked | Allowed: expiry is not re-checked | `PlanChargesPaused` (`quote_charge` reports `chargeable = false`) | `PlanNotFound` |
| `mark_past_due`, `expire_past_due` | Allowed when the mandate and grace rules say so | Allowed | Allowed | Allowed | Allowed | Allowed if the mandate record still exists |
| `cancel`, `cancel_with_reason` | Allowed when commitment met | Allowed | Allowed | Allowed | Allowed | Allowed while the mandate exists |
| Plan views and metadata reads | Allowed | Allowed | Allowed | Allowed (`get_plan` may emit `PlanExpired` once) | Allowed | `PlanNotFound` |
| Registry merchant setters (name, metadata, categories, trial, setup fee, grace, commitment, notice, partial charge, pause, expiry, successor, active) | Allowed | Allowed | Allowed | Allowed | Allowed | `PlanNotFound` |

Note on `upgrade`: `Subscription::plan_upgrade` checks that the target plan
exists, `plan.active == true`, the token and merchant match the mandate, charges
are not paused, the seat is free and the commitment still fits. It does
**not** check the target plan's `available_until` or expiry ledger, and it does
not re-check the source plan's state. A mandate can therefore upgrade out of a
deactivated plan, and into an expired-but-still-active plan, as long as the
target checks pass.

Note on charges: once a mandate is open, `charge` reads only the plan's frozen
`PlanChargeTerms` (merchant, token, period, pause flag and partial-charge
flag). Deactivating, retiring, closing availability or expiring a plan never
stops charges on existing mandates. Only pausing charges, deleting the plan, or
the mandate's own status and caps stops settlement.
