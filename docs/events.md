# Events reference

Every event the contracts emit, generated from each contract's
`src/events.rs` by `scripts/generate-events-reference.py`. Do not edit this
page by hand: change the event's Rust documentation and rerun the script.

Each event is published with its name in `snake_case` as the first topic,
followed by the fields marked as topics below, in order. The remaining fields
form the event data, which Soroban encodes as a map keyed by field name.
Every event's data carries `version`, the version of that event's
layout: read it first and pick the decoder it names. An event without the
field was emitted before versions existed (#227).
Layouts are pinned by the snapshot tests in each contract's
`src/test_events.rs`; see [adding-events.md](adding-events.md) before changing
one.

## Plan registry

Source: [`contracts/plan-registry/src/events.rs`](../contracts/plan-registry/src/events.rs)

### `ContractUpgraded` (`contract_upgraded`)

Emitted when the admin replaces this contract's wasm. Persistent state is untouched by an upgrade; the new code reads the keys the old code wrote.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes |  |
| `new_wasm_hash` | `BytesN<32>` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MerchantOwnershipProposed` (`merchant_ownership_proposed`)

Emitted when a merchant proposes transferring their entire catalogue to a new owner (#219). The transfer takes effect only once the new owner accepts with `accept_merchant_owner`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant proposing the transfer. |
| `new_owner` | `Address` | yes | Proposed new owner of all of `merchant`'s plans. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MerchantPlanTransferred` (`merchant_plan_transferred`)

Emitted when a plan is transferred as part of a catalogue ownership handover (#219).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant whose plan is being transferred. |
| `plan_id` | `u64` | yes | Plan being transferred. |
| `new_owner` | `Address` |  | New owner of the plan. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanActivationSet` (`plan_activation_set`)

Emitted when a merchant schedules, moves or clears the ledger at which a plan becomes subscribable (#216). `None` means the plan is subscribable whenever it is active.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose activation ledger changed. |
| `activation_ledger` | `Option<u32>` |  | Ledger sequence from which the plan accepts new subscribers, or `None` when the schedule was cleared. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanCategoriesSet` (`plan_categories_set`)

Emitted when a merchant sets or replaces a plan's category tags (#434), including when a batch-created plan is published with tags. An empty `categories` means the tags were cleared.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose tags changed. |
| `categories` | `Vec<String>` |  | The plan's complete new tag list. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanChargesPausedChanged` (`plan_charges_paused_changed`)

Emitted when a merchant pauses or resumes charging for one plan (#315). Every mandate against the plan is affected; the plan itself stays active and keeps accepting new subscribers.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant owning the plan. |
| `plan_id` | `u64` | yes | ID of the plan whose charge status changed. |
| `paused` | `bool` |  | Whether charging is now paused (`true`) or resumed (`false`). |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanCreated` (`plan_created`)

Emitted when a merchant publishes a new plan.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Account that published the plan. |
| `plan_id` | `u64` | yes | Unique ID allocated for the newly published plan. |
| `accepted_tokens` | `Vec<Address>` |  | SEP-41 token contract addresses accepted by the plan. |
| `amount` | `i128` |  | Amount charged per billing period. |
| `period` | `u64` |  | Billing period in seconds. |
| `name` | `String` |  | Carried in the event so indexers need no follow-up contract read. |
| `description` | `String` |  | Short summary of what the plan includes. May be empty. |
| `keeper_bps` | `u32` |  | Keeper tip frozen into the plan, in basis points of the merchant share. |
| `category` | `Symbol` |  | Discovery category the merchant chose, empty when it chose none. |
| `terms_uri` | `String` |  | Link to the plan's terms, carried in the event so frontends need no follow-up contract read. At most 200 bytes; may be empty. |
| `available_until` | `u64` |  | Unix seconds after which the plan stops accepting new subscribers, 0 = forever. Carried in the event so indexers need no follow-up read. |
| `referral_bps` | `u32` |  | Referral share in basis points of the merchant's share; 0 disables referrals for this plan. |
| `payout` | `Address` |  | Account that receives the merchant's share of each charge; defaults to the merchant itself. |
| `max_subscribers` | `u32` |  | Seat cap frozen into the plan; 0 means unlimited. Carried in the event so indexers need no follow-up contract read. |
| `retry_window_ledgers` | `Option<u32>` |  | Ledgers after a charge falls due during which a failure may be retried before it is flagged (#343). `None` means the plan has no retry window. |
| `trial_period_secs` | `u64` |  | Free trial length in seconds (#217). `0` means no trial. |
| `setup_fee` | `i128` |  | One-time setup fee added to the first charge (#217). `0` means none. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanDeleted` (`plan_deleted`)

Emitted when a merchant permanently deletes a plan (#428). The subscription contract emits one `MandateCancelled` per mandate this cancels.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owned the plan. |
| `plan_id` | `u64` | yes | Plan that was deleted. The ID is never reused. |
| `remaining` | `u32` |  | Mandate index positions not yet scanned for cancellation; 0 means every mandate on the plan is cancelled. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanExpired` (`plan_expired`)

Emitted once, on the first successful `get_plan` at or after a plan's expiry ledger (#479), so indexers learn the plan has expired even though no transaction marks the moment itself. A subscribe attempt against the expired plan is rejected and rolled back, so it cannot carry this event; the next successful read emits it. Mandates opened before the expiry are unaffected and keep charging.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan that has expired. |
| `expiry_ledger` | `u32` |  | Ledger sequence at which the plan stopped accepting new subscribers. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanExpirySet` (`plan_expiry_set`)

Emitted when a merchant sets, moves or clears a plan's expiry ledger (#479). `None` means the plan no longer expires.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose expiry changed. |
| `expiry_ledger` | `Option<u32>` |  | Ledger sequence at which the plan stops accepting new subscribers, or `None` when the expiry was cleared. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanFeeBpsSet` (`plan_fee_bps_set`)

Emitted when a merchant sets, changes or clears a plan's protocol fee override (#224). The override applies only to mandates opened after the change; open mandates keep the fee frozen at their sign-up. `None` means the plan uses the subscription contract's global fee again.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose fee override changed. |
| `fee_bps` | `Option<u32>` |  | New override in basis points, at most `MAX_FEE_BPS`, or `None` when the override was cleared. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanGracePeriodSet` (`plan_grace_period_set`)

Emitted when a merchant changes a plan's grace window (#312). Only new mandates opened after the change carry the new window.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant owning the plan. |
| `plan_id` | `u64` | yes | ID of the plan whose grace window changed. |
| `grace_period_secs` | `u64` |  | Grace window in seconds. `0` disables the grace view. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanMaxSubscribersSet` (`plan_max_subscribers_set`)

Emitted when a merchant sets, changes or removes a plan's seat cap (#214). Only sign-ups after the change are checked against the new cap; mandates that are already open are never closed by it.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose seat cap changed. |
| `max_subscribers` | `u32` |  | Most mandates that may be open at once. `0` means unlimited. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanMetadataUpdated` (`plan_metadata_updated`)

Emitted when a merchant publishes or replaces a plan's metadata hashes (#474), carrying the complete new set so an indexer needs no follow-up read. A `None` hash means that piece of metadata is not published.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose metadata changed. |
| `name_hash` | `Option<BytesN<32>>` |  | SHA-256 of the plan's display name, if published. |
| `description_hash` | `Option<BytesN<32>>` |  | SHA-256 of the plan's description, if published. |
| `image_hash` | `Option<BytesN<32>>` |  | SHA-256 of the plan's image, if published. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanMinimumCommitmentSet` (`plan_minimum_commitment_set`)

Emitted when a plan's minimum commitment is changed.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes |  |
| `plan_id` | `u64` | yes |  |
| `minimum_periods` | `u32` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanOwnershipProposed` (`plan_ownership_proposed`)

Emitted when a plan's current owner proposes transferring it to a new owner. The transfer takes effect only once the new owner accepts.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes |  |
| `plan_id` | `u64` | yes |  |
| `new_owner` | `Address` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanPartialChargeSet` (`plan_partial_charge_set`)

Emitted when a merchant allows or forbids partial charges on a plan (#429).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose setting changed. |
| `allow_partial_charge` | `bool` |  | Whether a charge may settle for less than the full price. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanPreChargeNoticeSet` (`plan_pre_charge_notice_set`)

Emitted when a merchant changes how many ledgers before a charge falls due subscribers on the plan may be notified (#437). 0 turns notices off.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose notice window changed. |
| `pre_charge_notice_ledgers` | `u32` |  | New notice window in ledgers (about 5 seconds each). |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanRenamed` (`plan_renamed`)

Emitted when a merchant renames a plan.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes |  |
| `plan_id` | `u64` | yes |  |
| `name` | `String` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanSetupFeeSet` (`plan_setup_fee_set`)

Emitted when a merchant changes a plan's one-time setup fee (#217). Only mandates opened after the change get the new fee.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose setup fee changed. |
| `setup_fee` | `i128` |  | New one-time setup fee in the token's smallest unit. `0` disables it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanSoftDeleted` (`plan_soft_deleted`)

Emitted when a merchant soft-deletes a plan (#218): the plan stops taking new subscribers and cannot be reactivated, while its record stays readable for existing mandates and history. Existing mandates keep charging.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owned the plan. |
| `plan_id` | `u64` | yes | Plan that was soft-deleted. |
| `reason` | `String` |  | Merchant-supplied reason for retiring the plan. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanStatusChanged` (`plan_status_changed`)

Emitted when a merchant activates or deactivates a plan.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant owning the plan. |
| `plan_id` | `u64` | yes | ID of the plan whose status changed. |
| `active` | `bool` |  | Whether the plan is active and accepting new subscriptions. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanSuccessorSet` (`plan_successor_set`)

Emitted when a merchant points a plan at the plan that replaces it, if any.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant owning the plan. |
| `plan_id` | `u64` | yes | ID of the retiring plan. |
| `successor_id` | `u64` |  | ID of the successor replacement plan. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanTagsSet` (`plan_tags_set`)

Emitted when a merchant sets or replaces a plan's discovery tags through `set_plan_tags`. The tags are the same list stored as `categories`, so `list_plans` can filter on them.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose tags changed. |
| `tags` | `Vec<String>` |  | The plan's complete new tag list. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanTemplateCreated` (`plan_template_created`)

Emitted when a plan template is created (#470), including the monthly, quarterly and annual templates every new deployment starts with. Templates are immutable, so this is the only event a template ever has.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that created the template. |
| `template_id` | `u64` | yes | ID assigned to the template. |
| `name` | `String` |  | Display name given to plans created from the template. |
| `description` | `String` |  | Short summary given to plans created from the template. |
| `period` | `u64` |  | Billing period in seconds. |
| `keeper_bps` | `u32` |  | Keeper tip in basis points of the merchant share. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanTransferred` (`plan_transferred`)

Emitted when the proposed owner accepts and the plan becomes theirs. The plan moves between the two merchants' plan indexes.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes |  |
| `plan_id` | `u64` | yes |  |
| `new_owner` | `Address` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanTrialPeriodSet` (`plan_trial_period_set`)

Emitted when a merchant changes a plan's free trial length (#217). Only mandates opened after the change get the new trial.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant that owns the plan. |
| `plan_id` | `u64` | yes | Plan whose trial length changed. |
| `trial_period_secs` | `u64` |  | New free trial length in seconds. `0` disables the trial. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlanVersionCreated` (`plan_version_created`)

Emitted when a new version of an existing plan is created.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes |  |
| `plan_id` | `u64` | yes |  |
| `plan_version` | `u32` | yes |  |
| `amount` | `i128` |  |  |
| `period` | `u64` |  |  |
| `name` | `String` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PlansCreated` (`plans_created`)

Emitted once after a successful `create_plans` batch. Individual `PlanCreated` events precede it; this event lets an indexer group the plans that were created by one call.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Account that published the plans. |
| `plan_ids` | `Vec<u64>` |  | IDs of the created plans, in request order. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ProfileUpdated` (`profile_updated`)

Emitted when a merchant sets or updates its self-declared profile. The profile is not verified by the contract.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `merchant` | `Address` | yes | Merchant whose profile was updated. |
| `name` | `String` |  | Display name of the merchant. |
| `url` | `String` |  | Website or terms URL of the merchant. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

## Subscription

Source: [`contracts/subscription/src/events.rs`](../contracts/subscription/src/events.rs)

### `Cancelled` (`cancelled`)

Emitted when a subscriber cancels a mandate.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the cancelled mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber who cancelled. |
| `charges_made` | `u32` |  | Total number of charges completed before cancellation. |
| `reason` | `u32` |  | Why the subscriber left, as one of the documented `CANCEL_REASON_*` codes. `0` means no reason given, which is what `cancel` and `cancel_page` emit. Carried on the wire so a merchant can compute churn without a contract read per cancellation. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ChargeBatchLimitChanged` (`charge_batch_limit_changed`)

Emitted when the operator changes the `charge_batch` limit (#424).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `operator` | `Address` | yes | Operator that changed the limit. |
| `limit` | `u32` |  | Most mandates one `charge_batch` may now take. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ChargeFailed` (`charge_failed`)

Merchant notification hook (#296): emitted the first time a due mandate's charge fails, so off-chain dunning can react promptly. A failed `charge` is rolled back together with any event it would emit, so the failure is recorded by `flag_failed_charge`, which proves on chain that the charge would fail right now. The event fires once per run of failures: further flags are no-ops until a successful `charge` clears the run, after which the next failure notifies again. `merchant` is a topic so a merchant's dunning service can subscribe to its own failures with a single topic filter.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose charge failed. |
| `merchant` | `Address` | yes | Merchant owed the charge; the topic a dunning service filters on. |
| `subscriber` | `Address` | yes | Subscriber whose vault could not cover the charge. |
| `plan_id` | `u64` |  | Plan the mandate bills against. |
| `token` | `Address` |  | Token the charge is denominated in. |
| `amount` | `i128` |  | Amount the charge needed: the mandate's frozen price. |
| `due_at` | `u64` |  | Unix seconds the charge fell due (`next_charge`). |
| `failed_at` | `u64` |  | Unix seconds the failure was flagged. |
| `charges_made` | `u32` |  | Charges settled so far under this mandate. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ChargeReceipt` (`charge_receipt`)

Detailed receipt for a successful charge. Emitted on every successful `charge` and for each mandate settled by `charge_batch`, alongside `Charged`. The amounts add up exactly: `gross_amount == protocol_fee + keeper_tip + referral + merchant_net`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the charged mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber debited. |
| `merchant` | `Address` | yes | Account of the merchant credited. |
| `token` | `Address` |  | SEP-41 token the amounts are denominated in. |
| `gross_amount` | `i128` |  | Total amount debited from the subscriber, including fee, tip and referral. |
| `protocol_fee` | `i128` |  | Protocol fee deducted from `gross_amount`. |
| `keeper_tip` | `i128` |  | Tip paid to the keeper out of the merchant share. |
| `referral` | `i128` |  | Referral share paid to the referrer out of the merchant share, 0 when the mandate has no referrer. |
| `merchant_net` | `i128` |  | Net amount the merchant receives: `gross_amount` minus fee, keeper tip and referral. |
| `vault_balance_remaining` | `i128` |  | Subscriber's vault balance in `token` after this charge settled. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ChargeSkipped` (`charge_skipped`)

Emitted by `charge_batch` for each due mandate it could not settle (#229), so a dashboard can tell why revenue did not arrive. A failed `charge` returns an error, which rolls back every event it would emit, so only the batch, which carries on past a failure, can report one. A mandate that is not due, has ended or does not exist is not reported. Topics mirror `ChargeFailed`, so one filter on `merchant` or `subscriber` catches both.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the due mandate that was not charged. |
| `merchant` | `Address` | yes | Merchant owed the charge. |
| `subscriber` | `Address` | yes | Subscriber who would have been debited. |
| `plan_id` | `u64` |  | Plan the mandate bills against. |
| `token` | `Address` |  | Token the charge is denominated in. |
| `amount` | `i128` |  | Amount the charge would have debited, with any discount or reported usage applied. |
| `due_at` | `u64` |  | Unix seconds the charge fell due (`next_charge`). |
| `reason` | `crate::types::SkipReason` |  | Why the charge was skipped. |
| `error_code` | `u32` |  | The `Error` code `charge_batch` returns for this mandate. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ChargeUpcoming` (`charge_upcoming`)

Emitted ahead of a recurring charge, at most once per billing cycle, when the mandate's plan has a pre-charge notice window (#437). The subscription contract cannot run on a timer, so a keeper or indexer triggers it with `notify_upcoming_charge` once the window opens; the backend listens for it to warn the subscriber before the debit. Topics mirror `ChargeFailed` so one filter on `merchant` or `subscriber` catches both the warning and a later failure.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate about to be charged. |
| `merchant` | `Address` | yes | Merchant that will be paid. |
| `subscriber` | `Address` | yes | Subscriber who will be debited; the topic a notification service filters on. |
| `plan_id` | `u64` |  | Plan the mandate bills against. |
| `token` | `Address` |  | Token the charge is denominated in. |
| `amount` | `i128` |  | Amount `charge` would debit if settled now: the frozen price with any active discount applied, or the usage reported so far for a metered mandate. |
| `due_at` | `u64` |  | Unix seconds the charge falls due (`next_charge`). |
| `notice_ledgers` | `u32` |  | The plan's notice window, in ledgers, when the notice was emitted. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Charged` (`charged`)

Emitted when a mandate charge is successfully executed.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the charged mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber debited. |
| `merchant` | `Address` | yes | Account of the merchant credited. |
| `token` | `Address` |  | SEP-41 token that `amount`, `fee` and `tip` are denominated in. Without it an indexer must join on the mandate to total revenue per token, and cannot do so from events alone. |
| `amount` | `i128` |  | Merchant share after the protocol fee and the keeper tip. |
| `fee` | `i128` |  | Protocol fee deducted. |
| `tip` | `i128` |  | Paid to `keeper` out of the merchant share. The subscriber's total debit is `amount + fee + tip` exactly as it was before tips existed. |
| `keeper` | `Address` |  | Account that settled this charge and received the tip. |
| `charges_made` | `u32` |  | Total number of charges completed under this mandate. |
| `next_charge` | `u64` |  | Unix timestamp when the next charge falls due. |
| `referral` | `i128` |  | Referral share paid to `referrer` out of the merchant's share, 0 when the mandate has no referrer. |
| `referrer` | `Option<Address>` |  | Account paid the referral share, if any. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `CommittedRevenueChanged` (`committed_revenue_changed`)

Emitted when a plan's committed revenue per period changes. This allows dashboards to track MRR/ARR on-chain without scanning all mandates.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `plan_id` | `u64` | yes | ID of the plan whose committed revenue changed. |
| `merchant` | `Address` | yes | Merchant owning the plan. |
| `token` | `Address` |  | Token the plan is denominated in. |
| `new_committed` | `i128` |  | New committed amount per period. |
| `period` | `u64` |  | Billing period in seconds. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ContractUpgraded` (`contract_upgraded`)

Emitted when the admin replaces this contract's wasm. Persistent state is untouched by an upgrade; the new code reads the keys the old code wrote. Named `ContractUpgraded` because `Upgraded` is already taken by the mandate-plan upgrade event above.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes |  |
| `new_wasm_hash` | `BytesN<32>` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DiscountAttached` (`discount_attached`)

Emitted when a merchant attaches a discount to a mandate (#37).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate receiving the discount. |
| `merchant` | `Address` | yes | Merchant who attached the discount. |
| `discount_bps` | `u32` |  | Discount in basis points of the mandate's amount (e.g. 1000 = 10% off). |
| `discount_charges` | `u32` |  | Number of charges for which the discount applies. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DisputeOpened` (`dispute_opened`)

Emitted when a subscriber flags a charge under a mandate as disputed (#483). While the dispute is open the mandate cannot be charged.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate under dispute. |
| `subscriber` | `Address` | yes | Subscriber who opened the dispute. |
| `merchant` | `Address` | yes | Merchant that has to answer it. |
| `amount` | `i128` |  | Disputed amount, recorded as held pending resolution. |
| `opened_at` | `u64` |  | Unix seconds the dispute was opened. |
| `resolve_by_ledger` | `u32` |  | Last ledger in which the merchant may resolve it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DisputeResolved` (`dispute_resolved`)

Emitted when a dispute is closed, by the merchant or by its timeout (#483).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose dispute closed. |
| `subscriber` | `Address` | yes | Subscriber of the mandate. |
| `outcome` | `DisputeOutcome` |  | How the dispute closed. |
| `refunded` | `i128` |  | Amount the merchant refunded. `0` when it refunded nothing or the dispute timed out; a timeout cannot move the merchant's funds. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DisputeTimeoutChanged` (`dispute_timeout_changed`)

Emitted when the admin changes the dispute resolution timeout (#483).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that made the change. |
| `ledger_count` | `u32` |  | New timeout in ledgers. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ExtraChargeCapChanged` (`extra_charge_cap_changed`)

Emitted when a subscriber sets, changes or revokes the one-off charge cap.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose one-off authorization changed. |
| `subscriber` | `Address` | yes | Subscriber who authorized the one-off charge. |
| `cap` | `i128` |  | Maximum amount authorized, or 0 when revoked. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ExtraCharged` (`extra_charged`)

Emitted when a mandate's one-time additional charge settles successfully.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the charged mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber debited. |
| `merchant` | `Address` | yes | Account of the merchant credited. |
| `token` | `Address` |  | Token used for the one-off charge. |
| `amount` | `i128` |  | Total additional amount debited from the subscriber. |
| `merchant_amount` | `i128` |  | Merchant's net share after fees, keeper tip and referral. |
| `fee` | `i128` |  | Protocol fee deducted. |
| `tip` | `i128` |  | Keeper tip paid out of the merchant's share. |
| `keeper` | `Address` |  | Keeper who settled the one-off charge. |
| `referral` | `i128` |  | Referral share paid out of the merchant's share. |
| `referrer` | `Option<Address>` |  | Account paid the referral share, if any. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `FeeActivated` (`fee_activated`)

Emitted when a scheduled protocol fee is written as the current fee (#426), by the first new mandate, `activate_fee` or `set_fee_bps` call at or after `effective_at`. Existing mandates keep the fee they were opened with.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `old_fee_bps` | `u32` |  | Previous protocol fee in basis points. |
| `new_fee_bps` | `u32` |  | New protocol fee in basis points. |
| `effective_at` | `u64` |  | Ledger sequence from which the new fee applies. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `FeePending` (`fee_pending`)

Emitted when the admin schedules a protocol fee change (#426). A later `FeePending` replaces an earlier one that has not taken effect.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin account that scheduled the change. |
| `old_fee_bps` | `u32` |  | Protocol fee in basis points in force until `effective_at`. |
| `new_fee_bps` | `u32` |  | Protocol fee in basis points from `effective_at` on. |
| `effective_at` | `u64` |  | First ledger sequence at which the new fee applies. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `GracePeriodStarted` (`grace_period_started`)

Emitted when a mandate enters its grace period after a failed charge (#469). The grace period starts when `mark_past_due` moves a due, unpaid mandate to `PastDue` and the mandate has a non-zero frozen grace window. A successful `charge` before `expires_at` restores `Active`; otherwise the mandate is cancelled once the window closes.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate in its grace period. |
| `merchant` | `Address` | yes | Merchant owed the missed charge. |
| `subscriber` | `Address` | yes | Subscriber who can still top up and settle the charge. |
| `past_due_since` | `u64` |  | Unix seconds when the mandate was marked past due. |
| `grace_period_secs` | `u64` |  | Frozen grace window in seconds. Zero never emits this event. |
| `expires_at` | `u64` |  | Unix seconds when the grace period ends and cancellation is allowed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateActivated` (`mandate_activated`)

Emitted once, on the first settled charge of a mandate created with a future activation ledger (#508). Mandates created without one are active from creation and never emit this event.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the activated mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber. |
| `start_ledger` | `u32` |  | Ledger sequence at which the mandate was scheduled to activate. |
| `ledger` | `u32` |  | Ledger sequence in which the activating charge settled. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateCancelled` (`mandate_cancelled`)

Emitted for each mandate cancelled without its subscriber asking, because its plan is gone (#428).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the cancelled mandate. |
| `subscriber` | `Address` | yes | Subscriber of the mandate. |
| `plan_id` | `u64` | yes | Plan the mandate was on. |
| `reason` | `Symbol` |  | Why it was cancelled. Always `plan_deleted` today. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateCompleted` (`mandate_completed`)

Emitted when a mandate reaches its maximum allowed charges and completes.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the completed mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber. |
| `charges_made` | `u32` |  | Total number of charges executed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateDeleted` (`mandate_deleted`)

Emitted when a subscriber deletes a cancelled or completed mandate, removing its record from storage and permanently tombstoning its ID (#368).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the deleted and tombstoned mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber who deleted the mandate. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateEnded` (`mandate_ended`)

Emitted when the merchant ends a mandate, for example because it stopped offering the service. The mandate is cancelled exactly as if the subscriber had cancelled it; the event records who did it.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the ended mandate. |
| `merchant` | `Address` | yes | Merchant who ended the mandate. |
| `subscriber` | `Address` |  | Subscriber whose mandate was ended. |
| `charges_made` | `u32` |  | Total number of charges completed before ending. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateExpiring` (`mandate_expiring`)

Structured notification (#486): emitted when a settled charge leaves its mandate with no further charge possible, so the mandate expires. A capped mandate reaches this on the charge that meets its `max_charges` or its `max_total`; `MandateCompleted` records the same settlement, and both ride in the same transaction. An off-chain system that renews subscribers or keeps a dunning list can act on this one event instead of recomputing every mandate's remaining schedule. Open-ended mandates never emit it.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate that expires. |
| `subscriber` | `Address` | yes | Subscriber who will not be charged again under this mandate. |
| `merchant` | `Address` | yes | Merchant that stops receiving charges under this mandate. |
| `plan_id` | `u64` |  | Plan the mandate billed against. |
| `token` | `Address` |  | Token the mandate billed in. |
| `charges_made` | `u32` |  | Charges settled under the mandate, including this final one. |
| `last_charge` | `u64` |  | Unix seconds of the final settled charge. |
| `max_charges_reached` | `bool` |  | `true` when the mandate ended at its charge cap, `false` when it ended at its spend cap. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateTransferred` (`mandate_transferred`)

Emitted when a mandate's ownership moves from one subscriber to another via `propose_mandate_owner` / `accept_mandate_owner`, or in one call via `transfer_mandate` (#471). Future charges are debited from the new subscriber's vault; the mandate's history, its frozen terms and the merchant index are unchanged. An unused one-off charge authorization does not carry over. Preceded by a `MandateUpdated` with the full mandate.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the transferred mandate. |
| `old_subscriber` | `Address` | yes | Subscriber the mandate moved away from. |
| `new_subscriber` | `Address` |  | Subscriber the mandate moved to. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateUpdated` (`mandate_updated`)

Emitted after every state change to a mandate, carrying a complete snapshot of the mandate so indexers do not have to reconstruct state or risk drift from missed intermediate events.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Id of the updated mandate. |
| `mandate` | `crate::types::Mandate` |  | Complete snapshot of the mandate after update. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MandateUpgraded` (`mandate_upgraded`)

Emitted when a subscriber upgrades a mandate onto another plan via `upgrade_mandate` (or `upgrade`). `credit` is the prorated credit collected for the unused part of the current billing period and applied to the new plan. It is zero for a downgrade or when the prorated share truncates to zero. `credit_amount` carries the same value for consumers that name the field in full.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the upgraded mandate. |
| `subscriber` | `Address` | yes | Subscriber who upgraded. |
| `merchant` | `Address` | yes | Merchant receiving payment under the mandate. |
| `old_plan_id` | `u64` |  | Previous plan ID. |
| `new_plan_id` | `u64` |  | New plan ID. |
| `old_amount` | `i128` |  | The price the mandate paid per period before the upgrade. |
| `new_amount` | `i128` |  | The price the mandate pays per period from the upgrade on. |
| `credit` | `i128` |  | Prorated credit collected now and applied to the new plan. |
| `credit_amount` | `i128` |  | Same value as `credit`, named in full. |
| `period` | `u64` |  | The new plan's period, in seconds. |
| `next_charge` | `u64` |  | When the next charge falls due. The upgrade does not move it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MarkedPastDue` (`marked_past_due`)

Emitted when a mandate transitions into the `PastDue` state (#34).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate that is past due. |
| `merchant` | `Address` | yes | Merchant owed the missed charge. |
| `subscriber` | `Address` | yes | Subscriber whose vault balance was insufficient. |
| `past_due_since` | `u64` |  | Unix seconds when the mandate was marked past due. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MaxChargesChanged` (`max_charges_changed`)

Emitted when a subscriber changes the charge cap of their own open mandate. The mandate keeps its id and history; only the limit moves.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes |  |
| `subscriber` | `Address` | yes |  |
| `max_charges` | `u32` |  | New cap. 0 means the mandate is now open-ended. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `OperatorChanged` (`operator_changed`)

Emitted when the admin sets, replaces or removes the operator (#424).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin account that made the change. |
| `operator` | `Option<Address>` |  | New operator, or `None` when the role was removed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PartialCharge` (`partial_charge`)

Emitted with `Charged` when a charge settles for less than the full price because the vault could not cover it and the plan allows that (#429).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the charged mandate. |
| `subscriber` | `Address` | yes | Account that was billed. |
| `merchant` | `Address` | yes | Merchant of the mandate. |
| `token` | `Address` |  | Token the charge was settled in. |
| `amount_due` | `i128` |  | Full amount that was due for the cycle. |
| `amount_billed` | `i128` |  | Amount actually debited from the subscriber, fee and tips included. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PastDueExpired` (`past_due_expired`)

Emitted when a past-due mandate is cancelled after the grace period (#34). Published by `expire_past_due`, and also by `mark_past_due` or `flag_failed_charge` when the frozen grace window has already elapsed (#469). It is followed by `Cancelled`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the cancelled mandate. |
| `subscriber` | `Address` | yes | Subscriber whose mandate was cancelled. |
| `past_due_since` | `u64` |  | Unix seconds when the mandate was first marked past due. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PauseChanged` (`pause_changed`)

Emitted when a mandate is paused or resumed.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose pause status changed. |
| `subscriber` | `Address` | yes | Account of the subscriber. |
| `paused` | `bool` |  | Whether the mandate is now paused (`true`) or resumed (`false`). |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PauseExpired` (`pause_expired`)

Emitted when a mandate's pause exceeds its merchant-set maximum and the mandate is cancelled by `expire_pause`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the expired mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber. |
| `max_pause_secs` | `u64` |  | Maximum pause length in seconds that was exceeded. |
| `paused_at` | `u64` |  | Timestamp at which the pause began. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ProtocolPauseChanged` (`protocol_pause_changed`)

Emitted when the admin pauses or resumes the protocol (#285). Only emitted when the switch actually changes, so an indexer can treat every event as a transition.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin account that flipped the switch. |
| `paused` | `bool` |  | `true` when the protocol is now paused, `false` when it resumed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ProtocolPaused` (`protocol_paused`)

Emitted when the admin stops new mandates from being created (#425). Existing mandates are unaffected.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin account that paused mandate creation. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ProtocolUnpaused` (`protocol_unpaused`)

Emitted when the admin allows new mandates again (#425).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin account that resumed mandate creation. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ReferralPaid` (`referral_paid`)

Emitted when a referral share is paid out to a referrer on a successful charge (#364).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the charged mandate. |
| `referrer` | `Address` | yes | Account receiving the referral reward. |
| `token` | `Address` |  | SEP-41 token the reward was paid in. |
| `amount` | `i128` |  | Amount paid to the referrer out of the merchant share. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Refunded` (`refunded`)

A merchant refunded part of what it collected for a mandate. The event links the refund to the mandate, so both sides can prove a refund from chain data alone. `refunded_total` is the running total refunded on this mandate, which is what the contract caps at the merchant's receipts.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the refunded mandate. |
| `subscriber` | `Address` | yes | Subscriber who received the refund. |
| `merchant` | `Address` | yes | Merchant who issued the refund. |
| `amount` | `i128` |  | Refund amount transferred in this operation. |
| `refunded_total` | `i128` |  | Cumulative amount refunded on this mandate so far. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `SeatsChanged` (`seats_changed`)

Emitted when a subscriber changes the seat count on their mandate. The new seat count takes effect from the next charge; no money moves at the time this event is emitted.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose seat count changed. |
| `subscriber` | `Address` | yes | Subscriber who made the change. |
| `old_seats` | `u32` |  | Seat count before the change. |
| `new_seats` | `u32` |  | Seat count after the change, effective from the next charge. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `SpendLimitChanged` (`spend_limit_changed`)

Emitted when a subscriber sets, changes or clears the rolling spending limit of a mandate (#480).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate whose limit changed. |
| `subscriber` | `Address` | yes | Subscriber who set the limit. |
| `amount` | `i128` |  | New ceiling per window, or `0` when the limit was cleared. |
| `window_ledgers` | `u32` |  | New window length in ledgers, or `0` when the limit was cleared. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `SpendLimitReached` (`spend_limit_reached`)

Emitted when a settled charge brings a mandate's rolling-window spend to its ceiling (#480). A charge that would go past the ceiling is rejected with `SpendLimitExceeded`, and the rejection rolls back the `SpendLimitReached` it would have published, so this event marks the charge that landed exactly on the limit. The next charge is refused until the window rolls over.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate that reached its window ceiling. |
| `subscriber` | `Address` | yes | Subscriber of the mandate. |
| `amount` | `i128` |  | The window ceiling. |
| `spent` | `i128` |  | Total settled inside the window, equal to `amount`. |
| `window_start_ledger` | `u32` |  | Ledger sequence at which the current window opened. |
| `window_ledgers` | `u32` |  | Window length in ledgers. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Subscribed` (`subscribed`)

Emitted when a subscriber opens a new mandate against a plan.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | Unique identifier of the newly created mandate. |
| `subscriber` | `Address` | yes | Account of the subscriber. |
| `merchant` | `Address` | yes | Account of the merchant. |
| `plan_id` | `u64` |  | ID of the plan subscribed to. |
| `amount` | `i128` |  | Amount charged per billing period. |
| `period` | `u64` |  | Billing period in seconds. |
| `next_charge` | `u64` |  | Unix timestamp when the first charge is due. |
| `max_charges` | `u32` |  | 0 means open-ended. Carried in the event so indexers do not have to make a follow-up contract read to learn a mandate's spend cap. |
| `max_total` | `i128` |  | 0 means open-ended. |
| `fee_bps` | `u32` |  | The fee rate frozen into this mandate, for the same reason. |
| `keeper_bps` | `u32` |  | The keeper tip frozen into this mandate, for the same reason. |
| `referrer` | `Option<Address>` |  | The referrer frozen into this mandate, if any. |
| `referral_bps` | `u32` |  | The referral rate frozen into this mandate, in basis points of the merchant's share. |
| `minimum_commitment` | `u32` |  | Minimum number of billing periods frozen into this mandate. |
| `start_ledger` | `Option<u32>` |  | First ledger sequence at which the mandate may be charged (#508), or `None` when the mandate is active from creation. |
| `trial_period_secs` | `u64` |  | Free trial length in seconds frozen from the plan (#217). `0` means no trial, so `next_charge` equals the start time. |
| `setup_fee` | `i128` |  | One-time setup fee frozen from the plan (#217), added to the first charge. `0` means none. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `SubscribedMany` (`subscribed_many`)

Emitted when a batch of mandates is opened in a single call by `subscribe_many`. One event is emitted per batch, after every mandate in the batch has been created, so indexers can correlate the individual `Subscribed` events with the batch that produced them.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `subscriber` | `Address` | yes | Account of the subscriber who authorized the batch. |
| `mandate_ids` | `soroban_sdk::Vec<u64>` |  | IDs of the mandates created, in the same order as the requested plans. |
| `plan_ids` | `soroban_sdk::Vec<u64>` |  | IDs of the plans subscribed to, in request order. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Upgraded` (`upgraded`)

Emitted when a subscriber moves a mandate onto a different plan. `charged` is the prorated difference collected for the part of the current period that was still ahead; it is zero for a downgrade, which takes effect at the next charge and never refunds anything. The event carries the old and the new terms so an indexer can show the change without a follow-up contract read.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the upgraded mandate. |
| `subscriber` | `Address` | yes | Subscriber who upgraded. |
| `merchant` | `Address` | yes | Merchant receiving payment under the mandate. |
| `old_plan_id` | `u64` |  | Previous plan ID. |
| `new_plan_id` | `u64` |  | New plan ID. |
| `old_amount` | `i128` |  | The price the mandate paid per period before the upgrade. |
| `new_amount` | `i128` |  | The price the mandate pays per period from the upgrade on. |
| `charged` | `i128` |  | Difference collected now, prorated and rounded down. Zero for a downgrade. |
| `period` | `u64` |  | The new plan's period, in seconds. |
| `next_charge` | `u64` |  | When the next charge falls due. The upgrade does not move it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `UsageReported` (`usage_reported`)

Emitted when a merchant reports metered usage for a mandate (#35).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `mandate_id` | `u64` | yes | ID of the mandate for which usage was reported. |
| `merchant` | `Address` | yes | Merchant reporting the usage. |
| `amount` | `i128` |  | Amount of usage reported for the current billing period. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

## Vault

Source: [`contracts/vault/src/events.rs`](../contracts/vault/src/events.rs)

### `ContractUpgraded` (`contract_upgraded`)

Emitted when the admin replaces this contract's wasm. Persistent state is untouched by an upgrade; the new code reads the keys the old code wrote.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes |  |
| `new_wasm_hash` | `BytesN<32>` |  |  |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `CooldownWithdrawal` (`cooldown_withdrawal`)

Emitted alongside `Withdraw` when a subscriber takes their full balance back within the cooldown that follows a deposit (#430).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account that withdrew the funds. |
| `token` | `Address` | yes | Token contract address of the withdrawn asset. |
| `amount` | `i128` |  | Amount returned: the full balance, with no fee taken. |
| `released_reserves` | `i128` |  | Part of `amount` that was reserved for mandates and got released. |
| `cooldown_ends_at` | `u32` |  | Ledger sequence at which the cooldown would have ended. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Debit` (`debit`)

Emitted when the subscription contract debits a subscriber to pay a merchant.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account debited. |
| `token` | `Address` | yes | Token contract address of the debited asset. |
| `to` | `Address` | yes | Recipient address receiving the tokens. |
| `amount` | `i128` |  | Amount transferred to the recipient. |
| `balance` | `i128` |  | Remaining spendable balance of the subscriber for this token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DelegatedDeposit` (`delegated_deposit`)

Emitted when a subscriber's designated operator (for example a custody wallet) deposits into the subscriber's vault balance on their behalf (#431). `operator` is the account whose tokens moved and whose authorization was required; `subscriber` owns the credited balance.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `operator` | `Address` | yes | Designated operator that paid for the deposit. |
| `subscriber` | `Address` | yes | Subscriber whose balance was credited. |
| `token` | `Address` | yes | Token contract address of the deposited asset. |
| `amount` | `i128` |  | Amount of tokens deposited. |
| `balance` | `i128` |  | Updated balance of the subscriber for this token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Deposit` (`deposit`)

Emitted when a subscriber funds their vault balance.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account that deposited the funds. |
| `token` | `Address` | yes | Token contract address of the deposited asset. |
| `amount` | `i128` |  | Amount of tokens deposited. |
| `balance` | `i128` |  | Updated spendable balance of the subscriber for this token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DepositCapSet` (`deposit_cap_set`)

Emitted when the admin sets the per-token deposit cap of a subscriber.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account whose deposit cap was updated. |
| `token` | `Address` | yes | Token contract address subject to the cap. |
| `cap` | `i128` |  | The new cap. Zero means unlimited. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `DustSwept` (`dust_swept`)

Emitted alongside `Withdraw` when a subscriber sweeps a sub-threshold leftover balance back to themselves with `sweep_dust` (#206). The `Withdraw` carries the movement for balance indexers; this records the threshold the caller accepted as dust.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account that swept the dust. |
| `token` | `Address` | yes | Token contract address of the swept asset. |
| `amount` | `i128` |  | Amount of tokens swept: the whole unreserved balance. |
| `threshold` | `i128` |  | Threshold the caller passed; `amount` never exceeds it. |
| `balance` | `i128` |  | Remaining balance of the subscriber for this token: whatever stays reserved for mandates. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `EmergencyWithdraw` (`emergency_withdraw`)

Emitted when the vault admin releases all per-mandate reserves for a subscriber via `emergency_withdraw` (#341).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `subscriber` | `Address` | yes | Subscriber whose per-mandate reserves were released. |
| `amount` | `i128` |  | Sum of released reserves across all mandates for the token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `LargeWithdrawalThresholdSet` (`large_withdrawal_threshold_set`)

Emitted when the admin changes the amount above which a withdrawal needs the subscriber's co-signer (#433).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that changed the threshold. |
| `threshold` | `i128` |  | The new threshold in each token's smallest unit; 0 disables it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `LowBalance` (`low_balance`)

Emitted after a charge that leaves a subscriber's balance below the threshold they set (#472), so a keeper or frontend can prompt a deposit. Emitted once per charge, after its `Debit` events, and again on every later charge that still leaves the balance below the threshold. Withdrawals never emit it. Carries only the deficit, to leave room for a full `charge_batch` under the network's per-transaction event limit. The balance is in the `Debit` just before it, and the threshold is that balance plus `deficit`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Subscriber whose balance is low. |
| `token` | `Address` | yes | Token the balance is held in. |
| `deficit` | `i128` |  | Deposit needed to reach the threshold again: `threshold - balance`. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `LowBalanceThresholdSet` (`low_balance_threshold_set`)

Emitted when a subscriber sets, changes or removes the balance below which their charges raise a `LowBalance` alert (#472).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Subscriber whose threshold changed. |
| `token` | `Address` | yes | Token the threshold applies to. |
| `threshold` | `i128` |  | New threshold, in the token's smallest unit. 0 disables the alert. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `MinBalanceSet` (`min_balance_set`)

Emitted when the admin changes the minimum balance a `withdraw` or `withdraw_to` must leave behind (#432).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that changed the setting. |
| `min` | `i128` |  | New minimum, in the token's smallest unit. 0 disables it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `OperatorSet` (`operator_set`)

Emitted when a subscriber designates, replaces or removes the operator allowed to `deposit_for` them (#431).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `subscriber` | `Address` | yes | Subscriber whose operator changed. |
| `operator` | `Option<Address>` |  | New operator, or `None` when the subscriber removed it. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `PausedEvent` (`paused_event`)

Emitted when the admin activates the emergency pause (#204). While paused, debits are blocked but subscriber withdrawals stay allowed.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that activated the pause. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `RecoveryCancelled` (`recovery_cancelled`)

Emitted when the current vault owner cancels a pending recovery during its delay (#506).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `owner` | `Address` | yes | Owner that cancelled the pending recovery. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `RecoveryCompleted` (`recovery_completed`)

Emitted when a pending recovery completes its delay and moves vault ownership to the recovered address (#506).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `old_owner` | `Address` | yes | Vault owner before the recovery completed. |
| `new_owner` | `Address` | yes | New vault owner after the recovery completed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `RecoveryInitiated` (`recovery_initiated`)

Emitted when the configured recovery addresses start transferring vault ownership (#506). The change does not happen yet: `execute_after` is the Unix timestamp after which `complete_recovery` may apply it, and the current owner may cancel in the meantime.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `owner` | `Address` | yes | Current vault owner at the time the recovery started. |
| `new_owner` | `Address` | yes | Address that will become the vault owner when the recovery completes. |
| `execute_after` | `u64` |  | Unix timestamp in seconds after which the recovery can complete. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `ReserveSet` (`reserve_set`)

Emitted when a subscriber sets, changes or releases the reserve earmarked for one mandate (#295). `amount` is the mandate's new reserve (0 means released) and `reserved_total` the subscriber's total reserve for the token afterwards, so an indexer can track both without a contract read. A debit that draws a reserve down does not emit this event; its `Debit` already reports the movement, and `reserved` returns the remainder.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Subscriber whose balance is earmarked. |
| `token` | `Address` | yes | Token the reserve is denominated in. |
| `mandate_id` | `u64` | yes | Mandate the reserve is earmarked for. |
| `amount` | `i128` |  | New reserve for this mandate. 0 means the reserve was released. |
| `reserved_total` | `i128` |  | Total reserved by `user` in `token` across all mandates afterwards. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `SnapshotIntervalSet` (`snapshot_interval_set`)

Emitted when the admin changes how often balance snapshots are taken (#481). 0 disables snapshots; snapshots already taken stay readable until they expire.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that changed the setting. |
| `interval_ledgers` | `u32` |  | New minimum ledgers between snapshots of one (user, token) balance. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `TokenAllowlistUpdated` (`token_allowlist_updated`)

Emitted when the admin replaces the vault's token allowlist (#421). An empty `tokens` list means every token is allowed.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that updated the allowlist. |
| `tokens` | `Vec<Address>` |  | Complete list of approved token addresses. Empty allows every token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `UnpausedEvent` (`unpaused_event`)

Emitted when the admin deactivates the emergency pause (#204), re-enabling debits.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `admin` | `Address` | yes | Admin that deactivated the pause. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `VaultTransfer` (`vault_transfer`)

Emitted when an owner moves funds between two vault contracts that share the same admin/owner (#485). The move is one atomic operation authorized once by `user`.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Owner whose balance moved; also the account that authorized the call. |
| `token` | `Address` | yes | Token contract address of the transferred asset. |
| `from_vault` | `Address` | yes | Vault contract the funds came from. |
| `to_vault` | `Address` | yes | Vault contract that received and credited the funds. |
| `amount` | `i128` |  | Amount of tokens moved. |
| `from_balance` | `i128` |  | Remaining balance of `user` in the source vault. |
| `to_balance` | `i128` |  | Updated balance of `user` in the destination vault. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `Withdraw` (`withdraw`)

Emitted when a subscriber pulls funds back out.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account that withdrew the funds. |
| `token` | `Address` | yes | Token contract address of the withdrawn asset. |
| `amount` | `i128` |  | Amount of tokens withdrawn. |
| `balance` | `i128` |  | Remaining spendable balance of the subscriber for this token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `WithdrawTo` (`withdraw_to`)

Emitted when a subscriber pulls funds out to a destination other than themselves. The subscriber authorizes the call; the destination does not need to.

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `user` | `Address` | yes | Account whose balance was debited. |
| `to` | `Address` | yes | Account that received the tokens. |
| `token` | `Address` | yes | Token contract address of the withdrawn asset. |
| `amount` | `i128` |  | Amount of tokens withdrawn. |
| `balance` | `i128` |  | Remaining spendable balance of the subscriber for this token. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |

### `WithdrawalCosignerSet` (`withdrawal_cosigner_set`)

Emitted when a subscriber designates, replaces or removes the co-signer whose signature their large withdrawals need (#433).

| Field | Type | Topic | Description |
| --- | --- | --- | --- |
| `subscriber` | `Address` | yes | Subscriber whose withdrawals the co-signer guards. |
| `cosigner` | `Option<Address>` |  | The new co-signer; `None` means the co-signer was removed. |
| `version` | `u32` |  | Layout version of this event, see `EVENT_SCHEMA_VERSION`. |
