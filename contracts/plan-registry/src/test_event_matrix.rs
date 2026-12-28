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
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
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
const NEVER_EMITTED: &[&str] = &["PlanVersionCreated"];

/// Entry points that change no state. The constructor runs at deployment.
const READ_ONLY: &[&str] = &[
    "__constructor",
    "admin",
    "estimate_storage_cost",
    "get_plan_template",
    "health",
    "list_plans",
    "list_plans_by_tag",
    "list_plans_by_token",
    "merchant_plan_count",
    "merchant_plan_listings",
    "merchant_plans",
    "next_plan_id",
    "next_plan_template_id",
    "plan_activated",
    "plan_activation_ledger",
    "plan_charge_terms",
    "plan_charges_paused",
    "plan_expired",
    "plan_expiry_ledger",
    "plan_fee_bps",
    "plan_grace_period",
    "plan_metadata",
    "plan_minimum_commitment",
    "plan_paused",
    "plan_setup_fee",
    "plan_tags",
    "plan_tombstone",
    "plan_trial_period",
    "pre_charge_notice_ledgers",
    "profile",
    "token_plan_count",
    "token_plan_listings",
    "token_plans",
    "upgrade_history",
    "version",
];

const UPGRADE_WASM: &[u8] = include_bytes!("../testdata/payflow_plan_registry.wasm");
/// Mandates the stubbed subscription contract reports as left to cancel.
const REMAINING: u32 = 7;

/// Stands in for the subscription contract `delete_plan` calls.
#[soroban_sdk::contract]
struct SubscriptionStub;

#[soroban_sdk::contractimpl]
impl SubscriptionStub {
    pub fn cancel_plan_mandates(
        env: Env,
        plan_id: u64,
        merchant: Address,
        tokens: Vec<Address>,
        period: u64,
    ) -> u32 {
        let _ = (env, plan_id, merchant, tokens, period);
        REMAINING
    }
}

struct World {
    env: Env,
    c: PlanRegistryClient<'static>,
    id: Address,
    admin: Address,
    /// Owns `plan` and `next_plan`.
    merchant: Address,
    other: Address,
    zero: Address,
    token: Address,
    plan: u64,
    next_plan: u64,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let id = env.register(PlanRegistry, (admin.clone(),));
    let c = PlanRegistryClient::new(&env, &id);
    c.set_subscription_contract(&env.register(SubscriptionStub, ()));
    let params = params(&env, &token);
    let ids = c.create_plans(&merchant, &soroban_sdk::vec![&env, params.clone(), params]);
    World {
        other: Address::generate(&env),
        zero: Address::from_str(&env, payflow_common::ZERO_ACCOUNT_STRKEY),
        plan: ids.get_unchecked(0),
        next_plan: ids.get_unchecked(1),
        env,
        c,
        id,
        admin,
        merchant,
        token,
    }
}

fn params(env: &Env, token: &Address) -> PlanParams {
    PlanParams {
        accepted_tokens: soroban_sdk::vec![env, token.clone()],
        amount: 10_000,
        period: 2_592_000,
        name: String::from_str(env, "Pro"),
        description: String::from_str(env, "Everything"),
        keeper_bps: 50,
        category: Symbol::new(env, "news"),
        categories: Vec::new(env),
        terms_uri: String::from_str(env, "https://example.com/terms"),
        available_until: 5_000_000,
        referral_bps: 100,
        payout: None,
        max_subscribers: 9,
        retry_window_ledgers: Some(20),
        allow_partial_charge: false,
        trial_period_secs: 604_800,
        setup_fee: 2_500,
        fee_bps: None,
    }
}

impl World {
    fn xdr(&self, event: &impl Event) -> ContractEvent {
        event.to_xdr(&self.env, &self.id)
    }

    fn text(&self, text: &str) -> String {
        String::from_str(&self.env, text)
    }

    fn tags(&self) -> Vec<String> {
        soroban_sdk::vec![&self.env, self.text("news"), self.text("daily")]
    }

    fn metadata(&self) -> PlanMetadata {
        PlanMetadata {
            name_hash: Some(BytesN::from_array(&self.env, &[1; 32])),
            description_hash: None,
            image_hash: None,
        }
    }

    fn moved(&self, plan_id: u64) -> ContractEvent {
        self.xdr(&MerchantPlanTransferred {
            merchant: self.merchant.clone(),
            plan_id,
            new_owner: self.other.clone(),
            version: 1,
        })
    }

