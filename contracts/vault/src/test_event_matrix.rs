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
    token::StellarAssetClient,
    xdr::{ContractEvent, ContractEventBody, ScMap, ScSymbol, ScVal},
    Address, BytesN, Env, Event,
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
const NEVER_EMITTED: &[&str] = &[];

/// Entry points that change no state. The constructor runs at deployment.
const READ_ONLY: &[&str] = &[
    "__constructor",
    "admin",
    "allowed_tokens",
    "allowlist_enabled",
    "balance",
    "balance_snapshot_at",
    "balances",
    "can_debit",
    "can_deposit",
    "committed_vs_free_balance",
    "cooldown_ends_at",
    "cooldown_ledgers",
    "debitable",
    "deposit_cap",
    "estimate_storage_cost",
    "get_balance_at",
    "health",
    "large_withdrawal_threshold",
    "low_balance_threshold",
    "min_balance",
    "operator",
    "paused",
    "pending_recovery",
    "recovery_config",
    "reserve_cap_bps",
    "reserved",
    "reserved_total",
    "snapshot_interval",
    "spend_limit",
    "subscription",
    "token_allowed",
    "top_up_target",
    "trusted_vault",
    "unreserved_balance",
    "upgrade_history",
    "version",
    "withdrawal_cosigner",
];

const MANDATE: u64 = 7;
const COOLDOWN: u32 = 100;
/// Seconds between initiating and completing a recovery.
const RECOVERY_DELAY: u64 = 3_600;
const FUNDS: i128 = 10_000;
const UPGRADE_WASM: &[u8] = include_bytes!("../testdata/payflow_vault.wasm");

struct World {
    env: Env,
    c: VaultClient<'static>,
    id: Address,
    admin: Address,
    token: Address,
    minter: StellarAssetClient<'static>,
    /// Holds `FUNDS` in the vault and as much again in their wallet.
    user: Address,
    other: Address,
    zero: Address,
    /// The only recovery address, enough on its own.
    guardian: Address,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let minter = StellarAssetClient::new(&env, &token);
    let guardian = Address::generate(&env);
    let id = env.register(
        Vault,
        (
            admin.clone(),
            10_000u32,
            COOLDOWN,
            soroban_sdk::vec![&env, guardian.clone()],
            1u32,
            RECOVERY_DELAY,
        ),
    );
    let c = VaultClient::new(&env, &id);
    c.set_subscription(&Address::generate(&env));
    minter.mint(&user, &(2 * FUNDS));
    c.deposit(&user, &token, &FUNDS);
    World {
        other: Address::generate(&env),
        zero: Address::from_str(&env, payflow_common::ZERO_ACCOUNT_STRKEY),
        env,
        c,
        id,
        admin,
        token,
        minter,
        user,
        guardian,
    }
}

impl World {
    fn xdr(&self, event: &impl Event) -> ContractEvent {
        event.to_xdr(&self.env, &self.id)
    }

    fn debit(&self, to: &Address, amount: i128, balance: i128) -> ContractEvent {
        self.xdr(&Debit {
            user: self.user.clone(),
            token: self.token.clone(),
            to: to.clone(),
            amount,
            balance,
            version: 1,
        })
    }

    fn reserve(&self, mandate_id: u64, amount: i128, reserved_total: i128) -> ContractEvent {
        self.xdr(&ReserveSet {
            user: self.user.clone(),
            token: self.token.clone(),
            mandate_id,
            amount,
            reserved_total,
            version: 1,
        })
    }

    /// Another vault with the same admin.
    fn peer(&self) -> VaultClient<'static> {
        let id = self.env.register(
            Vault,
            (
                self.admin.clone(),
                10_000u32,
                0u32,
                Vec::<Address>::new(&self.env),
                0u32,
                0u64,
            ),
        );
        VaultClient::new(&self.env, &id)
    }

    /// Start handing the vault to `other`.
    fn recover(&self) {
        let signers = soroban_sdk::vec![&self.env, self.guardian.clone()];
        self.c.initiate_recovery(&signers, &self.other);
    }

    fn withdrawn(&self, amount: i128, balance: i128) -> ContractEvent {
        self.xdr(&Withdraw {
            user: self.user.clone(),
            token: self.token.clone(),
            amount,
            balance,
            version: 1,
        })
    }
}

