# Security Policy

## Audit status

**These contracts are unaudited.** They are deployed to Stellar testnet only.
Do not use them with real funds.

## Scope

In scope:

- `contracts/plan-registry` — plan ownership and mutation
- `contracts/vault` — custody, deposit/withdraw/debit accounting
- `contracts/subscription` — mandate state machine, scheduling, fee math
- The deploy and wiring scripts in `scripts/`

Out of scope:

- The `payflow-backend` keeper and indexer (report in that repository)
- The `payflow-frontend` application (report in that repository)
- Testnet availability, RPC provider behaviour, faucet issues

## Reporting a vulnerability

Do **not** open a public issue for a security bug.

Use GitHub's private vulnerability reporting on this repository
(Security → Report a vulnerability), or email the maintainer listed in the
README.

Please include: affected contract, the invariant broken, a reproduction (a
failing `cargo test` case is ideal), and the impact.

We aim to acknowledge within 72 hours.

## Known limitations

These are understood tradeoffs, not undiscovered bugs:

- **Admin trust.** The subscription admin can change the protocol fee within
  the 10% `MAX_FEE_BPS` ceiling, but a change only applies to mandates opened
  after it. Every mandate stores the `fee_bps` it was created with and settles
  at that rate for life, so an admin cannot reprice an existing subscriber.
  Changes are also announced with `FeePending` at least `min_fee_delay` ledgers
  before new mandates get the new fee (#426).
- **Operator trust.** The subscription operator (#424) can only call
  `charge_batch`, which settles what anyone could settle with `charge`, and set
  the batch limit. A compromised operator key cannot move funds elsewhere; the
  admin revokes it with `remove_operator`.
- **Vault admin.** `set_subscription` is one-time fixed wiring (#212): once a
  subscription contract is recorded, a second call fails with
  `SubscriptionAlreadySet`, so a compromised vault admin cannot point debits at
  a contract they control. The admin can still change non-custodial
  configuration (allowlists, deposit caps, minimum balance, snapshot interval,
  large-withdrawal threshold), release reserves with `emergency_withdraw`
  (which moves no tokens and only makes the subscriber's own balance
  withdrawable), and replace the contract code with `upgrade_wasm`. Production
  deployment must place both admin keys behind a multisig.
- **No reentrancy guard.** The contracts call out to a SEP-41 token during
  `debit`, and `subscription:refund` calls the token directly. State is
  written and its events published before every token transfer (`vault`
  balance updates and `subscription` mandate updates), so a malicious token
  cannot observe stale balances or refund ceilings (#233). The Soroban host
  also refuses re-entry into a contract already on the call stack. A hostile
  token contract can still fail or grief a charge.
- **Keeper tips and front-running.** A plan may pay whoever settles a due
  charge a tip of at most 5% of the merchant's share (`MAX_KEEPER_BPS`), funded
  by the merchant. Settlement is open to any caller, so the first keeper to land
  a valid `charge` is paid, and a copycat that sees a pending settlement can
  submit an identical call and take the tip by paying a higher inclusion fee.
  That competition is the point of the feature, and the exposure is bounded:

  - The tip is a share of what the merchant was going to receive anyway. The
    subscriber is debited `mandate.amount` in total, tip or no tip, and the plan
    price, protocol fee and tip rate are frozen into the mandate at subscribe
    time, so no keeper can reprice a charge it settles.
  - A front-run can only collect the tip once. The first successful charge
    advances `charges_made` and pushes `next_charge` a full period ahead, so the
    copycat's second attempt fails with `NotDue` rather than charging twice.
  - The tip can only go to the caller, and the caller must authorize the call,
    so nobody can redirect a settlement's tip to a third party or collect on
    another keeper's behalf.
  - A losing keeper's transaction reverts at the due-time check; the only loss
    is its own network fee, and the subscriber, merchant and fee recipient are
    unaffected either way.

  In short, the extractable value is at most one capped tip per mandate per
  period, paid by the merchant, and it cannot be repeated, redirected or used
  to change any mandate's terms.
- **Fee rounding.** Integer basis-point math rounds the fee down, favouring the
  merchant. For a plan priced below 100 stroops with a 1% fee, the fee rounds to
  zero. The keeper tip rounds down too, this time in the merchant's favour.
- **Index entries can be archived.** Each position in a merchant's or
  subscriber's index is its own persistent entry with a 90-day TTL that is
  extended when written, not when read. An index position untouched for 90
  days is archived and skipped by the paged getters until it is restored. The
  mandates and plans themselves are unaffected, and the indexer keeps the full
  history.
- **Timestamp dependence.** Scheduling uses ledger timestamps, which validators
  may skew by a small margin. Periods are bounded below at 60 seconds
  (`MIN_PERIOD`) so skew cannot meaningfully accelerate billing.

## Externally visible behaviour changes

### Plan activation can be scheduled at a future ledger (#216)

`plan-registry:set_plan_activation_ledger(merchant, plan_id, Option<u32>)`
schedules, moves or clears the ledger from which a plan accepts new
subscribers, for coordinated launches. `Some(ledger)` must be after the current
ledger sequence, or the call fails with the new
`InvalidActivationLedger` (144). The schedule is stored under a side key
(`PlanActivationLedger`) so existing plans decode unchanged, and every change
emits `PlanActivationSet`. The new views `plan_activation_ledger` and
`plan_activated` read it; a plan without a schedule is activated at once.

Before that ledger, the subscription contract rejects new sign-ups and
upgrades with its new error `PlanNotYetActive` (375). The plan's `active` flag
is unchanged: a deactivated plan still rejects sign-ups after activation.
Mandates opened once the ledger is reached keep charging on their frozen
terms. Registries that predate the getter are read as having no schedule, so
the two contracts can be upgraded in either order.

Regression tests: `set_plan_activation_ledger_schedules_moves_and_clears`,
`set_plan_activation_ledger_rejects_a_ledger_that_is_not_in_the_future`,
`only_the_plan_owner_can_set_the_activation_ledger`,
`set_plan_activation_ledger_requires_merchant_auth`,
`plan_scheduled_activation_rejects_early_subscribers`.

### Mandate views expose `next_charge_ledger` (#360)

`subscription:mandate_terms` and its new `mandate_info` alias now return
`next_charge_ledger: u32` in `MandateTerms`, and
`subscriber_mandate_summaries` returns it in each `MandateSummary`. The value
is the ledger at which `charge` would accept the next charge as due, assumed
from `next_charge` and the current ledger at `SECONDS_PER_LEDGER` (5) seconds
a ledger. It is an estimate, never earlier than the current ledger and
saturating at `u32::MAX`, matching `estimated_end_detail`.

Regression test: `mandate_views_expose_next_charge_ledger`.

### Refund records state before calling the token (#233)

`subscription:refund` now writes `mandate.refunded` and publishes
`MandateUpdated` and `Refunded` before it calls the token contract's
`transfer`. Previously the transfer ran first and the refund counter was
written afterwards. Any transfer failure or received-amount mismatch still
returns an error, rolling the whole invocation back, storage and events
included, so callers see no successful outcome with stale state. This is
checks-effects-interactions hardening for hostile token contracts; it changes
no successful refund amount, event payload or error. The `charge`,
`charge_extra` and `upgrade` paths call the vault, which already updates the
subscriber's balance before its token transfer.

Regression test: `refund_writes_mandate_state_before_calling_the_token`.

### A plan accepts at most `MAX_ACCEPTED_TOKENS` tokens (#234)

`plan-registry:create_plan` and `create_plans` now reject a plan whose
`accepted_tokens` list holds more than `MAX_ACCEPTED_TOKENS` (10) entries,
with the new error `TooManyAcceptedTokens` (139), before anything is written.
Every loop over a plan's token list therefore has a fixed upper bound: the
duplicate check and the per-token index writes at creation, and the later
`delete_plan` mandate scan and committed-revenue recomputation that read the
list again. Without the cap, one plan with a very long list could make those
calls, and the transactions that run them, exhaust their resources.

Plans published with more tokens before this change keep working: the cap
applies to new plans only, and the views keep returning the stored list.

Regression tests: `create_plans_rejects_more_accepted_tokens_than_the_cap`,
`create_plans_accepts_the_maximum_accepted_tokens`.
### Vault admin has no path to subscriber funds; subscription wiring is fixed (#212)

Every vault admin entry point is now tested to move no tokens and change no
subscriber balance: `set_subscription`, `set_allowlist_enabled`,
`set_token_allowed`, `set_allowed_tokens`, `set_trusted_vault`,
`set_deposit_cap`, `set_min_balance`, `set_snapshot_interval`,
`set_large_withdrawal_threshold`, `emergency_withdraw`, `propose_admin`,
`accept_admin` and `upgrade_wasm`. Two admin paths that could move funds were
closed:

- **`set_subscription` is fixed after the first wiring.** It now fails with
  the new error `SubscriptionAlreadySet` (245) when a subscription contract is
  already configured. Previously an admin could repoint the vault at a
  contract they controlled and call its debit path to drain balances. A vault
  deployed without a subscription can still set it once; a vault already
  wired keeps its original pointer. Clients that previously replaced the
  subscription address must deploy a new vault or hand off to a new deployment;
  there is no in-place repoint.
- **`credit_from_vault` pulls and verifies the tokens.** It used to trust any
  trusted peer vault and credit a balance without checking that tokens arrived,
  so a same-admin contract could mint an unbacked balance and withdraw other
  subscribers' deposits. It now calls `transfer_in` and credits only after the
  vault's token balance grows by exactly `amount`. `transfer_between_vaults`
  pre-authorizes the destination's nested `token.transfer` with
  `authorize_as_current_contract` before calling `credit_from_vault`; a source
  vault that does not pre-authorize fails instead of leaving the destination
  underfunded. Vaults that use cross-vault transfers must be upgraded together,
  because an old source vault does not pre-authorize the new destination pull.
  A trusted peer that shares the admin and holds no tokens can no longer credit
  an arbitrary address.

Regression tests: `admin_has_no_path_to_user_funds`,
`admin_cannot_repoint_subscription_or_move_funds`,
`set_subscription_is_fixed_after_the_first_wiring`,
`subscription_pointer_cannot_be_replaced_and_only_wired_contract_debits` and
`trusted_peer_cannot_credit_an_unbacked_balance`.

### Cancelled mandates are explicitly rejected by charge (#270)

`charge` and `flag_failed_charge` already rejected cancelled or completed
mandates with `MandateNotActive` (305) through lifecycle checks. This change
adds explicit terminal-state guards for `MandateStatus::Cancelled` and
`MandateStatus::Completed` so a cancelled or merchant-ended mandate cannot be
charged even if lifecycle helpers change in the future. There is no new error
code or expected client-visible behavior change for valid callers; cancelled and
ended mandates still fail with `MandateNotActive`.

Regression tests: `cancelled_or_ended_mandate_can_never_be_charged`.

### Deployment wiring rejects self-referential addresses (#282)

`subscription::__constructor` now rejects invalid cross-contract wiring with
`InvalidAddress` (347) when `plan_registry` or `vault` is the subscription
contract itself, or when `vault == plan_registry`. `vault::set_subscription`
now rejects `InvalidAddress` (222) when the configured subscription address is
the vault contract itself. These checks fail before writing configuration, so a
miswired deployment cannot leave a contract pointing at itself or confusing
contract roles. Clients that previously relied on such wiring will now receive a
typed contract error during deployment/configuration.

Regression tests: `constructor_rejects_same_vault_and_plan_registry`,
`constructor_rejects_self_referential_addresses`,
`set_subscription_rejects_self_address`.

### Admin handover is two-step (#238)

`update_admin(new_admin)` has been removed from `plan-registry`, `subscription`
and `vault`. It set the admin role in one call, so a single compromised or
mistyped admin key could hand the contract to an address that never agreed to
hold it, with no way to undo the mistake.

Handover now takes two calls:

1. `propose_admin(new_admin)` — authorized by the current admin. This records
   `new_admin` under the new `DataKey::PendingAdmin` instance key and changes no
   authority. Proposing again overwrites the pending address, so a wrong
   proposal can be replaced before it is accepted.
2. `accept_admin(new_admin)` — authorized by `new_admin`. The role moves only
   when the proposed address itself accepts, and the pending proposal is
   consumed. Accepting with no proposal fails with `PendingAdminNotFound`
   (125 / 341 / 220) and accepting from any other address fails with
   `NotPendingAdmin` (126 / 342 / 221).

Clients that call `update_admin` must switch to the two-step flow. The admin
returned by `admin()` is unchanged until acceptance, and every admin-gated
entry point (`set_fee_bps`, `set_protocol_paused`, `set_subscription`,
`upgrade_wasm`, and so on) keeps using the stored `Admin` address. A deployment
whose `PendingAdmin` key is set but never accepted simply keeps its current
admin; there is no timeout.

Regression tests: `accept_admin_without_a_proposal_is_rejected`,
`accept_admin_rejects_an_address_that_was_not_proposed`,
`accept_admin_requires_the_proposed_admins_auth` and
`a_consumed_admin_proposal_cannot_be_replayed` in all three contract suites.

### Due-date overflow now reports `ScheduleOverflow` (#290)

The period and due-date arithmetic in `subscription` was reviewed for overflow
at large periods and ledger timestamps. All schedule math was already checked
or saturating except where noted here:

- `charge` computes the next due date as `now + period` with checked math. When
  that would exceed `u64::MAX` it now fails with `ScheduleOverflow` (318)
  instead of `AmountOverflow` (312). No state is written either way; only the
  error code a client sees changes. Keepers matching on `AmountOverflow` for
  this case should match `ScheduleOverflow` too.
- The `NextMandateId` increment uses checked math and the per-plan open-seat
  and index counters saturate rather than panic.

Regression tests: `charge_reports_schedule_overflow_when_next_due_date_exceeds_u64`,
`charge_succeeds_at_the_last_representable_due_date` and
`huge_period_plan_overflows_on_charge_not_on_subscribe`.

### Vault bounds deposit/withdraw cycling (#314)

`vault:deposit`, `deposit_for`, `withdraw`, `withdraw_to` and `withdraw_all` now share a
fixed 60-second window per `(user, token)`. At most 8 operations are accepted
inside one window; a ninth fails with `RateLimitExceeded` (no code change needed - already correct) before any balance is
written or any token moves. Windows are aligned to the Unix epoch and reset
deterministically, so a caller cannot keep extending one. The limit is per user
and token: other users, and the same user's other tokens, are unaffected.
`debit` and the mandate-aware debit paths used by charges are not counted, so
billing is unaffected.

This is a hardening change: an address that cycled tiny deposits and
withdrawals could otherwise rewrite the balance entry and emit events
indefinitely. Normal subscribers can still deposit and withdraw several times
a minute. A wallet that hits the limit should wait for the next window.

### Withdrawals and payouts reject the zero address (#236)

`vault:withdraw_to` now rejects `to` when it is the all-zero account or
contract address, with the new typed error `ZeroAddress` (217). `withdraw` and
`withdraw_all` apply the same check to `user`, and every debit path (`debit`,
`debit_split`, `debit_multi_mandate`) rejects zero-recipient legs, so a plan's
`payout`, the fee recipient, a keeper tip or a referral share cannot be sent to
an unset address. The check runs before any balance write, token transfer or
event, so a rejected call leaves the ledger untouched and consumes no
deposit/withdraw window budget.

This is a behaviour change for clients: a withdrawal to the zero strkey that
used to succeed (and burn the tokens) now fails with 3017. A charge whose
mandate carries a zero payout fails at settlement with
`subscription:VaultCallFailed` (337), because the vault rejects the leg; no
funds move and the mandate stays chargeable once the payout is corrected.

### Refund cap now accounts for referral fees and keeper tips (PR #301)

Previously, the refund cap (`merchant_received`) only subtracted the protocol fee
and keeper tip from the per-charge amount. It did not account for referral fees,
which are also paid out of the merchant's share. This meant a merchant with a
referral-enabled mandate could refund more than it actually received — up to the
(pre-referral) merchant gross per charge.

The fix updates `merchant_received` to also subtract the referral share (when a
referrer is set) before multiplying by `charges_made`. The refund cap is now:
`(amount - fee - tip - referral) * charges_made`

This is a hardening change: it reduces the maximum refundable amount for
mandates with referrers or keeper tips. No mandate can now refund more than the
merchant actually collected. Existing mandates without referrers or tips are
unaffected.

### Large withdrawals can require a co-signer (#433)

A subscriber can designate a co-signer with
`vault:set_withdrawal_cosigner(subscriber, cosigner)`, and the vault admin sets
a threshold with `set_large_withdrawal_threshold(admin, threshold)`. Once both
are in place, any `withdraw`, `withdraw_to` or `withdraw_all` that moves more
than the threshold needs the subscriber's **and** the co-signer's authorization
of that exact call; otherwise the host rejects it before anything is written or
transferred.

- **Opt-in.** The threshold only gates subscribers who designated a co-signer,
  so setting it never traps funds of subscribers who have none. A threshold of
  0 (the default) disables the requirement; a withdrawal of exactly the
  threshold needs only the subscriber.
- **The co-signer cannot be bypassed by the key it guards against.** Replacing
  a co-signer needs the current co-signer's signature, and removing one
  (`remove_withdrawal_cosigner`) needs both. A stolen subscriber key alone can
  neither swap the co-signer for its own nor drop it.
- **Charges are unaffected.** `debit` and the mandate debit paths are
  authorized by the subscription contract for charges the subscriber already
  mandated; they are not withdrawals.
- **Known limitation.** The threshold applies per call. A stolen subscriber key
  can still withdraw up to the threshold in each call, bounded by the #314
  operation limit (8 calls per (user, token) per 60 s). Pick the threshold with
  that in mind; a cumulative per-window allowance would be a follow-up.

### Authorization is bound to the network (#440)

An authorization signed for testnet cannot be replayed on mainnet (or the
reverse). Every mutating entry point in all three contracts authorizes through
the host's `require_auth`, and the payload a signer signs for it is the hash of
`HashIdPreimageSorobanAuthorization`: the network id (SHA-256 of the network
passphrase), a single-use nonce, an expiration ledger, and the exact contract,
function and arguments. No entry point accepts a signature as an argument or
verifies one itself, so there is no contract-level signature scheme that could
omit the network.

`cross_network_replay` in the subscription tests signs real ed25519
authorization entries for testnet, proves they work on testnet, and replays the
identical bytes on a mainnet-configured ledger, where `subscribe`, `set_paused`,
`set_max_charges` and `cancel` all reject them and leave state unchanged. A
control test shows the same call signed for mainnet succeeds there, so the
rejection is down to the network id alone. A source check in the same module
fails if a raw signature primitive (`ed25519_verify`, `secp256k1_recover`,
`secp256r1_verify`) is ever added to the subscription contract: such a check
would have to bind the network id, contract address and a nonce by hand.

### Explicit auth on every mutating entry point (#231)

The audit covered every public mutating entry point in `vault`, `subscription`
and `plan-registry`. Every one authorizes through the host's `require_auth` on
the correct account (caller, subscriber, merchant, plan owner, admin, operator,
keeper or peer contract), or is deliberately permissionless and documented as
such: `Subscription::flag_failed_charge`, `notify_upcoming_charge`,
`extend_merchant_mandates_ttl`, `activate_fee`, `cancel_deleted_plan_page`,
`mark_past_due` and `expire_past_due`. Those permissionless calls either only
record a fact anyone can check, finish work a merchant already authorized, or
move no money. `Subscription::charge` is also listed in the gate's allowlist
for historical reasons from ADR 0005, but it now requires `keeper.require_auth`
and is covered by negative auth tests.

No missing authorization was found, so this change adds **no externally
visible behaviour change** for valid callers and no new error code. Rejected
callers fail at the host's authorization check before any state is written.

What did change is the source-level auth coverage gate and its tests:

- `scripts/check_auth_tests.sh` stopped scanning a `#[contractimpl]` block at
the first four-space `}` after a function that returns a struct literal, so it
silently skipped almost every entry point after that function. The parser now
matches the closing brace of the whole impl block. With the full set of entry
points checked (54 public in plan-registry, 85 in subscription, 62 in vault),
the allowlist was completed for view and permissionless functions.
- Negative auth tests were added where the gate found no real assertion that a
  missing signature fails: in the vault,
  `set_allowed_tokens_requires_admin_auth`,
  `set_reserves_requires_the_user_auth`,
  `set_trusted_vault_requires_admin_auth`,
  `credit_from_vault_requires_the_peer_vault_auth` and
  `transfer_between_vaults_requires_the_user_auth`; in plan-registry,
  `set_subscription_contract_requires_admin_auth`,
  `set_plan_minimum_commitment_requires_merchant_auth`,
  `set_plan_trial_period_requires_merchant_auth`,
  `set_plan_setup_fee_requires_merchant_auth`,
  `propose_plan_owner_requires_merchant_auth`,
  `accept_plan_owner_requires_new_owner_auth` and
  `accept_merchant_owner_requires_new_owner_auth`; and in subscription,
  `set_max_charges_requires_subscriber_auth`. The existing
  `propose_merchant_owner_requires_merchant_auth` test now fails the call with
  an empty auth set and checks that no proposal was stored, instead of only
  asserting an event emitted under `mock_all_auths`.

## Token Address Validation (#235)

- `vault::set_token_allowed` (when `allowed == true`) and `plan-registry::create_plan` reject zero/burn addresses (`CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4`, `GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF`) and self-referential contract addresses with `Error::InvalidAddress`.