    /// `PlanCreated` for a plan published from `params`.
    fn created(&self, plan_id: u64, trial_period_secs: u64, setup_fee: i128) -> ContractEvent {
        let p = params(&self.env, &self.token);
        self.xdr(&PlanCreated {
            merchant: self.merchant.clone(),
            plan_id,
            accepted_tokens: p.accepted_tokens,
            amount: p.amount,
            period: p.period,
            name: p.name,
            description: p.description,
            keeper_bps: p.keeper_bps,
            category: p.category,
            terms_uri: p.terms_uri,
            available_until: p.available_until,
            referral_bps: p.referral_bps,
            payout: self.merchant.clone(),
            max_subscribers: p.max_subscribers,
            retry_window_ledgers: p.retry_window_ledgers,
            trial_period_secs,
            setup_fee,
            version: 1,
        })
    }

    fn create_plan(&self, amount: i128) -> bool {
        let p = params(&self.env, &self.token);
        self.c
            .try_create_plan(
                &self.merchant,
                &p.accepted_tokens,
                &amount,
                &p.period,
                &p.name,
                &p.description,
                &p.keeper_bps,
                &p.category,
                &p.terms_uri,
                &p.available_until,
                &p.referral_bps,
                &p.payout,
                &p.max_subscribers,
                &p.retry_window_ledgers,
            )
            .is_ok()
    }

    fn status(&self, plan_id: u64) -> ContractEvent {
        self.xdr(&PlanStatusChanged {
            merchant: self.merchant.clone(),
            plan_id,
            active: false,
            version: 1,
        })
    }

    fn charges_paused(&self) -> ContractEvent {
        self.xdr(&PlanChargesPausedChanged {
            merchant: self.merchant.clone(),
            plan_id: self.plan,
            paused: true,
            version: 1,
        })
    }
}

/// A per-plan setting: its merchant may change it, nobody else, and one event
/// reports the new value.
fn setting(
    w: Rc<World>,
    set: fn(&World, &Address) -> bool,
    event: fn(&World) -> ContractEvent,
) -> Case {
    let (r, e) = (w.clone(), w.clone());
    case(
        move || set(&w, &w.merchant),
        move || set(&r, &r.other),
        move || std::vec![event(&e)],
    )
}

