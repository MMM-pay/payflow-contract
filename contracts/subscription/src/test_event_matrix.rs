//! What every state-changing entry point emits (#228).
//!
//! `ROWS` holds one case per entry point and per variation that changes which
//! events it emits. For each, the whole list of emitted events is compared,
//! so a missing event, an extra one, a changed field or a changed order all
//! fail. Unauthorized and refused calls must emit nothing. A row expecting no
//! events records that the entry point changes state silently.
#![cfg(test)]
extern crate std;

use super::*;
use payflow_plan_registry::{PlanRegistry, PlanRegistryClient as RegistryClient};
use payflow_vault::{Vault, VaultClient as RealVaultClient};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::StellarAssetClient,
    xdr::{ContractEvent, ContractEventBody, ScMap, ScSymbol, ScVal},
    Address, BytesN, Env, Event, String, Symbol, Vec,
};
use std::{boxed::Box, rc::Rc, string::String as StdString, vec::Vec as StdVec};

const LIB: &str = include_str!("lib.rs");
const EVENTS: &str = include_str!("events.rs");
const REFERENCE: &str = include_str!("../../../docs/events.md");

type Call = Box<dyn Fn() -> bool>;

/// One entry point, arranged and ready to be called.
struct Case {
    /// The call under test. Returns whether it succeeded.
    call: Call,
    /// The same entry point called so that it fails with authorization in
    /// place, where such a call exists.
    refused: Option<Call>,
    /// Every event the successful call must emit, in order. Empty for an entry
    /// point whose documentation lists no event. Evaluated after the call.
    expected: Box<dyn Fn() -> StdVec<ContractEvent>>,
}

struct Row {
    /// Entry point under test. One entry point may have several rows.
    name: &'static str,
    /// Whether anyone may call it, so there is no authorization to withhold.
    permissionless: bool,
    arrange: fn(Rc<World>) -> Case,
}

const fn row(name: &'static str, arrange: fn(Rc<World>) -> Case) -> Row {
    Row {
        name,
        permissionless: false,
        arrange,
    }
}

/// A row anyone may call.
const fn open_row(name: &'static str, arrange: fn(Rc<World>) -> Case) -> Row {
    Row {
        name,
        permissionless: true,
        arrange,
    }
}
fn case(
    call: impl Fn() -> bool + 'static,
    refused: impl Fn() -> bool + 'static,
    expected: impl Fn() -> StdVec<ContractEvent> + 'static,
) -> Case {
    Case {
        call: Box::new(call),
        refused: Some(Box::new(refused)),
        expected: Box::new(expected),
    }
}

/// Events of the last call, from every contract involved.
fn nothing_emitted(w: &World) -> bool {
    w.env.events().all().events().is_empty()
}

fn topic_name(event: &ContractEvent) -> StdString {
    let ContractEventBody::V0(body) = &event.body;
    let Some(ScVal::Symbol(ScSymbol(name))) = body.topics.first() else {
        panic!("topic 0 is not a symbol");
    };
    name.to_utf8_string_lossy()
}

fn schema_version(event: &ContractEvent) -> Option<u32> {
    let ContractEventBody::V0(body) = &event.body;
    let ScVal::Map(Some(ScMap(entries))) = &body.data else {
        return None;
    };
    entries
        .iter()
        .find_map(|entry| match (&entry.key, &entry.val) {
            (ScVal::Symbol(ScSymbol(name)), ScVal::U32(version))
                if name.to_utf8_string_lossy() == "version" =>
            {
                Some(*version)
            }
            _ => None,
        })
}

/// `PlanCreated` as it appears in topic 0: `plan_created`.
fn snake_case(name: &str) -> StdString {
    let mut out = StdString::new();
    for (i, c) in name.chars().enumerate() {
        if c.is_ascii_uppercase() && i > 0 {
            out.push('_');
        }
        out.push(c.to_ascii_lowercase());
    }
    out
}

/// Names of the lines of `source` that start with `prefix`, up to `end`.
fn declared(source: &str, prefix: &str, end: char) -> StdVec<StdString> {
    source
        .lines()
        .filter_map(|line| line.strip_prefix(prefix)?.split(end).next())
        .map(StdString::from)
        .collect()
}

#[test]
fn every_state_change_emits_exactly_its_documented_events() {
    let mut seen = StdVec::new();
    for row in ROWS {
        let w = Rc::new(world());
        let case = (row.arrange)(w.clone());
        assert!((case.call)(), "{} failed", row.name);
        let emitted = w.env.events().all().filter_by_contract(&w.id);
        let emitted = emitted.events().to_vec();
        assert_eq!(emitted, (case.expected)(), "events of {}", row.name);
        for event in &emitted {
            let name = topic_name(event);
            assert_eq!(schema_version(event), Some(1), "schema version of {name}");
            assert!(
                REFERENCE.contains(&std::format!("(`{name}`)")),
                "{name} is missing from docs/events.md"
            );
            seen.push(name);
        }
    }

    // Every event the contract declares is covered above, so an event cannot
    // be added without a row that emits it.
    for event in declared(EVENTS, "pub struct ", ' ') {
        let covered = seen.contains(&snake_case(&event));
        assert_eq!(
            covered,
            !NEVER_EMITTED.contains(&event.as_str()),
            "coverage of {event}"
        );
    }
}

#[test]
fn unauthorized_calls_change_nothing_and_emit_nothing() {
    for row in ROWS.iter().filter(|row| !row.permissionless) {
        let w = Rc::new(world());
        let case = (row.arrange)(w.clone());
        w.env.set_auths(&[]);
        assert!(!(case.call)(), "{} needs no authorization", row.name);
        assert!(nothing_emitted(&w), "unauthorized {} emitted", row.name);
    }
}

