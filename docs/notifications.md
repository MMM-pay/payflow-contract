# Notification events

The subscription contract publishes events that off-chain systems can use as
webhook-style notifications (#486). An indexer subscribes to the event names
below, filters by a topic such as the merchant, and drives automation from the
event alone: a reminder email, a dunning task, a renewal offer.

Every event is defined in
[`contracts/subscription/src/events.rs`](../contracts/subscription/src/events.rs)
and pinned by the layout tests in `src/test_events.rs`. The full reference is
[`docs/events.md`](events.md); this page covers the notification set and when
each one fires.

## The notification set

| Notification | Event | Emitted by | When |
| --- | --- | --- | --- |
| Charge upcoming | `ChargeUpcoming` | `notify_upcoming_charge` | Inside the plan's pre-charge notice window, once per billing cycle (#437) |
| Charge succeeded | `Charged` and `ChargeReceipt` | `charge`, `charge_batch` | Every settled recurring charge |
| Charge failed | `ChargeFailed` | `flag_failed_charge` | First failed flag in a run of failures (#296) |
| Mandate expiring | `MandateExpiring` | `charge`, `charge_batch`, `charge_extra` | The settled charge that leaves no further charge possible (#486) |

The Vault's `Debit` event and the registry's plan events carry the money
movement and plan changes; the table above is the lifecycle set a notification
service needs.

## Schemas

Topics are listed in order. The remaining fields are the event data map.

### `ChargeUpcoming` (`charge_upcoming`)

| Field | Type | Topic | Meaning |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Mandate that will be charged |
| `merchant` | `Address` | yes | Merchant receiving the charge |
| `subscriber` | `Address` | yes | Subscriber to notify |
| `plan_id` | `u64` | | Plan the mandate bills against |
| `token` | `Address` | | Token to be debited |
| `amount` | `i128` | | Amount the charge will ask for |
| `due_at` | `u64` | | Unix seconds the charge falls due |
| `notice_ledgers` | `u32` | | Notice window in ledgers that was open |

### `Charged` (`charged`)

The per-charge success notification. `amount` is the merchant's share after
the protocol fee and keeper tip; the subscriber's total debit is
`amount + fee + tip`.

| Field | Type | Topic | Meaning |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Mandate charged |
| `subscriber` | `Address` | yes | Subscriber debited |
| `merchant` | `Address` | yes | Merchant credited |
| `token` | `Address` | | Token of every amount in the event |
| `amount` | `i128` | | Merchant share |
| `fee` | `i128` | | Protocol fee |
| `tip` | `i128` | | Keeper tip |
| `keeper` | `Address` | | Account that settled the charge |
| `charges_made` | `u32` | | Charges settled so far |
| `next_charge` | `u64` | | Unix seconds the next charge falls due |
| `referral` | `i128` | | Referral share paid |
| `referrer` | `Option<Address>` | | Account paid the referral share |

`ChargeReceipt` follows every `Charged` with the exact split
(`gross_amount == protocol_fee + keeper_tip + referral + merchant_net`) and
the subscriber's remaining vault balance. Use it when the notification shows
a receipt; use `Charged` when it only needs the headline amount.

### `ChargeFailed` (`charge_failed`)

| Field | Type | Topic | Meaning |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Mandate whose charge failed |
| `merchant` | `Address` | yes | Merchant owed the charge |
| `subscriber` | `Address` | yes | Subscriber whose vault could not cover it |
| `plan_id` | `u64` | | Plan the mandate bills against |
| `token` | `Address` | | Token the charge needed |
| `amount` | `i128` | | Amount the charge needed |
| `due_at` | `u64` | | Unix seconds the charge fell due |
| `failed_at` | `u64` | | Unix seconds the failure was flagged |
| `charges_made` | `u32` | | Charges settled so far |

### `MandateExpiring` (`mandate_expiring`)

The expiry notice. It carries the same settlement as `MandateCompleted` and
rides in the same transaction; a service that only wants the end of a mandate
can subscribe to this one event instead of recomputing every remaining
schedule.

| Field | Type | Topic | Meaning |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Mandate that expires |
| `subscriber` | `Address` | yes | Subscriber who will not be charged again |
| `merchant` | `Address` | yes | Merchant that stops receiving charges |
| `plan_id` | `u64` | | Plan the mandate billed against |
| `token` | `Address` | | Token the mandate billed in |
| `charges_made` | `u32` | | Charges settled, including the final one |
| `last_charge` | `u64` | | Unix seconds of the final settled charge |
| `max_charges_reached` | `bool` | | `true` for a charge cap, `false` for a spend cap |

## Properties a notifier can rely on

- **One settlement, one event.** Both `MandateExpiring` and
  `MandateCompleted` are published in the transaction that settles the final
  charge. If the charge fails, the transaction rolls back and neither event
  exists.
- **No duplicates.** An open-ended mandate never emits `MandateExpiring`, and
  a capped mandate emits it exactly once.
- **Deterministic.** The values are the mandate's frozen terms and the
  settled amounts. No event depends on wall-clock time beyond the ledger
  timestamp it records.
- **Permissionless trigger, no payment.** A notifier needs no key to call
  `notify_upcoming_charge`; it moves no money and only reports what anyone can
  read.

## Wiring a notifier

1. Filter the contract's events by topic 0 (`charge_upcoming`,
   `charged`, `charge_failed`, `mandate_expiring`) and by the `merchant` topic
   where the service is scoped to one merchant.
2. Call `notify_upcoming_charge(mandate_id)` from a keeper when
   `can_notify_upcoming_charge` returns `true`; a contract cannot wake itself
   up. The plan's `pre_charge_notice_ledgers` window must be non-zero.
3. On `ChargeFailed`, start dunning. `flag_failed_charge` must be called by a
   keeper after a failed `charge`; the event is emitted once per run of
   failures.
4. On `MandateExpiring`, offer a renewal: the mandate can no longer be
   charged, so a new mandate is the way to continue billing.
