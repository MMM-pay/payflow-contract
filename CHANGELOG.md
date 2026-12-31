#Changelog

All notable changes to the Payflow contracts. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/). Before 1.0, a minor version may
change the contract interface.

## Unreleased

### Fixed

- **`main` can be deployed again.** The subscription WASM was 192,419 bytes,
  over the network's 131,072-byte limit, but 109 KB of that was `///` comments
  that soroban-sdk embeds in the contract spec. `scripts/strip_spec_docs.py`
  packages a copy without them in `target/deploy/` (108,207 bytes, same code,
  same interface), and `deploy.sh`, `upgrade.sh`, `verify.sh`, CI and releases
  now use it. The size check fails, instead of warning, over the limit.
- `scripts/upgrade.sh` calls `upgrade_wasm`. It still called `upgrade`, which on
  the subscription contract now changes a mandate's plan.
- `scripts/seed.sh`, and so `scripts/demo.sh`, uses the current `create_plan` and
  `subscribe` arguments.

### Added

- **#480: rolling-window spending limits per mandate.** New subscriber entry
  point `set_spend_limit(subscriber, mandate_id, amount, window_ledgers)` sets
  the most one mandate may settle inside a window of ledgers; `amount = 0`
  clears it. A charge that would cross the ceiling is refused with
  `SpendLimitExceeded` (376) before the vault debit, and a settled charge that
  lands exactly on the ceiling emits `SpendLimitReached`. Setting a limit
  restarts the window. Views: `mandate_spend_limit`. Event:
  `SpendLimitChanged`. State lives in side keys `MandateSpendLimit` /
  `MandateSpendWindow`, so the shared `Mandate` layout is unchanged. This is
  per mandate and separate from the vault's per-`(user, token)` limit.
- **#483: dispute resolution.** New subscriber entry point `dispute_charge`
  flags a charge under a mandate: the disputed amount is recorded on chain and
  the mandate cannot be charged while the dispute is open. The merchant answers
  with `resolve_dispute(merchant, mandate_id, refund_amount)`, which refunds up
  to the disputed amount from its own wallet (counted against the same
  collected-revenue ceiling as `refund`) and reopens the mandate to charging.
  If it never answers, anyone may call `finalize_dispute` after the resolution
  timeout, which closes the dispute and cancels the mandate so no further
  charge can settle. The admin sets the timeout in ledgers with
  `set_dispute_timeout` (`dispute_timeout` reads it; default
  `DEFAULT_DISPUTE_TIMEOUT_LEDGERS`, ceiling `MAX_DISPUTE_TIMEOUT_LEDGERS`),
  and `mandate_dispute` reads an open dispute. Events: `DisputeOpened`,
  `DisputeResolved`, `DisputeTimeoutChanged`. State lives in the side key
  `MandateDispute`. New errors `MandateDisputed` (378), `NoOpenDispute` (379),
  `DisputeAlreadyOpen` (380), `DisputeNotExpired` (381),
  `InvalidDisputeTimeout` (382) and `NothingToDispute` (383).
- **#488: numeric fuzz tests.** `contracts/subscription/src/test_fuzz.rs` runs
  deterministic property loops over the fee split, proration and period
  arithmetic, including `0`, `1`, `i128::MAX`, `i128::MIN` and `u64::MAX`,
  asserting that shares add back up to the gross, proration never exceeds the
  price difference and a schedule either advances by one period or reports an
  overflow. No new dependency: the generator is a seeded xorshift.
- **#206: sweep dust below a threshold back to the owner.** New vault entry
  point `sweep_dust(user, token, threshold)` withdraws the whole unreserved
  balance in one call, but only while it is at most `threshold`; above that
  it refuses with the new error `BalanceAboveDustThreshold` (246) and moves
  nothing, so automated cleanup cannot exit a funded vault. Reserved funds
  stay behind, the minimum balance does not apply (as with `withdraw_all`),
  and the co-signer and rate-limit protections stay in force. Emits
  `DustSwept` followed by `Withdraw`. Regenerate bindings.

- **#216: schedule a plan to activate at a future ledger.** New merchant entry
  points `plan-registry:set_plan_activation_ledger(merchant, plan_id,
  Option<u32>)`, `plan_activation_ledger` and `plan_activated`, with event
  `PlanActivationSet`. `Some(ledger)` must be after the current sequence or
  the call fails with `InvalidActivationLedger` (144). Before that ledger the
  subscription contract rejects new sign-ups and upgrades with
  `PlanNotYetActive` (375); from the ledger on the plan is subscribable while
  active. Stored under `DataKey::PlanActivationLedger(id)` so `Plan` keeps its
  layout, and an older registry is read as having no schedule. Regenerate
  bindings.
- **#360: `next_charge_ledger` in mandate views.** `MandateTerms` (returned by
  `mandate_terms` and its new `mandate_info` alias) and `MandateSummary` now
  carry `next_charge_ledger: u32`, the estimated ledger at which `charge`
  would accept the next charge as due, from `next_charge` at
  `SECONDS_PER_LEDGER` (5) seconds a ledger. Regenerate bindings.
- **#214: a merchant can change a plan's subscriber cap after publishing it.**
  `create_plan` already took `max_subscribers`, but nothing could change it
  later. New merchant entry point `set_plan_max_subscribers` (`0` = unlimited)
  with event `PlanMaxSubscribersSet`. The subscription contract keeps enforcing
  the cap with `PlanFull` (334) on every sign-up route and on `upgrade`.
  Lowering the cap below the open count closes no mandate; it only stops new
  ones until enough have closed. `Plan` keeps its layout. Regenerate bindings.
- **#230: complete event reference.** [`docs/events.md`](docs/events.md) is
  generated from every contract's `events.rs` and now covers every typed
  event, including the previously missing `MerchantOwnershipProposed` and
  `MerchantPlanTransferred` and the new `PlanSoftDeleted`. The reference is
  linked from the README and from `docs/adding-events.md`. Regenerate it with
  `python3 scripts/generate-events-reference.py`.
- **#218: soft-delete a plan with a tombstone reason.**
  `plan-registry:soft_delete_plan(merchant, plan_id, reason)` retires a plan
  without removing it: `Plan.active` becomes `false` so new subscriptions fail
  with `PlanInactive`, the record, metadata and indexes stay readable, and
  open mandates keep charging through `plan_charge_terms`. The reason and the
  ledger it was retired at are stored under `DataKey::PlanTombstone(id)` and
  returned by `plan_tombstone(plan_id) -> Option<PlanTombstone>`; `set_plan_active`
  refuses to reactivate a soft-deleted plan and repeat soft deletes fail, both
  with the new error `PlanSoftDeleted` (143). An empty or over-long reason
  (above `MAX_TOMBSTONE_REASON_LEN` = 256 bytes) fails with
  `InvalidTombstoneReason` (142). Emits `PlanSoftDeleted { merchant, plan_id,
  reason }`. `delete_plan` remains the hard delete and now also removes the
  tombstone. Regenerate bindings.
- **#217: per-plan trial length and setup fee.** `PlanParams` gains
  `trial_period_secs` and `setup_fee` (defaults `0`). They are stored per plan
  under `PlanTrialPeriod(id)` and `PlanSetupFee(id)` so existing `Plan`
  records keep decoding. New merchant
  entry points `set_plan_trial_period`, `set_plan_setup_fee`,
  `plan_trial_period` and `plan_setup_fee`, with events `PlanTrialPeriodSet`
  and `PlanSetupFeeSet`; `PlanCreated` now carries both fields. A negative or
  overflow-inducing setup fee returns `InvalidSetupFee` (135). The
  subscription contract freezes both into each mandate at sign-up: the trial
  delays the first charge, and the setup fee is added to that first charge
  once. `Subscribed` carries both fields, and `mandate_trial_period` /
  `mandate_setup_fee` read the frozen values. Regenerate bindings.

### Security

- **#232: authorization fuzzing across every mutating entry point.** Each of
  `plan-registry`, `subscription` and `vault` now has a deterministic seeded
  fuzz test that calls every mutating function with no auth at all, with an
  unrelated signer, and (where the function acts on stored state) with an
  unrelated account in the role argument. Every call must be rejected. This
  is test-only hardening: no externally visible behaviour changes.
- **#234: the accepted-token list of a plan is capped.** `create_plan` and
  `create_plans` refuse a plan with more than `MAX_ACCEPTED_TOKENS` (10)
  entries with the new error `TooManyAcceptedTokens` (139), before writing
  anything. The duplicate check, the per-token index writes, `delete_plan`'s
  mandate scan and committed-revenue recomputation all walk that list, so a
  plan with an unbounded list could exhaust the resources of the calls that
  later read it. Plans stored before this change are unaffected. See
  [`SECURITY.md`](SECURITY.md).