#[test]
fn refused_calls_emit_nothing() {
    for row in ROWS {
        let w = Rc::new(world());
        let case = (row.arrange)(w.clone());
        if let Some(refused) = case.refused {
            assert!(!refused(), "{} was not refused", row.name);
            assert!(nothing_emitted(&w), "refused {} emitted", row.name);
        }
    }
}

/// A new entry point fails here until it gets a row, or is declared read-only.
#[test]
fn every_entry_point_is_in_the_matrix_or_read_only() {
    let mut entry_points = declared(LIB, "        pub fn ", '(');
    entry_points.sort();
    let mut classified: StdVec<StdString> = ROWS
        .iter()
        .map(|row| row.name)
        .chain(READ_ONLY.iter().copied())
        .map(StdString::from)
        .collect();
    classified.sort();
    classified.dedup();
    assert_eq!(entry_points, classified);
}

#[test]
fn every_event_declares_a_schema_version() {
    let events = declared(EVENTS, "pub struct ", ' ').len();
    let versions = EVENTS.matches("\n    pub version: u32,").count();
    assert!(events > 0);
    assert_eq!(versions, events);
}

/// Events declared but not emitted by any entry point.
const NEVER_EMITTED: &[&str] = &["SubscribedMany", "PauseExpired"];

/// Entry points that change no state beyond storage lifetimes. The constructor
/// runs at deployment.
const READ_ONLY: &[&str] = &[
    "__constructor",
    "admin",
    "calculate_proration",
    "can_notify_upcoming_charge",
    "charge_batch_limit",
    "committed_per_period",
    "dispute_timeout",
    "due_mandates",
    "estimate_storage_cost",
    "estimated_end",
    "estimated_end_detail",
    "extend_merchant_mandates_ttl",
    "fee_bps",
    "first_failed_charge",
    "get_mandate",
    "health",
    "is_due",
    "is_in_grace_period",
    "is_mandate_tombstoned",
    "mandate_creation_paused",
    "mandate_dispute",
    "mandate_grace_period",
    "mandate_info",
    "mandate_minimum_commitment",
    "mandate_setup_fee",
    "mandate_spend_limit",
    "mandate_terms",
    "mandate_trial_period",
    "merchant_mandate_count",
    "merchant_mandates",
    "min_fee_delay",
    "next_mandate_id",
    "operator",
    "pending_fee",
    "pending_usage",
    "plan_committed_per_period",
    "plan_committed_revenue",
    "plan_mandate_count",
    "plan_mandates",
    "plan_registry",
    "plan_subscriber_count",
    "protocol_paused",
    "quote_charge",
    "quote_upgrade",
    "simulate_charge",
    "subscriber_mandate_count",
    "subscriber_mandate_summaries",
    "subscriber_mandates",
    "upgrade_history",
    "vault",
    "version",
];

const NOW: u64 = 1_000_000;
const MONTH: u64 = 2_592_000;
const DISPUTE_LEDGERS: u32 = 10;
const PRICE: i128 = 10_000;
const FEE_BPS: u32 = 100;
/// Protocol fee on `PRICE`.
const FEE: i128 = 100;
const FUNDS: i128 = 100_000;
/// A mandate id that does not exist.
const MISSING: u64 = 99;
const UPGRADE_WASM: &[u8] = include_bytes!("../testdata/payflow_subscription.wasm");

struct World {
    env: Env,
    c: SubscriptionClient<'static>,
    id: Address,
    registry: RegistryClient<'static>,
    vault: RealVaultClient<'static>,
    minter: StellarAssetClient<'static>,
    admin: Address,
    merchant: Address,
    keeper: Address,
    token: Address,
    /// Holds `FUNDS` in the vault.
    user: Address,
    other: Address,
    zero: Address,
    /// Costs `PRICE` a month, with no keeper tip or referral share.
    plan: u64,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let registry_id = env.register(PlanRegistry, (admin.clone(),));
    let vault_id = env.register(
        Vault,
        (
            admin.clone(),
            10_000u32,
            0u32,
            Vec::<Address>::new(&env),
            0u32,
            0u64,
        ),
    );
    let id = env.register(
        Subscription,
        (
            admin.clone(),
            registry_id.clone(),
            vault_id.clone(),
            FEE_BPS,
            Address::generate(&env),
            0u32,
        ),
    );
    let mut w = World {
        c: SubscriptionClient::new(&env, &id),
        registry: RegistryClient::new(&env, &registry_id),
        vault: RealVaultClient::new(&env, &vault_id),
        minter: StellarAssetClient::new(&env, &token),
        merchant: Address::generate(&env),
        keeper: Address::generate(&env),
        user: Address::generate(&env),
        other: Address::generate(&env),
        zero: Address::from_str(&env, payflow_common::ZERO_ACCOUNT_STRKEY),
        plan: 0,
        env,
        id,
        admin,
        token,
    };
    w.registry.set_subscription_contract(&w.id);
    w.vault.set_subscription(&w.id);
    w.fund(&w.user, FUNDS);
    w.plan = w.new_plan(PRICE, 0, 0);
    w
}

impl World {
    fn fund(&self, user: &Address, amount: i128) {
        self.minter.mint(user, &(2 * amount));
        self.vault.deposit(user, &self.token, &amount);
    }

    fn new_plan(&self, price: i128, keeper_bps: u32, referral_bps: u32) -> u64 {
        self.registry.create_plan(
            &self.merchant,
            &soroban_sdk::vec![&self.env, self.token.clone()],
            &price,
            &MONTH,
            &String::from_str(&self.env, "Plan"),
            &String::from_str(&self.env, ""),
            &keeper_bps,
            &Symbol::new(&self.env, ""),
            &String::from_str(&self.env, ""),
            &0,
            &referral_bps,
            &None::<Address>,
            &0,
            &None::<u32>,
        )
    }

    /// Open a mandate for `user` on `plan`, due at once.
    fn open(&self) -> u64 {
        self.c.subscribe(
            &self.user,
            &self.plan,
            &self.token,
            &0,
            &0,
            &None::<Address>,
        )
    }

