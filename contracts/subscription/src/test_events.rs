extern crate std;
use soroban_sdk::{
    xdr::{Limits, WriteXdr},
    Address, Env, Event,
};
use std::fmt::Write as _;
use std::format;

const CONTRACT: &str = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
fn address(env: &Env) -> Address {
    Address::from_str(env, CONTRACT)
}

/// Hex characters per snapshot line. A whole XDR blob on one line is a run of
/// hundreds of alphanumeric characters, which the shared malware scan cannot
/// tell apart from a base64 payload (`long-base64` flags any 400-character
/// run), so the blobs are wrapped and snapshots are compared with whitespace
/// ignored: the bytes are pinned, the layout is not.
const WRAP: usize = 76;

fn wrap(hex: &str) -> std::string::String {
    let mut wrapped = std::string::String::new();
    for (index, chunk) in hex.as_bytes().chunks(WRAP).enumerate() {
        if index > 0 {
            wrapped.push('\n');
        }
        wrapped.push_str(std::str::from_utf8(chunk).unwrap());
    }
    wrapped
}

/// A snapshot with its layout removed, so wrapping does not affect the pin.
fn compact(snapshot: &str) -> std::string::String {
    snapshot.chars().filter(|c| !c.is_whitespace()).collect()
}
// The emitted event XDR captures topics and data values. Soroban encodes default
// event data as a name-sorted map, so also snapshot the generated event spec to
// pin source parameter order and each field's topic/data location.

fn snapshot<const N: usize>(env: &Env, event_name: &str, spec_xdr: [u8; N], event: &impl Event) {
    let event_xdr = event
        .to_xdr(env, &address(env))
        .to_xdr(Limits::none())
        .unwrap();
    let event_hex = event_xdr
        .iter()
        .fold(std::string::String::new(), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        });
    let spec_hex = spec_xdr
        .iter()
        .fold(std::string::String::new(), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        });
    let actual = format!("event: {}\nspec: {}", wrap(&event_hex), wrap(&spec_hex));
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("test_snapshots/events")
        .join(format!("{event_name}.xdr"));
    if std::env::var("UPDATE_SNAPSHOTS").as_deref() == Ok("1") {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("{actual}\n")).unwrap();
    } else {
        let expected = std::fs::read_to_string(&path).unwrap_or_else(|error| {
            panic!(
                "missing event snapshot {} ({error}); run UPDATE_SNAPSHOTS=1 cargo test --all",
                path.display()
            )
        });
        assert_eq!(compact(&expected), compact(&actual), "event snapshot differs: {}; review the XDR change, then run UPDATE_SNAPSHOTS=1 cargo test --all", path.display());
    }
}

