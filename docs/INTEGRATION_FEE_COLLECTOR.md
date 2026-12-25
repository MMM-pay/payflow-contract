# Integrating a protocol-fee collector

How an external protocol (a wallet, marketplace, DAO treasury or other
contract) receives a share of the money Payflow settles.

Read this first, because it shapes every integration:

- **Payflow pushes fees; it does not hold them.** Each share is transferred to
  its recipient inside the same transaction as the charge. No fee balance builds
  up in Payflow, and no Payflow contract has a `claim` entry point.
- **There is no on-chain collector registry.** An address becomes a recipient
  through one of the three routes below.
- **To accumulate fees and claim them later, use a contract you own as the
  recipient.** [Claiming accumulated fees](#claiming-accumulated-fees) has a
  complete example.

## Registering a fee collector address

| Route | Who sets it | Rate | Scope |
| --- | --- | --- | --- |
| **Protocol fee** (`fee_to`) | Whoever deploys the Subscription contract | `fee_bps`, at most 1,000 (10%) of the charge | Every mandate in that deployment |
| **Referral share** (`referrer`) | The subscriber, when signing `subscribe` | The plan's `referral_bps`, at most 2,000 (20%) of the charge after the protocol fee | That one mandate |
| **Keeper tip** (`keeper`) | Whoever calls `charge` | The plan's `keeper_bps`, at most 500 (5%) of the charge after the protocol fee | That one charge |

**A third party integrating with an existing deployment normally uses the
referral share.** It needs no permission from the Payflow admin: the merchant
publishes a plan with a non-zero `referral_bps`, and your app passes your
address as `referrer` when it builds the subscriber's `subscribe` call.

### As the protocol fee recipient

`fee_to` is a constructor argument of the Subscription contract. With the deploy
script:

```bash
FEE_TO=C...YOUR_COLLECTOR FEE_BPS=100 ./scripts/deploy.sh testnet
```

**`fee_to` cannot be changed afterwards.** There is no setter, so moving it means
a new deployment or a contract upgrade that adds one. If the split between
partners may change, point `fee_to` at a contract you control instead of at a
partner's wallet. The admin can change the *rate* for new mandates with
`set_fee_bps`.

### As a referrer

`referrer` is the last argument of `subscribe`, `subscribe_at` and the other
sign-up calls. It is frozen into the mandate: it cannot be added, changed or
removed later.

### Check that the address can receive the token

A charge is all-or-nothing. If any recipient cannot be paid, the whole charge
fails with `VaultCallFailed`, and the merchant is not paid either. So before
registering an address:

- **Classic account (`G...`):** it must exist and hold a trustline for every
  Stellar asset it will be paid in (native XLM needs no trustline), with room
  under the trustline limit.
- **Contract (`C...`):** needs no trustline, but must have a way to move tokens
  out, or the fees are stuck.
- The all-zero account and contract addresses are rejected by the vault.

A `fee_to` that cannot receive a token blocks **every** charge in that token
that carries a fee.

## The revenue split

For a charge of `amount`, using integer division that rounds down:

```text
fee             = amount × fee_bps / 10,000                    → fee_to
merchant_gross  = amount − fee
tip             = merchant_gross × keeper_bps / 10,000         → keeper
referral        = merchant_gross × referral_bps / 10,000       → referrer (0 if none)
merchant_amount = merchant_gross − tip − referral              → payout
```

The four shares always add up to `amount`; anything lost to rounding goes to the
merchant. For a charge of 10,000 units at `fee_bps` 100, `keeper_bps` 200 and
`referral_bps` 1,000:

| Recipient | Calculation | Units |
| --- | --- | ---: |
| `fee_to` | 10,000 × 1% | 100 |
| `keeper` | 9,900 × 2% | 198 |
| `referrer` | 9,900 × 10% | 990 |
| `payout` (merchant) | the remainder | 8,712 |

- **Rates are frozen at sign-up.** `set_fee_bps` emits `FeeChanged` and affects
  only mandates opened afterwards.
- **Partial charges pay partial shares.** If the merchant allows them
  (`set_plan_partial_charge`) and the vault is short, `amount` is what was
  actually billed. `simulate_charge` always previews the full price, so rely on
  events, not previews, for accounting.
- **Very small charges can round a share to zero**, in which case no transfer is
  made for it.
- **What each kind of payment pays out:**

  | Payment | Protocol fee | Keeper tip | Referral |
  | --- | --- | --- | --- |
  | `charge` | yes | yes | yes |
  | `charge_extra` | yes | yes | yes |
  | `upgrade` (prorated difference) | yes | no | no |

- **Refunds do not reverse fees.** `refund` moves the merchant's own tokens to
  the subscriber. The collector, keeper and referrer keep what they were paid.

## Claiming accumulated fees

If a wallet is the recipient, there is nothing to claim: the tokens are in it as
soon as the charge settles.

To accumulate fees and pay them out on demand, or to divide one stream between
several parties, make the recipient a contract. This one splits everything it
receives between a partner and a treasury. Use its address as `fee_to` or as
`referrer`; the code is the same.

### Rust: the collector contract

```rust
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::TokenClient, Address, Env,
};

const BPS_DENOMINATOR: i128 = 10_000;
/// About 30 and 90 days of ledgers at 5 seconds each.
const TTL_THRESHOLD: u32 = 518_400;
const TTL_BUMP: u32 = 1_555_200;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CollectorError {
    InvalidConfig = 1,
    NotABeneficiary = 2,
    NothingToClaim = 3,
    Overflow = 4,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub partner: Address,
    pub treasury: Address,
    /// The partner's share of everything received; the treasury gets the rest.
    pub partner_bps: u32,
}

#[contracttype]
enum DataKey {
    Config,
    /// Amount already paid to (beneficiary, token).
    Claimed(Address, Address),
}

#[contract]
pub struct FeeCollector;

#[contractimpl]
impl FeeCollector {
    pub fn __constructor(env: Env, config: Config) -> Result<(), CollectorError> {
        if config.partner == config.treasury || config.partner_bps > 10_000 {
            return Err(CollectorError::InvalidConfig);
        }
        env.storage().instance().set(&DataKey::Config, &config);
        Ok(())
    }

    /// What `beneficiary` could claim in `token` right now.
    pub fn claimable(
        env: Env,
        beneficiary: Address,
        token: Address,
    ) -> Result<i128, CollectorError> {
        let config: Config = env.storage().instance().get(&DataKey::Config).unwrap();
        let partner_claimed = Self::claimed(&env, &config.partner, &token);
        let treasury_claimed = Self::claimed(&env, &config.treasury, &token);

        // Payflow only transfers tokens in and never calls this contract, so
        // the total received is worked out from the balance.
        let received = TokenClient::new(&env, &token)
            .balance(&env.current_contract_address())
            .checked_add(partner_claimed)
            .and_then(|sum| sum.checked_add(treasury_claimed))
            .ok_or(CollectorError::Overflow)?;
        let partner_share = received
            .checked_mul(i128::from(config.partner_bps))
            .ok_or(CollectorError::Overflow)?
            / BPS_DENOMINATOR;

        if beneficiary == config.partner {
            Ok(partner_share - partner_claimed)
        } else if beneficiary == config.treasury {
            Ok(received - partner_share - treasury_claimed)
        } else {
            Err(CollectorError::NotABeneficiary)
        }
    }

    /// Pay `beneficiary` everything it is owed in `token`.
    pub fn claim(env: Env, beneficiary: Address, token: Address) -> Result<i128, CollectorError> {
        beneficiary.require_auth();
        let amount = Self::claimable(env.clone(), beneficiary.clone(), token.clone())?;
        if amount <= 0 {
            return Err(CollectorError::NothingToClaim);
        }

        // Record the claim before the external call.
        let key = DataKey::Claimed(beneficiary.clone(), token.clone());
        let claimed = Self::claimed(&env, &beneficiary, &token);
        env.storage().persistent().set(&key, &(claimed + amount));
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);

        TokenClient::new(&env, &token).transfer(
            &env.current_contract_address(),
            &beneficiary,
            &amount,
        );
        Ok(amount)
    }

    fn claimed(env: &Env, beneficiary: &Address, token: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Claimed(beneficiary.clone(), token.clone()))
            .unwrap_or(0)
    }
}
```

This is an example, not an audited contract. Its split is fixed at deployment,
and it assumes a token whose balances change only through transfers.

### Rust: register it and claim

An end-to-end test: the collector is `fee_to`, a second address is the referrer,
and a charge pays both.

```rust
#[cfg(test)]
mod test {
    use super::*;
    use payflow_plan_registry::{PlanRegistry, PlanRegistryClient};
    use payflow_subscription::{Subscription, SubscriptionClient};
    use payflow_vault::{Vault, VaultClient};
    use soroban_sdk::{
        testutils::{Address as _, Ledger as _},
        token::StellarAssetClient,
        vec, String, Symbol,
    };

    #[test]
    fn fees_accumulate_in_the_collector_and_are_claimed() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000_000);

        let admin = Address::generate(&env);
        let merchant = Address::generate(&env);
        let subscriber = Address::generate(&env);
        let keeper = Address::generate(&env);
        let referrer = Address::generate(&env);
        let partner = Address::generate(&env);
        let treasury = Address::generate(&env);
        let token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        // 1. Deploy the collector: 40% to the partner, 60% to the treasury.
        let config = Config {
            partner: partner.clone(),
            treasury: treasury.clone(),
            partner_bps: 4_000,
        };
        let collector_id = env.register(FeeCollector, (config,));
        let collector = FeeCollectorClient::new(&env, &collector_id);

        // 2. Register it as `fee_to` (1%) when deploying Subscription.
        let registry_id = env.register(PlanRegistry, (admin.clone(),));
        let vault_id = env.register(Vault, (admin.clone(), 10_000u32, 17_280u32));
        let subscription_id = env.register(
            Subscription,
            (
                admin.clone(),
                registry_id.clone(),
                vault_id.clone(),
                100u32,
                collector_id.clone(),
            ),
        );
        let registry = PlanRegistryClient::new(&env, &registry_id);
        let vault = VaultClient::new(&env, &vault_id);
        let subscription = SubscriptionClient::new(&env, &subscription_id);
        registry.set_subscription_contract(&subscription_id);
        vault.set_subscription(&subscription_id);

        // 3. The merchant offers a 2% keeper tip and a 10% referral share.
        let empty = String::from_str(&env, "");
        let plan_id = registry.create_plan(
            &merchant,
            &vec![&env, token.clone()],
            &10_000,    // amount
            &2_592_000, // period: 30 days
            &String::from_str(&env, "Pro"),
            &empty,
            &200, // keeper_bps
            &Symbol::new(&env, ""),
            &empty,
            &0,     // available_until
            &1_000, // referral_bps
            &None,  // payout: the merchant
            &0,     // max_subscribers
            &None,  // retry_window_ledgers
        );

        // 4. The subscriber signs up through a partner app, the referrer.
        StellarAssetClient::new(&env, &token).mint(&subscriber, &50_000);
        vault.deposit(&subscriber, &token, &50_000);
        let mandate_id = subscription.subscribe(
            &subscriber,
            &plan_id,
            &token,
            &0,
            &0,
            &Some(referrer.clone()),
        );

        // 5. A charge pays every recipient straight away.
        subscription.charge(&keeper, &mandate_id);
        let balance = |who: &Address| TokenClient::new(&env, &token).balance(who);
        assert_eq!(balance(&collector_id), 100);
        assert_eq!(balance(&keeper), 198);
        assert_eq!(balance(&referrer), 990);
        assert_eq!(balance(&merchant), 8_712);

        // 6. The collector's beneficiaries claim when they like.
        assert_eq!(collector.claim(&partner, &token), 40);
        assert_eq!(
            collector.try_claim(&partner, &token),
            Err(Ok(CollectorError::NothingToClaim))
        );

        // The next charge tops the collector up; earlier claims are counted.
        env.ledger().set_timestamp(1_000_000 + 2_592_000);
        subscription.charge(&keeper, &mandate_id);
        assert_eq!(collector.claim(&partner, &token), 40);
        assert_eq!(collector.claim(&treasury, &token), 120);
        assert_eq!(balance(&collector_id), 0);
    }
}
```

## TypeScript: register, preview, reconcile and claim

`@mmm-pay/contracts` has the generated clients.

```ts
import {
  Address,
  Networks,
  contract,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { SubscriptionClient } from "@mmm-pay/contracts";

const rpcUrl = "https://soroban-testnet.stellar.org";
const networkPassphrase = Networks.TESTNET;

type Signer = {
  publicKey: string;
  signTransaction: contract.ClientOptions["signTransaction"];
};

/** Register `referrer` on a new mandate. The subscriber signs. */
export async function subscribeWithReferrer(
  subscriptionId: string,
  subscriber: Signer,
  plan: { id: bigint; token: string },
  referrer: string,
): Promise<bigint> {
  const client = new SubscriptionClient({
    contractId: subscriptionId,
    rpcUrl,
    networkPassphrase,
    ...subscriber,
  });
  const tx = await client.subscribe({
    subscriber: subscriber.publicKey,
    plan_id: plan.id,
    token: plan.token,
    max_charges: 0, // no limit
    max_total: 0n, // no limit
    referrer,
  });
  const { result } = await tx.signAndSend();
  return result.unwrap();
}

/** What the next charge of a mandate would pay each collector. Read-only. */
export async function previewShares(
  subscriptionId: string,
  keeper: string,
  mandateId: bigint,
) {
  const client = new SubscriptionClient({
    contractId: subscriptionId,
    rpcUrl,
    networkPassphrase,
  });
  const tx = await client.simulate_charge({ keeper, mandate_id: mandateId });
  const { fee_to, fee, referrer, referral, chargeable } = tx.result.unwrap();
  return { fee_to, fee, referrer, referral, chargeable };
}

/**
 * Everything `collector` was paid from `startLedger` on, per token. The vault
 * emits one `Debit` per payment with the recipient as a topic, so this covers
 * charges, extra charges and upgrades, for `fee_to` and `referrer` alike.
 */
export async function feesReceived(
  vaultId: string,
  collector: string,
  startLedger: number,
): Promise<Map<string, bigint>> {
  const server = new rpc.Server(rpcUrl);
  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [vaultId],
      // Topics: event name, user, token, to.
      topics: [
        [
          xdr.ScVal.scvSymbol("debit").toXDR("base64"),
          "*",
          "*",
          nativeToScVal(Address.fromString(collector)).toXDR("base64"),
        ],
      ],
    },
  ];

  const totals = new Map<string, bigint>();
  const limit = 100;
  let page = await server.getEvents({ startLedger, filters, limit });
  for (;;) {
    for (const event of page.events) {
      const token: string = scValToNative(event.topic[2]!);
      const { amount } = scValToNative(event.value) as { amount: bigint };
      totals.set(token, (totals.get(token) ?? 0n) + amount);
    }
    // One request scans a limited range of ledgers, so a short or empty page
    // is not the end: stop only once the cursor has reached the latest ledger.
    const scannedTo = Number(BigInt(page.cursor.split("-")[0]!) >> 32n);
    if (page.events.length < limit && scannedTo >= page.latestLedger) {
      return totals;
    }
    page = await server.getEvents({ cursor: page.cursor, filters, limit });
  }
}

/** Claim from the example FeeCollector contract above. */
export async function claimFees(
  collectorId: string,
  beneficiary: Signer,
  token: string,
): Promise<bigint> {
  const client = await contract.Client.from({
    contractId: collectorId,
    rpcUrl,
    networkPassphrase,
    ...beneficiary,
  });
  // The client is built from the deployed contract's spec at run time, so
  // TypeScript cannot know its methods.
  const { claim } = client as unknown as {
    claim: (args: {
      beneficiary: string;
      token: string;
    }) => Promise<contract.AssembledTransaction<contract.Result<bigint>>>;
  };
  const tx = await claim({ beneficiary: beneficiary.publicKey, token });
  const { result } = await tx.signAndSend();
  return result.unwrap();
}
```

## Reconciling payments

| Event | Contract | Use it to |
| --- | --- | --- |
| `Debit` | Vault | Total everything an address received; `to` is a topic. |
| `Charged`, `ExtraCharged` | Subscription | Break a payment into `fee`, `tip` and `referral`, per mandate. |
| `ReferralPaid` | Subscription | Follow one referrer; `referrer` is a topic. Emitted by `charge` only, **not** by `charge_extra`. |
| `FeeChanged` | Subscription | Notice a new protocol rate for future mandates. |

RPC nodes keep events for a limited time (about a week on the public testnet
node), so store what you read if you need a longer history. Field-by-field layouts are in
[events.md](events.md).

## Checklist

- [ ] The collector address can receive every token involved.
- [ ] A contract collector has a tested way to pay tokens out.
- [ ] `fee_to` is an address you can live with for the life of the deployment.
- [ ] For referrals, the plan's `referral_bps` is above zero *before* the
      subscriber signs up.
- [ ] Reconciliation reads the vault's `Debit` events, not just `ReferralPaid`.

See also [ARCHITECTURE.md](ARCHITECTURE.md) for where the split happens in the
full flow, and [MAINNET.md](MAINNET.md) for the deployment checks on `FEE_TO`.
