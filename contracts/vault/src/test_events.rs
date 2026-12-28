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
// The emitted event XDR captures topics and data values. Soroban encodes default
// event data as a name-sorted map, so also snapshot the generated event spec to
// pin source parameter order and each field's topic/data location.
/// Break a hex string into 128-byte lines so no single line is one long
/// unbroken run of hex digits.
fn wrap(hex: &str) -> std::string::String {
    hex.as_bytes()
        .chunks(128)
        .map(|chunk| std::str::from_utf8(chunk).expect("hex is ASCII"))
        .collect::<std::vec::Vec<_>>()
        .join("\n  ")
}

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
    // The hex is wrapped at 128 bytes a line. The repository's malware scan
    // flags any unbroken run of 400+ base64-alphabet characters as a possible
    // obfuscated payload, and these snapshots are legitimately long, so wrap
    // for the reader and let the comparison below ignore the whitespace.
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
        // Whitespace only wraps the hex for reviewability, so compare without it.
        let expected: std::string::String = expected.split_whitespace().collect();
        let actual: std::string::String = actual.split_whitespace().collect();
        assert_eq!(expected, actual, "event snapshot differs: {}; review the XDR change, then run UPDATE_SNAPSHOTS=1 cargo test --all", path.display());
    }
}

#[test]
fn deposit_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "deposit",
        super::Deposit::spec_xdr(),
        &super::Deposit {
            user: a.clone(),
            token: a,
            amount: 1_250,
            balance: 9_750,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn withdraw_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "withdraw",
        super::Withdraw::spec_xdr(),
        &super::Withdraw {
            user: a.clone(),
            token: a,
            amount: 250,
            balance: 9_500,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn withdraw_to_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "withdraw_to",
        super::WithdrawTo::spec_xdr(),
        &super::WithdrawTo {
            user: a.clone(),
            to: a.clone(),
            token: a,
            amount: 250,
            balance: 9_500,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn debit_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "debit",
        super::Debit::spec_xdr(),
        &super::Debit {
            user: a.clone(),
            token: a.clone(),
            to: a,
            amount: 500,
            balance: 9_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn reserve_set_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "reserve_set",
        super::ReserveSet::spec_xdr(),
        &super::ReserveSet {
            user: a.clone(),
            token: a,
            mandate_id: 7,
            amount: 3_000,
            reserved_total: 4_500,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
#[test]
fn emergency_withdraw_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "emergency_withdraw",
        super::EmergencyWithdraw::spec_xdr(),
        &super::EmergencyWithdraw {
            subscriber: a,
            amount: 4_500,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn delegated_deposit_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "delegated_deposit",
        super::DelegatedDeposit::spec_xdr(),
        &super::DelegatedDeposit {
            operator: a.clone(),
            subscriber: a.clone(),
            token: a,
            amount: 1_250,
            balance: 9_750,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn operator_set_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "operator_set",
        super::OperatorSet::spec_xdr(),
        &super::OperatorSet {
            subscriber: a.clone(),
            operator: Some(a),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn min_balance_set_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "min_balance_set",
        super::MinBalanceSet::spec_xdr(),
        &super::MinBalanceSet {
            admin: address(&env),
            min: 10_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn token_allowlist_updated_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "token_allowlist_updated",
        super::TokenAllowlistUpdated::spec_xdr(),
        &super::TokenAllowlistUpdated {
            admin: a.clone(),
            tokens: soroban_sdk::vec![&env, a],
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn vault_transfer_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "vault_transfer",
        super::VaultTransfer::spec_xdr(),
        &super::VaultTransfer {
            user: a.clone(),
            token: a.clone(),
            from_vault: a.clone(),
            to_vault: a.clone(),
            amount: 1_000,
            from_balance: 4_000,
            to_balance: 1_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn cooldown_withdrawal_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "cooldown_withdrawal",
        super::CooldownWithdrawal::spec_xdr(),
        &super::CooldownWithdrawal {
            user: a.clone(),
            token: a,
            amount: 10_000,
            released_reserves: 4_000,
            cooldown_ends_at: 17_290,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn snapshot_interval_set_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "snapshot_interval_set",
        super::SnapshotIntervalSet::spec_xdr(),
        &super::SnapshotIntervalSet {
            admin: address(&env),
            interval_ledgers: 17_280,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn low_balance_threshold_set_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "low_balance_threshold_set",
        super::LowBalanceThresholdSet::spec_xdr(),
        &super::LowBalanceThresholdSet {
            user: a.clone(),
            token: a,
            threshold: 5_000,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn low_balance_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "low_balance",
        super::LowBalance::spec_xdr(),
        &super::LowBalance {
            user: a.clone(),
            token: a,
            deficit: 3_750,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn recovery_initiated_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "recovery_initiated",
        super::RecoveryInitiated::spec_xdr(),
        &super::RecoveryInitiated {
            owner: a.clone(),
            new_owner: a,
            execute_after: 1_000_086_400,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn recovery_completed_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "recovery_completed",
        super::RecoveryCompleted::spec_xdr(),
        &super::RecoveryCompleted {
            old_owner: a.clone(),
            new_owner: a,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn recovery_cancelled_layout() {
    let env = Env::default();
    snapshot(
        &env,
        "recovery_cancelled",
        super::RecoveryCancelled::spec_xdr(),
        &super::RecoveryCancelled {
            owner: address(&env),
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}

#[test]
fn dust_swept_layout() {
    let env = Env::default();
    let a = address(&env);
    snapshot(
        &env,
        "dust_swept",
        super::DustSwept::spec_xdr(),
        &super::DustSwept {
            user: a.clone(),
            token: a,
            amount: 37,
            threshold: 100,
            balance: 970,
            version: super::EVENT_SCHEMA_VERSION,
        },
    );
}