const ROWS: &[Row] = &[
    row("set_subscription_contract", |w| {
        let r = w.clone();
        case(
            move || w.c.try_set_subscription_contract(&w.other).is_ok(),
            move || r.c.try_set_subscription_contract(&r.zero).is_ok(),
            || std::vec![],
        )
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
            move || r.c.try_accept_admin(&r.merchant).is_ok(),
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
    row("create_plan", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.create_plan(10_000),
            move || r.create_plan(0),
            move || std::vec![e.created(e.next_plan + 1, 0, 0)],
        )
    }),
    // One `PlanCreated` per plan, its tags if it has any, then the batch.
    row("create_plans", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                let plain = params(&w.env, &w.token);
                let mut tagged = plain.clone();
                tagged.categories = w.tags();
                w.c.try_create_plans(&w.merchant, &soroban_sdk::vec![&w.env, plain, tagged])
                    .is_ok()
            },
            move || r.c.try_create_plans(&r.merchant, &Vec::new(&r.env)).is_ok(),
            move || {
                let (first, second) = (e.next_plan + 1, e.next_plan + 2);
                std::vec![
                    e.created(first, 604_800, 2_500),
                    e.created(second, 604_800, 2_500),
                    e.xdr(&PlanCategoriesSet {
                        merchant: e.merchant.clone(),
                        plan_id: second,
                        categories: e.tags(),
                        version: 1,
                    }),
                    e.xdr(&PlansCreated {
                        merchant: e.merchant.clone(),
                        plan_ids: soroban_sdk::vec![&e.env, first, second],
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("set_plan_name", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_name(&w.merchant, &w.plan, &w.text("Plus"))
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_name(&r.other, &r.plan, &r.text("Plus"))
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanRenamed {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    name: e.text("Plus"),
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_categories", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_categories(&w.merchant, &w.plan, &w.tags())
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_categories(&r.other, &r.plan, &r.tags())
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanCategoriesSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    categories: e.tags(),
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_partial_charge", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_partial_charge(&w.merchant, &w.plan, &true)
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_partial_charge(&r.other, &r.plan, &true)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanPartialChargeSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    allow_partial_charge: true,
                    version: 1,
                })]
            },
        )
    }),
    row("delete_plan", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_delete_plan(&w.merchant, &w.plan).is_ok(),
            move || r.c.try_delete_plan(&r.other, &r.plan).is_ok(),
            move || {
                std::vec![e.xdr(&PlanDeleted {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    remaining: REMAINING,
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_active", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_active(&w.merchant, &w.plan, &false)
                    .is_ok()
            },
            move || r.c.try_set_plan_active(&r.other, &r.plan, &false).is_ok(),
            move || std::vec![e.status(e.plan)],
        )
    }),
    // One event per plan deactivated.
    row("deactivate_page", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_deactivate_page(&w.merchant, &0, &10).is_ok(),
            move || r.c.try_deactivate_page(&r.zero, &0, &10).is_ok(),
            move || std::vec![e.status(e.plan), e.status(e.next_plan)],
        )
    }),
    row("set_plan_charges_paused", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_charges_paused(&w.merchant, &w.plan, &true)
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_charges_paused(&r.other, &r.plan, &true)
                    .is_ok()
            },
            move || std::vec![e.charges_paused()],
        )
    }),
    row("set_plan_paused", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_plan_paused(&w.merchant, &w.plan, &true).is_ok(),
            move || r.c.try_set_plan_paused(&r.other, &r.plan, &true).is_ok(),
            move || std::vec![e.charges_paused()],
        )
    }),
    row("set_plan_grace_period", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_grace_period(&w.merchant, &w.plan, &3_600)
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_grace_period(&r.other, &r.plan, &3_600)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanGracePeriodSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    grace_period_secs: 3_600,
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_pre_charge_notice", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_pre_charge_notice(&w.merchant, &w.plan, &100)
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_pre_charge_notice(&r.other, &r.plan, &100)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanPreChargeNoticeSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    pre_charge_notice_ledgers: 100,
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_minimum_commitment", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_plan_minimum_commitment(&w.merchant, &w.plan, &3)
                    .is_ok()
            },
            move || {
                r.c.try_set_plan_minimum_commitment(&r.other, &r.plan, &3)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanMinimumCommitmentSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    minimum_periods: 3,
                    version: 1,
                })]
            },
        )
    }),
    row("set_successor", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_successor(&w.merchant, &w.plan, &w.next_plan)
                    .is_ok()
            },
            move || {
                r.c.try_set_successor(&r.other, &r.plan, &r.next_plan)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanSuccessorSet {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    successor_id: e.next_plan,
                    version: 1,
                })]
            },
        )
    }),
    row("set_profile", |w| {
        let (r, e) = (w.clone(), w.clone());
        let set = |w: &World, name: &str| {
            w.c.try_set_profile(&w.merchant, &w.text(name), &w.text("https://example.com"))
                .is_ok()
        };
        case(
            move || set(&w, "Acme"),
            move || set(&r, &"x".repeat(MAX_NAME_LEN as usize + 1)),
            move || {
                std::vec![e.xdr(&ProfileUpdated {
                    merchant: e.merchant.clone(),
                    name: e.text("Acme"),
                    url: e.text("https://example.com"),
                    version: 1,
                })]
            },
        )
    }),
    row("propose_plan_owner", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_propose_plan_owner(&w.merchant, &w.plan, &w.other)
                    .is_ok()
            },
            move || {
                r.c.try_propose_plan_owner(&r.other, &r.plan, &r.other)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&PlanOwnershipProposed {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    new_owner: e.other.clone(),
                    version: 1,
                })]
            },
        )
    }),
    row("accept_plan_owner", |w| {
        w.c.propose_plan_owner(&w.merchant, &w.plan, &w.other);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_accept_plan_owner(&w.other, &w.plan).is_ok(),
            move || r.c.try_accept_plan_owner(&r.admin, &r.plan).is_ok(),
            move || {
                std::vec![e.xdr(&PlanTransferred {
                    merchant: e.merchant.clone(),
                    plan_id: e.plan,
                    new_owner: e.other.clone(),
                    version: 1,
                })]
            },
        )
    }),
    // The first read of an expired plan announces the expiry, once.
    Row {
        name: "get_plan",
        permissionless: true,
        arrange: |w| {
            let expiry = w.env.ledger().sequence() + 10;
            w.c.set_plan_expiry(&w.merchant, &w.plan, &Some(expiry));
            w.env.ledger().set_sequence_number(expiry);
            let (r, e) = (w.clone(), w.clone());
            case(
                move || w.c.try_get_plan(&w.plan).is_ok(),
                move || r.c.try_get_plan(&(r.next_plan + 1)).is_ok(),
                move || {
                    std::vec![e.xdr(&PlanExpired {
                        merchant: e.merchant.clone(),
                        plan_id: e.plan,
                        expiry_ledger: expiry,
                        version: 1,
                    })]
                },
            )
        },
    },
    row("create_plan_template", |w| {
        let (r, e) = (w.clone(), w.clone());
        let create = |w: &World, period: u64| {
            w.c.try_create_plan_template(&w.text("Weekly"), &w.text("Every week"), &period, &25)
                .is_ok()
        };
        case(
            move || create(&w, 604_800),
            move || create(&r, 0),
            move || {
                std::vec![e.xdr(&PlanTemplateCreated {
                    admin: e.admin.clone(),
                    template_id: TEMPLATE_ANNUAL + 1,
                    name: e.text("Weekly"),
                    description: e.text("Every week"),
                    period: 604_800,
                    keeper_bps: 25,
                    version: 1,
                })]
            },
        )
    }),
    row("create_plan_from_template", |w| {
        let (r, e) = (w.clone(), w.clone());
        let create = |w: &World, amount: i128| {
            w.c.try_create_plan_from_template(&w.merchant, &TEMPLATE_MONTHLY, &w.token, &amount)
                .is_ok()
        };
        case(
            move || create(&w, 10_000),
            move || create(&r, 0),
            move || {
                std::vec![e.xdr(&PlanCreated {
                    merchant: e.merchant.clone(),
                    plan_id: e.next_plan + 1,
                    accepted_tokens: soroban_sdk::vec![&e.env, e.token.clone()],
                    amount: 10_000,
                    period: 2_592_000,
                    name: e.text("Monthly"),
                    description: e.text("Billed every 30 days"),
                    keeper_bps: 0,
                    category: Symbol::new(&e.env, ""),
                    terms_uri: e.text(""),
                    available_until: 0,
                    referral_bps: 0,
                    payout: e.merchant.clone(),
                    max_subscribers: 0,
                    retry_window_ledgers: None,
                    trial_period_secs: 0,
                    setup_fee: 0,
                    version: 1,
                })]
            },
        )
    }),
    row("set_plan_tags", |w| {
        setting(
            w,
            |w, merchant| w.c.try_set_plan_tags(merchant, &w.plan, &w.tags()).is_ok(),
            |w| {
                w.xdr(&PlanTagsSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    tags: w.tags(),
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_max_subscribers", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_max_subscribers(merchant, &w.plan, &25)
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanMaxSubscribersSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    max_subscribers: 25,
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_trial_period", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_trial_period(merchant, &w.plan, &86_400)
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanTrialPeriodSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    trial_period_secs: 86_400,
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_setup_fee", |w| {
        setting(
            w,
            |w, merchant| w.c.try_set_plan_setup_fee(merchant, &w.plan, &700).is_ok(),
            |w| {
                w.xdr(&PlanSetupFeeSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    setup_fee: 700,
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_fee_bps", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_fee_bps(merchant, &w.plan, &Some(75))
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanFeeBpsSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    fee_bps: Some(75),
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_activation_ledger", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_activation_ledger(merchant, &w.plan, &Some(900))
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanActivationSet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    activation_ledger: Some(900),
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_expiry", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_expiry(merchant, &w.plan, &Some(900))
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanExpirySet {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    expiry_ledger: Some(900),
                    version: 1,
                })
            },
        )
    }),
    row("set_plan_metadata", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_set_plan_metadata(merchant, &w.plan, &w.metadata())
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanMetadataUpdated {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    name_hash: w.metadata().name_hash,
                    description_hash: None,
                    image_hash: None,
                    version: 1,
                })
            },
        )
    }),
    row("soft_delete_plan", |w| {
        setting(
            w,
            |w, merchant| {
                w.c.try_soft_delete_plan(merchant, &w.plan, &w.text("replaced"))
                    .is_ok()
            },
            |w| {
                w.xdr(&PlanSoftDeleted {
                    merchant: w.merchant.clone(),
                    plan_id: w.plan,
                    reason: w.text("replaced"),
                    version: 1,
                })
            },
        )
    }),
    row("propose_merchant_owner", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_propose_merchant_owner(&w.merchant, &w.other)
                    .is_ok()
            },
            move || r.c.try_propose_merchant_owner(&r.merchant, &r.zero).is_ok(),
            move || {
                std::vec![e.xdr(&MerchantOwnershipProposed {
                    merchant: e.merchant.clone(),
                    new_owner: e.other.clone(),
                    version: 1,
                })]
            },
        )
    }),
    // One event per plan transferred.
    row("accept_merchant_owner", |w| {
        w.c.propose_merchant_owner(&w.merchant, &w.other);
        let (r, e) = (w.clone(), w.clone());
        let accept = |w: &World, new_owner: &Address| {
            w.c.try_accept_merchant_owner(&w.merchant, new_owner, &0, &10)
                .is_ok()
        };
        case(
            move || accept(&w, &w.other),
            move || accept(&r, &r.admin),
            move || std::vec![e.moved(e.plan), e.moved(e.next_plan)],
        )
    }),
];

/// Successful calls that find nothing to do report nothing.
#[test]
fn calls_with_nothing_to_do_emit_nothing() {
    let w = world();
    assert_eq!(w.c.deactivate_page(&w.other, &0, &10), 0);
    assert!(nothing_emitted(&w));
}