- **#212: vault admin cannot move subscriber funds through any admin path.**
  `vault:set_subscription` is now one-time fixed wiring: once set, a second
  call fails with the new error `SubscriptionAlreadySet` (245), closing the
  admin repoint-to-a-draining-contract path. `credit_from_vault` now pulls the
  tokens from the source vault with `transfer_in` and credits only after the
  exact amount arrives, closing the unbacked-credit path through a same-admin
  trusted vault; `transfer_between_vaults` pre-authorizes the destination's
  nested token transfer with `authorize_as_current_contract`. Added
  `admin_has_no_path_to_user_funds`, which exercises every admin entry point
  and asserts subscriber balances and vault token holdings do not move, plus
  regression tests for the fixed subscription pointer and unbacked peer
  credit. See the behaviour-change note in `SECURITY.md`; cross-vault vaults
  must be upgraded together.
- **#442: every entry point that takes an `Address` and returns a `Result`
  refuses the zero account (`GAAAA…WHF`) and zero contract (`CAAAA…BSC4`)
  addresses**, before any other check: `InvalidAddress` in the plan registry
  and subscription contracts, `ZeroAddress` in the vault (`set_token_allowed`
  keeps `InvalidAddress`). Optional addresses (`referrer`, plan `payout`,
  vault `operator`) and address lists are checked too. A plan whose payout is
  zero is now refused at creation instead of failing at its first charge. The
  shared check is `payflow_common::validate_address`.
  `plan-registry:__constructor` now returns `Result` so it can refuse a zero
  admin. Bare-value views (`balance`, `token_plans`, …) are unchanged: they
  write nothing and a zero address reads as empty.
- **#443: the vault never pays a user more than their own balance**, whatever
  the reserve bookkeeping says. A reserve stored before the `ReservedMandates`
  list existed (#295 → #396) survived a cooldown full exit; releasing it drove
  `reserved_total` negative and let the user withdraw, or be debited, other
  users' deposits. A mandate's reserve now never counts for more than the
  recorded total, the total is never stored negative, and debits and
  withdrawals refuse to leave a negative balance. Threat model:
  `docs/VAULT_SECURITY.md`.

### Changed

- **#444: `due_mandates` skips cancelled mandates without reading them.** A
  mandate's merchant-index position is recorded at sign-up
  (`DataKey::MandateMerchantSlot`), and cancelling it rewrites that slot as a
  `ClosedMerchantSlot`. `merchant_mandates` still lists it. Mandates opened
  before this change, and those cancelled by `cancel_page`, are read as
  before. **Forward-only:** once a slot is closed, older wasm cannot decode it,
  so do not roll the subscription contract back past this version.
- **#445: a pending mandate ownership transfer is one storage entry**
  (`PendingMandateTransfer` under `DataKey::PendingMandateOwner`) instead of
  two; proposals stored in the two-entry form are still accepted. Storage
  audit of `Mandate` and `Plan`: `docs/storage-layout.md`.

- **#426: fee changes are timelocked.** `subscription:set_fee_bps` is now
  `(admin, new_bps, effective_at)`, where `effective_at` is a ledger sequence at
  least `min_fee_delay` ledgers away. `__constructor` takes `min_fee_delay` as a
  new last argument (`MIN_FEE_DELAY` in `scripts/deploy.sh`, default 51840,
  about 72 hours); a contract upgraded in place uses that default. `FeeChanged`
  is replaced by `FeePending` and `FeeActivated`. New: `activate_fee`,
  `pending_fee`, `min_fee_delay`. Regenerate bindings.
- **#423: `version()` returns `name@semver`** on all three contracts, for
  example `payflow-subscription@1.0.0`. It used to return the bare semver, which
  `health().version` still does.
- **#430: `vault:__constructor` takes `cooldown_ledgers`** as a third argument
  (`COOLDOWN_LEDGERS` in `scripts/deploy.sh`, default 17280). Within that many
  ledgers of a deposit, `withdraw` of exactly the full balance releases the
  subscriber's reserves, ignores the minimum balance and emits
  `CooldownWithdrawal` before `Withdraw`. Views: `cooldown_ledgers`,
  `cooldown_ends_at`. A vault upgraded in place uses the default.
- **#429: `Plan`, `PlanParams` and `PlanChargeTerms` gained
  `allow_partial_charge`.** Upgrade the registry and subscription contracts
  together, and regenerate bindings. Plans stored before this field existed do
  not decode with the new code.
- **#431: `vault:deposit_for` is restricted to a designated operator.** A
  subscriber designates one operator (for example a custody wallet) with
  `set_operator(subscriber, Option<operator>)`; `deposit_for(operator,
  subscriber, token, amount)` now requires that operator's authorization and
  returns `NotOperator` for anyone else. The event is renamed from
  `DepositFor` to `DelegatedDeposit` (topics `operator`, `subscriber`,
  `token`). Integrators that funded arbitrary subscribers must have them
  designate an operator first; regenerate bindings.
- **#271: lean committed-revenue events.** Omit the previous committed amount
  from `CommittedRevenueChanged`; indexers derive it from their preceding
  projection. No contract state transitions or transfer amounts change.
  Event decoders must regenerate bindings; see `docs/event-payload-audit-271.md`.

### Added

- **#475: plan early termination fees.** Merchants can configure a per-plan
  `EarlyTerminationTerms { fee_amount, minimum_periods }` with
  `plan_registry:set_plan_early_termination(merchant, plan_id, fee_amount,
  minimum_periods)` and read it back with `plan_early_termination(plan_id)`
  (defaults to zero terms). The terms are frozen into each `Mandate` at
  subscribe time (`minimum_commitment`, `early_termination_fee`). Cancelling
  through `cancel`, `cancel_with_reason`, or `cancel_page` before the minimum
  commitment is met debits the fee from the subscriber's vault to the merchant
  via `debit_mandate` and emits `EarlyTerminationCharged`; the fee is waived
  once the commitment is met or when the plan sets zero terms.
- **#476: vault spending delegates.** `vault:set_delegate(owner, delegate)`
  appoints or replaces one spending agent per vault owner, `revoke_delegate`
  removes it, and `delegate(owner)` reads it back. The delegate can call
  `delegate_debit(delegate, owner, token, to, amount)` to pay third-party
  recipients from the owner's unreserved balance under the owner's existing
  spend limit; self/owner destinations are rejected and the delegate cannot
  withdraw or set reserves. Emits `DelegateSet` and `DelegateRevoked`.
- **#478: admin multisig for critical operations.** All three contracts add a
  per-contract M-of-N admin multisig bootstrapped by
  `configure_admin_signers(signers, threshold)` (up to 20 signers) with
  `admin_signers`, `admin_threshold`, `pending_admin_op`, and `next_admin_op_id`
  views. Signers propose operations with `propose_admin_op` and approve them
  with `approve_admin_op`; an operation executes when distinct approvals reach
  the threshold and emits `AdminOperationProposed`, `AdminOperationApproved`,
  and `AdminOperationExecuted`. Critical direct entry points
  (`set_fee_bps`, `set_protocol_paused`, `upgrade_wasm` in subscription;
  `upgrade_wasm` in plan-registry; `set_subscription`, `set_allowlist_enabled`,
  `set_token_allowed`, `set_deposit_cap`, `emergency_withdraw`, `upgrade_wasm`
  in vault) return `MultisigRequired` once signers are configured, preserving
  existing single-admin behaviour while unconfigured. Changing the signer set
  later must itself go through `AdminOperation::SetAdminSigners`.
- **#482: event schema versioning.** Every event struct across all three
  contracts now carries a trailing `version: u32` field stamped from
  `payflow_shared::EVENT_SCHEMA_VERSION` (currently `1`). New shared constant,
  updated event snapshots and spec XDR, and [`docs/event-versioning.md`](docs/event-versioning.md)
  documenting compatibility rules and the rollout path for future breaking
  layout changes.
- **#469: grace period before mandate cancellation on a failed charge.** A
  plan's grace window (`set_plan_grace_period`, frozen into each mandate at
  sign-up) now drives the past-due lifecycle instead of only the read view.
  `mark_past_due` emits the new `GracePeriodStarted` event with the frozen
  `grace_period_secs` and `expires_at` deadline. A successful `charge` before
  the deadline still restores `Active`; after it, `charge` and `charge_extra`
  fail with `MandatePastDue`, and a repeated `mark_past_due` or
  `flag_failed_charge` cancels the mandate automatically, emitting
  `PastDueExpired` and `Cancelled` (the same result as `expire_past_due`).
  Regenerate bindings for the new event.