const ROWS: &[Row] = &[
    // Can be set only once, so start from a vault without one.
    row("set_subscription", |w| {
        w.env.as_contract(&w.id, || {
            w.env.storage().instance().remove(&DataKey::Subscription);
        });
        let r = w.clone();
        case(
            move || w.c.try_set_subscription(&w.other).is_ok(),
            move || r.c.try_set_subscription(&r.zero).is_ok(),
            || std::vec![],
        )
    }),
    row("set_allowlist_enabled", |w| Case {
        call: Box::new(move || w.c.try_set_allowlist_enabled(&true).is_ok()),
        refused: None,
        expected: Box::new(|| std::vec![]),
    }),
    row("set_token_allowed", |w| {
        let r = w.clone();
        case(
            move || w.c.try_set_token_allowed(&w.token, &true).is_ok(),
            move || r.c.try_set_token_allowed(&r.zero, &true).is_ok(),
            || std::vec![],
        )
    }),
    row("set_spend_limit", |w| {
        let r = w.clone();
        case(
            move || {
                w.c.try_set_spend_limit(&w.user, &w.token, &1_000, &3_600)
                    .is_ok()
            },
            move || {
                r.c.try_set_spend_limit(&r.user, &r.token, &-1, &3_600)
                    .is_ok()
            },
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
    row("set_deposit_cap", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_deposit_cap(&w.user, &w.token, &5_000).is_ok(),
            move || r.c.try_set_deposit_cap(&r.user, &r.token, &-1).is_ok(),
            move || {
                std::vec![e.xdr(&DepositCapSet {
                    user: e.user.clone(),
                    token: e.token.clone(),
                    cap: 5_000,
                    version: 1,
                })]
            },
        )
    }),
    row("deposit", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_deposit(&w.user, &w.token, &4_000).is_ok(),
            move || r.c.try_deposit(&r.user, &r.token, &(FUNDS + 1)).is_ok(),
            move || {
                std::vec![e.xdr(&Deposit {
                    user: e.user.clone(),
                    token: e.token.clone(),
                    amount: 4_000,
                    balance: 14_000,
                    version: 1,
                })]
            },
        )
    }),
    row("set_operator", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_operator(&w.user, &Some(w.other.clone()))
                    .is_ok()
            },
            move || r.c.try_set_operator(&r.user, &Some(r.user.clone())).is_ok(),
            move || {
                std::vec![e.xdr(&OperatorSet {
                    subscriber: e.user.clone(),
                    operator: Some(e.other.clone()),
                    version: 1,
                })]
            },
        )
    }),
    row("deposit_for", |w| {
        w.c.set_operator(&w.user, &Some(w.other.clone()));
        w.minter.mint(&w.other, &FUNDS);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_deposit_for(&w.other, &w.user, &w.token, &500)
                    .is_ok()
            },
            move || {
                r.c.try_deposit_for(&r.admin, &r.user, &r.token, &500)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&DelegatedDeposit {
                    operator: e.other.clone(),
                    subscriber: e.user.clone(),
                    token: e.token.clone(),
                    amount: 500,
                    balance: 10_500,
                    version: 1,
                })]
            },
        )
    }),
    row("set_min_balance", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_min_balance(&w.admin, &500).is_ok(),
            move || r.c.try_set_min_balance(&r.other, &500).is_ok(),
            move || {
                std::vec![e.xdr(&MinBalanceSet {
                    admin: e.admin.clone(),
                    min: 500,
                    version: 1,
                })]
            },
        )
    }),
    row("withdraw", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_withdraw(&w.user, &w.token, &1_000).is_ok(),
            move || r.c.try_withdraw(&r.user, &r.token, &(FUNDS + 1)).is_ok(),
            move || std::vec![e.withdrawn(1_000, 9_000)],
        )
    }),
    // A full exit within the cooldown also reports the reserves it released.
    row("withdraw", |w| {
        w.c.set_reserve(&w.user, &w.token, &MANDATE, &4_000);
        let ends_at = w.env.ledger().sequence() + COOLDOWN;
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_withdraw(&w.user, &w.token, &FUNDS).is_ok(),
            move || r.c.try_withdraw(&r.user, &r.token, &0).is_ok(),
            move || {
                std::vec![
                    e.xdr(&CooldownWithdrawal {
                        user: e.user.clone(),
                        token: e.token.clone(),
                        amount: FUNDS,
                        released_reserves: 4_000,
                        cooldown_ends_at: ends_at,
                        version: 1,
                    }),
                    e.withdrawn(FUNDS, 0),
                ]
            },
        )
    }),
    row("withdraw_to", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_withdraw_to(&w.user, &w.token, &w.other, &1_000)
                    .is_ok()
            },
            move || r.c.try_withdraw_to(&r.user, &r.token, &r.other, &0).is_ok(),
            move || {
                std::vec![e.xdr(&WithdrawTo {
                    user: e.user.clone(),
                    to: e.other.clone(),
                    token: e.token.clone(),
                    amount: 1_000,
                    balance: 9_000,
                    version: 1,
                })]
            },
        )
    }),
    row("withdraw_all", |w| {
        w.c.set_reserve(&w.user, &w.token, &MANDATE, &4_000);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_withdraw_all(&w.user, &w.token).is_ok(),
            move || r.c.try_withdraw_all(&r.zero, &r.token).is_ok(),
            move || std::vec![e.withdrawn(6_000, 4_000)],
        )
    }),
    row("set_withdrawal_cosigner", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_withdrawal_cosigner(&w.user, &w.other).is_ok(),
            move || r.c.try_set_withdrawal_cosigner(&r.user, &r.user).is_ok(),
            move || {
                std::vec![e.xdr(&WithdrawalCosignerSet {
                    subscriber: e.user.clone(),
                    cosigner: Some(e.other.clone()),
                    version: 1,
                })]
            },
        )
    }),
    row("remove_withdrawal_cosigner", |w| {
        w.c.set_withdrawal_cosigner(&w.user, &w.other);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_remove_withdrawal_cosigner(&w.user).is_ok(),
            move || r.c.try_remove_withdrawal_cosigner(&r.other).is_ok(),
            move || {
                std::vec![e.xdr(&WithdrawalCosignerSet {
                    subscriber: e.user.clone(),
                    cosigner: None,
                    version: 1,
                })]
            },
        )
    }),
    row("set_large_withdrawal_threshold", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_large_withdrawal_threshold(&w.admin, &5_000)
                    .is_ok()
            },
            move || {
                r.c.try_set_large_withdrawal_threshold(&r.other, &5_000)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&LargeWithdrawalThresholdSet {
                    admin: e.admin.clone(),
                    threshold: 5_000,
                    version: 1,
                })]
            },
        )
    }),
    row("debit", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_debit(&w.user, &w.token, &w.other, &1_000).is_ok(),
            move || {
                r.c.try_debit(&r.user, &r.token, &r.other, &(FUNDS + 1))
                    .is_ok()
            },
            move || std::vec![e.debit(&e.other, 1_000, 9_000)],
        )
    }),
    row("debit_mandate", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_debit_mandate(&w.user, &w.token, &MANDATE, &w.other, &1_000)
                    .is_ok()
            },
            move || {
                r.c.try_debit_mandate(&r.user, &r.token, &MANDATE, &r.other, &(FUNDS + 1))
                    .is_ok()
            },
            move || std::vec![e.debit(&e.other, 1_000, 9_000)],
        )
    }),
    // One event per recipient, each with the balance left after that leg.
    row("debit_split", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_debit_split(&w.user, &w.token, &w.other, &900, &w.admin, &100)
                    .is_ok()
            },
            move || {
                r.c.try_debit_split(&r.user, &r.token, &r.other, &FUNDS, &r.admin, &1)
                    .is_ok()
            },
            move || std::vec![e.debit(&e.other, 900, 9_100), e.debit(&e.admin, 100, 9_000)],
        )
    }),
    row("debit_split_mandate", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_debit_split_mandate(
                    &w.user, &w.token, &MANDATE, &w.other, &900, &w.admin, &100,
                )
                .is_ok()
            },
            move || {
                r.c.try_debit_split_mandate(
                    &r.user, &r.token, &MANDATE, &r.other, &FUNDS, &r.admin, &1,
                )
                .is_ok()
            },
            move || std::vec![e.debit(&e.other, 900, 9_100), e.debit(&e.admin, 100, 9_000)],
        )
    }),
    row("debit_multi_mandate", |w| {
        let (r, e) = (w.clone(), w.clone());
        let pay = |w: &World, first: i128| {
            let legs = soroban_sdk::vec![
                &w.env,
                (w.other.clone(), first),
                (w.admin.clone(), 60),
                (w.token.clone(), 0),
                (w.other.clone(), 40),
            ];
            w.c.try_debit_multi_mandate(&w.user, &w.token, &MANDATE, &legs)
                .is_ok()
        };
        case(
            move || pay(&w, 900),
            move || pay(&r, FUNDS),
            move || {
                std::vec![
                    e.debit(&e.other, 900, 9_100),
                    e.debit(&e.admin, 60, 9_040),
                    e.debit(&e.other, 40, 9_000),
                ]
            },
        )
    }),
    row("set_reserve", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_reserve(&w.user, &w.token, &MANDATE, &4_000)
                    .is_ok()
            },
            move || {
                r.c.try_set_reserve(&r.user, &r.token, &MANDATE, &(FUNDS + 1))
                    .is_ok()
            },
            move || std::vec![e.reserve(MANDATE, 4_000, 4_000)],
        )
    }),
    // One event per mandate updated.
    row("set_reserves", |w| {
        let (r, e) = (w.clone(), w.clone());
        let set = |w: &World, amount: i128| {
            let updates = soroban_sdk::vec![
                &w.env,
                ReserveUpdate {
                    mandate_id: MANDATE,
                    amount: 1_000,
                },
                ReserveUpdate {
                    mandate_id: MANDATE + 1,
                    amount,
                },
            ];
            w.c.try_set_reserves(&w.user, &w.token, &updates).is_ok()
        };
        case(
            move || set(&w, 2_000),
            move || set(&r, FUNDS),
            move || {
                std::vec![
                    e.reserve(MANDATE, 1_000, 1_000),
                    e.reserve(MANDATE + 1, 2_000, 3_000),
                ]
            },
        )
    }),
    row("emergency_withdraw", |w| {
        w.c.set_reserve(&w.user, &w.token, &MANDATE, &4_000);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_emergency_withdraw(&w.user, &w.token).is_ok(),
            move || r.c.try_emergency_withdraw(&r.zero, &r.token).is_ok(),
            move || {
                std::vec![e.xdr(&EmergencyWithdraw {
                    subscriber: e.user.clone(),
                    amount: 4_000,
                    version: 1,
                })]
            },
        )
    }),
    // A charge that leaves less than the subscriber's threshold says so.
    row("debit", |w| {
        w.c.set_low_balance_threshold(&w.user, &w.token, &9_500);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_debit(&w.user, &w.token, &w.other, &1_000).is_ok(),
            move || r.c.try_debit(&r.user, &r.token, &r.other, &0).is_ok(),
            move || {
                std::vec![
                    e.debit(&e.other, 1_000, 9_000),
                    e.xdr(&LowBalance {
                        user: e.user.clone(),
                        token: e.token.clone(),
                        deficit: 500,
                        version: 1,
                    }),
                ]
            },
        )
    }),
    row("set_low_balance_threshold", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || {
                w.c.try_set_low_balance_threshold(&w.user, &w.token, &500)
                    .is_ok()
            },
            move || {
                r.c.try_set_low_balance_threshold(&r.user, &r.token, &-1)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&LowBalanceThresholdSet {
                    user: e.user.clone(),
                    token: e.token.clone(),
                    threshold: 500,
                    version: 1,
                })]
            },
        )
    }),
    row("sweep_dust", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_sweep_dust(&w.user, &w.token, &FUNDS).is_ok(),
            move || r.c.try_sweep_dust(&r.user, &r.token, &(FUNDS - 1)).is_ok(),
            move || {
                std::vec![
                    e.xdr(&DustSwept {
                        user: e.user.clone(),
                        token: e.token.clone(),
                        amount: FUNDS,
                        threshold: FUNDS,
                        balance: 0,
                        version: 1,
                    }),
                    e.withdrawn(FUNDS, 0),
                ]
            },
        )
    }),
    row("set_allowed_tokens", |w| {
        let (r, e) = (w.clone(), w.clone());
        let allow = |w: &World, admin: &Address| {
            w.c.try_set_allowed_tokens(admin, &soroban_sdk::vec![&w.env, w.token.clone()])
                .is_ok()
        };
        case(
            move || allow(&w, &w.admin),
            move || allow(&r, &r.other),
            move || {
                std::vec![e.xdr(&TokenAllowlistUpdated {
                    admin: e.admin.clone(),
                    tokens: soroban_sdk::vec![&e.env, e.token.clone()],
                    version: 1,
                })]
            },
        )
    }),
    row("set_snapshot_interval", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_set_snapshot_interval(&w.admin, &50).is_ok(),
            move || r.c.try_set_snapshot_interval(&r.other, &50).is_ok(),
            move || {
                std::vec![e.xdr(&SnapshotIntervalSet {
                    admin: e.admin.clone(),
                    interval_ledgers: 50,
                    version: 1,
                })]
            },
        )
    }),
    row("set_trusted_vault", |w| {
        let peer = w.peer().address;
        let r = w.clone();
        case(
            move || w.c.try_set_trusted_vault(&peer, &true).is_ok(),
            move || r.c.try_set_trusted_vault(&r.id, &true).is_ok(),
            || std::vec![],
        )
    }),
    row("transfer_between_vaults", |w| {
        let peer = w.peer();
        peer.set_trusted_vault(&w.id, &true);
        let to_vault = peer.address;
        let (r, e, to) = (w.clone(), w.clone(), to_vault.clone());
        case(
            move || {
                w.c.try_transfer_between_vaults(&w.user, &w.token, &to, &1_000)
                    .is_ok()
            },
            move || {
                r.c.try_transfer_between_vaults(&r.user, &r.token, &r.id, &1_000)
                    .is_ok()
            },
            move || {
                std::vec![e.xdr(&VaultTransfer {
                    user: e.user.clone(),
                    token: e.token.clone(),
                    from_vault: e.id.clone(),
                    to_vault: to_vault.clone(),
                    amount: 1_000,
                    from_balance: 9_000,
                    to_balance: 1_000,
                    version: 1,
                })]
            },
        )
    }),
    // The source vault reports the transfer, so the destination stays silent.
    row("credit_from_vault", |w| {
        let from = w.peer().address;
        w.c.set_trusted_vault(&from, &true);
        w.minter.mint(&from, &FUNDS);
        let (r, untrusted) = (w.clone(), w.other.clone());
        let credit = |w: &World, from: &Address| {
            w.c.try_credit_from_vault(from, &w.user, &w.token, &1_000)
                .is_ok()
        };
        case(
            move || credit(&w, &from),
            move || credit(&r, &untrusted),
            || std::vec![],
        )
    }),
    row("initiate_recovery", |w| {
        let (r, e) = (w.clone(), w.clone());
        let initiate = |w: &World, signer: &Address| {
            w.c.try_initiate_recovery(&soroban_sdk::vec![&w.env, signer.clone()], &w.other)
                .is_ok()
        };
        case(
            move || initiate(&w, &w.guardian),
            move || initiate(&r, &r.user),
            move || {
                std::vec![e.xdr(&RecoveryInitiated {
                    owner: e.admin.clone(),
                    new_owner: e.other.clone(),
                    execute_after: RECOVERY_DELAY,
                    version: 1,
                })]
            },
        )
    }),
    // Anyone may complete a recovery once its delay has passed.
    Row {
        name: "complete_recovery",
        permissionless: true,
        arrange: |w| {
            w.recover();
            w.env.ledger().set_timestamp(RECOVERY_DELAY);
            let (r, e) = (w.clone(), w.clone());
            case(
                move || w.c.try_complete_recovery().is_ok(),
                move || {
                    r.env.ledger().set_timestamp(RECOVERY_DELAY - 1);
                    r.c.try_complete_recovery().is_ok()
                },
                move || {
                    std::vec![e.xdr(&RecoveryCompleted {
                        old_owner: e.admin.clone(),
                        new_owner: e.other.clone(),
                        version: 1,
                    })]
                },
            )
        },
    },
    row("cancel_recovery", |w| {
        w.recover();
        let e = w.clone();
        Case {
            call: Box::new(move || w.c.try_cancel_recovery().is_ok()),
            refused: None,
            expected: Box::new(move || {
                std::vec![e.xdr(&RecoveryCancelled {
                    owner: e.admin.clone(),
                    version: 1,
                })]
            }),
        }
    }),
    row("pause", |w| {
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_pause(&w.admin).is_ok(),
            move || r.c.try_pause(&r.other).is_ok(),
            move || {
                std::vec![e.xdr(&PausedEvent {
                    admin: e.admin.clone(),
                    version: 1,
                })]
            },
        )
    }),
    row("unpause", |w| {
        w.c.pause(&w.admin);
        let (r, e) = (w.clone(), w.clone());
        case(
            move || w.c.try_unpause(&w.admin).is_ok(),
            move || r.c.try_unpause(&r.other).is_ok(),
            move || {
                std::vec![e.xdr(&UnpausedEvent {
                    admin: e.admin.clone(),
                    version: 1,
                })]
            },
        )
    }),
];

/// Successful calls that find nothing to do report nothing.
#[test]
fn calls_with_nothing_to_do_emit_nothing() {
    let w = world();
    assert_eq!(w.c.withdraw_all(&w.other, &w.token), 0);
    assert!(nothing_emitted(&w));
}