    /// A due mandate of `other`, whose vault balance is only `left`.
    fn open_short(&self, left: i128) -> u64 {
        self.fund(&self.other, PRICE);
        let id = self.c.subscribe(
            &self.other,
            &self.plan,
            &self.token,
            &0,
            &0,
            &None::<Address>,
        );
        self.vault
            .withdraw(&self.other, &self.token, &(PRICE - left));
        id
    }

    /// A mandate whose first charge settled at `NOW`.
    fn open_charged(&self) -> u64 {
        let id = self.open();
        self.c.charge(&self.keeper, &id);
        id
    }

    fn at(&self, timestamp: u64) {
        self.env.ledger().set_timestamp(timestamp);
    }

    fn xdr(&self, event: &impl Event) -> ContractEvent {
        event.to_xdr(&self.env, &self.id)
    }

    /// `MandateUpdated` must carry the mandate exactly as it is now stored.
    fn updated(&self, mandate_id: u64) -> ContractEvent {
        self.xdr(&MandateUpdated {
            mandate_id,
            mandate: self.c.get_mandate(&mandate_id),
            version: 1,
        })
    }

    fn revenue(&self, plan_id: u64, new_committed: i128) -> ContractEvent {
        self.xdr(&CommittedRevenueChanged {
            plan_id,
            merchant: self.merchant.clone(),
            token: self.token.clone(),
            new_committed,
            period: MONTH,
            version: 1,
        })
    }

    fn cancelled(&self, mandate_id: u64, subscriber: &Address, reason: u32) -> ContractEvent {
        self.xdr(&Cancelled {
            mandate_id,
            subscriber: subscriber.clone(),
            charges_made: 0,
            reason,
            version: 1,
        })
    }

    fn pause_changed(&self, mandate_id: u64, paused: bool) -> ContractEvent {
        self.xdr(&PauseChanged {
            mandate_id,
            subscriber: self.user.clone(),
            paused,
            version: 1,
        })
    }

    fn completed(&self, mandate_id: u64) -> ContractEvent {
        self.xdr(&MandateCompleted {
            mandate_id,
            subscriber: self.user.clone(),
            charges_made: 1,
            version: 1,
        })
    }

    /// Everything a new mandate of `user` on `plan` emits.
    fn subscribed(&self, mandate_id: u64, next_charge: u64, fee_bps: u32) -> StdVec<ContractEvent> {
        let mut events = self.opened(mandate_id, &self.user, next_charge, fee_bps);
        events.push(self.revenue(self.plan, PRICE));
        events
    }

    /// The part of `subscribed` that concerns the mandate itself.
    fn opened(
        &self,
        mandate_id: u64,
        subscriber: &Address,
        next_charge: u64,
        fee_bps: u32,
    ) -> StdVec<ContractEvent> {
        std::vec![
            self.updated(mandate_id),
            self.xdr(&Subscribed {
                mandate_id,
                subscriber: subscriber.clone(),
                merchant: self.merchant.clone(),
                plan_id: self.plan,
                amount: PRICE,
                period: MONTH,
                next_charge,
                max_charges: 3,
                max_total: 50_000,
                fee_bps,
                keeper_bps: 0,
                referrer: None,
                referral_bps: 0,
                minimum_commitment: 0,
                start_ledger: None,
                trial_period_secs: 0,
                setup_fee: 0,
                version: 1,
            }),
        ]
    }

    /// The three events of every settled charge, for a first charge at `NOW`.
    fn settled(&self, mandate_id: u64, keeper: &Address, split: &Split) -> StdVec<ContractEvent> {
        let subscriber = self.c.get_mandate(&mandate_id).subscriber;
        std::vec![
            self.updated(mandate_id),
            self.xdr(&Charged {
                mandate_id,
                subscriber: subscriber.clone(),
                merchant: self.merchant.clone(),
                token: self.token.clone(),
                amount: split.merchant,
                fee: split.fee,
                tip: split.tip,
                keeper: keeper.clone(),
                charges_made: 1,
                next_charge: NOW + MONTH,
                referral: split.referral,
                referrer: split.referrer.clone(),
                version: 1,
            }),
            self.xdr(&ChargeReceipt {
                mandate_id,
                subscriber,
                merchant: self.merchant.clone(),
                token: self.token.clone(),
                gross_amount: split.merchant + split.fee + split.tip + split.referral,
                protocol_fee: split.fee,
                keeper_tip: split.tip,
                referral: split.referral,
                merchant_net: split.merchant,
                vault_balance_remaining: split.balance,
                version: 1,
            }),
        ]
    }
}

struct Split {
    merchant: i128,
    fee: i128,
    tip: i128,
    referral: i128,
    referrer: Option<Address>,
    /// Subscriber's vault balance afterwards.
    balance: i128,
}

/// A full-price charge on the default plan.
const PLAIN: Split = Split {
    merchant: PRICE - FEE,
    fee: FEE,
    tip: 0,
    referral: 0,
    referrer: None,
    balance: FUNDS - PRICE,
};

/// `upgrade` and `upgrade_mandate` differ only in what they return.
fn upgrade_case(w: Rc<World>, upgrade: fn(&World, &Address, u64, u64) -> bool) -> Case {
    let dearer = w.new_plan(2 * PRICE, 0, 0);
    let id = w.open_charged();
    w.at(NOW + MONTH / 2);
    let (r, e) = (w.clone(), w.clone());
    case(
        move || upgrade(&w, &w.user, id, dearer),
        move || upgrade(&r, &r.other, id, dearer),
        move || {
            std::vec![
                e.updated(id),
                e.xdr(&Upgraded {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    merchant: e.merchant.clone(),
                    old_plan_id: e.plan,
                    new_plan_id: dearer,
                    old_amount: PRICE,
                    new_amount: 2 * PRICE,
                    charged: PRICE / 2,
                    period: MONTH,
                    next_charge: NOW + MONTH,
                    version: 1,
                }),
                e.xdr(&MandateUpgraded {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    merchant: e.merchant.clone(),
                    old_plan_id: e.plan,
                    new_plan_id: dearer,
                    old_amount: PRICE,
                    new_amount: 2 * PRICE,
                    credit: PRICE / 2,
                    credit_amount: PRICE / 2,
                    period: MONTH,
                    next_charge: NOW + MONTH,
                    version: 1,
                }),
                // Committed revenue follows the plan a mandate was opened
                // on, so the new price is reported there.
                e.revenue(e.plan, 2 * PRICE),
            ]
        },
    )
}