- **#470: plan templates.** `plan-registry:create_plan_from_template(merchant,
  template_id, token, amount)` publishes a plan with the name, description,
  period and keeper tip of a stored template. New deployments start with
  `TEMPLATE_MONTHLY` (1, 30 days), `TEMPLATE_QUARTERLY` (2, 90 days) and
  `TEMPLATE_ANNUAL` (3, 365 days); the admin adds more with
  `create_plan_template`, which emits `PlanTemplateCreated`. Templates cannot be
  edited or removed. Views: `get_plan_template`, `next_plan_template_id`. New
  errors `TemplateNotFound` (140) and `TemplateIdOverflow` (141). **A registry
  upgraded in place has no templates**: its admin creates monthly, quarterly and
  annual, in that order, to get the same IDs.
- **#471: `subscription:transfer_mandate(subscriber, new_subscriber,
  mandate_id, subscriber_position)`** moves a mandate in one call that both
  parties sign; `propose_mandate_owner` / `accept_mandate_owner` remain for
  parties that cannot sign together. The mandate keeps its ID, charge history,
  schedule and terms. **Changed for both paths:** a transfer now also emits
  `MandateUpdated` before `MandateTransferred`, and revokes an unused one-off
  charge authorization (`set_extra_charge_cap`), which the new subscriber never
  gave.
- **#472: low-balance alerts.** `vault:set_low_balance_threshold(user, token,
  threshold)` stores a per-subscriber, per-token threshold (0 disables it) and
  emits `LowBalanceThresholdSet`; `low_balance_threshold` reads it. A charge that
  leaves the balance below it emits `LowBalance` with the `deficit` to deposit,
  after the charge's `Debit` events. Each alert adds 200 bytes of events, so a
  `charge_batch` of 4 in which every charge alerts can exceed the
  per-transaction event limit; the default batch still fits.
- **#486: `DEFAULT_CHARGE_BATCH` is now 2.** A charge that completes its
  mandate also emits `MandateExpiring`, so a default batch of 3 completing
  charges would exceed the network's 16 KiB per-transaction event limit. The
  new default of 2 fits even when every charge refers, completes and raises a
  low-balance alert; operators can still set a limit up to `MAX_CHARGE_BATCH`
  (4) for plain charges.
- **#473: `subscription:subscribe_batch(subscribers, plan_id, token,
  max_charges, max_total, referrer)`** opens up to `MAX_SUBSCRIBE_BATCH` (7)
  mandates on one plan in one transaction, all or none. Every subscriber
  authorizes the call. Emits `MandateUpdated` and `Subscribed` per mandate. New
  error `DuplicateSubscriber` (374); `EmptyBatch` and `BatchTooLarge` are reused.
- Interface follow-up for #470–#473: regenerate bindings; `payflow-backend`,
  `payflow-frontend` and `payflow-docs` need the new entry points and events.
- **#457: WASM size budgets in CI.** `ci/wasm_budgets.json` sets a byte budget
  per deployable contract, and the `wasm-size-budget` job fails when a build
  exceeds it. Raising a budget is an explicit, reviewed edit with a reason.
- **#458: nightly TypeScript bindings.** Every merge to `main` publishes
  `@mmm-pay/payflow-contracts@0.0.0-nightly.<sha>` under the `nightly`
  dist-tag, generated from that commit's contracts. Tagged releases are
  published as before.
- **#453: `docs/ARCHITECTURE.md`.** Contract overview and one sequence diagram
  of the full subscribe, charge and settle flow.
- **#454: `docs/INTEGRATION_FEE_COLLECTOR.md`.** How an external protocol
  receives a share of fees, with Rust and TypeScript examples.
- **subscription: `upgrade_mandate(subscriber, mandate_id, new_plan_id)`**
  returns the prorated credit and emits `MandateUpgraded` with `credit` and
  `credit_amount`. Adds the pure view `calculate_proration(old_amount,
  new_amount, old_period, next_charge, now)`. Regenerate bindings.
- **plan-registry: explicit plan tag aliases.** `set_plan_tags` emits
  `PlanTagsSet`, `plan_tags` reads a plan's tags, and `list_plans_by_tag`
  filters the catalogue. They use the same stored `categories` list as
  `set_plan_categories` and `list_plans`. Regenerate bindings.
- **subscription: full lifecycle integration test** covering plan creation,
  deposit-and-subscribe, charge after the due date, cancel, and withdrawal.
- **#481: vault balance snapshots.** The vault records a (user, token)
  balance snapshot when a balance is written and at least
  `snapshot_interval()` ledgers (default 17,280, about a day) have passed
  since that pair's last one; the admin retunes or disables it with
  `set_snapshot_interval(admin, interval_ledgers)` (event
  `SnapshotIntervalSet`, `InvalidSnapshotInterval` 234 above 30 days).
  `get_balance_at(user, token, ledger)` returns the newest snapshot at or
  before a ledger, and `balance_snapshot_at` also reports when it was
  taken; both return `None` when no snapshot reaches that far back.
  Snapshots live in temporary storage: entries older than 30 days are
  pruned, at most 64 are kept per pair, and an idle pair's history expires
  with its temporary entry. New storage keys `SnapshotIntervalLedgers`
  (instance) and `BalanceSnapshots` (temporary); regenerate bindings.
- **#479: plan expiry by ledger.** `plan-registry:set_plan_expiry(merchant,
  plan_id, Option<expiry_ledger>)` sets, moves or clears the ledger at
  which a plan stops accepting new subscribers (event `PlanExpirySet`;
  a past or current ledger is `InvalidExpiryLedger` 134). Read it with
  `plan_expiry_ledger` / `plan_expired`. Subscribing at or after the expiry
  fails with the subscription contract's new `PlanExpired` (373); mandates
  opened before it keep charging. The first successful `get_plan` at or
  after the expiry emits `PlanExpired` once — a rejected subscribe rolls
  back, announcement included, so it cannot carry the event. The expiry is
  a side key (`PlanExpiryLedger`, plus `PlanExpiryNotified`), not a `Plan`
  field, so stored plans still decode; `delete_plan` removes both.
  Interface change: the subscription contract's registry interface gains
  `plan_expiry_ledger` (an older registry is read as never expiring).
  Regenerate bindings.
- **#474: plan metadata hashes.** `plan-registry:set_plan_metadata(merchant,
  plan_id, PlanMetadata)` publishes SHA-256 hashes of a plan's off-chain
  name, description and image (each optional, fixed at 32 bytes); the owner
  may update them at any time and `plan_metadata(plan_id)` reads them back.
  Emits `PlanMetadataUpdated` with the complete new set. Stored under the
  side key `PlanMetadata`, not on `Plan`, so stored plans still decode;
  `delete_plan` removes it. Regenerate bindings.

- **#508: scheduled mandate activation (future start ledger).**
  `subscription:subscribe_at` takes a new `start_ledger: Option<u32>` argument
  after `start`. `None` keeps the old behaviour (active from creation);
  `Some(ledger)` stores the mandate's first chargeable ledger in
  `Mandate.start_ledger` and rejects a ledger earlier than the current ledger
  with `InvalidStart`. Before that ledger, `charge`, `charge_batch`,
  `charge_extra`, `flag_failed_charge` and `mark_past_due` fail with the new
  error `NotYetActive` (372), and `is_due`, `quote_charge`,
  `simulate_charge`, `due_mandates` and the commitment views treat the mandate
  as not active. On its first settled charge at or after `start_ledger`,
  `charge` and `charge_extra` emit the new `MandateActivated` event with the
  `mandate_id`, `subscriber`, `start_ledger` and settling `ledger`. The event
  fires once per mandate; mandates created without a `start_ledger` never
  emit it. `Mandate` and `Subscribed` gain `start_ledger`, and `subscribe_at`
  signatures and event decoders must be regenerated.
- **subscription: `ChargeReceipt` event.** Emitted on every successful `charge`
  and for each mandate settled by `charge_batch`, alongside `Charged`. Carries
  the gross amount debited, protocol fee, keeper tip, referral, merchant net
  and the subscriber's remaining vault balance, so `gross_amount ==
  protocol_fee + keeper_tip + referral + merchant_net`. Adds a `balance`
  read to the subscription-to-vault interface. Regenerate bindings.
- **#424: operator role on the subscription contract.** The admin appoints one
  with `set_operator(admin, operator)` and removes it with
  `remove_operator(admin)`; `operator()` reads it. The operator can call the new
  `charge_batch(operator, mandate_ids)` and `set_charge_batch_limit(operator,
  limit)`, and no admin entry point. A batch takes 3 mandates by default and at
  most 4, the most that fit in a transaction's event-size limit. `charge` stays
  permissionless.
- **#425: `subscription:pause_protocol(admin)` / `unpause_protocol(admin)`**
  stop new mandates only, with `ProtocolPaused` / `ProtocolUnpaused` events and
  the view `mandate_creation_paused()`. Existing mandates can still be charged
  and cancelled. `set_protocol_paused`, which also halts charges, is unchanged
  and independent.
- **#427: `subscription:quote_upgrade(mandate_id, new_plan_id)`** previews an
  upgrade as a `ProrationQuote`, using the same checks and math as `upgrade`.
- **#428: `plan-registry:delete_plan(merchant, plan_id)`** removes a plan and
  cancels its mandates through `subscription:cancel_plan_mandates`
  (`MandateCancelled`, reason `plan_deleted`). 25 mandates are scanned per
  transaction; when it returns non-zero, call the permissionless
  `subscription:cancel_deleted_plan_page(plan_id)` until that returns 0.
  Uncancelled mandates on a deleted plan cannot be charged meanwhile.
- **#429: partial charges.** With `set_plan_partial_charge`, `charge` bills
  what the vault can cover and emits `PartialCharge`. The shortfall is not
  carried over. Vault view: `debitable`.
- **#432: `vault:set_min_balance(admin, min)`.** `withdraw` and
  `withdraw_to` return `BelowMinBalance` when they would leave less than the
  admin-configured minimum (default 0, today's behaviour). `withdraw_all`
  remains the guaranteed full exit; debits are unaffected. Emits
  `MinBalanceSet`; read with `min_balance()`.
- **#434: plan categories.** `Plan`, `PlanParams` and `PlanListing` carry
  `categories: Vec<String>` (at most 5 tags of 1-32 ASCII letters, digits or
  hyphens). `create_plans` publishes them, `set_plan_categories` retags a
  plan (event `PlanCategoriesSet`), and `list_plans(start_id, limit,
  category)` lists plans filtered by tag. `Plan` gained a field, so the
  subscription contract and bindings must be upgraded together.
- **#437: pre-charge notices.** `plan-registry:set_plan_pre_charge_notice`
  sets how many ledgers before a charge subscribers may be warned (event
  `PlanPreChargeNoticeSet`). A keeper or indexer calls the permissionless
  `subscription:notify_upcoming_charge(mandate_id)` once that window opens; it
  emits `ChargeUpcoming` at most once per billing cycle.
  `can_notify_upcoming_charge` is the read-only check. Documented in the new
  events reference, `docs/events.md`.
- **CI: contract interface spec.** Each contract's spec JSON is generated in
  CI and committed under `spec/`. A PR that changes a contract interface
  without updating `spec/` fails CI, and the spec diff is shown in the job
  summary. Interface-changing PRs are labelled `interface-change`. Follow-up
  issues are needed in `payflow-backend`, `payflow-frontend` and
  `payflow-docs` to consume the published spec.
- **#237: upgrade storage-layout coverage (all contracts).** New tests write
  every persistent and instance value (plans and indexes, vault balances, caps,
  allowlist, spend limits, reserves and operation windows, mandates, indexes,
  grace and failed-charge keys, and pending admin proposals), upgrade the code,
  and assert every value still decodes with the current types. Each suite also
  asserts a rejected upgrade leaves storage and the upgrade history untouched.
- **#247: TTL refresh on access for hot mandate and plan keys.** Reading a
  mandate (`subscription`) or plan (`plan-registry`) now extends its persistent
  TTL when it is within a day of expiry, so entries that are used often but
  rarely written cannot expire mid-life. Vault mandate reserves are refreshed
  the same way. A fresh entry is untouched, so views remain side-effect free
  and no events or interface changes are involved.
- **#293: `subscription:simulate_charge(keeper, mandate_id)`.** A read-only
  preview returns the exact token, subscriber, payout, fee, keeper-tip and
  referral recipients and amounts, plus whether timing, caps, mandate status
  and configured pauses permit settlement. It does not require authorization
  or inspect vault funding.
- **#294: subscription resource-budget regression test.** A committed snapshot
  records CPU instructions and memory bytes for successful charge, missing
  keeper authorization, vault failure and charge simulation. CI fails when a
  measurement exceeds its baseline by more than 5%.
- **#343: feat(subscription): configurable charge retry window per plan.** Plans
  now support a `retry_window_ledgers` field that extends the charge window
  before a mandate is marked failed. A plan can set ledger-count window that
  is frozen into each mandate at sign-up, so later plan edits cannot shorten
  what an open mandate was promised. The window gates `flag_failed_charge` so
  failures inside the window are refused with `Error::RetryWindowActive`, and
  `quote_charge` exposes `retry_window_ledgers` and `retry_at` in its output.
- **#292: contract event contribution guide.** New
  [`docs/adding-events.md`](docs/adding-events.md) documents defining and
  emitting typed events, snapshotting their layouts, updating event references
  and regenerating bindings; it is linked from the README and contribution
  guide.

- **#285: protocol-wide pause.** New admin-only
  `subscription:set_protocol_paused(paused)` and view `protocol_paused()`.
  While paused, `subscribe`, `subscribe_at`, `subscribe_with_deposit`,
  `charge` and `upgrade` fail with the new `ProtocolPaused` (2039) before
  touching state. Views, `cancel`, `cancel_page`, `end_mandate`, per-mandate
  pausing, `refund` and every vault withdrawal keep working, and a mandate
  that falls due during the pause is chargeable as soon as it ends. Emits
  `ProtocolPauseChanged { admin, paused }` on each real transition (a repeat
  call is a no-op). New storage key `DataKey::ProtocolPaused` (instance).
  Bindings regenerate from the contract spec.
- **#284: `subscription:extend_merchant_mandates_ttl(merchant, start, limit)`.**
  Permissionless batch TTL bump for a page (≤50) of a merchant's `Active` or
  `Paused` mandates and their index slots; cancelled and completed mandates are
  skipped. Returns how many were extended and changes no observable state.
  A keeper now covers N mandates in `ceil(N / 50)` transactions instead of N.
  For 20 mandates, one batched call costs 2,896,631 CPU instructions
  against 3,899,240 for one call per mandate (test
  `extend_merchant_mandates_ttl_budget_beats_one_call_per_mandate`).
- **#283: sequence diagrams** for `subscribe`, `charge` and `cancel` in
  [`docs/sequence-diagrams.md`](docs/sequence-diagrams.md), linked from the
  README.

- **#287: `subscription:estimated_end_detail`.** Returns the estimated end
  of a capped mandate as an `EstimatedEnd { timestamp, ledger,
  remaining_charges, periods_remaining }`, so UIs get an expected ledger
  sequence and a period count without extra math.
- **#288: plan listings carry the settlement token.** New
  `plan-registry:merchant_plan_listings` and `token_plan_listings` return
  `PlanListing` rows (id, merchant, name, token, amount, period, active) with
  the same paging as `merchant_plans` / `token_plans`.
- **#289: `deposit_for` third-party tests.** An unrelated payer credits only
  the intended subscriber; the event reports payer, recipient, amount and new
  balance; cap, allowlist, unfunded-payer and wrong-signer paths are covered.
- **#320: view purity tests (plan-registry, subscription, vault).** Every
  public view in all three contracts is now called under an
  `assert_read_only` check that compares the full ledger snapshot (storage
  and TTLs) before and after, and asserts the call emitted no events and
  required no authorization. Each contract also covers unsigned callers (auth
  mocks removed), error and negative-answer paths, and a `should_panic` test
  proving the check catches a real write.

- **#316: `set_max_charges` end-of-mandate tests (subscription).** Lowering
  the cap to `charges_made` completes bounded, open-ended and paused mandates,
  frees the seat, drops committed revenue and removes the mandate from
  `due_mandates`; a completed mandate cannot be reopened; every cap strictly
  below `charges_made` is rejected with no state change; non-subscribers and
  forged signers are refused; ended and unknown mandates are rejected.

- **#313: id non-reuse fuzz tests (plan-registry, subscription).** Seeded,
  deterministic fuzzers mix creation, every retirement/ending path and failing
  calls, asserting ids are issued strictly in order, never twice, that failed
  calls consume none, and that every retired plan or ended mandate id still
  resolves to its original record.

- **#317: contract glossary (docs).** New `docs/glossary.md` maps the docs
  site glossary (mandate, plan, vault, charge, keeper, …) to the contract,
  type, function and storage key behind each term, lists contract terms the
  docs do not define yet, and records six places the docs have drifted from
  the contracts. Linked from the README.

- **#315: plan-wide charge pause (plan-registry, subscription).** New
  merchant-only `plan-registry:set_plan_charges_paused(merchant, plan_id,
  paused)` (alias `set_plan_paused`) pauses charging for every mandate against
  one plan without deactivating it. The flag lives in a new
  `PlanChargesPaused` side key, so the stored `Plan` layout is unchanged. New
  views `plan_charges_paused` / `plan_paused` and the
  `PlanChargesPausedChanged` event. `subscription` now checks the flag before
  settlement: `charge`, `flag_failed_charge` and `upgrade` into the paused
  plan return `PlanChargesPaused=2038`, while `is_due` and
  `quote_charge.chargeable` report false. Existing mandates stay open and new
  subscriptions are still accepted. `due_mandates` remains a local schedule
  scan, so callers should use `is_due` for the final plan-pause gate.

- **#312: mandate grace-period view (plan-registry, subscription).** New
  merchant-only `plan-registry:set_plan_grace_period(merchant, plan_id,
  seconds)` stores a plan's grace window in a `PlanGracePeriod` side key and
  emits `PlanGracePeriodSet`; `plan_grace_period` reads it (default `0`).
  `subscription:subscribe*` freezes the current window into a
  `MandateGracePeriod` side key for that mandate, so later plan edits cannot
  shorten an open subscriber's warning period. New read-only views
  `is_in_grace_period(mandate_id)` and `mandate_grace_period(mandate_id)`.
  The window starts at `next_charge` and has an exclusive end at
  `next_charge + grace_period_secs`; it never cancels or otherwise moves the
  mandate. Neither side key changes the stored `Plan` or `Mandate` layout.

- **#311: test-token documentation.** New [`docs/test-token.md`](docs/test-token.md)
  explains that `contracts/test-token` is a SAC-like fixture for tests, lists
  its minting and failure-injection controls, and states that it must never be
  deployed as a real asset. The test-token crate and README now link to it.

- **#314: vault operation rate limit.** Vault `deposit`, `deposit_for`,
  `withdraw`, `withdraw_to` and `withdraw_all` now share a fixed, epoch-aligned 60-second
  window per `(user, token)` with at most 8 operations. Exceeding it fails with
  the new `RateLimitExceeded=3015` before any balance changes or tokens move.
  This bounds rapid deposit/withdraw cycling that repeatedly rewrites the
  balance entry and emits events. The window rolls over deterministically.

- **#309: atomic bulk plan creation (plan-registry).** New
  `create_plans(merchant, plans: Vec<PlanParams>)` publishes up to
  `MAX_BATCH_PLANS = 10` plans in one call. Every plan is validated before any
  is written, so one invalid entry creates none; IDs stay sequential and each
  plan still emits `PlanCreated`, followed by a `PlansCreated` batch summary.
  New `PlanParams` type, `PlansCreated` event, and errors
  `EmptyBatch=1022` / `BatchTooLarge=1023`.

- **#307: withdraw to another address (vault).** New
  `withdraw_to(user, token, to, amount)` lets a subscriber send their
  unreserved balance to a chosen destination with only the subscriber's
  authorization. It uses the same reserve rules and limits as `withdraw`, and
  emits a new `WithdrawTo` event; `withdraw` itself is unchanged.

- **#295: optional per-mandate reserved balance (vault).** A subscriber can
  earmark part of a token balance for one mandate with
  `vault:set_reserve(user, token, mandate_id, amount)` (`0` releases it).
  Reserved funds can only be spent by that mandate's own charges, through the
  new `debit_mandate` / `debit_split_mandate`, which draw the reserve down
  first. Other mandates, plain `debit`/`debit_split`, `withdraw` and
  `withdraw_all` see only the unreserved balance; the subscriber can release a
  reserve at any time, so funds are never trapped. New views `reserved`,
  `reserved_total`, `unreserved_balance` and `can_debit`; new event
  `ReserveSet`; new error `ReserveExceedsBalance=14`. `subscription:charge`
  and `upgrade` now settle through the mandate-aware debits, so **the vault
  and subscription contracts must be upgraded together**.

- **#296: merchant notification on the first failed charge (subscription).**
  New permissionless `flag_failed_charge(mandate_id)` proves on chain that a
  due charge would fail (via the vault's `can_debit`: balance, reserves and
  spend limit) and, the first time in a run of failures, records the time and
  emits `ChargeFailed` with `merchant` as a topic so off-chain dunning can
  subscribe to it. Repeat flags return `false` and emit nothing; the next
  successful `charge` clears the run. New view `first_failed_charge`; new
  error `ChargeWouldSucceed=35`.

### Changed

- **#238: two-step admin handover (all contracts).** `update_admin` is replaced
  by `propose_admin(new_admin)` followed by `accept_admin(new_admin)`, so the
  role moves only after the proposed address accepts. New errors
  `PendingAdminNotFound` and `NotPendingAdmin` are appended per contract, and
  the pending address is stored under `DataKey::PendingAdmin`. See
  [`SECURITY.md`](SECURITY.md) for the client-visible change.
- **#291: subscription module organization.** Charge splitting and merchant
  proceeds calculations, mandate lifecycle/grace rules, and due-state
  calculations now live in focused `charge`, `lifecycle` and `views` modules.
  Public contract methods and behavior are unchanged.

- **#286: clippy pedantic across the workspace.** `[workspace.lints.clippy]`
  sets `pedantic = "warn"` and every crate inherits it, so the existing
  `cargo clippy --all-targets -- -D warnings` CI step now enforces it. Five
  pedantic lints that conflict with the Soroban contract model
  (`needless_pass_by_value`, `must_use_candidate`, `missing_errors_doc`,
  `missing_panics_doc`, `too_many_lines`) are allowed with the reason written
  next to each in `Cargo.toml`. All other findings are fixed: lossless casts use `From`,
  truncating casts in tests use `try_from` (fuzz inputs keep the same values),
  `let ... else` replaces two `match` blocks, doc items gain backticks, and the
  one bare `#[should_panic]` now names the error it expects. No behaviour
  change.