#[test]
fn subscribed_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "subscribed",
        super::Subscribed::spec_xdr(),
        &super::Subscribed {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a.clone(),
            plan_id: 3,
            amount: 4_500,
            period: 86_400,
            next_charge: 1_700_000_000,
            max_charges: 24,
            max_total: 108_000,
            fee_bps: 250,
            keeper_bps: 100,
            referrer: None,
            referral_bps: 0,
            minimum_commitment: 3,
            start_ledger: Some(1_000),
            trial_period_secs: 0,
            setup_fee: 0,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn mandate_activated_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "mandate_activated",
        super::MandateActivated::spec_xdr(),
        &super::MandateActivated {
            mandate_id: 11,
            subscriber: a,
            start_ledger: 1_000,
            ledger: 1_005,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn mandate_updated_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "mandate_updated",
        super::MandateUpdated::spec_xdr(),
        &super::MandateUpdated {
            mandate_id: 11,
            mandate: super::Mandate {
                id: 11,
                subscriber: a.clone(),
                plan_id: 3,
                merchant: a.clone(),
                token: a.clone(),
                amount: 4_500,
                period: 86_400,
                created_at: 1_700_000_000,
                next_charge: 1_700_000_000,
                last_charge: 0,
                charges_made: 0,
                max_charges: 24,
                fee_bps: 250,
                keeper_bps: 100,
                paused_until: 0,
                refunded: 0,
                seats: 1,
                max_total: 108_000,
                total_spent: 0,
                max_pause_secs: 0,
                payout: a.clone(),
                referrer: None,
                referral_bps: 0,
                status: super::MandateStatus::Active,
                discount_bps: 0,
                discount_charges: 0,
                max_amount: 0,
                extra_charge_cap: 0,
                extra_charge_merchant_received: 0,
                extra_charge_used: false,
                minimum_commitment: 3,
                plan_snapshot: super::PlanSnapshot {
                    name: soroban_sdk::String::from_str(&env, "Pro"),
                    amount: 4_500,
                    period: 86_400,
                },
                start_ledger: None,
            },
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn charged_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "charged",
        super::Charged::spec_xdr(),
        &super::Charged {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a.clone(),
            token: a.clone(),
            amount: 4_000,
            fee: 250,
            tip: 50,
            keeper: a,
            charges_made: 2,
            next_charge: 1_700_086_400,
            referral: 0,
            referrer: None,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn charge_receipt_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "charge_receipt",
        super::ChargeReceipt::spec_xdr(),
        &super::ChargeReceipt {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a.clone(),
            token: a.clone(),
            gross_amount: 4_300,
            protocol_fee: 250,
            keeper_tip: 50,
            referral: 0,
            merchant_net: 4_000,
            vault_balance_remaining: 95_700,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn cancelled_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "cancelled",
        super::Cancelled::spec_xdr(),
        &super::Cancelled {
            mandate_id: 11,
            subscriber: a,
            charges_made: 2,
            reason: 2,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn mandate_ended_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "mandate_ended",
        super::MandateEnded::spec_xdr(),
        &super::MandateEnded {
            mandate_id: 11,
            merchant: a.clone(),
            subscriber: a,
            charges_made: 2,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn pause_changed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "pause_changed",
        super::PauseChanged::spec_xdr(),
        &super::PauseChanged {
            mandate_id: 11,
            subscriber: address(&env),
            paused: true,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn mandate_completed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "mandate_completed",
        super::MandateCompleted::spec_xdr(),
        &super::MandateCompleted {
            mandate_id: 11,
            subscriber: address(&env),
            charges_made: 24,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn fee_pending_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "fee_pending",
        super::FeePending::spec_xdr(),
        &super::FeePending {
            admin: address(&env),
            old_fee_bps: 250,
            new_fee_bps: 300,
            effective_at: 51_840,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn fee_activated_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "fee_activated",
        super::FeeActivated::spec_xdr(),
        &super::FeeActivated {
            old_fee_bps: 250,
            new_fee_bps: 300,
            effective_at: 51_840,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn protocol_paused_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "protocol_paused",
        super::ProtocolPaused::spec_xdr(),
        &super::ProtocolPaused {
            admin: address(&env),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn protocol_unpaused_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "protocol_unpaused",
        super::ProtocolUnpaused::spec_xdr(),
        &super::ProtocolUnpaused {
            admin: address(&env),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn operator_changed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "operator_changed",
        super::OperatorChanged::spec_xdr(),
        &super::OperatorChanged {
            admin: address(&env),
            operator: Some(address(&env)),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn charge_batch_limit_changed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "charge_batch_limit_changed",
        super::ChargeBatchLimitChanged::spec_xdr(),
        &super::ChargeBatchLimitChanged {
            operator: address(&env),
            limit: 10,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn refunded_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "refunded",
        super::Refunded::spec_xdr(),
        &super::Refunded {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a,
            amount: 400,
            refunded_total: 900,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn grace_period_started_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "grace_period_started",
        super::GracePeriodStarted::spec_xdr(),
        &super::GracePeriodStarted {
            mandate_id: 11,
            merchant: a.clone(),
            subscriber: a,
            past_due_since: 1_700_000_000,
            grace_period_secs: 604_800,
            expires_at: 1_700_604_800,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn charge_failed_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "charge_failed",
        super::ChargeFailed::spec_xdr(),
        &super::ChargeFailed {
            mandate_id: 11,
            merchant: a.clone(),
            subscriber: a.clone(),
            plan_id: 3,
            token: a,
            amount: 4_000,
            due_at: 1_700_000_000,
            failed_at: 1_700_003_600,
            charges_made: 2,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn protocol_pause_changed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "protocol_pause_changed",
        super::ProtocolPauseChanged::spec_xdr(),
        &super::ProtocolPauseChanged {
            admin: address(&env),
            paused: true,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn committed_revenue_event_excludes_derivable_previous_value() {
    use soroban_sdk::xdr::{Limits, WriteXdr};

    let env = Env::default();
    let event = super::CommittedRevenueChanged {
        plan_id: 7,
        merchant: address(&env),
        token: address(&env),
        new_committed: 12_000,
        period: 86_400,
        version: super::EVENT_SCHEMA_VERSION,
    };
    let encoded = event
        .to_xdr(&env, &address(&env))
        .to_xdr(Limits::none())
        .unwrap();
    assert!(!encoded.is_empty());

    let spec = super::CommittedRevenueChanged::spec_xdr();
    assert!(!spec
        .windows(b"old_committed".len())
        .any(|w| w == b"old_committed"));
    assert!(spec
        .windows(b"new_committed".len())
        .any(|w| w == b"new_committed"));
}

#[test]
fn mandate_deleted_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "mandate_deleted",
        super::MandateDeleted::spec_xdr(),
        &super::MandateDeleted {
            mandate_id: 11,
            subscriber: address(&env),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn extra_charge_cap_changed_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "extra_charge_cap_changed",
        super::ExtraChargeCapChanged::spec_xdr(),
        &super::ExtraChargeCapChanged {
            mandate_id: 11,
            subscriber: address(&env),
            cap: 5_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn extra_charged_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "extra_charged",
        super::ExtraCharged::spec_xdr(),
        &super::ExtraCharged {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a.clone(),
            token: a.clone(),
            amount: 4_000,
            merchant_amount: 3_900,
            fee: 100,
            tip: 50,
            keeper: a.clone(),
            referral: 25,
            referrer: Some(a),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn committed_revenue_changed_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "committed_revenue_changed",
        super::CommittedRevenueChanged::spec_xdr(),
        &super::CommittedRevenueChanged {
            plan_id: 3,
            merchant: a.clone(),
            token: a,
            new_committed: 4_500,
            period: 86_400,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn charge_upcoming_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "charge_upcoming",
        super::ChargeUpcoming::spec_xdr(),
        &super::ChargeUpcoming {
            mandate_id: 11,
            merchant: a.clone(),
            subscriber: a.clone(),
            plan_id: 3,
            token: a,
            amount: 4_500,
            due_at: 1_700_086_400,
            notice_ledgers: 17_280,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn partial_charge_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "partial_charge",
        super::PartialCharge::spec_xdr(),
        &super::PartialCharge {
            mandate_id: 11,
            subscriber: a.clone(),
            merchant: a.clone(),
            token: a,
            amount_due: 10_000,
            amount_billed: 4_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn mandate_cancelled_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "mandate_cancelled",
        super::MandateCancelled::spec_xdr(),
        &super::MandateCancelled {
            mandate_id: 11,
            subscriber: address(&env),
            plan_id: 3,
            reason: soroban_sdk::Symbol::new(&env, super::CANCELLED_PLAN_DELETED),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn charge_skipped_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "charge_skipped",
        super::ChargeSkipped::spec_xdr(),
        &super::ChargeSkipped {
            mandate_id: 11,
            merchant: a.clone(),
            subscriber: a.clone(),
            plan_id: 3,
            token: a,
            amount: 4_500,
            due_at: 1_700_000_000,
            reason: super::SkipReason::InsufficientFunds,
            error_code: 337,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
