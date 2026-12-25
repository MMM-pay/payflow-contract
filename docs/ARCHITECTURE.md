# Architecture

Payflow is three Soroban contracts that together run recurring payments on
Stellar:

| Contract | Source | Owns | Moves tokens? |
| --- | --- | --- | --- |
| **Plan Registry** | [`contracts/plan-registry`](../contracts/plan-registry) | Merchants' plans: price, period, accepted tokens, keeper and referral rates, payout address, pauses. | No |
| **Subscription** | [`contracts/subscription`](../contracts/subscription) | Mandates (a subscriber's standing authorization against one plan), the billing schedule, fee configuration and the protocol pause. | No; it instructs the Vault |
| **Vault** | [`contracts/vault`](../contracts/vault) | Subscribers' deposited balances, reserves and spend limits. | Yes: the only contract that pays out |

Three rules hold the design together:

- **Terms are frozen at sign-up.** `subscribe` copies the plan's price, period,
  token, fee, keeper and referral rates, payout address and referrer into the
  mandate. Later plan edits or fee changes never reprice an open mandate.
- **Only the Subscription contract can debit the Vault**
  (`require_subscription`), and only for a mandate that is due. See
  [ADR 0001](adr/0001-vault-separate-from-billing.md).
- **Charging is permissionless.** Any keeper may settle a due mandate and is
  paid a tip for it. See [ADR 0005](adr/0005-permissionless-charge.md).

## Subscribe → charge → settle

The full lifecycle of one subscription, from the merchant publishing a plan to
the merchant being paid. Arrows are contract calls with their key parameters;
dashed arrows are return values. Validation and storage writes are grouped into
notes. Error names are in
[`contracts/subscription/src/error.rs`](../contracts/subscription/src/error.rs).

```mermaid
sequenceDiagram
    autonumber
    actor M as Merchant wallet
    actor S as Subscriber wallet
    actor K as Keeper
    participant Reg as Plan Registry contract
    participant Sub as Subscription contract
    participant V as Vault contract

    Note over M,Reg: 1. Publish a plan
    M->>Reg: create_plan(merchant, accepted_tokens, amount,<br/>period, keeper_bps, referral_bps, payout, …)
    Note over Reg: merchant.require_auth()<br/>keeper_bps ≤ 500, referral_bps ≤ 2 000<br/>payout defaults to the merchant
    Reg-->>M: plan_id (event PlanCreated)

    Note over S,V: 2. Fund the vault
    S->>V: deposit(user = subscriber, token, amount)
    Note over V: subscriber.require_auth()<br/>token.transfer(subscriber → vault, amount)
    V-->>S: ok (event Deposit)

    Note over S,V: 3. Subscribe
    S->>Sub: subscribe(subscriber, plan_id, token, max_charges, max_total, referrer)
    Note over Sub: subscriber.require_auth()<br/>fails with ProtocolPaused while paused
    Sub->>Reg: get_plan(plan_id)
    Reg-->>Sub: Plan {merchant, amount, period, accepted_tokens,<br/>keeper_bps, referral_bps, payout}
    Note over Sub: plan active, token accepted, seats free<br/>(PlanNotFound, PlanInactive, TokenNotAccepted, PlanFull)
    Sub->>V: unreserved_balance(subscriber, token)
    V-->>Sub: balance, must be ≥ plan amount (InsufficientBalance)
    Sub->>Reg: plan_grace_period(plan_id)
    Reg-->>Sub: grace_period_secs
    Sub->>Reg: plan_minimum_commitment(plan_id)
    Reg-->>Sub: minimum_commitment (MinimumCommitmentNotMet)
    Note over Sub: write Mandate with frozen amount, period, token,<br/>fee_bps, keeper_bps, referral_bps, payout, referrer<br/>next_charge = now
    Sub-->>S: mandate_id (events Subscribed, MandateUpdated, CommittedRevenueChanged)

    Note over K,V: 4. Charge, once the mandate is due
    K->>Sub: simulate_charge(keeper, mandate_id)
    Sub-->>K: ChargeSimulation {chargeable, due_at, payout, merchant_amount,<br/>fee_to, fee, tip, referrer, referral}
    K->>Sub: charge(keeper, mandate_id)
    Note over Sub: keeper.require_auth()<br/>mandate active, now ≥ next_charge, under max_charges and max_total<br/>(MandateNotActive, NotDue, MaxChargesReached)
    Sub->>Reg: plan_charge_terms(plan_id)
    Reg-->>Sub: PlanChargeTerms {charges_paused,<br/>allow_partial_charge} (PlanChargesPaused)
    opt allow_partial_charge
        Sub->>V: debitable(subscriber, token, mandate_id)
        V-->>Sub: available: bill min(amount, available)
    end
    Note over Sub: split_amount(mandate, amount)<br/>fee = amount × fee_bps / 10 000<br/>tip = (amount − fee) × keeper_bps / 10 000<br/>referral = (amount − fee) × referral_bps / 10 000<br/>merchant_amount = amount − fee − tip − referral
    Sub->>V: debit_multi_mandate(subscriber, token, mandate_id, legs)<br/>legs = [(payout, merchant_amount), (fee_to, fee),<br/>(keeper, tip), (referrer, referral)]
    Note over V: require_subscription(): caller must be the Subscription contract<br/>total ≤ unreserved balance + this mandate's reserve, within spend limit<br/>(InsufficientBalance → charge fails with VaultCallFailed, nothing changes)

    Note over V,M: 5. Settle: the vault pays every leg in the same transaction
    V->>M: token.transfer(vault → payout, merchant_amount)
    V->>K: token.transfer(vault → keeper, tip), if tip > 0
    Note over V: token.transfer(vault → fee_to, fee), if fee > 0<br/>token.transfer(vault → referrer, referral), if referral > 0<br/>one Debit event per paid leg
    V-->>Sub: ok
    Note over Sub: charges_made += 1, total_spent += amount<br/>next_charge = now + period<br/>status Completed at max_charges or max_total
    Sub-->>K: ChargeResult (events Charged, MandateUpdated,<br/>PartialCharge, ReferralPaid and MandateCompleted when they apply)
```

Notes on the flow:

- **No money moves on subscribe**, unless the subscriber uses
  `subscribe_with_deposit`, which runs stages 2 and 3 under one
  authorization. The first charge is due at `next_charge`: immediately for
  `subscribe`, or at `start` for `subscribe_at`.
- **Settlement is atomic with the charge.** From `charge` onwards, stages 4
  and 5 are one transaction. If any leg cannot be paid, the whole charge
  reverts with `VaultCallFailed` and the mandate stays due. There is nothing to claim later. Every recipient,
  including the protocol's `fee_to`, is paid directly. See
  [INTEGRATION_FEE_COLLECTOR.md](INTEGRATION_FEE_COLLECTOR.md).
- **Partial charges are opt-in per plan.** With `set_plan_partial_charge`, a
  vault that cannot cover the full price pays what it can, and the split above
  applies to that smaller amount. The shortfall is not carried over.
- **Keepers** usually find due mandates with `due_mandates(merchant, start,
  limit)` or `is_due(mandate_id)`, and preview the payout with
  `simulate_charge` before paying fees to submit `charge`.
- **A failed charge** (an empty vault) can be recorded by anyone with
  `flag_failed_charge(mandate_id)`. It moves no money; the first flag in a run
  of failures emits `ChargeFailed`, so off-chain dunning can react.

[sequence-diagrams.md](sequence-diagrams.md) has narrower diagrams for the
pre-charge notice, one-off extra charges, cancel and pause flows. The event
payloads named here are listed in [events.md](events.md).