const ROWS: &[Row] = &[
    row("subscribe", |w| {
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, plan: u64| {
            w.c.try_subscribe(&w.user, &plan, &w.token, &3, &50_000, &None::<Address>)
                .is_ok()
        };
        case(
            move || subscribe(&w, w.plan),
            move || subscribe(&r, MISSING),
            move || e.subscribed(1, NOW, FEE_BPS),
        )
    }),
    // The first mandate after a scheduled fee change also activates it.
    row("subscribe", |w| {
        let effective_at = u64::from(w.env.ledger().sequence());
        w.c.set_fee_bps(&w.admin, &200, &effective_at);
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, token: &Address| {
            w.c.try_subscribe(&w.user, &w.plan, token, &3, &50_000, &None::<Address>)
                .is_ok()
        };
        case(
            move || subscribe(&w, &w.token),
            move || subscribe(&r, &r.other),
            move || {
                let mut events = std::vec![e.xdr(&FeeActivated {
                    old_fee_bps: FEE_BPS,
                    new_fee_bps: 200,
                    effective_at,
                    version: 1,
                })];
                events.extend(e.subscribed(1, NOW, 200));
                events
            },
        )
    }),
    row("subscribe_with_id", |w| {
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, id: u64| {
            w.c.try_subscribe_with_id(
                &w.user,
                &w.plan,
                &w.token,
                &id,
                &3,
                &50_000,
                &None::<Address>,
            )
            .is_ok()
        };
        case(
            move || subscribe(&w, 42),
            move || subscribe(&r, 0),
            move || e.subscribed(42, NOW, FEE_BPS),
        )
    }),
    // The deposit itself is reported by the vault.
    row("subscribe_with_deposit", |w| {
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, deposit: i128| {
            w.c.try_subscribe_with_deposit(
                &w.user,
                &w.plan,
                &w.token,
                &3,
                &50_000,
                &deposit,
                &None::<Address>,
            )
            .is_ok()
        };
        case(
            move || subscribe(&w, 1_000),
            move || subscribe(&r, -1),
            move || e.subscribed(1, NOW, FEE_BPS),
        )
    }),
    row("subscribe_at", |w| {
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, start: u64| {
            w.c.try_subscribe_at(
                &w.user,
                &w.plan,
                &w.token,
                &3,
                &50_000,
                &start,
                &None::<u32>,
                &None::<Address>,
            )
            .is_ok()
        };
        case(
            move || subscribe(&w, NOW + 500),
            move || subscribe(&r, NOW - 1),
            move || e.subscribed(1, NOW + 500, FEE_BPS),
        )
    }),
    row("charge", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge(&w.keeper, &id).is_ok(),
            move || r.c.try_charge(&r.keeper, &MISSING).is_ok(),
            move || e.settled(id, &e.keeper, &PLAIN),
        )
    }),
    // A tip, a referral share and the last charge of the mandate.
    row("charge", |w| {
        let plan = w.new_plan(PRICE, 200, 1_000);
        let referrer = Some(w.other.clone());
        let id = w.c.subscribe(&w.user, &plan, &w.token, &1, &0, &referrer);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge(&w.keeper, &id).is_ok(),
            move || r.c.try_charge(&r.keeper, &MISSING).is_ok(),
            move || {
                let split = Split {
                    merchant: 8_712,
                    fee: FEE,
                    tip: 198,
                    referral: 990,
                    referrer: Some(e.other.clone()),
                    balance: FUNDS - PRICE,
                };
                let mut events = e.settled(id, &e.keeper, &split);
                events.extend([
                    e.xdr(&ReferralPaid {
                        mandate_id: id,
                        referrer: e.other.clone(),
                        token: e.token.clone(),
                        amount: 990,
                        version: 1,
                    }),
                    e.xdr(&MandateExpiring {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        merchant: e.merchant.clone(),
                        plan_id: plan,
                        token: e.token.clone(),
                        charges_made: 1,
                        last_charge: NOW,
                        max_charges_reached: true,
                        version: 1,
                    }),
                    e.completed(id),
                    e.revenue(plan, 0),
                ]);
                events
            },
        )
    }),
    // A plan that lets a short vault pay what it can. An unfunded one is
    // still refused.
    row("charge", |w| {
        w.registry
            .set_plan_partial_charge(&w.merchant, &w.plan, &true);
        let id = w.open_short(4_000);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge(&w.keeper, &id).is_ok(),
            move || {
                r.vault.withdraw(&r.other, &r.token, &4_000);
                r.c.try_charge(&r.keeper, &id).is_ok()
            },
            move || {
                let split = Split {
                    merchant: 3_960,
                    fee: 40,
                    balance: 0,
                    ..PLAIN
                };
                let mut events = e.settled(id, &e.keeper, &split);
                events.push(e.xdr(&PartialCharge {
                    mandate_id: id,
                    subscriber: e.other.clone(),
                    merchant: e.merchant.clone(),
                    token: e.token.clone(),
                    amount_due: PRICE,
                    amount_billed: 4_000,
                    version: 1,
                }));
                events
            },
        )
    }),
    // One mandate settles, the next cannot and is reported as skipped.
    row("charge_batch", |w| {
        w.c.set_operator(&w.admin, &w.keeper);
        let paid = w.open();
        let short = w.open_short(0);
        let (r, e) = (w.clone(), w.clone());
        let charge = |w: &World, operator: &Address, ids: [u64; 2]| {
            w.c.try_charge_batch(operator, &Vec::from_array(&w.env, ids))
                .is_ok()
        };
        case(
            move || charge(&w, &w.keeper, [paid, short]),
            move || charge(&r, &r.other, [paid, short]),
            move || {
                let mut events = e.settled(paid, &e.keeper, &PLAIN);
                events.push(e.xdr(&ChargeSkipped {
                    mandate_id: short,
                    merchant: e.merchant.clone(),
                    subscriber: e.other.clone(),
                    plan_id: e.plan,
                    token: e.token.clone(),
                    amount: PRICE,
                    due_at: NOW,
                    reason: SkipReason::InsufficientFunds,
                    error_code: Error::VaultCallFailed as u32,
                    version: 1,
                }));
                events
            },
        )
    }),
    row("set_extra_charge_cap", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_extra_charge_cap(&w.user, &id, &700).is_ok(),
            move || r.c.try_set_extra_charge_cap(&r.other, &id, &700).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&ExtraChargeCapChanged {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        cap: 700,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("charge_extra", |w| {
        let id = w.open();
        w.c.set_extra_charge_cap(&w.user, &id, &700);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge_extra(&w.keeper, &id, &700).is_ok(),
            move || r.c.try_charge_extra(&r.keeper, &id, &701).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&ExtraCharged {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        merchant: e.merchant.clone(),
                        token: e.token.clone(),
                        amount: 700,
                        merchant_amount: 693,
                        fee: 7,
                        tip: 0,
                        keeper: e.keeper.clone(),
                        referral: 0,
                        referrer: None,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    open_row("notify_upcoming_charge", |w| {
        w.registry
            .set_plan_pre_charge_notice(&w.merchant, &w.plan, &100);
        let id = w.open_charged();
        w.at(NOW + MONTH - 400);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_notify_upcoming_charge(&id).is_ok(),
            move || r.c.try_notify_upcoming_charge(&MISSING).is_ok(),
            move || {
                std::vec![e.xdr(&ChargeUpcoming {
                    mandate_id: id,
                    merchant: e.merchant.clone(),
                    subscriber: e.user.clone(),
                    plan_id: e.plan,
                    token: e.token.clone(),
                    amount: PRICE,
                    due_at: NOW + MONTH,
                    notice_ledgers: 100,
                    version: 1,
                })]
            },
        )
    }),
    open_row("flag_failed_charge", |w| {
        let paid = w.open();
        let id = w.open_short(0);
        w.at(NOW + 60);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_flag_failed_charge(&id).is_ok(),
            move || r.c.try_flag_failed_charge(&paid).is_ok(),
            move || {
                std::vec![e.xdr(&ChargeFailed {
                    mandate_id: id,
                    merchant: e.merchant.clone(),
                    subscriber: e.other.clone(),
                    plan_id: e.plan,
                    token: e.token.clone(),
                    amount: PRICE,
                    due_at: NOW,
                    failed_at: NOW + 60,
                    charges_made: 0,
                    version: 1,
                })]
            },
        )
    }),
    row("upgrade", |w| {
        upgrade_case(w, |w, user, id, plan| {
            w.c.try_upgrade(user, &id, &plan).is_ok()
        })
    }),
    row("upgrade_mandate", |w| {
        upgrade_case(w, |w, user, id, plan| {
            w.c.try_upgrade_mandate(user, &id, &plan).is_ok()
        })
    }),
    row("cancel", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_cancel(&w.user, &id).is_ok(),
            move || r.c.try_cancel(&r.other, &id).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.cancelled(id, &e.user, CANCEL_REASON_NONE),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("cancel_with_reason", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_cancel_with_reason(&w.user, &id, &CANCEL_REASON_NOT_USING)
                    .is_ok()
            },
            move || {
                r.c.try_cancel_with_reason(&r.user, &id, &(MAX_CANCEL_REASON + 1))
                    .is_ok()
            },
            move || {
                std::vec![
                    e.updated(id),
                    e.cancelled(id, &e.user, CANCEL_REASON_NOT_USING),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    // One event per mandate cancelled, then the plan's revenue once.
    row("cancel_page", |w| {
        let (first, second) = (w.open(), w.open());
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_cancel_page(&w.user, &0, &10).is_ok(),
            move || r.c.try_cancel_page(&r.zero, &0, &10).is_ok(),
            move || {
                std::vec![
                    e.cancelled(first, &e.user, CANCEL_REASON_NONE),
                    e.cancelled(second, &e.user, CANCEL_REASON_NONE),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("propose_mandate_owner", |w| {
        let id = w.open();
        let r = w.clone();
        case(
            move || {
                w.c.try_propose_mandate_owner(&w.user, &id, &w.other, &0)
                    .is_ok()
            },
            move || {
                r.c.try_propose_mandate_owner(&r.user, &id, &r.user, &0)
                    .is_ok()
            },
            || std::vec![],
        )
    }),
    row("accept_mandate_owner", |w| {
        let id = w.open();
        w.c.propose_mandate_owner(&w.user, &id, &w.other, &0);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_accept_mandate_owner(&w.other, &id).is_ok(),
            move || r.c.try_accept_mandate_owner(&r.keeper, &id).is_ok(),
            move || std::vec![e.updated(id), e.transferred(id)],
        )
    }),
    row("end_mandate", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_end_mandate(&w.merchant, &id).is_ok(),
            move || r.c.try_end_mandate(&r.other, &id).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&MandateEnded {
                        mandate_id: id,
                        merchant: e.merchant.clone(),
                        subscriber: e.user.clone(),
                        charges_made: 0,
                        version: 1,
                    }),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("delete_mandate", |w| {
        let open = w.open();
        let id = w.open();
        w.c.cancel(&w.user, &id);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_delete_mandate(&w.user, &id).is_ok(),
            move || r.c.try_delete_mandate(&r.user, &open).is_ok(),
            move || {
                std::vec![e.xdr(&MandateDeleted {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    version: 1,
                })]
            },
        )
    }),
    row("set_paused", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_paused(&w.user, &id, &true).is_ok(),
            move || r.c.try_set_paused(&r.user, &id, &false).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.pause_changed(id, true),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("pause_until", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_pause_until(&w.user, &id, &(NOW + 500)).is_ok(),
            move || r.c.try_pause_until(&r.user, &id, &NOW).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.pause_changed(id, true),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("refund", |w| {
        let id = w.open_charged();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_refund(&w.merchant, &id, &500).is_ok(),
            move || r.c.try_refund(&r.merchant, &id, &PRICE).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&Refunded {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        merchant: e.merchant.clone(),
                        amount: 500,
                        refunded_total: 500,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("set_seats", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_seats(&w.user, &id, &3).is_ok(),
            move || r.c.try_set_seats(&r.user, &id, &0).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&SeatsChanged {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        old_seats: 1,
                        new_seats: 3,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("set_max_charges", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_max_charges(&w.user, &id, &5).is_ok(),
            move || r.c.try_set_max_charges(&r.other, &id, &5).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&MaxChargesChanged {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        max_charges: 5,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    // A cap the mandate has already reached completes it.
    row("set_max_charges", |w| {
        let id = w.open_charged();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_max_charges(&w.user, &id, &1).is_ok(),
            move || r.c.try_set_max_charges(&r.user, &MISSING, &1).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&MaxChargesChanged {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        max_charges: 1,
                        version: 1,
                    }),
                    e.completed(id),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("attach_discount", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_attach_discount(&w.merchant, &id, &1_000, &2)
                    .is_ok()
            },
            move || {
                r.c.try_attach_discount(&r.merchant, &id, &10_000, &2)
                    .is_ok()
            },
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&DiscountAttached {
                        mandate_id: id,
                        merchant: e.merchant.clone(),
                        discount_bps: 1_000,
                        discount_charges: 2,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("report_usage", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_report_usage(&w.merchant, &id, &400).is_ok(),
            move || r.c.try_report_usage(&r.merchant, &id, &(PRICE + 1)).is_ok(),
            move || {
                std::vec![e.xdr(&UsageReported {
                    mandate_id: id,
                    merchant: e.merchant.clone(),
                    amount: 400,
                    version: 1,
                })]
            },
        )
    }),
    open_row("mark_past_due", |w| {
        let paid = w.open();
        let id = w.open_short(0);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_mark_past_due(&id).is_ok(),
            move || r.c.try_mark_past_due(&paid).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&MarkedPastDue {
                        mandate_id: id,
                        merchant: e.merchant.clone(),
                        subscriber: e.other.clone(),
                        past_due_since: NOW,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    open_row("expire_past_due", |w| {
        w.registry
            .set_plan_grace_period(&w.merchant, &w.plan, &3_600);
        let id = w.open_short(0);
        w.c.mark_past_due(&id);
        w.at(NOW + 3_600);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_expire_past_due(&id).is_ok(),
            move || {
                r.at(NOW + 3_599);
                r.c.try_expire_past_due(&id).is_ok()
            },
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&PastDueExpired {
                        mandate_id: id,
                        subscriber: e.other.clone(),
                        past_due_since: NOW,
                        version: 1,
                    }),
                    e.cancelled(id, &e.other, CANCEL_REASON_NONE),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("cancel_plan_mandates", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        let cancel = |w: &World, merchant: &Address| {
            let tokens = soroban_sdk::vec![&w.env, w.token.clone()];
            w.c.try_cancel_plan_mandates(&w.plan, merchant, &tokens, &MONTH)
                .is_ok()
        };
        case(
            move || cancel(&w, &w.merchant),
            move || cancel(&r, &r.zero),
            move || std::vec![e.revenue(e.plan, 0), e.plan_deleted(id)],
        )
    }),
    // The first page cancels `MAX_PLAN_CANCEL_PAGE`, leaving one mandate.
    open_row("cancel_deleted_plan_page", |w| {
        let mut last = 0;
        for _ in 0..=MAX_PLAN_CANCEL_PAGE {
            last = w.open();
        }
        w.registry.delete_plan(&w.merchant, &w.plan);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_cancel_deleted_plan_page(&w.plan).is_ok(),
            move || r.c.try_cancel_deleted_plan_page(&MISSING).is_ok(),
            move || std::vec![e.plan_deleted(last)],
        )
    }),
    row("set_fee_bps", |w| {
        let effective_at = u64::from(w.env.ledger().sequence()) + 10;
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_fee_bps(&w.admin, &200, &effective_at).is_ok(),
            move || r.c.try_set_fee_bps(&r.other, &200, &effective_at).is_ok(),
            move || {
                std::vec![e.xdr(&FeePending {
                    admin: e.admin.clone(),
                    old_fee_bps: FEE_BPS,
                    new_fee_bps: 200,
                    effective_at,
                    version: 1,
                })]
            },
        )
    }),
    open_row("activate_fee", |w| {
        let effective_at = u64::from(w.env.ledger().sequence()) + 10;
        w.c.set_fee_bps(&w.admin, &200, &effective_at);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.env
                    .ledger()
                    .with_mut(|ledger| ledger.sequence_number += 10);
                w.c.try_activate_fee().is_ok()
            },
            move || r.c.try_activate_fee().is_ok(),
            move || {
                std::vec![e.xdr(&FeeActivated {
                    old_fee_bps: FEE_BPS,
                    new_fee_bps: 200,
                    effective_at,
                    version: 1,
                })]
            },
        )
    }),
    row("set_operator", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_operator(&w.admin, &w.keeper).is_ok(),
            move || r.c.try_set_operator(&r.other, &r.keeper).is_ok(),
            move || std::vec![e.operator_changed(Some(e.keeper.clone()))],
        )
    }),
    row("remove_operator", |w| {
        w.c.set_operator(&w.admin, &w.keeper);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_remove_operator(&w.admin).is_ok(),
            move || r.c.try_remove_operator(&r.keeper).is_ok(),
            move || std::vec![e.operator_changed(None)],
        )
    }),
    row("set_charge_batch_limit", |w| {
        w.c.set_operator(&w.admin, &w.keeper);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_charge_batch_limit(&w.keeper, &2).is_ok(),
            move || r.c.try_set_charge_batch_limit(&r.keeper, &0).is_ok(),
            move || {
                std::vec![e.xdr(&ChargeBatchLimitChanged {
                    operator: e.keeper.clone(),
                    limit: 2,
                    version: 1,
                })]
            },
        )
    }),
    row("pause_protocol", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_pause_protocol(&w.admin).is_ok(),
            move || r.c.try_pause_protocol(&r.other).is_ok(),
            move || {
                std::vec![e.xdr(&ProtocolPaused {
                    admin: e.admin.clone(),
                    version: 1,
                })]
            },
        )
    }),
    row("unpause_protocol", |w| {
        w.c.pause_protocol(&w.admin);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_unpause_protocol(&w.admin).is_ok(),
            move || r.c.try_unpause_protocol(&r.other).is_ok(),
            move || {
                std::vec![e.xdr(&ProtocolUnpaused {
                    admin: e.admin.clone(),
                    version: 1,
                })]
            },
        )
    }),
    row("set_protocol_paused", |w| {
        let e = w.clone();
        Case {
            call: Box::new(move || w.c.try_set_protocol_paused(&true).is_ok()),
            refused: None,
            expected: Box::new(move || {
                std::vec![e.xdr(&ProtocolPauseChanged {
                    admin: e.admin.clone(),
                    paused: true,
                    version: 1,
                })]
            }),
        }
    }),
    row("propose_admin", |w| {
        let r = w.clone();
        case(
            move || w.c.try_propose_admin(&w.other).is_ok(),
            move || r.c.try_propose_admin(&r.zero).is_ok(),
            || std::vec![],
        )
    }),
    row("accept_admin", |w| {
        w.c.propose_admin(&w.other);
        let r = w.clone();
        case(
            move || w.c.try_accept_admin(&w.other).is_ok(),
            move || r.c.try_accept_admin(&r.user).is_ok(),
            || std::vec![],
        )
    }),
    row("upgrade_wasm", |w| {
        let hash = w.env.deployer().upload_contract_wasm(UPGRADE_WASM);
        let (r, e, new_wasm_hash) = (w.clone(), w.clone(), hash.clone());
        case(
            move || w.c.try_upgrade_wasm(&hash).is_ok(),
            move || {
                r.c.try_upgrade_wasm(&BytesN::from_array(&r.env, &[0; 32]))
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&ContractUpgraded {
                    admin: e.admin.clone(),
                    new_wasm_hash: new_wasm_hash.clone(),
                    version: 1,
                })]
            },
        )
    }),
    // The first charge of a scheduled mandate also activates it.
    row("charge", |w| {
        let start_ledger = w.env.ledger().sequence() + 10;
        let id = w.c.subscribe_at(
            &w.user,
            &w.plan,
            &w.token,
            &0,
            &0,
            &NOW,
            &Some(start_ledger),
            &None::<Address>,
        );
        w.env.ledger().set_sequence_number(start_ledger);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge(&w.keeper, &id).is_ok(),
            move || {
                r.env.ledger().set_sequence_number(start_ledger - 1);
                r.c.try_charge(&r.keeper, &id).is_ok()
            },
            move || {
                let mut events = e.settled(id, &e.keeper, &PLAIN);
                events.insert(
                    1,
                    e.xdr(&MandateActivated {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        start_ledger,
                        ledger: start_ledger,
                        version: 1,
                    }),
                );
                // Its revenue counts as committed only once it is active.
                events.push(e.revenue(e.plan, PRICE));
                events
            },
        )
    }),
    // A charge that lands exactly on the mandate's rolling spend limit.
    row("charge", |w| {
        let id = w.open();
        w.c.set_spend_limit(&w.user, &id, &PRICE, &100);
        let window_start_ledger = w.env.ledger().sequence();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_charge(&w.keeper, &id).is_ok(),
            move || {
                r.c.set_spend_limit(&r.user, &id, &(PRICE - 1), &100);
                r.c.try_charge(&r.keeper, &id).is_ok()
            },
            move || {
                let mut events = std::vec![e.xdr(&SpendLimitReached {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    amount: PRICE,
                    spent: PRICE,
                    window_start_ledger,
                    window_ledgers: 100,
                    version: 1,
                })];
                events.extend(e.settled(id, &e.keeper, &PLAIN));
                events
            },
        )
    }),
    // Two events per mandate, then the plan's revenue once.
    row("subscribe_batch", |w| {
        w.fund(&w.other, FUNDS);
        let (r, e) = (w.clone(), w.clone());
        let subscribe = |w: &World, second: &Address| {
            let subscribers = soroban_sdk::vec![&w.env, w.user.clone(), second.clone()];
            w.c.try_subscribe_batch(
                &subscribers,
                &w.plan,
                &w.token,
                &3,
                &50_000,
                &None::<Address>,
            )
            .is_ok()
        };
        case(
            move || subscribe(&w, &w.other),
            move || subscribe(&r, &r.user),
            move || {
                let mut events = e.opened(1, &e.user, NOW, FEE_BPS);
                events.extend(e.opened(2, &e.other, NOW, FEE_BPS));
                events.push(e.revenue(e.plan, 2 * PRICE));
                events
            },
        )
    }),
    row("transfer_mandate", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_transfer_mandate(&w.user, &w.other, &id, &0).is_ok(),
            move || r.c.try_transfer_mandate(&r.user, &r.user, &id, &0).is_ok(),
            move || std::vec![e.updated(id), e.transferred(id)],
        )
    }),
    row("set_spend_limit", |w| {
        let id = w.open();
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_spend_limit(&w.user, &id, &PRICE, &100).is_ok(),
            move || r.c.try_set_spend_limit(&r.other, &id, &PRICE, &100).is_ok(),
            move || {
                std::vec![e.xdr(&SpendLimitChanged {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    amount: PRICE,
                    window_ledgers: 100,
                    version: 1,
                })]
            },
        )
    }),
    row("dispute_charge", |w| {
        w.c.set_dispute_timeout(&w.admin, &DISPUTE_LEDGERS);
        let id = w.open_charged();
        let resolve_by_ledger = w.env.ledger().sequence() + DISPUTE_LEDGERS;
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_dispute_charge(&w.user, &id).is_ok(),
            move || r.c.try_dispute_charge(&r.other, &id).is_ok(),
            move || {
                std::vec![e.xdr(&DisputeOpened {
                    mandate_id: id,
                    subscriber: e.user.clone(),
                    merchant: e.merchant.clone(),
                    amount: PRICE,
                    opened_at: NOW,
                    resolve_by_ledger,
                    version: 1,
                })]
            },
        )
    }),
    row("resolve_dispute", |w| {
        let id = w.open_charged();
        w.c.dispute_charge(&w.user, &id);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_resolve_dispute(&w.merchant, &id, &500).is_ok(),
            move || r.c.try_resolve_dispute(&r.other, &id, &500).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&Refunded {
                        mandate_id: id,
                        subscriber: e.user.clone(),
                        merchant: e.merchant.clone(),
                        amount: 500,
                        refunded_total: 500,
                        version: 1,
                    }),
                    e.dispute_resolved(id, DisputeOutcome::Resolved, 500),
                ]
            },
        )
    }),
    // An unanswered dispute cancels the mandate.
    open_row("finalize_dispute", |w| {
        w.c.set_dispute_timeout(&w.admin, &DISPUTE_LEDGERS);
        let id = w.open_charged();
        w.c.dispute_charge(&w.user, &id);
        let expired = w.env.ledger().sequence() + DISPUTE_LEDGERS;
        w.env.ledger().set_sequence_number(expired);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_finalize_dispute(&id).is_ok(),
            move || {
                r.env.ledger().set_sequence_number(expired - 1);
                r.c.try_finalize_dispute(&id).is_ok()
            },
            move || {
                std::vec![
                    e.updated(id),
                    e.dispute_resolved(id, DisputeOutcome::TimedOut, 0),
                    e.revenue(e.plan, 0),
                ]
            },
        )
    }),
    row("set_dispute_timeout", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_dispute_timeout(&w.admin, &50).is_ok(),
            move || r.c.try_set_dispute_timeout(&r.other, &50).is_ok(),
            move || {
                std::vec![e.xdr(&DisputeTimeoutChanged {
                    admin: e.admin.clone(),
                    ledger_count: 50,
                    version: 1,
                })]
            },
        )
    }),
    // A plan with a grace period also reports when it runs out.
    open_row("mark_past_due", |w| {
        w.registry
            .set_plan_grace_period(&w.merchant, &w.plan, &3_600);
        let id = w.open_short(0);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_mark_past_due(&id).is_ok(),
            move || r.c.try_mark_past_due(&MISSING).is_ok(),
            move || {
                std::vec![
                    e.updated(id),
                    e.xdr(&MarkedPastDue {
                        mandate_id: id,
                        merchant: e.merchant.clone(),
                        subscriber: e.other.clone(),
                        past_due_since: NOW,
                        version: 1,
                    }),
                    e.xdr(&GracePeriodStarted {
                        mandate_id: id,
                        merchant: e.merchant.clone(),
                        subscriber: e.other.clone(),
                        past_due_since: NOW,
                        grace_period_secs: 3_600,
                        expires_at: NOW + 3_600,
                        version: 1,
                    }),
                ]
            },
        )
    }),
];