- **#290: `charge` reports `ScheduleOverflow` when the next due date would
  exceed `u64::MAX`** (previously `AmountOverflow`). Counter increments in the
  subscription contract are now checked/saturating. See SECURITY.md.
- **Breaking (#310): contract error ranges are now disjoint.** Every error
  discriminant moved into a per-contract range: plan-registry `1_001–1_023`,
  subscription `2_001–2_037`, vault `3_001–3_014`. `payflow-shared` now exposes
  `ErrorDomain`, `ErrorCode`, the three range bases and `ERROR_RANGE_SIZE`,
  and each contract implements `From<Error> for ErrorCode`. Clients that
  hard-coded the old small discriminants must use the new absolute codes.
  Cross-contract failures are also surfaced as typed errors instead of host
  traps: subscription maps a missing registry plan to `PlanNotFound=2036` and
  a rejected vault deposit/debit to `VaultCallFailed=2037`.

- **#308: panic-safe arithmetic and cross-contract reads.** Vault deposits now
  use checked addition and return `AmountOverflow` instead of trapping when a
  balance would exceed `i128::MAX`. Subscription no longer calls the plan
  registry or vault through panicking clients: missing plans and vault
  rejections become typed errors. New deterministic tests exercise extreme
  IDs, amounts, schedules and pseudo-random inputs across all public entry
  points.

- **Breaking (#158): plan subscriber caps, `set_max_charges`, admin-gated
  upgrades.** `Plan` and `PlanCreated` gain `max_subscribers` (0 = unlimited);
  `create_plan` takes a trailing `max_subscribers`. New subscriptions are
  refused once a plan is at its cap, and a per-plan open-mandate count is kept
  (released on cancel/end/complete and moved on `upgrade`). New
  `subscription:set_max_charges` lets a subscriber raise/lower a mandate's
  charge cap (reaching it completes the mandate and frees its seat). New
  admin-only `upgrade_wasm` on all three contracts emits `ContractUpgraded`.
  New error `PlanFull=34`; new `MaxChargesChanged` event. Existing testnet
  deployments must be redeployed: `Plan`/`PlanCreated` layouts changed.

- **Breaking (#136): referral shares, payout addresses, third-party funding and
  plan transfers.** `Plan` and `Mandate` gain `payout` and `referral_bps`
  (`Mandate` also `referrer`); `create_plan` takes trailing `referral_bps` and
  `payout: Option<Address>`; `subscribe`/`subscribe_at`/`subscribe_with_deposit`
  take a trailing `referrer: Option<Address>`. `charge` pays the merchant share
  to the mandate's frozen `payout` and a referral share (out of the merchant's
  money, capped at `MAX_REFERRAL_BPS = 2000`) to the `referrer`. New vault
  `deposit_for` (third-party funding) and plan-registry
  `propose_plan_owner`/`accept_plan_owner` (two-step ownership transfer). New
  errors (vault `SpendLimitExceeded`/`InvalidWindow` already at 12/13;
  plan-registry `ReferralBpsTooHigh=18`, `PendingOwnershipNotFound=19`,
  `NotPendingOwner=20`) and events (`PlanOwnershipProposed`, `PlanTransferred`,
  `DepositFor`; `PlanCreated`/`Subscribed`/`Charged` gain fields). Existing
  testnet deployments must be redeployed: stored `Plan`/`Mandate` values and
  several event layouts changed.

- **Breaking (events):** `Cancelled` gains a trailing `reason: u32` field, set
  by the new `cancel_with_reason`. Indexers and clients that decode the event
  must read it; `cancel` and `cancel_page` always report `0`, so a mandate
  cancelled without a reason still carries the field and the event shape stays
  constant. Follow-up issues are needed in `payflow-backend` (event decoder),
  `payflow-frontend` (optional reason picker) and `payflow-docs` (events
  reference and error-code page).

- `charge` settles a mandate with fewer vault calls: the merchant share and the
  protocol fee go through one `vault.debit_split`, and the keeper tip keeps its
  own debit. A keeper-settled charge now costs 55 310 fewer instructions
  (-7.1%) and 10 517 fewer memory bytes (-4.0%), measured on the test host with
  mainnet resource limits enforced; balances and the `Charged`/`Debit` events
  are unchanged. `upgrade` settles its prorated difference the same way.

- New error variants at the end of their enums, so existing codes keep their
  numbers: vault `AmountOverflow = 11`, subscription `InvalidCancelReason = 28`
  (main added `InvalidStart = 27` first).

### Added

- `subscription:cancel_with_reason(subscriber, mandate_id, reason)` cancels a
  mandate exactly as `cancel` does and adds the subscriber's reason to the
  `Cancelled` event, so a merchant can measure churn from chain data alone. The
  codes are a closed set exported as `CANCEL_REASON_*` constants: `0` none, `1`
  too expensive, `2` no longer using, `3` missing feature, `4` service quality,
  `5` other. A code above `MAX_CANCEL_REASON` is rejected with the new
  `InvalidCancelReason` error and leaves the mandate untouched. `cancel` and
  `cancel_page` are unchanged in effect and now report reason `0`.

- `vault:debit_split(user, token, to_a, amount_a, to_b, amount_b)` pays two
  recipients from a single debit — one authorization, one `Subscription` read,
  one balance read and one balance write instead of two of each — and emits the
  same one `Debit` per non-empty leg, with the running balances that two
  sequential `debit` calls reported. `amount_a` must be positive, `amount_b` may
  be zero (a settlement with no fee then emits a single `Debit`), and a total
  that would overflow `i128` is rejected with the new `AmountOverflow` error.

- `plan-registry:create_plan` takes a `category: Symbol`; `Plan` and
  `PlanCreated` expose it for discovery. Follow-up issues are needed in
  `payflow-backend`, `payflow-frontend` and `payflow-docs` to consume the new
  field and support category filtering.

- `subscription:due_mandates(merchant, start, limit)` returns due mandate ids
  from one bounded page of the merchant index.
`due_mandates`, `ProfileUpdated`, `create_plan`'s `keeper_bps`, `charge`'s
`keeper` argument and the new `tip`/`keeper`/`keeper_bps` event fields) ripple
into `payflow-backend`, `payflow-frontend` and `payflow-docs`. The PR should list
follow-up issues for consumers of `due_mandates`, the new fields, and keeper
arguments.

- `subscription:cancel_page(subscriber, start, limit)` lets a subscriber cancel
  up to 50 mandates at once, skipping mandates already cancelled or completed.
  `payflow-backend`, `payflow-frontend` and `payflow-docs` need follow-up issues
  to expose and document the new operation.

- `subscription:subscribe` accepts `max_total` (0 = uncapped). Mandates track
  settled spend and complete without a debit when the next full charge would
  exceed the cap; the existing `max_charges` limit continues to apply, and
  either limit may complete a mandate first. `Subscribed` includes `max_total`.
The `subscribe` argument and `Mandate`/`Subscribed` fields also change for
`max_total` and `total_spent`. These interface changes ripple into
`payflow-backend`, `payflow-frontend` and `payflow-docs`; create and link
follow-up issues in the pull request.

- **Breaking:** `subscribe` gains `max_total`, `Mandate` gains `max_total` and
  `total_spent`, and `Subscribed` gains `max_total`. Existing deployments must
  be redeployed because stored mandates do not contain the new fields. Follow-up
  issues for `payflow-backend`, `payflow-frontend` and `payflow-docs` should be
  linked in the pull request.

- `plan-registry:set_plan_name(merchant, plan_id, name)`: a merchant can rename
  any of its plans. The name is bounded by `MAX_NAME_LEN` bytes (64); longer
  names are rejected with `PlanNameTooLong`. Only the plan's merchant may rename
  it. Emits `PlanRenamed { merchant, plan_id, name }` so indexers and the UI can
  update immediately.

- `subscription:quote_charge(mandate_id)` returns a read-only
  `ChargeQuote { amount, fee, merchant_amount, due_at, chargeable }`, so clients
  no longer have to reimplement the contract's integer fee split. `charge` and
  `quote_charge` share one private split helper, so the quote cannot drift from
  settlement; `chargeable` shares the `is_due` check. Quoting an unknown mandate
  returns `MandateNotFound`, and quoting never writes storage or emits an
  event. `merchant_amount` is net of both the protocol fee and the keeper tip,
  and `chargeable` does not consider the vault balance.
Interface changes (`quote_charge`/`ChargeQuote`, `set_profile`, `profile`,
`deactivate_page`, `ProfileUpdated`, `create_plan`'s `keeper_bps`, `charge`'s
`keeper` argument and the new `tip`/`keeper`/`keeper_bps` event fields) ripple
into `payflow-backend`, `payflow-frontend` and `payflow-docs`: follow-up issues
to consume the new fields, call `quote_charge` instead of recomputing the split,
and pass the keeper argument are tracked in the pull request.
- **`quote_charge` tests** — the quote matches `charge` for a price that
  rounds (99 stroops at 100 bps), excludes the keeper tip from
  `merchant_amount`, returns `MandateNotFound` for an unknown mandate, never
  changes storage/balances/events, mirrors `is_due` across active, paused,
  cancelled and completed mandates, needs no authorization, and reports
  `AmountOverflow` instead of panicking on an extreme price.

### Security

- **contracts:** add `#![forbid(unsafe_code)]` to every contract crate
  (`plan-registry`, `vault`, `subscription`). Any attempt to introduce an
  `unsafe` block now fails the build immediately. No interface or event changes.
  Closes #97.

- **subscription:** `set_seats(subscriber, mandate_id, seats)` lets the
  subscriber change the seat count on an active mandate. The new count is stored
  in `Mandate.seats` and takes effect from the next charge; no proration is
  applied. Only the subscriber may call it, the mandate must be active (not
  cancelled or completed), and `seats` must be at least 1, otherwise the call
  fails with the new `InvalidSeats` error (code 18). Emits the new `SeatsChanged`
  event (topics `mandate_id`, `subscriber`; data `old_seats`, `new_seats`) and a
  `MandateUpdated` snapshot. `Mandate` gains the `seats` field (0 for flat-rate
  mandates that were opened before this change or that do not use seat-based
  pricing). This is an interface change: `payflow-backend`, `payflow-frontend`
  and `payflow-docs` need to read the new `Mandate.seats` field, handle the new
  `seats_changed` event, and map the new error code. Closes #93.

### Changed

- **subscription:** `Mandate` gains a `seats: u32` field, defaulting to `0` for
  mandates that are not seat-based or opened before this change. This is a
  breaking storage change: existing deployed mandates do not contain the new
  field and will fail to decode on deployments that have not been redeployed.
  `payflow-backend`, `payflow-frontend` and `payflow-docs` need downstream
  updates.

- **tests:** the subscription, vault and plan-registry suites will assert the
  exact `env.auths()` tree for every state-changing function, and each mutating
  function gains a negative test using `mock_auths` with the wrong signer. No
  interface, event or error changes. Closes the auth-tree test issue.

- **contracts:** expose `version()` on the subscription, plan-registry and vault
  contracts so clients can identify the deployed crate version. This interface
  addition needs handling in payflow-backend, payflow-frontend and payflow-docs.
  Closes #66.

- **vault:** an optional per-token deposit cap while the protocol is unaudited.
  The admin can call `set_deposit_cap(user, token, amount)` to cap the balance
  one subscriber may hold for one token; a cap of `0` means unlimited, which is
  the default and what an existing deployment runs with. A deposit that would
  take the balance over the cap is rejected with the new `DepositCapExceeded`
  (#7) before any token moves. The cap only gates new deposits: a balance
  that is already above a newly set cap can still be withdrawn and can still be
  debited by the subscription contract, so funds are never trapped. The new
  `deposit_cap_set` event (topics `user`, `token`; data `cap`) needs handling
  in payflow-backend and payflow-frontend, and the new error code needs a
  message in payflow-docs. Closes #104.

- **plan-registry:** a short plan description. `Plan` gains a `description`
  field (at most 280 bytes, may be empty) and `create_plan` takes it as a new
  argument after `name`, so a subscriber can see what a plan includes without
  leaving the app. The `plan_created` event carries the description too, so
  indexers and apps need no follow-up contract read. A description longer than
  the limit is rejected with the new `DescriptionTooLong` error (#15), and a
  description at the limit is accepted. This is an interface change:
  payflow-backend, payflow-frontend and payflow-docs need to read the new
  field and to map the new error code. Closes #91.

- **plan-registry:** list plans by token. A per-token index is maintained
  with the same per-position layout as the per-merchant index, exposing
  `token_plans(token, start, limit)` and `token_plan_count(token)` so apps
  and storefronts can list all plans priced in a given asset without an
  off-chain indexer. Writing to the index adds constant cost to `create_plan`.
  This is an interface addition: payflow-backend, payflow-frontend and
  payflow-docs can query the new read endpoints. Closes #106.

- **subscription:** `subscribe_many(subscriber, plan_ids, max_charges)` opens
  one mandate per plan id in a single transaction, for bundles such as an app
  plus a support plan. The subscriber authorizes the batch once. At most 5 plans
  may be passed per call, and an empty batch is rejected. The call is all or
  nothing: if any plan is inactive or missing, no mandate is created and no
  state changes. Each resulting mandate is subscribed exactly as `subscribe`
  would, with its own price, period and frozen fee. This is an interface
  addition: payflow-backend and payflow-frontend need the new entry point and
  the `BatchTooLarge` error, and payflow-docs need the new error code.
  Closes #95.

- **subscription:** `upgrade(subscriber, mandate_id, new_plan_id)` moves a
  mandate onto another plan of the same merchant, denominated in the same
  token. Moving to a more expensive plan collects the price difference for
  the part of the current period that is still ahead, prorated and truncated
  towards zero, so the subscriber never pays more than the exact difference
  for the time that is left and the contract holds no fractional value.
  Moving to a cheaper plan collects nothing and refunds nothing: it takes
  effect at the next charge, because the period already paid for stays paid
  for. The billing date does not move — `next_charge` is left alone, and the
  new price applies from that charge. The protocol fee stays frozen at the
  rate the mandate was opened with, and the keeper tip of the new plan is
  clamped to `MAX_KEEPER_BPS`; no tip is paid on the upgrade itself, because
  no charge was settled. A plan that is inactive, in another token or from
  another merchant is rejected with the new `DifferentToken` (#16) and
  `DifferentMerchant` (#17) errors. The rounding rule and the reasoning
  behind it are written up in [ADR 0006](docs/adr/0006-prorated-upgrade-charging.md).
  payflow-backend, payflow-frontend and payflow-docs need the new
  `subscription_upgraded` event and the new error codes. Closes #94.

- **subscription:** `estimated_end(mandate_id)` returns the projected final
  charge timestamp for capped mandates using the current `next_charge` schedule,
  including drift after late charges. It returns `None` for open-ended mandates
  and the actual final charge timestamp after completion. This read interface
  addition needs handling in payflow-backend, payflow-frontend and payflow-docs;
  payflow-docs also needs a message for the new `ScheduleOverflow` error. Closes
  #105.

### Changed

- **contracts:** document every public item across all crates and enforce
  `#![deny(missing_docs)]` so new undocumented public items fail `cargo doc`.
  No interface or event changes. Closes #64.

- **subscription:** `charge(keeper, mandate_id)` now returns a `ChargeResult`
  containing the merchant amount, protocol fee, charge count, next charge time
  and completion flag. The return values match the corresponding `Charged`
  event fields, so callers do not need an extra contract read. This contract
  interface change needs handling in payflow-backend, payflow-frontend and
  payflow-docs. Closes #89.

# # [0.2.0] - 2026-10-09

Redeployed to testnet; the ids are in [`deployments/testnet.env`](deployments/testnet.env).

### Security

- **A merchant could be blocked from taking new subscribers.** Each merchant's
  mandate ids were kept in one growing list that every `subscribe` rewrote.
  Anyone could open throwaway mandates against a merchant's plan until the list
  passed the ledger entry size limit, after which every new subscription to
  that merchant failed. Indexes are now stored one entry per position, so a
  subscribe writes the same small entries however many mandates exist. The same
  layout is used for subscriber mandates and merchant plans.
- **Contracts could be claimed between deploy and initialize.** Each contract
  was deployed and then configured by a separate `initialize` call, which
  anyone could have called first. Configuration is now passed to a constructor
  that runs in the deploy transaction.

### Added

- `end_mandate(merchant, mandate_id)`: a merchant can permanently stop billing
  an open or paused mandate, for example when it discontinues a service.
  Deactivating a plan only stops new subscriptions. Emits `MandateEnded`.
- `merchant_mandate_count`, `subscriber_mandate_count`, `merchant_plan_count`
  and `next_plan_id`, so clients can page through lists and enumerate plans.
- `deploy.sh` writes the deployment to `deployments/<network>.env`, including
  the ledger it was deployed at so indexers can start there. `demo.sh` reads it.
- Plans have a merchant-set `name` of up to 64 bytes.
- Each mandate stores the protocol fee it was opened with. An admin fee change
  applies only to mandates opened afterwards.

### Changed

- **Breaking:** `merchant_plans`, `merchant_mandates` and `subscriber_mandates`
  take `start` and `limit` and return at most 50 ids per call.
- **Breaking:** `initialize` is replaced by `__constructor` in all three
  contracts.
- `rust-toolchain.toml` names the `wasm32v1-none` target that
  `stellar contract build` uses.

### Tests

- 42 → 63 tests, covering paging limits, entry footprint limits, merchant
  ending and constructor configuration.

## Unreleased

### Added

- Generated TypeScript clients for the plan registry, vault and subscription
  contracts are published together as `@mmm-pay/contracts` on tagged releases.
  CI verifies the generated package, and a manual testnet smoke workflow calls
  the registry's read-only `next_plan_id` method. Follow-up adoption issues in
  `payflow-frontend`, `payflow-backend` and `payflow-docs` should replace
  handwritten wrappers and document the package as appropriate.
- `subscription:propose_mandate_owner` and `accept_mandate_owner` let a
  subscriber transfer an active or paused mandate to a new address with
  authorization from both owners. The proposal includes the subscriber-index
  position; acceptance updates the subscriber lists in constant time and emits
  `MandateTransferred`. Merchant indexes and frozen mandate terms are unchanged.
- Interface follow-up: `payflow-backend`, `payflow-frontend` and
  `payflow-docs` need to add the transfer workflow and consume
  `MandateTransferred`; track those downstream issues in the implementation PR.

- **#359: plan-registry lazy-loads plan metadata.** Plan storage is split into a
  hot `PlanCore` entry (charge fields: merchant, tokens, amount, period, active,
  payout, fees) and a cold `PlanMeta` entry (display fields: name, description,
  category, tags, terms URI). `plan_charge_terms` reads only `PlanCore`, so
  settling a charge no longer loads display metadata; `get_plan` reads both and
  merges them for a full plan view. Legacy single-entry `Plan` records written
  before the split remain readable. New types: `PlanCore`, `PlanMeta`.
  Regenerate bindings.
- **#219: plan-registry merchant catalogue ownership transfer.** A merchant can
  propose handing their entire plan catalogue to a new owner
  (`propose_merchant_owner`), and the new owner accepts it one page at a time
  (`accept_merchant_owner`, capped at `MAX_PAGE` plans per call). Each page
  moves plans between the merchants' indexes and updates each plan's `merchant`
  field; mandates keep paying the frozen payout address. The proposal is
  consumed only after the final page is transferred. New events:
  `MerchantOwnershipProposed`, `MerchantPlanTransferred`; new errors:
  `MerchantOwnerProposalNotFound`, `NotPendingMerchantOwner`. Regenerate bindings.

### Security

- **Settlement no longer depends on one operator.** A plan may set
  `keeper_bps`, a tip of at most 5% of the merchant's share paid to whoever
  settles a charge. Competing keepers can now be paid for settling a due
  mandate. The tip comes out of the merchant's share, so the subscriber's total
  debit is unchanged, and it is frozen into each mandate at subscribe time. The
  front-running analysis is in [`SECURITY.md`](SECURITY.md).

- **Vault admin has no path to user funds.** The vault admin can only call
  `set_subscription`, which repoints the subscription contract. No admin
  function (including `set_subscription`) touches user balances directly.
  This is pinned down by a new test `admin_has_no_path_to_user_funds`.

### Added

- `subscription:pause_until(subscriber, mandate_id, until)`: a pause that
  lifts by itself. The mandate is paused like `set_paused` does, but once the
  ledger clock reaches `until`, `charge` and `is_due` treat it as Active again
  without any transaction from the subscriber. `next_charge` is pushed to at
  least `until`. New error `InvalidUntil` (13). Manual resume via
  `set_paused(false)` still works while a date is set.
- `subscription:committed_per_period(subscriber, token, period_secs)`: the
  subscriber's total committed spend per period, normalising mandates with
  different billing periods to the period the caller asks about. Cancelled,
  completed and still-paused mandates are excluded; at most `MAX_PAGE`
  mandates are read so the call stays inside the ledger footprint limit.
- `subscription:refund(merchant, mandate_id, amount)`: a merchant returns
  money from its own wallet straight to the subscriber's wallet, with the
  refund recorded on the mandate and emitted as `Refunded`, so disputes can be
  settled from chain data. Total refunds are capped at what the merchant
  actually collected for that mandate (price minus the frozen fee and tip, per
  settled charge), and refunds keep working on cancelled mandates. New errors
  `RefundExceedsReceived` (14) and `InvalidAmount` (15).
- `vault:set_allowlist_enabled(bool)`, `vault:set_token_allowed(token, bool)`
  and the views `allowlist_enabled` / `token_allowed`: an admin token
  allowlist. When enabled, `deposit` rejects tokens the admin has not vouched
  for with the new error `TokenNotAllowed` (6), so a malicious token contract
  cannot emit misleading `Deposit` events. Off by default (testnet keeps
  accepting every SEP-41 token), and withdrawals are never checked, so
  allowlisting can never trap funds.
- Snapshot tests pin the XDR layouts of every plan-registry, vault and
  subscription event. No interface changed.

- `plan-registry:create_plan` takes `keeper_bps`, the share of each charge paid
  to whoever settles it, capped at `MAX_KEEPER_BPS` (500 = 5%) with the new
  error `KeeperBpsTooHigh` (11). Plans carry it in `Plan.keeper_bps` and in
  `PlanCreated`.
- `subscription:charge(keeper, mandate_id)` pays the plan's tip to `keeper` out
  of the merchant's share. Mandates store `keeper_bps` alongside `fee_bps`;
  `Charged` gains `tip` and `keeper`, and `Subscribed` gains `keeper_bps`.
- `contracts/shared`: the `Plan` type and `MAX_KEEPER_BPS` are defined once and
  used by both the registry and the subscription contract, so the interface
  between them cannot drift.
- `plan-registry:set_profile(merchant, name, url)` and
  `plan-registry:profile(merchant)`: a merchant-set, self-declared profile
  (display name and URL, both length-limited) shown alongside plans so
  subscribers can tell who they are paying. Emits `ProfileUpdated`; the
  profile is not verified by the contract.
- `plan-registry:deactivate_page(merchant, start, limit)`: deactivates up to
  `MAX_PAGE` of a merchant's plans in one call; only the merchant's own plans
  are touched.
- `vault:withdraw_all(user, token) -> i128`: withdraw the whole balance in one
  call, so leaving the protocol cannot race a charge settling in between (a
  plain `withdraw` of a stale balance fails with `InsufficientBalance`). An
  empty balance returns 0 without a token transfer; otherwise it emits the
  existing `Withdraw` event.
- `subscription:subscribe_at(subscriber, plan_id, max_charges, start)`:
  schedule the first charge at `start` instead of immediately, so billing can
  be set up ahead of time. A `start` before the current ledger timestamp, or
  more than `MAX_START_OFFSET` (one year, 31_536_000 s) after it, is rejected
  with the new error `InvalidStart` (27). `Subscribed` carries `start` as
  `next_charge`. `subscribe` is unchanged: `subscribe_at(..., now)`.
- `plan-registry:create_plan` takes `terms_uri`, a link to the plan's
  description and terms of service (at most `MAX_TERMS_LEN` = 200 bytes, may
  be empty, self-declared). Plans carry it in `Plan.terms_uri` and in
  `PlanCreated`, with the new error `UriTooLong` (17).
- `subscription:Charged` gains `token`, the SEP-41 token the `amount`, `fee`
  and `tip` are denominated in, so event-only indexers can total revenue per
  token without joining back to the mandate.
- `plan-registry:set_successor(merchant, plan_id, successor_id)`: points a
  retired plan at the plan that replaces it, so subscribers of the old plan have
  an on-chain pointer to the new one and apps can suggest the replacement. Both
  plans must be owned by the merchant and be denominated in the same token; a
  plan cannot point at itself. Emits `PlanSuccessorSet`.
- **Test: admin has no path to user funds** — verifies that every admin-
  callable function leaves all user balances unchanged.
- **Test: fees paid to a contract address** — verifies that the protocol fee
  is correctly transferred to the `fee_to` address when a mandate is charged.
- **Test: `internal_balances_add_up_to_the_vault_holdings`** — 300 randomized
  deposit/withdraw/debit steps across four users, asserting after every step
  that the sum of internal balances equals the vault's token holdings.
- **Test: `charges_keep_vault_balances_in_sync`** — the same invariant driven
  through the real `charge` path in the subscription contract.
- **Test: token transfer failure behaviour** — adds `payflow-test-token`, a
  test-only token contract that can be configured to fail transfers globally or
  for targeted recipient addresses. Verifies in `payflow-vault` and
  `payflow-subscription` that failing transfers revert transactions completely
  (deposits, withdrawals, debits, and charges across merchant, fee, and tip
  debits) and keep vault internal balances and token holdings consistent.
- `docs/adr/`: five architecture decision records (vault/billing split,
  `now + period` scheduling, constructors, per-position indexes,
  permissionless `charge`), linked from README.
- `plan-registry:create_plan` takes `available_until`, a unix timestamp after
  which the plan stops accepting new subscribers (0 = forever), carried in
  `Plan.available_until` and in `PlanCreated`. A promotion ends itself without
  anyone remembering to call `set_plan_active(false)`. Enforced by
  `subscription:subscribe`, which rejects an expired plan with the existing
  `PlanInactive` (7); mandates opened before the cutoff keep billing.
- `subscription:plan_mandate_count(plan_id)` and
  `subscription:plan_mandates(plan_id, start, limit)`: a paged per-plan index
  of mandate ids, the same one-entry-per-position layout as the merchant and
  subscriber indexes, so merchants can see per-plan adoption without an
  indexer. Pages are capped at `MAX_PAGE` (50).
- `vault:set_spend_limit(user, token, amount, window_secs)` and
  `vault:spend_limit(user, token)`: a subscriber-set ceiling on total debits
  per fixed window across all of their mandates in one token ("never debit
  more than 50 XLM per 30 days in total"). Enforced in `debit`; over the
  ceiling a charge fails atomically with the new error `SpendLimitExceeded`
  (6), the mandate stays due, and the keeper's backoff simply retries. Only
  the user can set their own limit; `amount = 0` disables it; the new error
  `InvalidWindow` (7) rejects a positive amount with a zero window. The limit
  can only make charges fail — it never moves funds and never blocks
  `withdraw`.
- `subscription:subscribe_with_deposit(subscriber, plan_id, max_charges,
  deposit)`: funds the vault and opens a mandate in one transaction, so a new
  subscriber signs once instead of signing a deposit and then a subscribe.
  The subscriber's single authorization covers the nested `vault:deposit` as
  a sub-invocation (asserted in an auth-tree test), and the flow is atomic:
  a failed deposit subscribes nothing, a failed subscribe rolls the deposit
  back.

Interface changes (`set_profile`, `profile`, `deactivate_page`,
`ProfileUpdated`, `create_plan`'s `keeper_bps`, `terms_uri` and
`available_until`, `charge`'s `keeper` argument, the new
`tip`/`keeper`/`keeper_bps` and `available_until` event fields,
`Charged.token`, `Plan.available_until`, `Subscribed.next_charge` as a
scheduled start, and the new entry points `subscribe_at`, `withdraw_all`,
`subscribe_with_deposit` and the vault spend-limit methods) ripple into
`payflow-backend`, `payflow-frontend` and `payflow-docs`: follow-up issues to
consume the new fields, pass the new arguments, and surface the
one-transaction sign-up and spend-limit UI are tracked in the pull request.

### Changed

- **Breaking:** `Mandate` gains `created_at`, set when `subscribe` opens it and
  returned by `get_mandate`. Existing deployments must be redeployed because
  stored mandates do not contain the new field. This also requires downstream
  updates in `payflow-backend`, `payflow-frontend` and `payflow-docs`; follow-up
  issues should be linked in the pull request.
- **Breaking:** `charge` takes the settling `keeper: Address` and requires its
  authorization; it no longer settles without a signature. Any address may
  still act as keeper.
- **Breaking:** `plan-registry:create_plan` takes `description`, `keeper_bps`,
  `category`, `terms_uri` and `available_until` as its trailing arguments, and
  `Plan`, `Mandate`, `PlanCreated`, `Subscribed` and `Charged` gain fields.
  Existing testnet deployments must be redeployed: stored `Plan` and `Mandate`
  values do not decode into the new shape, and `Charged`/`PlanCreated` event
  layouts changed.
- **Breaking:** `merchant_plans`, `merchant_mandates` and `subscriber_mandates`
  take `start` and `limit` and return at most 50 ids per call.
- **Breaking:** `initialize` is replaced by `__constructor` in all three
  contracts.
- `rust-toolchain.toml` names the `wasm32v1-none` target that
  `stellar contract build` uses.

### Tests

- 42 → 63 tests, covering paging limits, entry footprint limits, merchant
  ending and constructor configuration.
- **Keeper tip tests:** the tip is paid from the merchant's share, the
  subscriber pays the same total with or without it, a missing or wrong signer
  cannot settle or collect, and the registry rejects a tip above the cap.
- **New test: `admin_has_no_path_to_user_funds`** — asserts that `set_subscription`
  does not change any user balances.
- **New test: `fee_paid_to_contract_address`** — asserts that the protocol fee
  is transferred to the `fee_to` address when a mandate is charged.
- **New tests for scheduled starts** — `subscribe_at` sets
  `Subscribed.next_charge` to the start, charging before it fails with
  `NotDue`, past and more-than-a-year starts are rejected with `InvalidStart`
  (the one-year boundary is accepted), and a different signer cannot open a
  mandate for a subscriber.
- **New tests for `withdraw_all`** — returns the whole balance after a charge
  reduced it, an empty balance returns 0 with no transfer and no event, and a
  different signer is rejected.
- **New tests for `terms_uri`** — stored, accepted empty, accepted at the
  200-byte limit, rejected beyond it (including multibyte URIs measured in
  bytes), and carried in `PlanCreated`.
- **New test: `charged_event_carries_the_token`** — decodes the `Charged`
  event and finds the token on the wire.
- **Plan cutoff tests (from #134):** a subscriber gets in one second before the
  cutoff and is rejected at it, existing mandates keep billing past it, and the
  cutoff rides in `PlanCreated` for indexers.
- **Per-plan index tests (from #134):** per-plan isolation, oldest-first order,
  paging bounds (`MAX_PAGE`, start past the end), cancelled mandates staying
  listed, and the subscribe cost staying flat with many mandates on one plan.
- **Spend limit tests (from #134):** over-the-ceiling debits fail atomically
  (through the real `charge` path), the next window resets, limit 0 disables
  it, replacing a limit resets the window, limits are scoped per (user, token),
  a wrong signer cannot set one, and the unlimited debit path writes no window
  state.
- **One-signature sign-up tests (from #134):** `subscribe_with_deposit` funds
  the vault and opens the mandate under a single subscriber signature; a wrong
  signer fails; a failed deposit subscribes nothing and burns no mandate id;
  an expired plan rolls the deposit back.

## [0.1.0] - 2026-09-02

First testnet deployment: plan registry, vault and subscription contracts with
permissionless `charge`, spend caps, pause and cancel, and a capped protocol
fee.

[0.2.0]: https://github.com/MMM-pay/payflow-contract/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/MMM-pay/payflow-contract/releases/tag/v0.1.0