impl World {
    /// `mandate_id` moved from `user` to `other`.
    fn transferred(&self, mandate_id: u64) -> ContractEvent {
        self.xdr(&MandateTransferred {
            mandate_id,
            old_subscriber: self.user.clone(),
            new_subscriber: self.other.clone(),
            version: 1,
        })
    }

    fn dispute_resolved(
        &self,
        mandate_id: u64,
        outcome: DisputeOutcome,
        refunded: i128,
    ) -> ContractEvent {
        self.xdr(&DisputeResolved {
            mandate_id,
            subscriber: self.user.clone(),
            outcome,
            refunded,
            version: 1,
        })
    }

    fn plan_deleted(&self, mandate_id: u64) -> ContractEvent {
        self.xdr(&MandateCancelled {
            mandate_id,
            subscriber: self.user.clone(),
            plan_id: self.plan,
            reason: Symbol::new(&self.env, CANCELLED_PLAN_DELETED),
            version: 1,
        })
    }

    fn operator_changed(&self, operator: Option<Address>) -> ContractEvent {
        self.xdr(&OperatorChanged {
            admin: self.admin.clone(),
            operator,
            version: 1,
        })
    }
}

/// Successful calls that change nothing report nothing.
#[test]
fn calls_with_nothing_to_do_emit_nothing() {
    let w = world();
    w.c.remove_operator(&w.admin);
    assert!(nothing_emitted(&w));
    w.c.unpause_protocol(&w.admin);
    assert!(nothing_emitted(&w));
    w.c.set_protocol_paused(&false);
    assert!(nothing_emitted(&w));
    assert_eq!(w.c.cancel_page(&w.other, &0, &10), 0);
    assert!(nothing_emitted(&w));

    let id = w.open_short(0);
    assert!(w.c.flag_failed_charge(&id));
    assert!(!w.c.flag_failed_charge(&id));
    assert!(nothing_emitted(&w));
}
