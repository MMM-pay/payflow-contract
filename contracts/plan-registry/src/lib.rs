//! Plan registry contract for Payflow subscriptions.
//!
//! Stores merchant plans and profiles. Plans are immutable templates defining
//! pricing, billing periods, and keeper incentives; merchants may rename them,
//! change availability, and link a successor without changing their IDs.
//!
//! The plan lifecycle (active, deactivated, retired, expired and deleted),
//! and which calls are valid in each state, is documented in
//! [docs/plan-lifecycle.md](../../docs/plan-lifecycle.md).
//!
//! ## Resource costs
//!
//! All storage TTLs are expressed in ledgers (~5s each). Instance storage
//! (configuration) uses a 30-day bump with a 29-day threshold. Persistent
//! storage (plans, indexes) uses a 90-day bump with an 89-day threshold.
//!
//! | Entry point | Instance reads | Instance writes | Persistent reads | Persistent writes | Notes |
//! |---|---|---|---|---|---|
//! | `__constructor` | 0 | 3 (Admin, NextPlanId, NextPlanTemplateId) | 0 | 3 (PlanTemplate) | Creates the built-in templates (#470); extends instance + persistent TTLs |
//! | `set_subscription_contract` | 1 (Admin) | 1 (SubscriptionContract) | 0 | 0 | Extends instance TTL |
//! | `create_plan` | 2 (NextPlanId, SubscriptionContract) | 1 (NextPlanId) | 0 | 4–6 (Plan, 2 index slots, 2 counts) | Extends instance + persistent TTLs |
//! | `create_plans` | 2 (NextPlanId, SubscriptionContract) | 1 (NextPlanId) | 0 | 4–6 per plan | Batch ≤10; extends instance + persistent TTLs |
//! | `create_plan_template` | 2 (Admin, NextPlanTemplateId) | 1 (NextPlanTemplateId) | 0 | 1 (PlanTemplate) | Admin only (#470); extends instance + persistent TTLs |
//! | `create_plan_from_template` | 2 (NextPlanId, SubscriptionContract) | 1 (NextPlanId) | 1 (PlanTemplate) | 6 (Plan, 2 index slots, 2 counts, PlanIndex) | Merchant auth (#470); extends instance + persistent TTLs |
//! | `get_plan_template` | 0 | 0 | 1 (PlanTemplate) | 0 | Refreshes TTL on access |
//! | `next_plan_template_id` | 1 (NextPlanTemplateId) | 0 | 0 | 0 | |
//! | `set_plan_categories` | 0 | 0 | 1 (Plan) | 1 (Plan) | Merchant auth (#434); extends persistent TTL |
//! | `list_plans` | 1 (NextPlanId) | 0 | ≤50 (Plan) | 0 | Scans at most `MAX_PAGE` plan IDs (#434) |
//! | `set_plan_pre_charge_notice` | 0 | 0 | 1 (Plan) | 1 (PlanPreChargeNotice) | Merchant auth (#437) |
//! | `pre_charge_notice_ledgers` | 0 | 0 | 2 (Plan, PlanPreChargeNotice) | 0 | Refreshes TTLs on access |
//! | `set_plan_partial_charge` | 0 | 0 | 1 (Plan) | 1 (Plan) | Merchant auth (#429) |
//! | `set_plan_max_subscribers` | 0 | 0 | 1 (Plan) | 1 (Plan) | Merchant auth (#214); extends persistent TTL |
//! | `soft_delete_plan` | 0 | 0 | 1 (Plan) | 4 (PlanCore, PlanMeta, Plan, PlanTombstone) | Merchant auth (#218); deactivates and tombstones the plan while keeping it readable |
//! | `plan_tombstone` | 0 | 0 | 1 (Plan) + 1 (PlanTombstone) | 0 | Tombstone reason and ledger (#218) |
//! | `delete_plan` | 1 (SubscriptionContract) | 0 | ≤4 (Plan, index slots) | ≤11 removed | Merchant auth (#428); also cancels one page of mandates in the subscription contract |
//! | `set_plan_name` | 0 | 0 | 1 (Plan) | 1 (Plan) | Extends persistent TTL |
//! | `set_plan_minimum_commitment` | 0 | 0 | 1 (Plan) | 1 (PlanMinimumCommitment) | Extends persistent TTL |
//! | `plan_minimum_commitment` | 0 | 0 | 1–2 (Plan, PlanMinimumCommitment) | 0 | |
//! | `set_plan_expiry` | 0 | 0 | 1 (Plan) | 1–2 (PlanExpiryLedger, removes PlanExpiryNotified) | Merchant auth (#479); extends persistent TTL |
//! | `plan_expiry_ledger` / `plan_expired` | 0 | 0 | 2 (Plan, PlanExpiryLedger) | 0 | |
//! | `set_plan_metadata` | 0 | 0 | 1 (Plan) | 1 (PlanMetadata) | Merchant auth (#474); extends persistent TTL |
//! | `plan_metadata` | 0 | 0 | 2 (Plan, PlanMetadata) | 0 | |
//! | `set_plan_active` | 0 | 0 | 1 (Plan) + 1 (PlanTombstone when activating) | 1 (Plan) | Extends persistent TTL; cannot reactivate a soft-deleted plan (#218) |
//! | `set_plan_charges_paused` | 0 | 0 | 1 (Plan) | 1 (PlanChargesPaused) | Extends persistent TTL |
//! | `set_plan_grace_period` | 0 | 0 | 1 (Plan) | 1 (PlanGracePeriod) | Extends persistent TTL |
//! | `set_plan_fee_bps` | 0 | 0 | 1 (Plan) | 1 (PlanFeeBps) | Merchant auth (#224); extends persistent TTL |
//! | `plan_fee_bps` | 0 | 0 | 1 (Plan) + 1 (PlanFeeBps) | 0 | Refreshes PlanFeeBps TTL on access |
//! | `set_successor` | 0 | 0 | 2 (Plan ×2) | 1 (Plan) | Extends persistent TTL |
//! | `set_profile` | 0 | 0 | 0 | 1 (Profile) | Extends persistent TTL |
//! | `profile` | 0 | 0 | 1 (Profile) | 0 | |
//! | `deactivate_page` | 0 | 0 | ≤100 (index slots + Plans) | ≤50 (Plans) | Page size ≤50, extends persistent TTLs |
//! | `get_plan` | 0 | 0 | 1–3 (Plan, PlanExpiryLedger, PlanExpiryNotified) | 0–1 (PlanExpiryNotified) | Writes once, when it first announces an expiry (#479) |
//! | `plan_charges_paused` | 0 | 0 | 2 (Plan, PlanChargesPaused) | 0 | |
//! | `plan_grace_period` | 0 | 0 | 2 (Plan, PlanGracePeriod) | 0 | |
//! | `plan_charge_terms` | 0 | 0 | 2 (Plan, PlanChargesPaused) | 0 | What `charge` needs in one call |
//! | `estimate_storage_cost` | 0 | 0 | 0 | 0 | Pure view (#487); no storage access |
//! | `merchant_plan_count` | 0 | 0 | 1 (count) | 0 | |
//! | `merchant_plans` | 0 | 0 | ≤50 (index slots) | 0 | Page size ≤50 |
//! | `token_plan_count` | 0 | 0 | 1 (count) | 0 | |
//! | `token_plans` | 0 | 0 | ≤50 (index slots) | 0 | Page size ≤50 |
//! | `list_plans_by_token` | 0 | 0 | 1 (count) + ≤50 (index slots) | 0 | Page size ≤50; index lookup, no scan (#435) |
//! | `merchant_plan_listings` | 0 | 0 | ≤100 (index slots + Plans) | 0 | Page size ≤50 |
//! | `token_plan_listings` | 0 | 0 | ≤100 (index slots + Plans) | 0 | Page size ≤50 |
//! | `next_plan_id` | 1 (NextPlanId) | 0 | 0 | 0 | |
//! | `propose_admin` | 1 (Admin) | 1 (PendingAdmin) | 0 | 0 | Extends instance TTL |
//! | `accept_admin` | 2 (Admin, PendingAdmin) | 1 (Admin) | 0 | 0 | Removes PendingAdmin; extends instance TTL |
//! | `admin` | 1 (Admin) | 0 | 0 | 0 | |
//! | `upgrade_wasm` | 1 (Admin) | 0 | 0 | 0 | Extends instance TTL |
//! | `propose_plan_owner` | 0 | 0 | 1 (Plan) | 1 (Proposal) | Extends persistent TTL |
//! | `accept_plan_owner` | 0 | 0 | 2 (Proposal, Plan) | 2 (Plan, index slots) | Extends persistent TTLs |

#![no_std]
#![deny(missing_docs)]
// `deny`, not `forbid`: soroban-sdk's #[contractimpl] expansion carries its
// own #[allow(unsafe_code)], which `forbid` cannot be overridden by. `deny`
// still fails the build on any unsafe block written in this crate.
#![deny(unsafe_code)]

#[allow(missing_docs)]
mod error;
#[allow(missing_docs)]
mod events;
#[allow(missing_docs)]
mod interfaces;
#[allow(missing_docs)]
mod storage_keys;
#[allow(missing_docs)]
mod types;

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_errors;
#[cfg(test)]
mod test_events;
#[cfg(test)]
mod test_zero_address;

pub use error::Error;
pub use events::{
    AdminOperationApproved, AdminOperationExecuted, AdminOperationProposed, AdminSignersSet,
    ContractUpgraded, MerchantOwnershipProposed, MerchantPlanTransferred, PlanActivationSet,
    PlanCategoriesSet, PlanChargesPausedChanged, PlanCreated, PlanDeleted, PlanEarlyTerminationSet,
    PlanExpired, PlanExpirySet, PlanFeeBpsSet, PlanGracePeriodSet, PlanMaxSubscribersSet,
    PlanMetadataUpdated, PlanMinimumCommitmentSet, PlanOwnershipProposed, PlanPartialChargeSet,
    PlanPreChargeNoticeSet, PlanRenamed, PlanSetupFeeSet, PlanSoftDeleted, PlanStatusChanged,
    PlanSuccessorSet, PlanTagsSet, PlanTemplateCreated, PlanTransferred, PlanTrialPeriodSet,
    PlansCreated, ProfileUpdated,
};
pub use interfaces::SubscriptionContractClient;
pub use payflow_shared::ContractHealth;
pub use types::{
    AdminOperation, DataKey, EarlyTerminationTerms, PendingOperation, Plan, PlanChargeTerms,
    PlanCore, PlanListing, PlanMeta, PlanMetadata, PlanParams, PlanTemplate, PlanTombstone,
    Profile, UpgradeRecord,
};

use payflow_shared::{EVENT_SCHEMA_VERSION, MAX_FEE_BPS, MAX_KEEPER_BPS, MAX_REFERRAL_BPS};
use soroban_sdk::{
    contract, contractimpl, Address, BytesN, ContractExecutable, Env, String, Symbol, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
const PERSIST_BUMP: u32 = 90 * DAY_IN_LEDGERS;
const PERSIST_THRESHOLD: u32 = PERSIST_BUMP - DAY_IN_LEDGERS;

/// Minimum billing period. Guards against a merchant publishing a
/// one-second plan and draining a mandate through rapid repeat charges.
pub const MIN_PERIOD: u64 = 60;

/// Maximum plan name length in bytes. Bounded so a merchant cannot bloat
/// persistent storage or break list rendering with an unbounded label.
pub const MAX_NAME_LEN: u32 = 64;

/// Maximum plan description length in bytes. Bounded so a merchant cannot
/// bloat persistent storage or break list rendering with a long blurb.
pub const MAX_DESCRIPTION_LEN: u32 = payflow_shared::MAX_DESCRIPTION_LEN;

/// Maximum profile URL length in bytes. Self-declared and unbounded in theory,
/// capped here so storage and UI rendering stay bounded.
pub const MAX_URL_LEN: u32 = 256;

/// Maximum plan terms URI length in bytes. Like the profile URL it is
/// self-declared, capped so one plan cannot bloat persistent storage.
pub const MAX_TERMS_LEN: u32 = 200;

/// Maximum soft-delete tombstone reason length in bytes (#218). A tombstone is
/// kept for the life of the plan, so the reason is bounded like the other
/// merchant-supplied plan strings.
pub const MAX_TOMBSTONE_REASON_LEN: u32 = 256;

/// Largest page `merchant_plans` returns in one call. Each id is read from its
/// own storage entry, and a transaction may touch at most 100 entries.
pub const MAX_PAGE: u32 = 50;

/// Largest number of plans `create_plans` accepts in one call. Each plan
/// writes several persistent entries, so the batch is bounded to keep a single
/// transaction inside Soroban's resource limits.
pub const MAX_BATCH_PLANS: u32 = 10;

/// Most SEP-41 tokens one plan may accept (#234).
///
/// Every loop that walks a plan's token list is bounded by this: the
/// quadratic duplicate check and the per-token index writes at creation, and
/// the `delete_plan` mandate scan and committed-revenue recomputation that
/// read the list later. Without a cap, one plan with a very long token list
/// would make those loops, and the transactions that run them, exhaust their
/// resources.
pub const MAX_ACCEPTED_TOKENS: u32 = 10;

/// Protocol-level minimum charge amount in the token's smallest unit.
/// Plans with an amount below this are rejected at creation to avoid
/// dust charges that cost more in fees than they transfer.
pub const MIN_CHARGE_AMOUNT: i128 = payflow_shared::MIN_CHARGE_AMOUNT;

/// Largest admin multisig signer set accepted by `configure_admin_signers`
/// (#478). Bounds instance-storage size and approval iteration cost.
pub const MAX_ADMIN_SIGNERS: u32 = 20;

/// Longest pre-charge notice window, in ledgers: 30 days at about 5 seconds
/// a ledger (#437). Longer than any sensible reminder, short enough that a
/// notice always refers to the next charge rather than one far in the future.
pub const MAX_PRE_CHARGE_NOTICE_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;

/// Most category tags one plan may carry (#434). Bounded so a plan entry and
/// a filtered listing stay cheap to read.
pub const MAX_CATEGORIES: u32 = 5;

/// Longest category tag in bytes (#434).
pub const MAX_CATEGORY_LEN: u32 = 32;

/// ID of the built-in 30-day plan template (#470).
pub const TEMPLATE_MONTHLY: u64 = 1;
/// ID of the built-in 90-day plan template (#470).
pub const TEMPLATE_QUARTERLY: u64 = 2;
/// ID of the built-in 365-day plan template (#470).
pub const TEMPLATE_ANNUAL: u64 = 3;

#[allow(missing_docs)]
mod contract {
    use super::{
        contract, contractimpl, Address, AdminOperation, AdminOperationApproved,
        AdminOperationExecuted, AdminOperationProposed, AdminSignersSet, BytesN,
        ContractExecutable, ContractHealth, ContractUpgraded, DataKey, EarlyTerminationTerms,
        Env, Error, MerchantOwnershipProposed, MerchantPlanTransferred, PendingOperation, Plan,
        PlanActivationSet, PlanCategoriesSet, PlanChargeTerms, PlanChargesPausedChanged, PlanCore,
        PlanCreated, PlanDeleted, PlanEarlyTerminationSet, PlanExpired, PlanExpirySet,
        PlanFeeBpsSet, PlanGracePeriodSet, PlanListing, PlanMaxSubscribersSet, PlanMeta,
        PlanMetadata, PlanMetadataUpdated, PlanMinimumCommitmentSet, PlanOwnershipProposed,
        PlanParams, PlanPartialChargeSet, PlanPreChargeNoticeSet, PlanRenamed, PlanSetupFeeSet,
        PlanSoftDeleted, PlanStatusChanged, PlanSuccessorSet, PlanTagsSet, PlanTemplate,
        PlanTemplateCreated, PlanTombstone, PlanTransferred, PlanTrialPeriodSet, PlansCreated,
        Profile, ProfileUpdated, String, SubscriptionContractClient, Symbol, UpgradeRecord, Vec,
        EVENT_SCHEMA_VERSION, INSTANCE_BUMP, INSTANCE_THRESHOLD, MAX_ACCEPTED_TOKENS,
        MAX_ADMIN_SIGNERS, MAX_BATCH_PLANS, MAX_CATEGORIES, MAX_CATEGORY_LEN, MAX_DESCRIPTION_LEN,
        MAX_FEE_BPS, MAX_KEEPER_BPS, MAX_NAME_LEN, MAX_PAGE, MAX_PRE_CHARGE_NOTICE_LEDGERS,
        MAX_REFERRAL_BPS, MAX_TERMS_LEN, MAX_TOMBSTONE_REASON_LEN, MAX_URL_LEN,
        MIN_CHARGE_AMOUNT, MIN_PERIOD, PERSIST_BUMP, PERSIST_THRESHOLD, TEMPLATE_ANNUAL,
        TEMPLATE_MONTHLY, TEMPLATE_QUARTERLY,
    };
    use payflow_common::{load_instance_or_err, load_or_err};

    const SECONDS_PER_DAY: u64 = 24 * 60 * 60;

    /// Contract implementation for publishing and managing subscription plans.
    #[contract]
    pub struct PlanRegistry;

    #[contractimpl]
    #[allow(clippy::too_many_arguments)]
    impl PlanRegistry {
        /// This contract's name and version, as `name@semver`, for example
        /// `payflow-plan-registry@1.0.0`. Both parts come from Cargo at compile
        /// time (#423). [`ContractHealth::version`] stays the bare semver.
        pub fn version(env: Env) -> String {
            String::from_str(
                &env,
                concat!(env!("CARGO_PKG_NAME"), "@", env!("CARGO_PKG_VERSION")),
            )
        }

        /// Read-only deployment identity and wiring information.
        pub fn health(env: Env) -> ContractHealth {
            ContractHealth {
                version: String::from_str(&env, env!("CARGO_PKG_VERSION")),
                registry: Some(env.current_contract_address()),
                vault: None,
                subscription: None,
                token: None,
            }
        }

        /// Estimate the XLM rent, in stroops, of the storage a Payflow
        /// operation creates (#487): publishing a plan, opening a vault
        /// balance or opening a mandate.
        ///
        /// A pure view: it reads nothing from storage, writes nothing and
        /// charges no authorization, so a UI can call it before a user signs
        /// and show the expected cost. It covers the rent of the entries the
        /// operation writes for their 90-day lifetime, and nothing else. See
        /// [`payflow_common::estimate_storage_cost`] for the model.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits no events.
        pub fn estimate_storage_cost(operation: payflow_common::StorageOperation) -> i128 {
            payflow_common::estimate_storage_cost(operation)
        }

        /// Runs once, in the same transaction that deploys the contract. With a
        /// separate `initialize` call, anyone watching the ledger could call it
        /// between the deploy and the owner's own call and make themselves admin.
        ///
        /// Also creates the built-in plan templates (#470):
        /// [`TEMPLATE_MONTHLY`], [`TEMPLATE_QUARTERLY`] and
        /// [`TEMPLATE_ANNUAL`]. A registry upgraded in place never runs this
        /// again; its admin creates them with `create_plan_template`, in that
        /// order, to get the same IDs.
        ///
        /// # Events
        /// Emits one [`PlanTemplateCreated`] per built-in template.
        pub fn __constructor(env: Env, admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &admin, Error::InvalidAddress)?;
            env.storage().instance().set(&DataKey::Admin, &admin);
            env.storage().instance().set(&DataKey::NextPlanId, &1u64);
            for (id, name, description, days) in [
                (TEMPLATE_MONTHLY, "Monthly", "Billed every 30 days", 30),
                (TEMPLATE_QUARTERLY, "Quarterly", "Billed every 90 days", 90),
                (TEMPLATE_ANNUAL, "Annual", "Billed every 365 days", 365),
            ] {
                Self::store_template(
                    &env,
                    &admin,
                    &PlanTemplate {
                        id,
                        name: String::from_str(&env, name),
                        description: String::from_str(&env, description),
                        period: days * SECONDS_PER_DAY,
                        keeper_bps: 0,
                    },
                    id + 1,
                );
            }
            Ok(())
        }

        /// Configure the subscription contract whose address cannot be used as
        /// a plan token. This is set after deployment because the registry is
        /// deployed before the subscription contract, which depends on it.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits no events.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if the registry has no admin.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn set_subscription_contract(env: Env, subscription: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &subscription, Error::InvalidAddress)?;
            let admin: Address = env
                .storage()
                .instance()
                .get(&DataKey::Admin)
                .ok_or(Error::NotInitialized)?;
            admin.require_auth();

            env.storage()
                .instance()
                .set(&DataKey::SubscriptionContract, &subscription);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
            Ok(())
        }

        /// Publish a new plan. Only the merchant may publish plans in its own name.
        ///
        /// `keeper_bps` is the share of each charge paid to whoever settles it,
        /// taken out of the merchant's share, capped at `MAX_KEEPER_BPS`. It is
        /// part of the plan's immutable terms: a mandate opened against this plan
        /// keeps the tip it was opened with, so raising the tip later cannot take
        /// money from an existing subscriber or merchant.
        ///
        /// `terms_uri` links to the plan's description and terms of service, so a
        /// subscriber can read what they are agreeing to before opening a
        /// mandate. It may be empty, is capped at `MAX_TERMS_LEN` bytes, and is
        /// self-declared by the merchant: the contract does not fetch or verify it.
        ///
        /// A plan published here starts with no category tags; add them with
        /// [`PlanRegistry::set_plan_categories`], or publish through
        /// `create_plans`, whose `PlanParams` carry them (#434).
        ///
        /// `retry_window_ledgers` is how long a failed charge may be retried
        /// before the subscription contract allows the failure to be marked
        /// (#343). It is frozen into each mandate at sign-up, so changing the
        /// plan later cannot shorten a window an open mandate was promised.
        /// `None` disables the window.
        ///
        /// A plan published here starts with no per-plan fee override; set a
        /// promotional fee with [`PlanRegistry::set_plan_fee_bps`] (#224).
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanCreated`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `amount <= 0`, [`Error::AmountTooLow`]
        /// if `amount < MIN_CHARGE_AMOUNT`, [`Error::NameTooLong`]
        /// if `name` exceeds [`MAX_NAME_LEN`], [`Error::DescriptionTooLong`] if `description`
        /// exceeds [`MAX_DESCRIPTION_LEN`], [`Error::InvalidPeriod`] if `period < MIN_PERIOD`,
        /// [`Error::KeeperBpsTooHigh`] if `keeper_bps > MAX_KEEPER_BPS`,
        /// [`Error::InvalidToken`] if `token` is this contract's or the
        /// configured subscription contract's address,
        /// [`Error::UriTooLong`] if `terms_uri` exceeds [`MAX_TERMS_LEN`],
        /// [`Error::InvalidAddress`] if any accepted token is the zero address,
        /// [`Error::NotInitialized`] if the contract or subscription address
        /// has not been initialized,
        /// [`Error::InvalidAcceptedTokens`] if `accepted_tokens` is empty or
        /// contains duplicates, [`Error::TooManyAcceptedTokens`] if it holds
        /// more than [`MAX_ACCEPTED_TOKENS`] tokens, [`Error::PlanIdOverflow`]
        /// if the next plan ID would exceed `u64`.
        #[allow(clippy::too_many_arguments)]
        pub fn create_plan(
            env: Env,
            merchant: Address,
            accepted_tokens: Vec<Address>,
            amount: i128,
            period: u64,
            name: String,
            description: String,
            keeper_bps: u32,
            category: Symbol,
            terms_uri: String,
            available_until: u64,
            referral_bps: u32,
            payout: Option<Address>,
            max_subscribers: u32,
            retry_window_ledgers: Option<u32>,
        ) -> Result<u64, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            payflow_common::validate_optional_address(
                &env,
                payout.as_ref(),
                Error::InvalidAddress,
            )?;
            merchant.require_auth();

            let params = PlanParams {
                accepted_tokens,
                amount,
                period,
                name,
                description,
                keeper_bps,
                category,
                categories: Vec::new(&env),
                terms_uri,
                available_until,
                referral_bps,
                payout,
                max_subscribers,
                retry_window_ledgers,
                allow_partial_charge: false,
                trial_period_secs: 0,
                setup_fee: 0,
                fee_bps: None,
            };
            let subscription = Self::read_subscription_contract(&env)?;
            Self::validate_plan(&env, &params, &subscription)?;

            let id = Self::read_next_plan_id(&env)?;
            let next_id = id.checked_add(1).ok_or(Error::PlanIdOverflow)?;
            Self::store_plan(&env, &merchant, id, &params);
            Self::set_next_plan_id(&env, next_id);

            Ok(id)
        }

        /// Publish several plans in one transaction.
        ///
        /// Every plan is validated before any is written, so a batch that
        /// contains one invalid plan creates none of them. IDs are allocated
        /// sequentially in request order, exactly as if each plan had been
        /// published with `create_plan`.
        ///
        /// The batch is capped at [`MAX_BATCH_PLANS`] plans to stay inside
        /// Soroban's per-transaction resource limits.
        ///
        /// # Auth
        /// Requires authorization from `merchant`. The same merchant owns every
        /// plan in the batch.
        ///
        /// # Events
        /// Emits one [`PlanCreated`] per plan (followed by a
        /// [`PlanCategoriesSet`] for each plan published with category tags),
        /// then one [`PlansCreated`] summarising the batch.
        ///
        /// # Errors
        /// Returns [`Error::EmptyBatch`] if `plans` is empty,
        /// [`Error::BatchTooLarge`] if it holds more than [`MAX_BATCH_PLANS`]
        /// plans, [`Error::PlanIdOverflow`] if the batch would carry the plan
        /// ID counter past `u64::MAX`, and otherwise the same validation errors
        /// as `create_plan` for the first invalid plan.
        pub fn create_plans(
            env: Env,
            merchant: Address,
            plans: Vec<PlanParams>,
        ) -> Result<Vec<u64>, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            if plans.is_empty() {
                return Err(Error::EmptyBatch);
            }
            if plans.len() > MAX_BATCH_PLANS {
                return Err(Error::BatchTooLarge);
            }

            let subscription = Self::read_subscription_contract(&env)?;
            for i in 0..plans.len() {
                Self::validate_plan(&env, &plans.get(i).unwrap(), &subscription)?;
            }

            let first_id = Self::read_next_plan_id(&env)?;
            // Reserve the whole range before writing any plan, so a batch that
            // would carry the counter past `u64::MAX` writes nothing at all.
            let next_id = first_id
                .checked_add(u64::from(plans.len()))
                .ok_or(Error::PlanIdOverflow)?;
            let mut plan_ids = Vec::new(&env);
            for i in 0..plans.len() {
                let id = first_id
                    .checked_add(u64::from(i))
                    .ok_or(Error::PlanIdOverflow)?;
                Self::store_plan(&env, &merchant, id, &plans.get(i).unwrap());
                plan_ids.push_back(id);
            }
            Self::set_next_plan_id(&env, next_id);

            PlansCreated {
                merchant,
                plan_ids: plan_ids.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(plan_ids)
        }

        /// Create a plan template that any merchant can publish plans from
        /// (#470).
        ///
        /// Templates are immutable: there is no entry point to edit or remove
        /// one, so a mistake is corrected by creating another template.
        ///
        /// # Auth
        /// Requires authorization from the contract admin.
        ///
        /// # Events
        /// Emits [`PlanTemplateCreated`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if the registry has no admin,
        /// [`Error::NameTooLong`] if `name` exceeds [`MAX_NAME_LEN`],
        /// [`Error::DescriptionTooLong`] if `description` exceeds
        /// [`MAX_DESCRIPTION_LEN`], [`Error::InvalidPeriod`] if
        /// `period < MIN_PERIOD`, [`Error::KeeperBpsTooHigh`] if
        /// `keeper_bps > MAX_KEEPER_BPS`, or [`Error::TemplateIdOverflow`] if
        /// the next template ID would exceed `u64`.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn create_plan_template(
            env: Env,
            name: String,
            description: String,
            period: u64,
            keeper_bps: u32,
        ) -> Result<u64, Error> {
            let admin: Address =
                load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)?;
            admin.require_auth();

            if name.len() > MAX_NAME_LEN {
                return Err(Error::NameTooLong);
            }
            if description.len() > MAX_DESCRIPTION_LEN {
                return Err(Error::DescriptionTooLong);
            }
            if period < MIN_PERIOD {
                return Err(Error::InvalidPeriod);
            }
            if keeper_bps > MAX_KEEPER_BPS {
                return Err(Error::KeeperBpsTooHigh);
            }

            let id = Self::next_plan_template_id(env.clone());
            let next_id = id.checked_add(1).ok_or(Error::TemplateIdOverflow)?;
            let template = PlanTemplate {
                id,
                name,
                description,
                period,
                keeper_bps,
            };
            Self::store_template(&env, &admin, &template, next_id);
            Ok(id)
        }

        /// Publish a plan from a template, supplying only the token it is
        /// priced in and the price (#470).
        ///
        /// The plan's name, description, period and keeper tip are copied from
        /// the template. Everything else takes `create_plan`'s neutral value:
        /// no terms link, category, availability cutoff, referral share,
        /// subscriber cap or retry window, and the merchant is the payout. The
        /// result is an ordinary plan, so the per-plan setters apply to it.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanCreated`].
        ///
        /// # Errors
        /// Returns [`Error::TemplateNotFound`] if no such template exists, and
        /// otherwise the same errors as `create_plan` for `token` and `amount`.
        pub fn create_plan_from_template(
            env: Env,
            merchant: Address,
            template_id: u64,
            token: Address,
            amount: i128,
        ) -> Result<u64, Error> {
            payflow_common::validate_addresses(&env, &[&merchant, &token], Error::InvalidAddress)?;
            let template = Self::get_plan_template(env.clone(), template_id)?;
            Self::create_plan(
                env.clone(),
                merchant,
                Vec::from_array(&env, [token]),
                amount,
                template.period,
                template.name,
                template.description,
                template.keeper_bps,
                Symbol::new(&env, ""),
                String::from_str(&env, ""),
                0,
                0,
                None,
                0,
                None,
            )
        }

        /// A plan template by ID (#470).
        ///
        /// # Errors
        /// Returns [`Error::TemplateNotFound`] if no such template exists.
        pub fn get_plan_template(env: Env, template_id: u64) -> Result<PlanTemplate, Error> {
            let key = DataKey::PlanTemplate(template_id);
            let p = env.storage().persistent();
            let template = p.get(&key).ok_or(Error::TemplateNotFound)?;
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(template)
        }

        /// The ID the next plan template will get (#470). Templates are
        /// numbered from 1, so every ID below this one can be read with
        /// `get_plan_template`.
        pub fn next_plan_template_id(env: Env) -> u64 {
            env.storage()
                .instance()
                .get(&DataKey::NextPlanTemplateId)
                .unwrap_or(1)
        }

        /// Rename a plan. Only the plan's own merchant may do this, and only
        /// the label changes: price, period, token and status are frozen once
        /// a plan is published, because subscribers' mandates are priced from
        /// them.
        ///
        /// # Errors
        /// [`Error::PlanNameTooLong`] if `name` exceeds [`MAX_NAME_LEN`],
        /// [`Error::PlanNotFound`] if no such plan exists, and
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanRenamed`].
        pub fn set_plan_name(
            env: Env,
            merchant: Address,
            plan_id: u64,
            name: String,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            if name.len() > MAX_NAME_LEN {
                return Err(Error::PlanNameTooLong);
            }

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            plan.name = name.clone();
            Self::write_plan(&env, &plan);

            PlanRenamed {
                merchant,
                plan_id,
                name,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Replace a plan's category tags (#434), for example `saas`,
        /// `media` or `services`. Tags are discovery metadata, not billing
        /// terms, so the merchant may retag a plan at any time; an empty list
        /// clears them. [`PlanRegistry::list_plans`] filters on them.
        ///
        /// Each tag is 1 to [`MAX_CATEGORY_LEN`] bytes of ASCII letters,
        /// digits and hyphens, and a plan carries at most [`MAX_CATEGORIES`]
        /// distinct tags. Matching is exact and case-sensitive.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanCategoriesSet`].
        ///
        /// # Errors
        /// Returns [`Error::TooManyCategories`] if more than
        /// [`MAX_CATEGORIES`] tags are given, [`Error::InvalidCategory`] if a
        /// tag is empty, too long, has a disallowed character or is repeated,
        /// [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_categories(
            env: Env,
            merchant: Address,
            plan_id: u64,
            categories: Vec<String>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            Self::validate_categories(&categories)?;

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            plan.categories = categories.clone();
            Self::write_plan(&env, &plan);

            PlanCategoriesSet {
                merchant,
                plan_id,
                categories,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Replace a plan's discovery tags, for example `saas`, `media` or
        /// `services`. Tags are the same merchant-defined list as
        /// [`set_plan_categories`](Self::set_plan_categories); this alias makes
        /// the tag wording explicit and emits [`PlanTagsSet`].
        ///
        /// Each tag is 1 to [`MAX_CATEGORY_LEN`] bytes of ASCII letters,
        /// digits and hyphens, and a plan carries at most [`MAX_CATEGORIES`]
        /// distinct tags. Matching is exact and case-sensitive.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanTagsSet`].
        ///
        /// # Errors
        /// Returns the same errors as
        /// [`set_plan_categories`](Self::set_plan_categories).
        pub fn set_plan_tags(
            env: Env,
            merchant: Address,
            plan_id: u64,
            tags: Vec<String>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            Self::validate_categories(&tags)?;

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            plan.categories = tags.clone();
            Self::write_plan(&env, &plan);

            PlanTagsSet {
                merchant,
                plan_id,
                tags,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The discovery tags a merchant attached to a plan. Reads the same
        /// list as `get_plan(plan_id).categories`.
        ///
        /// # Auth
        /// None.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_tags(env: Env, plan_id: u64) -> Result<Vec<String>, Error> {
            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Ok(plan.categories)
        }

        /// Listing rows for plans that carry `tag`, in the same order and
        /// paging as [`list_plans`](Self::list_plans).
        ///
        /// Matching is exact and case-sensitive. `start_id` is the first plan
        /// ID in the window (0 is read as 1) and `limit` is capped at
        /// [`MAX_PAGE`]. A page can hold fewer rows than `limit` when some
        /// plans in the window do not carry the tag.
        ///
        /// # Auth
        /// None.
        pub fn list_plans_by_tag(
            env: Env,
            tag: String,
            start_id: u64,
            limit: u32,
        ) -> Vec<PlanListing> {
            Self::list_plans(env, start_id, limit, Some(tag))
        }

        /// Allow or forbid partial charges on a plan (#429).
        ///
        /// While allowed, a due charge the subscriber's vault cannot fully
        /// cover bills what is there instead of being skipped. It can only
        /// ever reduce what a subscriber pays for a cycle: the shortfall is
        /// not carried over, and the next cycle asks for the full price. The
        /// setting is read at each charge, so it applies to open mandates too.
        ///
        /// Plans start with partial charges off unless published through
        /// `create_plans` with `allow_partial_charge` set.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanPartialChargeSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_partial_charge(
            env: Env,
            merchant: Address,
            plan_id: u64,
            allow_partial_charge: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            plan.allow_partial_charge = allow_partial_charge;
            Self::write_plan(&env, &plan);

            PlanPartialChargeSet {
                merchant,
                plan_id,
                allow_partial_charge,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Set, change or remove the most mandates that may be open on a plan
        /// at once (#214). `0` removes the cap.
        ///
        /// The subscription contract reads the cap at every sign-up, and at
        /// every `upgrade` onto the plan, and refuses with its `PlanFull`
        /// error once that many mandates are open. Paused and past-due
        /// mandates hold their seat; a cancelled, ended or completed one
        /// frees it.
        ///
        /// A cap below the number of mandates already open is accepted and
        /// closes none of them: they keep charging on their frozen terms, and
        /// the plan takes no new subscriber until enough of them have closed.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanMaxSubscribersSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_max_subscribers(
            env: Env,
            merchant: Address,
            plan_id: u64,
            max_subscribers: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut plan: Plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            plan.max_subscribers = max_subscribers;
            Self::write_plan(&env, &plan);

            PlanMaxSubscribersSet {
                merchant,
                plan_id,
                max_subscribers,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Set a plan's free trial length in seconds (#217). Billing starts
        /// `trial_period_secs` after the mandate's scheduled start, so `0`
        /// disables the trial. The value is copied into each new mandate at
        /// sign-up, so a change affects only mandates opened after it.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanTrialPeriodSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_trial_period(
            env: Env,
            merchant: Address,
            plan_id: u64,
            trial_period_secs: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanTrialPeriod(plan_id);
            env.storage().persistent().set(&key, &trial_period_secs);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanTrialPeriodSet {
                merchant,
                plan_id,
                trial_period_secs,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The plan's free trial length in seconds (#217); `0` means none.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_trial_period(env: Env, plan_id: u64) -> Result<u64, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Ok(env
                .storage()
                .persistent()
                .get(&DataKey::PlanTrialPeriod(plan_id))
                .unwrap_or(0))
        }

        /// Set a plan's one-time setup fee (#217), in the token's smallest
        /// unit. The fee is added to each new mandate's first charge and `0`
        /// disables it. The value is copied into each new mandate at sign-up,
        /// so a change affects only mandates opened after it.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanSetupFeeSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidSetupFee`] if `setup_fee` is negative or
        /// adding it to the plan amount overflows `i128`,
        /// [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_setup_fee(
            env: Env,
            merchant: Address,
            plan_id: u64,
            setup_fee: i128,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            if setup_fee < 0 || plan.amount.checked_add(setup_fee).is_none() {
                return Err(Error::InvalidSetupFee);
            }

            let key = DataKey::PlanSetupFee(plan_id);
            env.storage().persistent().set(&key, &setup_fee);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanSetupFeeSet {
                merchant,
                plan_id,
                setup_fee,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The plan's one-time setup fee (#217), in the token's smallest unit;
        /// `0` means none.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_setup_fee(env: Env, plan_id: u64) -> Result<i128, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            let fee: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::PlanSetupFee(plan_id))
                .unwrap_or(0);
            Ok(fee)
        }

        /// Retire a plan with a tombstone reason while keeping it readable
        /// (#218).
        ///
        /// Soft-deleting deactivates the plan: no new subscription can open
        /// against it (`PlanInactive`), and it can never be reactivated. The
        /// plan record, its metadata and its indexes stay in place, so
        /// existing mandates keep charging and history stays readable;
        /// [`PlanRegistry::plan_tombstone`] returns the reason and the ledger
        /// the plan was retired at. This is the non-destructive alternative to
        /// [`PlanRegistry::delete_plan`], which removes the record and cancels
        /// open mandates.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanSoftDeleted`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist,
        /// [`Error::NotPlanOwner`] if `merchant` does not own it,
        /// [`Error::InvalidTombstoneReason`] if `reason` is empty or longer
        /// than [`MAX_TOMBSTONE_REASON_LEN`] bytes, or
        /// [`Error::PlanSoftDeleted`] if the plan is already soft-deleted.
        pub fn soft_delete_plan(
            env: Env,
            merchant: Address,
            plan_id: u64,
            reason: String,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            if reason.is_empty() || reason.len() > MAX_TOMBSTONE_REASON_LEN {
                return Err(Error::InvalidTombstoneReason);
            }
            if Self::read_plan_tombstone(&env, plan_id).is_some() {
                return Err(Error::PlanSoftDeleted);
            }

            plan.active = false;
            Self::write_plan(&env, &plan);

            let tombstone = PlanTombstone {
                reason: reason.clone(),
                deleted_at_ledger: env.ledger().sequence(),
            };
            let key = DataKey::PlanTombstone(plan_id);
            let p = env.storage().persistent();
            p.set(&key, &tombstone);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanSoftDeleted {
                merchant,
                plan_id,
                reason,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Permanently delete a plan and cancel the mandates open against it
        /// (#428).
        ///
        /// The plan record and its settings are removed, so from this call on
        /// nobody can subscribe to it and no mandate on it can be charged. The
        /// subscription contract then cancels the first page of the plan's
        /// mandates in the same transaction. A plan with more mandates than
        /// fit in one transaction returns a non-zero count: anyone may finish
        /// the job with the subscription contract's
        /// `cancel_deleted_plan_page`, called until it returns 0.
        ///
        /// Plan IDs are never reused. `token_plans` and `list_plans_by_token`
        /// may still return a deleted plan's ID; `get_plan` reports it as
        /// missing and the listing views skip it.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanDeleted`]. The subscription contract emits one
        /// `MandateCancelled` with reason `plan_deleted` per mandate.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist,
        /// [`Error::NotPlanOwner`] if `merchant` does not own it,
        /// [`Error::NotInitialized`] if no subscription contract is
        /// configured, or [`Error::SubscriptionCallFailed`] if that contract
        /// rejected the cancellation. Every error leaves the plan untouched.
        pub fn delete_plan(env: Env, merchant: Address, plan_id: u64) -> Result<u32, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan: Plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            let subscription = Self::read_subscription_contract(&env)?;

            Self::index_remove(&env, &merchant, plan_id);
            let p = env.storage().persistent();
            // Remove both the split entries and any legacy entry (#359).
            p.remove(&DataKey::PlanCore(plan_id));
            p.remove(&DataKey::PlanMeta(plan_id));
            p.remove(&DataKey::Plan(plan_id));
            p.remove(&DataKey::PlanOwnerProposal(plan_id));
            p.remove(&DataKey::PlanChargesPaused(plan_id));
            p.remove(&DataKey::PlanGracePeriod(plan_id));
            p.remove(&DataKey::PlanMinimumCommitment(plan_id));
            p.remove(&DataKey::PlanPreChargeNotice(plan_id));
            p.remove(&DataKey::PlanExpiryLedger(plan_id));
            p.remove(&DataKey::PlanExpiryNotified(plan_id));
            p.remove(&DataKey::PlanMetadata(plan_id));
            p.remove(&DataKey::PlanTrialPeriod(plan_id));
            p.remove(&DataKey::PlanSetupFee(plan_id));
            p.remove(&DataKey::PlanFeeBps(plan_id));
            p.remove(&DataKey::PlanTombstone(plan_id));

            // The plan's details travel with the call: the subscription
            // contract cannot read them back, because Soroban forbids
            // re-entering this contract while it is still on the stack.
            let Ok(Ok(remaining)) = SubscriptionContractClient::new(&env, &subscription)
                .try_cancel_plan_mandates(&plan_id, &merchant, &plan.accepted_tokens, &plan.period)
            else {
                return Err(Error::SubscriptionCallFailed);
            };

            PlanDeleted {
                merchant,
                plan_id,
                remaining,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(remaining)
        }

        /// Activate or deactivate a plan. Deactivating stops new subscriptions but
        /// does not cancel mandates already open against the plan. A plan
        /// soft-deleted with [`PlanRegistry::soft_delete_plan`] cannot be
        /// reactivated (#218).
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanStatusChanged`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or [`Error::NotPlanOwner`]
        /// if the caller does not own the plan, or [`Error::PlanSoftDeleted`] if
        /// `active` is `true` and the plan is soft-deleted.
        pub fn set_plan_active(
            env: Env,
            merchant: Address,
            plan_id: u64,
            active: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;

            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            if active && Self::read_plan_tombstone(&env, plan_id).is_some() {
                return Err(Error::PlanSoftDeleted);
            }

            plan.active = active;
            Self::write_plan(&env, &plan);

            PlanStatusChanged {
                merchant,
                plan_id,
                active,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Pause or resume charging for every mandate against one plan (#315).
        ///
        /// Pausing does not deactivate the plan: it keeps accepting new
        /// subscribers, and its open mandates are not cancelled or moved. Both
        /// `charge` and `flag_failed_charge` reject a mandate whose plan is
        /// paused, so no charge settles until the merchant resumes. This lets a
        /// merchant stop billing during a dispute without forcing subscribers
        /// to re-subscribe afterwards.
        ///
        /// # Auth
        /// Requires authorization from the plan's merchant.
        ///
        /// # Events
        /// Emits [`PlanChargesPausedChanged`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_charges_paused(
            env: Env,
            merchant: Address,
            plan_id: u64,
            paused: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan = Self::get_plan(env.clone(), plan_id)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            env.storage().persistent().extend_ttl(
                &DataKey::PlanCore(plan_id),
                PERSIST_THRESHOLD,
                PERSIST_BUMP,
            );
            let key = DataKey::PlanChargesPaused(plan_id);
            env.storage().persistent().set(&key, &paused);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanChargesPausedChanged {
                merchant,
                plan_id,
                paused,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Alias for [`PlanRegistry::set_plan_charges_paused`].
        pub fn set_plan_paused(
            env: Env,
            merchant: Address,
            plan_id: u64,
            paused: bool,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            Self::set_plan_charges_paused(env, merchant, plan_id, paused)
        }

        /// Set a plan's grace window in seconds (#312, #469). The window is
        /// copied into each new mandate at sign-up, so a later change affects
        /// only subscriptions opened after it. `0` disables the grace window.
        ///
        /// After a due charge fails and the mandate is marked `PastDue`, the
        /// frozen window gives the subscriber time to top up: subscription's
        /// `is_in_grace_period` reports the recoverable time, a
        /// `GracePeriodStarted` event announces the deadline, a successful
        /// `charge` restores the mandate, and an expired window cancels it.
        ///
        /// # Auth
        /// Requires authorization from the plan's merchant.
        ///
        /// # Events
        /// Emits [`PlanGracePeriodSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_grace_period(
            env: Env,
            merchant: Address,
            plan_id: u64,
            grace_period_secs: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan = Self::get_plan(env.clone(), plan_id)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            env.storage().persistent().extend_ttl(
                &DataKey::PlanCore(plan_id),
                PERSIST_THRESHOLD,
                PERSIST_BUMP,
            );
            let key = DataKey::PlanGracePeriod(plan_id);
            env.storage().persistent().set(&key, &grace_period_secs);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanGracePeriodSet {
                merchant,
                plan_id,
                grace_period_secs,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Whether charging is paused for `plan_id` (#315).
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_charges_paused(env: Env, plan_id: u64) -> Result<bool, Error> {
            let _ = Self::get_plan(env.clone(), plan_id)?;
            Ok(env
                .storage()
                .persistent()
                .get(&DataKey::PlanChargesPaused(plan_id))
                .unwrap_or(false))
        }

        /// The plan fields that settling a charge needs (merchant, token,
        /// period and the charges-paused flag), in one call. The plan entry is
        /// loaded once, where `plan_charges_paused` followed by `get_plan`
        /// loads it twice.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_charge_terms(env: Env, plan_id: u64) -> Result<PlanChargeTerms, Error> {
            // Charge reads only the hot PlanCore entry, never the cold PlanMeta
            // display fields (#359). Legacy plans (single Plan entry) fall
            // through to read_plan_core which returns None for them, so we
            // fall back to the legacy read for full backward compatibility.
            let core = Self::read_plan_core(&env, plan_id);
            let core = if let Some(c) = core {
                c
            } else {
                let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
                PlanCore {
                    id: plan.id,
                    merchant: plan.merchant,
                    accepted_tokens: plan.accepted_tokens,
                    amount: plan.amount,
                    period: plan.period,
                    active: plan.active,
                    payout: plan.payout,
                    keeper_bps: plan.keeper_bps,
                    referral_bps: plan.referral_bps,
                    successor_id: plan.successor_id,
                    available_until: plan.available_until,
                    max_subscribers: plan.max_subscribers,
                    retry_window_ledgers: plan.retry_window_ledgers,
                    allow_partial_charge: plan.allow_partial_charge,
                }
            };
            Ok(PlanChargeTerms {
                merchant: core.merchant,
                token: core.accepted_tokens.get_unchecked(0),
                period: core.period,
                charges_paused: env
                    .storage()
                    .persistent()
                    .get(&DataKey::PlanChargesPaused(plan_id))
                    .unwrap_or(false),
                allow_partial_charge: core.allow_partial_charge,
            })
        }

        /// Alias for [`PlanRegistry::plan_charges_paused`].
        pub fn plan_paused(env: Env, plan_id: u64) -> Result<bool, Error> {
            Self::plan_charges_paused(env, plan_id)
        }

        /// Grace window in seconds for new mandates against `plan_id` (#312).
        /// Existing mandates keep the window frozen into them at sign-up.
        /// Defaults to `0`, which disables the grace view.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_grace_period(env: Env, plan_id: u64) -> Result<u64, Error> {
            let _ = Self::get_plan(env.clone(), plan_id)?;
            Ok(env
                .storage()
                .persistent()
                .get(&DataKey::PlanGracePeriod(plan_id))
                .unwrap_or(0))
        }

        /// Set how many ledgers before a charge falls due a `ChargeUpcoming`
        /// notice may be emitted for mandates on this plan (#437), so the
        /// backend can warn subscribers ahead of the debit. `0`, the default,
        /// turns notices off. A ledger closes about every 5 seconds, so
        /// `17_280` is roughly one day.
        ///
        /// The setting is read live by the subscription contract's
        /// `notify_upcoming_charge` (a keeper or indexer triggers the
        /// emission), so a change applies to every open mandate's next notice.
        /// It never affects when or how much is charged.
        ///
        /// # Auth
        /// Requires authorization from the plan's merchant.
        ///
        /// # Events
        /// Emits [`PlanPreChargeNoticeSet`].
        ///
        /// # Errors
        /// Returns [`Error::PreChargeNoticeTooLong`] if
        /// `pre_charge_notice_ledgers` exceeds
        /// [`MAX_PRE_CHARGE_NOTICE_LEDGERS`], [`Error::PlanNotFound`] if the
        /// plan does not exist, or [`Error::NotPlanOwner`] if `merchant` does
        /// not own it.
        pub fn set_plan_pre_charge_notice(
            env: Env,
            merchant: Address,
            plan_id: u64,
            pre_charge_notice_ledgers: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            if pre_charge_notice_ledgers > MAX_PRE_CHARGE_NOTICE_LEDGERS {
                return Err(Error::PreChargeNoticeTooLong);
            }

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanPreChargeNotice(plan_id);
            let p = env.storage().persistent();
            if pre_charge_notice_ledgers == 0 {
                p.remove(&key);
            } else {
                p.set(&key, &pre_charge_notice_ledgers);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            PlanPreChargeNoticeSet {
                merchant,
                plan_id,
                pre_charge_notice_ledgers,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The plan's pre-charge notice window in ledgers (#437); `0` means
        /// notices are off.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn pre_charge_notice_ledgers(env: Env, plan_id: u64) -> Result<u32, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            let key = DataKey::PlanPreChargeNotice(plan_id);
            let p = env.storage().persistent();
            let Some(ledgers) = p.get::<_, u32>(&key) else {
                return Ok(0);
            };
            // Read on every notice of a live plan: keep it from expiring
            // while the plan is in use (#247).
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(ledgers)
        }

        /// Set, change or clear a plan's protocol fee override (#224).
        ///
        /// `Some(fee_bps)` makes every mandate opened after this call pay that
        /// fee instead of the subscription contract's global fee, which is how
        /// a merchant runs a promotional or partner rate. The value must be at
        /// most the shared protocol ceiling [`MAX_FEE_BPS`] (10%); `Some(0)`
        /// makes the plan fee-free. `None` clears the override so new mandates
        /// use the global fee again. The subscription contract clamps the value
        /// again at sign-up, so a registry that failed to enforce the cap still
        /// cannot freeze a fee above policy.
        ///
        /// The chosen rate is copied into each mandate when it opens and never
        /// re-read: changing the override affects only mandates opened after
        /// the change, never existing subscribers.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanFeeBpsSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanFeeBpsTooHigh`] if `fee_bps` is above
        /// [`MAX_FEE_BPS`], [`Error::PlanNotFound`] if the plan does not exist,
        /// or [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_fee_bps(
            env: Env,
            merchant: Address,
            plan_id: u64,
            fee_bps: Option<u32>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            if let Some(bps) = fee_bps {
                if bps > MAX_FEE_BPS {
                    return Err(Error::PlanFeeBpsTooHigh);
                }
            }

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanFeeBps(plan_id);
            let p = env.storage().persistent();
            match fee_bps {
                Some(bps) => {
                    p.set(&key, &bps);
                    p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                }
                None => p.remove(&key),
            }

            PlanFeeBpsSet {
                merchant,
                plan_id,
                fee_bps,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// A plan's protocol fee override in basis points (#224), or `None`
        /// when the plan uses the subscription contract's global fee. A
        /// `Some(0)` is a real override: new mandates pay no protocol fee.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_fee_bps(env: Env, plan_id: u64) -> Result<Option<u32>, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            let key = DataKey::PlanFeeBps(plan_id);
            let p = env.storage().persistent();
            let fee_bps = p.get::<_, u32>(&key);
            if fee_bps.is_some() {
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
            Ok(fee_bps)
        }

        /// Set the minimum number of billing periods a mandate must complete
        /// before its subscriber may cancel it.
        ///
        /// `0` disables the commitment. Existing mandates keep the value copied
        /// when they were opened; changing this setting does not reprice or
        /// rewrite them.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanMinimumCommitmentSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_minimum_commitment(
            env: Env,
            merchant: Address,
            plan_id: u64,
            minimum_periods: u32,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            let plan = Self::get_plan(env.clone(), plan_id)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanMinimumCommitment(plan_id);
            env.storage().persistent().set(&key, &minimum_periods);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanMinimumCommitmentSet {
                merchant,
                plan_id,
                minimum_periods,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Minimum billing periods required before cancellation. Defaults to `0`.
        pub fn plan_minimum_commitment(env: Env, plan_id: u64) -> Result<u32, Error> {
            let _ = Self::get_plan(env.clone(), plan_id)?;
            Ok(env
                .storage()
                .persistent()
                .get(&DataKey::PlanMinimumCommitment(plan_id))
                .unwrap_or(0))
        }

        /// Schedule, move or clear the ledger at which a plan becomes
        /// subscribable (#216), for coordinated launches.
        ///
        /// `Some(activation_ledger)` starts the plan in the future: the
        /// subscription contract rejects a sign-up before that ledger with
        /// its `PlanNotYetActive` error, and accepts sign-ups from that
        /// ledger on. `None` clears the schedule, so the plan is subscribable
        /// as soon as it is active. The plan's `active` flag is unchanged:
        /// a deactivated plan still rejects every sign-up until reactivated.
        /// Mandates opened after the activation ledger keep charging on
        /// their frozen terms if the plan is later deactivated or expires.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanActivationSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidActivationLedger`] if `activation_ledger`
        /// is not after the current ledger sequence,
        /// [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_activation_ledger(
            env: Env,
            merchant: Address,
            plan_id: u64,
            activation_ledger: Option<u32>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            if let Some(ledger) = activation_ledger {
                if ledger <= env.ledger().sequence() {
                    return Err(Error::InvalidActivationLedger);
                }
            }

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanActivationLedger(plan_id);
            let p = env.storage().persistent();
            match activation_ledger {
                Some(ledger) => {
                    p.set(&key, &ledger);
                    p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                }
                None => p.remove(&key),
            }

            PlanActivationSet {
                merchant,
                plan_id,
                activation_ledger,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The ledger from which `plan_id` accepts new subscribers (#216),
        /// or `None` when it has no activation schedule.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_activation_ledger(env: Env, plan_id: u64) -> Result<Option<u32>, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Ok(Self::read_plan_activation(&env, plan_id))
        }

        /// Whether `plan_id` has reached its activation ledger (#216).
        /// Returns `true` when no activation ledger is set.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_activated(env: Env, plan_id: u64) -> Result<bool, Error> {
            let activation = Self::plan_activation_ledger(env.clone(), plan_id)?;
            Ok(activation.is_none_or(|ledger| env.ledger().sequence() >= ledger))
        }

        /// Set, move or clear the ledger at which a plan stops accepting new
        /// subscribers (#479). `Some(expiry_ledger)` must be in the future;
        /// `None` clears the expiry, so the plan never expires.
        ///
        /// Expiry only stops new sign-ups: the subscription contract rejects
        /// a subscribe at or after the expiry ledger with its `PlanExpired`
        /// error, while mandates opened before it keep charging on their
        /// frozen terms. This is the ledger-sequence counterpart of the
        /// plan's `available_until` timestamp, for merchants who think in
        /// ledgers. Any change re-arms the one-time [`PlanExpired`]
        /// announcement, so a moved expiry is announced when it passes.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanExpirySet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidExpiryLedger`] if `expiry_ledger` is not
        /// after the current ledger sequence, [`Error::PlanNotFound`] if the
        /// plan does not exist, or [`Error::NotPlanOwner`] if `merchant`
        /// does not own it.
        pub fn set_plan_expiry(
            env: Env,
            merchant: Address,
            plan_id: u64,
            expiry_ledger: Option<u32>,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();
            if let Some(expiry) = expiry_ledger {
                if expiry <= env.ledger().sequence() {
                    return Err(Error::InvalidExpiryLedger);
                }
            }

            // `read_plan`, not `get_plan`: replacing an expiry that has
            // already passed must not first announce the old one.
            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanExpiryLedger(plan_id);
            let p = env.storage().persistent();
            match expiry_ledger {
                Some(expiry) => {
                    p.set(&key, &expiry);
                    p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                }
                None => p.remove(&key),
            }
            p.remove(&DataKey::PlanExpiryNotified(plan_id));

            PlanExpirySet {
                merchant,
                plan_id,
                expiry_ledger,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The ledger at which `plan_id` stops accepting new subscribers
        /// (#479), or `None` when the plan never expires.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_expiry_ledger(env: Env, plan_id: u64) -> Result<Option<u32>, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Ok(Self::read_plan_expiry(&env, plan_id))
        }

        /// Whether `plan_id`'s expiry ledger has been reached (#479): the
        /// plan accepts no new subscribers, though mandates opened before
        /// the expiry keep charging. Reading this does not emit
        /// [`PlanExpired`]; the announcement rides on [`PlanRegistry::get_plan`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_expired(env: Env, plan_id: u64) -> Result<bool, Error> {
            let expiry = Self::plan_expiry_ledger(env.clone(), plan_id)?;
            Ok(expiry.is_some_and(|expiry| env.ledger().sequence() >= expiry))
        }

        /// Publish or replace a plan's metadata hashes (#474): SHA-256
        /// digests of the display name, description and image a frontend
        /// shows for the plan, each optional. The merchant may update them
        /// at any time; subscribers' mandates are priced from the plan's
        /// frozen terms, never from its presentation, so an update cannot
        /// reprice anyone. Each hash is a fixed 32 bytes, so the entry
        /// stays bounded however large the off-chain content is.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanMetadataUpdated`] with the complete new set.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_metadata(
            env: Env,
            merchant: Address,
            plan_id: u64,
            metadata: PlanMetadata,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanMetadata(plan_id);
            let p = env.storage().persistent();
            p.set(&key, &metadata);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanMetadataUpdated {
                merchant,
                plan_id,
                name_hash: metadata.name_hash,
                description_hash: metadata.description_hash,
                image_hash: metadata.image_hash,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// The metadata hashes `plan_id`'s merchant published (#474), or
        /// `None` when none have been set.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_metadata(env: Env, plan_id: u64) -> Result<Option<PlanMetadata>, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            let key = DataKey::PlanMetadata(plan_id);
            let p = env.storage().persistent();
            let Some(metadata) = p.get::<_, PlanMetadata>(&key) else {
                return Ok(None);
            };
            // Read alongside the plan in catalogue views: keep it from
            // expiring while the plan is in use (#247).
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Ok(Some(metadata))
        }

        /// The tombstone recorded when `plan_id` was soft-deleted (#218), or
        /// `None` when the plan was not soft-deleted.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist; a
        /// hard-deleted plan is reported as missing too.
        pub fn plan_tombstone(env: Env, plan_id: u64) -> Result<Option<PlanTombstone>, Error> {
            let _ = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Ok(Self::read_plan_tombstone(&env, plan_id))
        }

        /// Configure a plan's optional early termination fee (#475).
        ///
        /// A subscriber who cancels after fewer than `minimum_periods`
        /// completed charges pays `fee_amount` from their vault balance to
        /// the plan's payout address. The fee is waived once the mandate has
        /// completed at least `minimum_periods` charges. `fee_amount == 0`
        /// disables the fee.
        ///
        /// The terms are copied into every new mandate at sign-up, so a later
        /// change never alters the exit cost of an open mandate. Existing
        /// mandates opened before this setter was called carry zero terms.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanEarlyTerminationSet`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAmount`] if `fee_amount < 0`,
        /// [`Error::PlanNotFound`] if the plan does not exist, or
        /// [`Error::NotPlanOwner`] if `merchant` does not own it.
        pub fn set_plan_early_termination(
            env: Env,
            merchant: Address,
            plan_id: u64,
            fee_amount: i128,
            minimum_periods: u32,
        ) -> Result<(), Error> {
            merchant.require_auth();

            if fee_amount < 0 {
                return Err(Error::InvalidAmount);
            }

            let plan = Self::get_plan(env.clone(), plan_id)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanEarlyTermination(plan_id);
            let terms = EarlyTerminationTerms {
                fee_amount,
                minimum_periods,
            };
            env.storage().persistent().set(&key, &terms);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanEarlyTerminationSet {
                merchant,
                plan_id,
                fee_amount,
                minimum_periods,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Early termination fee terms for `plan_id` (#475). Defaults to zero
        /// fee and zero minimum periods, which waives the fee.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the plan does not exist.
        pub fn plan_early_termination(
            env: Env,
            plan_id: u64,
        ) -> Result<EarlyTerminationTerms, Error> {
            let _ = Self::get_plan(env.clone(), plan_id)?;
            Ok(env
                .storage()
                .persistent()
                .get(&DataKey::PlanEarlyTermination(plan_id))
                .unwrap_or(EarlyTerminationTerms {
                    fee_amount: 0,
                    minimum_periods: 0,
                }))
        }

        /// Point a plan at the plan that replaces it, if any.
        ///
        /// A merchant that replaces a plan retires the old one and opens a new one
        /// carrying the new terms, so subscribers of the old plan need an on-chain
        /// pointer to the new one to be able to be offered the replacement. The
        /// pointer is stored on the retiring plan itself (`Plan.successor_id`, 0
        /// when there is none) rather than in a side key, so `get_plan` hands back
        /// the answer in the same read that returns the plan, and apps never need a
        /// second lookup. Because the pointer lives on the old plan it never
        /// touches an open mandate's frozen terms.
        ///
        /// The retiring plan may be re-pointed, which is how a merchant that
        /// replaces a replacement retires the middle plan. Both plans must belong
        /// to `merchant` and be denominated in the same token; a replacement from
        /// another merchant's catalogue or another asset would be meaningless, and
        /// a plan cannot be its own successor.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanSuccessorSet`].
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if the retiring plan does not exist,
        /// [`Error::NotPlanOwner`] if `merchant` does not own either plan,
        /// [`Error::SelfSuccessor`] if `successor_id == plan_id`,
        /// [`Error::SuccessorNotFound`] if the replacement plan does not exist, or
        /// [`Error::SuccessorTokenMismatch`] if the plans have no accepted
        /// token in common.
        pub fn set_successor(
            env: Env,
            merchant: Address,
            plan_id: u64,
            successor_id: u64,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let mut plan: Plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;

            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            if successor_id == plan_id {
                return Err(Error::SelfSuccessor);
            }

            let successor: Plan =
                Self::read_plan(&env, successor_id).ok_or(Error::SuccessorNotFound)?;

            if successor.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }
            if !Self::plans_share_token(&plan, &successor) {
                return Err(Error::SuccessorTokenMismatch);
            }

            plan.successor_id = successor_id;
            Self::write_plan(&env, &plan);

            PlanSuccessorSet {
                merchant,
                plan_id,
                successor_id,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// Set or replace `merchant`'s self-declared profile: a display name and a
        /// URL (website or terms). The profile is not verified by the contract;
        /// subscribers should treat it as a claim the merchant makes about itself.
        /// Only the merchant may set its own profile.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`ProfileUpdated`].
        ///
        /// # Errors
        /// Returns [`Error::ProfileNameTooLong`] if `name` exceeds [`MAX_NAME_LEN`], or
        /// [`Error::ProfileUrlTooLong`] if `url` exceeds [`MAX_URL_LEN`].
        pub fn set_profile(
            env: Env,
            merchant: Address,
            name: String,
            url: String,
        ) -> Result<(), Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            if name.len() > MAX_NAME_LEN {
                return Err(Error::ProfileNameTooLong);
            }
            if url.len() > MAX_URL_LEN {
                return Err(Error::ProfileUrlTooLong);
            }

            let profile = Profile {
                merchant: merchant.clone(),
                name: name.clone(),
                url: url.clone(),
            };
            env.storage()
                .persistent()
                .set(&DataKey::Profile(merchant.clone()), &profile);
            env.storage().persistent().extend_ttl(
                &DataKey::Profile(merchant.clone()),
                PERSIST_THRESHOLD,
                PERSIST_BUMP,
            );

            ProfileUpdated {
                merchant,
                name,
                url,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);

            Ok(())
        }

        /// `merchant`'s self-declared profile, if one has been set.
        pub fn profile(env: Env, merchant: Address) -> Result<Profile, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            load_or_err(&env, &DataKey::Profile(merchant), Error::ProfileNotFound)
        }

        /// Deactivate up to `limit` of `merchant`'s plans, starting at position
        /// `start` of its plan index. Only plans in `merchant`'s own index are
        /// touched, so a merchant can never deactivate another merchant's plans.
        /// Already-inactive plans are skipped. Returns how many plans were
        /// deactivated in this page. At most `min(limit, MAX_PAGE)` plans are
        /// touched, so the call stays within the ledger entry footprint budget.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`PlanStatusChanged`] for each plan deactivated.
        ///
        /// # Errors
        /// Returns [`Error::PlanNotFound`] if an index slot points to a missing plan.
        pub fn deactivate_page(
            env: Env,
            merchant: Address,
            start: u32,
            limit: u32,
        ) -> Result<u32, Error> {
            payflow_common::validate_address(&env, &merchant, Error::InvalidAddress)?;
            merchant.require_auth();

            let len = Self::merchant_plan_count(env.clone(), merchant.clone());
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            let mut deactivated: u32 = 0;
            let p = env.storage().persistent();
            for i in start..end {
                let slot_key = DataKey::MerchantPlan(merchant.clone(), i);
                let Some(plan_id) = p.get::<_, u64>(&slot_key) else {
                    continue;
                };

                let mut plan: Plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
                if plan.merchant != merchant {
                    // Defensive: the per-merchant index only lists its own plans.
                    continue;
                }
                if !plan.active {
                    continue;
                }

                plan.active = false;
                Self::write_plan(&env, &plan);

                PlanStatusChanged {
                    merchant: merchant.clone(),
                    plan_id,
                    active: false,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);

                deactivated += 1;
            }
            Ok(deactivated)
        }

        /// Look up a published plan by its unique ID.
        ///
        /// Reading a plan also refreshes its TTL (#247). A plan that is used by
        /// every charge but never edited is still a hot key; leaving its rent
        /// unchanged until the next write would let it expire while mandates
        /// are open against it. The bump is conditional: an entry already past
        /// the threshold keeps its TTL exactly as it was.
        ///
        /// The first successful read at or after the plan's expiry ledger
        /// also emits [`PlanExpired`], once per expiry (#479). No transaction
        /// marks the expiry itself, so the announcement rides on this read:
        /// a subscribe attempt against the expired plan reads the plan, then
        /// fails and rolls back, announcement included, so the event fires
        /// on the first access that succeeds instead.
        pub fn get_plan(env: Env, plan_id: u64) -> Result<Plan, Error> {
            let plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            Self::maybe_notify_plan_expired(&env, &plan);
            Ok(plan)
        }

        /// How many plans `merchant` has published, active or not.
        pub fn merchant_plan_count(env: Env, merchant: Address) -> u32 {
            env.storage()
                .persistent()
                .get(&DataKey::MerchantPlanCount(merchant))
                .unwrap_or(0)
        }

        /// Ids of the plans `merchant` published, oldest first, starting at
        /// position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
        ///
        /// This uses a per-merchant index (`MerchantPlanCount` + `MerchantPlan`)
        /// where each plan occupies a fixed position. Reading a page touches
        /// exactly `min(limit, MAX_PAGE)` storage entries — one per plan — so
        /// listing a merchant's plans is O(1) per entry and does not scan
        /// unrelated merchants' plans.
        pub fn merchant_plans(env: Env, merchant: Address, start: u32, limit: u32) -> Vec<u64> {
            let len = Self::merchant_plan_count(env.clone(), merchant.clone());
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            let mut out = Vec::new(&env);
            for i in start..end {
                if let Some(id) = env
                    .storage()
                    .persistent()
                    .get::<_, u64>(&DataKey::MerchantPlan(merchant.clone(), i))
                {
                    out.push_back(id);
                }
            }
            out
        }

        /// How many plans accept `token`, active or not.
        pub fn token_plan_count(env: Env, token: Address) -> u32 {
            env.storage()
                .persistent()
                .get(&DataKey::TokenPlanCount(token))
                .unwrap_or(0)
        }

        /// Ids of the plans accepting `token`, oldest first, starting at
        /// position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
        pub fn token_plans(env: Env, token: Address, start: u32, limit: u32) -> Vec<u64> {
            Self::token_index_page(&env, &token, start, limit)
        }

        /// Search the catalogue for every plan that accepts `token` (#435),
        /// active or not, oldest first.
        ///
        /// Pagination: `start` is the position in the token's index (0 for
        /// the first page) and at most `min(limit, MAX_PAGE)` ids come back.
        /// Ask for the next page with `start + returned.len()`; a page shorter
        /// than the requested limit is the last one. `token_plan_count(token)`
        /// gives the total up front.
        ///
        /// The lookup reads the per-token index that `create_plan` and
        /// `create_plans` append to (`TokenPlanCount` + `TokenPlan`), never the
        /// plans themselves. A page costs one storage read for the count plus
        /// one per returned id, however many plans other tokens have, so the
        /// view stays within Soroban's read limits as the registry grows. A
        /// multi-token plan is indexed under every token it accepts, and a
        /// plan's tokens are frozen at creation, so the index never goes stale.
        pub fn list_plans_by_token(env: Env, token: Address, start: u32, limit: u32) -> Vec<u64> {
            Self::token_index_page(&env, &token, start, limit)
        }

        /// Listing rows for the plans `merchant` published, in the same order
        /// and paging as [`merchant_plans`](Self::merchant_plans). Each row
        /// carries the plan's complete accepted-token list (#288).
        pub fn merchant_plan_listings(
            env: Env,
            merchant: Address,
            start: u32,
            limit: u32,
        ) -> Vec<PlanListing> {
            let ids = Self::merchant_plans(env.clone(), merchant, start, limit);
            Self::listings(&env, ids)
        }

        /// Listing rows for every plan, oldest first, optionally filtered by
        /// category tag (#434).
        ///
        /// Scans the plan IDs `start_id .. start_id + min(limit, MAX_PAGE)`
        /// (IDs start at 1; a `start_id` of 0 is read as 1) and returns a row
        /// for each existing plan in that window whose `categories` contain
        /// `category`, or for every plan when `category` is `None`. Matching
        /// is exact and case-sensitive. Because the window is a range of IDs,
        /// a filtered page can hold fewer rows than `limit`, or none: page
        /// on by calling again with `start_id + min(limit, MAX_PAGE)` until
        /// that reaches [`PlanRegistry::next_plan_id`]. Each call reads at
        /// most [`MAX_PAGE`] plan entries. Inactive plans are included; check
        /// the row's `active` flag.
        pub fn list_plans(
            env: Env,
            start_id: u64,
            limit: u32,
            category: Option<String>,
        ) -> Vec<PlanListing> {
            let mut out = Vec::new(&env);
            let Ok(next_id) = Self::read_next_plan_id(&env) else {
                return out;
            };
            let start = start_id.max(1);
            let end = start
                .saturating_add(u64::from(limit.min(MAX_PAGE)))
                .min(next_id);
            for id in start..end {
                let Some(plan) = Self::read_plan(&env, id) else {
                    continue;
                };
                if let Some(wanted) = &category {
                    if !plan.categories.iter().any(|c| &c == wanted) {
                        continue;
                    }
                }
                out.push_back(Self::listing(plan));
            }
            out
        }

        /// Listing rows for the plans accepting `token`, in the same order and
        /// paging as [`token_plans`](Self::token_plans) (#288).
        pub fn token_plan_listings(
            env: Env,
            token: Address,
            start: u32,
            limit: u32,
        ) -> Vec<PlanListing> {
            let ids = Self::token_plans(env.clone(), token, start, limit);
            Self::listings(&env, ids)
        }

        /// The id the next published plan will get. Plans are numbered from 1, so
        /// `next_plan_id() - 1` is the number of plans published so far.
        pub fn next_plan_id(env: Env) -> Result<u64, Error> {
            load_instance_or_err(&env, &DataKey::NextPlanId, Error::NotInitialized)
        }

        /// Propose handing the admin role to `new_admin` (#238).
        ///
        /// This is step one of a two-step handover. The current admin keeps
        /// the role until `new_admin` accepts with `accept_admin`; proposing
        /// alone changes no authority, so a mistyped or hostile proposal can
        /// be replaced before anyone accepts it. A later proposal to another
        /// address overwrites the pending one.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured.
        ///
        /// # Role
        /// **admin** (#424).
        pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::InvalidAddress)?;
            let current: Address = Self::admin(env.clone())?;
            current.require_auth();

            env.storage()
                .instance()
                .set(&DataKey::PendingAdmin, &new_admin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Accept a pending admin handover (#238). Step two of the handshake:
        /// only the address the current admin proposed may accept, and the
        /// role moves only when it does. The pending proposal is consumed, so
        /// a second accept by the same address fails.
        ///
        /// # Auth
        /// Requires authorization from `new_admin`.
        ///
        /// # Errors
        /// Returns [`Error::PendingAdminNotFound`] if no handover is pending,
        /// or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
        /// successor.
        pub fn accept_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_admin, Error::InvalidAddress)?;
            new_admin.require_auth();

            let pending: Address = env
                .storage()
                .instance()
                .get(&DataKey::PendingAdmin)
                .ok_or(Error::PendingAdminNotFound)?;
            if pending != new_admin {
                return Err(Error::NotPendingAdmin);
            }

            env.storage().instance().set(&DataKey::Admin, &new_admin);
            env.storage().instance().remove(&DataKey::PendingAdmin);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            Ok(())
        }

        /// Address of the contract administrator.
        pub fn admin(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)
        }

        /// Replace this contract's wasm with code at `new_wasm_hash`. Only the
        /// admin may upgrade; persistent state is untouched. (From #158.)
        ///
        /// Records the upgrade in the contract's upgrade history, which can be
        /// queried via `upgrade_history` for transparency.
        ///
        /// Once an admin multisig is configured (#478), this direct entry point
        /// returns [`Error::MultisigRequired`]; use `propose_admin_op` and
        /// `approve_admin_op` instead.
        /// # Role
        /// **admin** (#424).
        pub fn upgrade_wasm(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
            let admin: Address = Self::admin(env.clone())?;
            admin.require_auth();
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::apply_upgrade_wasm(&env, admin, new_wasm_hash)
        }

        /// Configure the admin multisig signer set and execution threshold
        /// (#478).
        ///
        /// Bootstrap-only: before signers are configured, the current admin may
        /// call this once to turn on M-of-N approvals. After that, changing the
        /// signer set or threshold must go through the multisig itself, using
        /// [`AdminOperation::SetAdminSigners`], so a compromised single key
        /// cannot disable the multisig.
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Events
        /// Emits [`AdminSignersSet`].
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is configured,
        /// [`Error::MultisigRequired`] if signers are already configured,
        /// [`Error::InvalidAdminSigners`] if `signers` is empty, larger than
        /// `MAX_ADMIN_SIGNERS`, or has duplicates, or
        /// [`Error::InvalidAdminThreshold`] if `threshold` is zero or exceeds
        /// the number of signers.
        pub fn configure_admin_signers(
            env: Env,
            signers: Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let admin: Address = Self::admin(env.clone())?;
            admin.require_auth();
            if Self::multisig_configured(&env) {
                return Err(Error::MultisigRequired);
            }
            Self::validate_admin_signers(&env, &signers, threshold)?;
            Self::store_admin_signers(&env, &signers, threshold);

            AdminSignersSet {
                admin,
                signers,
                threshold,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Signer addresses that may propose and approve admin operations
        /// (#478). Empty while the multisig is not configured.
        pub fn admin_signers(env: Env) -> Vec<Address> {
            env.storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| Vec::new(&env))
        }

        /// Number of distinct approvals required by the admin multisig (#478).
        /// Zero while the multisig is not configured.
        pub fn admin_threshold(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        /// Propose a critical admin operation (#478).
        ///
        /// `proposer` must be one of the configured signers. Their signature
        /// counts as the first approval. When the threshold is met immediately
        /// (for example threshold 1), the operation executes in this call;
        /// otherwise it is stored as pending until enough distinct signers
        /// approve it with [`approve_admin_op`](Self::approve_admin_op).
        ///
        /// # Auth
        /// Requires authorization from `proposer`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when the threshold is met in this
        /// call, or [`AdminOperationProposed`] when it stays pending.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `proposer` is not a signer, or
        /// [`Error::AdminOpIdOverflow`] if the operation id counter overflows.
        pub fn propose_admin_op(
            env: Env,
            proposer: Address,
            operation: AdminOperation,
        ) -> Result<u64, Error> {
            proposer.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &proposer)?;

            let op_id = Self::read_next_admin_op_id(&env)?;
            let next_id = op_id
                .checked_add(1)
                .ok_or(Error::AdminOpIdOverflow)?;
            env.storage()
                .instance()
                .set(&DataKey::NextAdminOpId, &next_id);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            let threshold = Self::read_admin_threshold(&env);
            if threshold <= 1 {
                Self::execute_admin_operation(&env, &proposer, operation)?;
                AdminOperationExecuted {
                    executor: proposer,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                let mut approvals = Vec::new(&env);
                approvals.push_back(proposer.clone());
                let pending = PendingOperation {
                    id: op_id,
                    proposer: proposer.clone(),
                    operation: operation.clone(),
                    approvals,
                };
                Self::write_pending_admin_op(&env, &pending);
                AdminOperationProposed {
                    proposer,
                    op_id,
                    operation,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(op_id)
        }

        /// Approve a pending admin operation (#478).
        ///
        /// Each configured signer may approve once. When the distinct approval
        /// count reaches the configured threshold, the operation executes and
        /// the pending record is removed; otherwise the approval is stored and
        /// the operation remains pending.
        ///
        /// # Auth
        /// Requires authorization from `approver`.
        ///
        /// # Events
        /// Emits [`AdminOperationExecuted`] when this approval meets the
        /// threshold, or [`AdminOperationApproved`] otherwise.
        ///
        /// # Errors
        /// Returns [`Error::MultisigNotConfigured`] if no signers are set,
        /// [`Error::NotAdminSigner`] if `approver` is not a signer,
        /// [`Error::PendingAdminOpNotFound`] if no pending operation has that
        /// id, or [`Error::AdminOpAlreadyApproved`] if `approver` already
        /// approved it.
        pub fn approve_admin_op(
            env: Env,
            approver: Address,
            op_id: u64,
        ) -> Result<(), Error> {
            approver.require_auth();
            if !Self::multisig_configured(&env) {
                return Err(Error::MultisigNotConfigured);
            }
            Self::require_admin_signer(&env, &approver)?;

            let key = DataKey::PendingAdminOp(op_id);
            let mut pending: PendingOperation =
                load_or_err(&env, &key, Error::PendingAdminOpNotFound)?;
            for existing in pending.approvals.iter() {
                if existing == approver {
                    return Err(Error::AdminOpAlreadyApproved);
                }
            }
            pending.approvals.push_back(approver.clone());
            let approvals_count = pending.approvals.len();

            if approvals_count >= Self::read_admin_threshold(&env) {
                env.storage().persistent().remove(&key);
                Self::execute_admin_operation(&env, &approver, pending.operation)?;
                AdminOperationExecuted {
                    executor: approver,
                    op_id,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            } else {
                env.storage().persistent().set(&key, &pending);
                env.storage()
                    .persistent()
                    .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                AdminOperationApproved {
                    approver,
                    op_id,
                    approvals: approvals_count,
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);
            }
            Ok(())
        }

        /// Read a pending admin operation by id (#478), or `None` if it has
        /// executed or never existed.
        pub fn pending_admin_op(env: Env, op_id: u64) -> Option<PendingOperation> {
            env.storage()
                .persistent()
                .get(&DataKey::PendingAdminOp(op_id))
        }

        /// The id the next proposed admin operation will receive (#478).
        pub fn next_admin_op_id(env: Env) -> Result<u64, Error> {
            Self::read_next_admin_op_id(&env)
        }

        /// Record an upgrade in the contract's upgrade history.
        fn record_upgrade(env: &Env, wasm_hash: BytesN<32>) {
            let version = String::from_str(env, env!("CARGO_PKG_VERSION"));
            let ledger = env.ledger().sequence();
            let record = UpgradeRecord {
                version,
                ledger,
                wasm_hash,
            };
            let key = DataKey::UpgradeHistory;
            let mut history: soroban_sdk::Vec<UpgradeRecord> = env
                .storage()
                .persistent()
                .get(&key)
                .unwrap_or_else(|| soroban_sdk::Vec::new(env));
            history.push_back(record);
            env.storage().persistent().set(&key, &history);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Get the contract's upgrade history.
        ///
        /// Returns a vector of upgrade records, oldest first. Each record
        /// contains the version, ledger sequence, and wasm hash. The initial
        /// deployment is not recorded; only explicit upgrades via `upgrade_wasm`
        /// appear here.
        pub fn upgrade_history(env: Env) -> soroban_sdk::Vec<UpgradeRecord> {
            env.storage()
                .persistent()
                .get(&DataKey::UpgradeHistory)
                .unwrap_or_else(|| soroban_sdk::Vec::new(&env))
        }

        /// Propose transferring a plan to `new_owner`. Step one of a two-step
        /// handshake: only the plan's current `merchant` may propose, and the
        /// transfer takes effect only once `new_owner` accepts. (Merged from
        /// #136.)
        pub fn propose_plan_owner(
            env: Env,
            merchant: Address,
            plan_id: u64,
            new_owner: Address,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&merchant, &new_owner],
                Error::InvalidAddress,
            )?;
            merchant.require_auth();

            let plan: Plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
            if plan.merchant != merchant {
                return Err(Error::NotPlanOwner);
            }

            let key = DataKey::PlanOwnerProposal(plan_id);
            env.storage().persistent().set(&key, &new_owner);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            PlanOwnershipProposed {
                merchant,
                plan_id,
                new_owner,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Accept a proposed ownership transfer. Only the proposed `new_owner`
        /// may accept, and the plan moves between the two merchants' plan
        /// indexes. Mandates already open against the plan keep paying the
        /// `payout` address frozen at their sign-up; a transfer never reprices
        /// or redirects an existing subscriber, it only changes who manages the
        /// plan and which merchant newly opened mandates are attributed to.
        pub fn accept_plan_owner(env: Env, new_owner: Address, plan_id: u64) -> Result<(), Error> {
            payflow_common::validate_address(&env, &new_owner, Error::InvalidAddress)?;
            new_owner.require_auth();

            let proposal_key = DataKey::PlanOwnerProposal(plan_id);
            let proposed: Address =
                load_or_err(&env, &proposal_key, Error::PendingOwnershipNotFound)?;
            if proposed != new_owner {
                return Err(Error::NotPendingOwner);
            }

            let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;

            let old_owner = plan.merchant.clone();
            Self::index_remove(&env, &old_owner, plan_id);
            Self::index_push(&env, &new_owner, plan_id);

            plan.merchant = new_owner.clone();
            Self::write_plan(&env, &plan);

            // The proposal is one-shot: a second accept must fail.
            env.storage().persistent().remove(&proposal_key);

            PlanTransferred {
                merchant: old_owner,
                plan_id,
                new_owner,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Apply a wasm upgrade once authorization or multisig approval has
        /// been established (#158, #478).
        fn apply_upgrade_wasm(
            env: &Env,
            admin: Address,
            new_wasm_hash: BytesN<32>,
        ) -> Result<(), Error> {
            env.deployer()
                .update_current_contract(ContractExecutable::Wasm(new_wasm_hash.clone()));

            ContractUpgraded {
                admin,
                new_wasm_hash: new_wasm_hash.clone(),
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            Self::record_upgrade(env, new_wasm_hash);
            Ok(())
        }

        /// Whether an admin multisig signer set is configured (#478). While
        /// it is absent, the classic single-admin path stays in force.
        fn multisig_configured(env: &Env) -> bool {
            env.storage().instance().has(&DataKey::AdminSigners)
        }

        fn read_admin_threshold(env: &Env) -> u32 {
            env.storage()
                .instance()
                .get(&DataKey::AdminThreshold)
                .unwrap_or(0)
        }

        fn require_admin_signer(env: &Env, signer: &Address) -> Result<(), Error> {
            let signers: Vec<Address> = env
                .storage()
                .instance()
                .get(&DataKey::AdminSigners)
                .unwrap_or_else(|| Vec::new(env));
            for configured in signers.iter() {
                if configured == *signer {
                    return Ok(());
                }
            }
            Err(Error::NotAdminSigner)
        }

        fn validate_admin_signers(
            env: &Env,
            signers: &Vec<Address>,
            threshold: u32,
        ) -> Result<(), Error> {
            let len = signers.len();
            if len == 0 || len > MAX_ADMIN_SIGNERS {
                return Err(Error::InvalidAdminSigners);
            }
            if threshold == 0 || threshold > len {
                return Err(Error::InvalidAdminThreshold);
            }
            for i in 0..len {
                let signer = signers.get_unchecked(i);
                if signer == env.current_contract_address() {
                    return Err(Error::InvalidAddress);
                }
                for j in (i + 1)..len {
                    if signers.get_unchecked(j) == signer {
                        return Err(Error::InvalidAdminSigners);
                    }
                }
            }
            Ok(())
        }

        fn store_admin_signers(env: &Env, signers: &Vec<Address>, threshold: u32) {
            env.storage()
                .instance()
                .set(&DataKey::AdminSigners, signers);
            env.storage()
                .instance()
                .set(&DataKey::AdminThreshold, &threshold);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        }

        fn read_next_admin_op_id(env: &Env) -> Result<u64, Error> {
            Ok(env
                .storage()
                .instance()
                .get(&DataKey::NextAdminOpId)
                .unwrap_or(1u64))
        }

        fn write_pending_admin_op(env: &Env, pending: &PendingOperation) {
            let key = DataKey::PendingAdminOp(pending.id);
            env.storage().persistent().set(&key, pending);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        fn execute_admin_operation(
            env: &Env,
            executor: &Address,
            operation: AdminOperation,
        ) -> Result<(), Error> {
            match operation {
                AdminOperation::UpgradeWasm(new_wasm_hash) => {
                    Self::apply_upgrade_wasm(env, executor.clone(), new_wasm_hash)
                }
                AdminOperation::SetAdminSigners(signers, threshold) => {
                    Self::validate_admin_signers(env, &signers, threshold)?;
                    Self::store_admin_signers(env, &signers, threshold);
                    AdminSignersSet {
                        admin: executor.clone(),
                        signers,
                        threshold,
                        version: EVENT_SCHEMA_VERSION,
                    }
                    .publish(env);
                    Ok(())
                }
            }
        }

        /// Propose transferring all of `merchant`'s plans to `new_owner`
        /// (#219). Step one of a two-step handshake: only the merchant may
        /// propose, and the transfer takes effect only once `new_owner`
        /// accepts with [`accept_merchant_owner`](Self::accept_merchant_owner).
        /// Proposing alone changes no authority; a later proposal to another
        /// address overwrites the pending one.
        ///
        /// # Auth
        /// Requires authorization from `merchant`.
        ///
        /// # Events
        /// Emits [`MerchantOwnershipProposed`].
        ///
        /// # Errors
        /// Returns [`Error::InvalidAddress`] if either address is invalid.
        pub fn propose_merchant_owner(
            env: Env,
            merchant: Address,
            new_owner: Address,
        ) -> Result<(), Error> {
            payflow_common::validate_addresses(
                &env,
                &[&merchant, &new_owner],
                Error::InvalidAddress,
            )?;
            merchant.require_auth();

            let key = DataKey::MerchantOwnerProposal(merchant.clone());
            env.storage().persistent().set(&key, &new_owner);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);

            MerchantOwnershipProposed {
                merchant,
                new_owner,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(&env);
            Ok(())
        }

        /// Accept a proposed catalogue ownership transfer (#219). Only the
        /// proposed `new_owner` may accept. Transfers one page of `merchant`'s
        /// plans per call, starting at index position `start` and transferring
        /// at most `limit` (capped at [`MAX_PAGE`]). Returns the number of
        /// plans transferred in this page; call again with `start` advanced by
        /// the returned count until fewer plans are transferred than
        /// requested, which means the catalogue is fully handed over.
        ///
        /// Each transferred plan moves from `merchant`'s plan index to
        /// `new_owner`'s plan index, and its `merchant` field is updated.
        /// Mandates already open against a plan keep paying the `payout`
        /// address frozen at sign-up; a transfer never redirects existing
        /// subscribers.
        ///
        /// # Auth
        /// Requires authorization from `new_owner`.
        ///
        /// # Events
        /// Emits [`MerchantPlanTransferred`] for each plan transferred.
        ///
        /// # Errors
        /// Returns [`Error::MerchantOwnerProposalNotFound`] if no catalogue
        /// transfer is pending for `merchant`, or
        /// [`Error::NotPendingMerchantOwner`] if `new_owner` is not the
        /// proposed successor.
        pub fn accept_merchant_owner(
            env: Env,
            merchant: Address,
            new_owner: Address,
            start: u32,
            limit: u32,
        ) -> Result<u32, Error> {
            payflow_common::validate_addresses(
                &env,
                &[&merchant, &new_owner],
                Error::InvalidAddress,
            )?;
            new_owner.require_auth();

            let proposal_key = DataKey::MerchantOwnerProposal(merchant.clone());
            let proposed: Address =
                load_or_err(&env, &proposal_key, Error::MerchantOwnerProposalNotFound)?;
            if proposed != new_owner {
                return Err(Error::NotPendingMerchantOwner);
            }

            let len = Self::merchant_plan_count(env.clone(), merchant.clone());
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            let mut transferred: u32 = 0;
            let p = env.storage().persistent();

            for i in start..end {
                let slot_key = DataKey::MerchantPlan(merchant.clone(), i);
                let Some(plan_id) = p.get::<_, u64>(&slot_key) else {
                    continue;
                };

                let mut plan = Self::read_plan(&env, plan_id).ok_or(Error::PlanNotFound)?;
                if plan.merchant != merchant {
                    // Defensive: the per-merchant index only lists its own plans.
                    continue;
                }

                Self::index_remove(&env, &merchant, plan_id);
                Self::index_push(&env, &new_owner, plan_id);

                plan.merchant = new_owner.clone();
                Self::write_plan(&env, &plan);

                MerchantPlanTransferred {
                    merchant: merchant.clone(),
                    plan_id,
                    new_owner: new_owner.clone(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(&env);

                transferred += 1;
            }

            // If the last page was transferred, consume the proposal.
            if end >= len {
                p.remove(&proposal_key);
            }

            Ok(transferred)
        }

        /// One page of the per-token plan index: positions `start..start+limit`
        /// (capped at `MAX_PAGE` and at the index length). Reads only the
        /// count and the requested index slots, never a `Plan` entry.
        fn token_index_page(env: &Env, token: &Address, start: u32, limit: u32) -> Vec<u64> {
            let p = env.storage().persistent();
            let len: u32 = p.get(&DataKey::TokenPlanCount(token.clone())).unwrap_or(0);
            let end = start.saturating_add(limit.min(MAX_PAGE)).min(len);
            let mut out = Vec::new(env);
            for i in start..end {
                if let Some(id) = p.get::<_, u64>(&DataKey::TokenPlan(token.clone(), i)) {
                    out.push_back(id);
                }
            }
            out
        }

        fn listings(env: &Env, ids: Vec<u64>) -> Vec<PlanListing> {
            let mut out = Vec::new(env);
            for id in ids.iter() {
                if let Some(plan) = Self::read_plan(env, id) {
                    out.push_back(Self::listing(plan));
                }
            }
            out
        }

        fn listing(plan: Plan) -> PlanListing {
            PlanListing {
                id: plan.id,
                merchant: plan.merchant,
                name: plan.name,
                accepted_tokens: plan.accepted_tokens,
                amount: plan.amount,
                period: plan.period,
                active: plan.active,
                categories: plan.categories,
            }
        }

        /// Validate a plan's category tags (#434): at most `MAX_CATEGORIES`,
        /// each 1 to `MAX_CATEGORY_LEN` bytes of `[A-Za-z0-9-]`, no repeats.
        fn validate_categories(categories: &Vec<String>) -> Result<(), Error> {
            if categories.len() > MAX_CATEGORIES {
                return Err(Error::TooManyCategories);
            }
            let mut buf = [0u8; MAX_CATEGORY_LEN as usize];
            for i in 0..categories.len() {
                let tag = categories.get_unchecked(i);
                let len = tag.len();
                if len == 0 || len > MAX_CATEGORY_LEN {
                    return Err(Error::InvalidCategory);
                }
                let bytes = &mut buf[..len as usize];
                tag.copy_into_slice(bytes);
                if !bytes
                    .iter()
                    .all(|b| b.is_ascii_alphanumeric() || *b == b'-')
                {
                    return Err(Error::InvalidCategory);
                }
                for j in 0..i {
                    if categories.get_unchecked(j) == tag {
                        return Err(Error::InvalidCategory);
                    }
                }
            }
            Ok(())
        }

        /// Read a plan and refresh its TTL when it is close to expiry (#247).
        /// The bump is bounded by `PERSIST_THRESHOLD`, so an entry with plenty
        /// of rent left is untouched. Returns `None` for an unknown plan.
        ///
        /// Reads the split `PlanCore` + `PlanMeta` storage when present
        /// (#359), falling back to the legacy `Plan` entry for plans written
        /// before the split. The two are merged into a single `Plan`.
        fn read_plan(env: &Env, plan_id: u64) -> Option<Plan> {
            // New split format: PlanCore + PlanMeta.
            if let Some(core) = env
                .storage()
                .persistent()
                .get::<_, PlanCore>(&DataKey::PlanCore(plan_id))
            {
                let meta: PlanMeta = env
                    .storage()
                    .persistent()
                    .get(&DataKey::PlanMeta(plan_id))
                    .unwrap_or_else(|| PlanMeta {
                        name: String::from_str(env, ""),
                        description: String::from_str(env, ""),
                        category: Symbol::new(env, ""),
                        categories: Vec::new(env),
                        terms_uri: String::from_str(env, ""),
                    });
                let key = DataKey::PlanCore(plan_id);
                env.storage()
                    .persistent()
                    .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
                let meta_key = DataKey::PlanMeta(plan_id);
                env.storage()
                    .persistent()
                    .extend_ttl(&meta_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                return Some(Self::merge_plan(core, meta));
            }
            // Legacy format: a single Plan entry written before #359.
            let key = DataKey::Plan(plan_id);
            let plan: Plan = env.storage().persistent().get(&key)?;
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(plan)
        }

        /// Read only the charge-relevant core of a plan (#359), without
        /// touching the display metadata. Returns `None` for an unknown plan.
        fn read_plan_core(env: &Env, plan_id: u64) -> Option<PlanCore> {
            let key = DataKey::PlanCore(plan_id);
            let core: PlanCore = env.storage().persistent().get(&key)?;
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(core)
        }

        /// Merge a `PlanCore` and `PlanMeta` into a full `Plan`.
        fn merge_plan(core: PlanCore, meta: PlanMeta) -> Plan {
            Plan {
                id: core.id,
                merchant: core.merchant,
                payout: core.payout,
                name: meta.name,
                description: meta.description,
                accepted_tokens: core.accepted_tokens,
                amount: core.amount,
                period: core.period,
                active: core.active,
                keeper_bps: core.keeper_bps,
                referral_bps: core.referral_bps,
                category: meta.category,
                categories: meta.categories,
                successor_id: core.successor_id,
                terms_uri: meta.terms_uri,
                available_until: core.available_until,
                max_subscribers: core.max_subscribers,
                retry_window_ledgers: core.retry_window_ledgers,
                allow_partial_charge: core.allow_partial_charge,
            }
        }

        /// Persist a full `Plan` as `PlanCore` + `PlanMeta` (#359), while also
        /// keeping the legacy `Plan` entry readable so that code upgraded from
        /// an older version can still decode existing plans.
        fn write_plan(env: &Env, plan: &Plan) {
            let core = PlanCore {
                id: plan.id,
                merchant: plan.merchant.clone(),
                accepted_tokens: plan.accepted_tokens.clone(),
                amount: plan.amount,
                period: plan.period,
                active: plan.active,
                payout: plan.payout.clone(),
                keeper_bps: plan.keeper_bps,
                referral_bps: plan.referral_bps,
                successor_id: plan.successor_id,
                available_until: plan.available_until,
                max_subscribers: plan.max_subscribers,
                retry_window_ledgers: plan.retry_window_ledgers,
                allow_partial_charge: plan.allow_partial_charge,
            };
            let meta = PlanMeta {
                name: plan.name.clone(),
                description: plan.description.clone(),
                category: plan.category.clone(),
                categories: plan.categories.clone(),
                terms_uri: plan.terms_uri.clone(),
            };
            let p = env.storage().persistent();
            p.set(&DataKey::PlanCore(plan.id), &core);
            p.extend_ttl(&DataKey::PlanCore(plan.id), PERSIST_THRESHOLD, PERSIST_BUMP);
            p.set(&DataKey::PlanMeta(plan.id), &meta);
            p.extend_ttl(&DataKey::PlanMeta(plan.id), PERSIST_THRESHOLD, PERSIST_BUMP);
            // Keep the legacy entry so older code versions can still read it.
            p.set(&DataKey::Plan(plan.id), plan);
            p.extend_ttl(&DataKey::Plan(plan.id), PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Read a plan's soft-delete tombstone, if any, refreshing its TTL
        /// when present like the plan entry itself (#218, #247).
        fn read_plan_tombstone(env: &Env, plan_id: u64) -> Option<PlanTombstone> {
            let key = DataKey::PlanTombstone(plan_id);
            let p = env.storage().persistent();
            let tombstone = p.get::<_, PlanTombstone>(&key)?;
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(tombstone)
        }

        /// The plan's activation ledger, if one is set (#216), refreshing its
        /// TTL on access like the plan entry itself (#247).
        fn read_plan_activation(env: &Env, plan_id: u64) -> Option<u32> {
            let key = DataKey::PlanActivationLedger(plan_id);
            let p = env.storage().persistent();
            let ledger = p.get::<_, u32>(&key)?;
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(ledger)
        }

        /// The plan's expiry ledger, if one is set (#479), refreshing its
        /// TTL on access like the plan entry itself (#247).
        fn read_plan_expiry(env: &Env, plan_id: u64) -> Option<u32> {
            let key = DataKey::PlanExpiryLedger(plan_id);
            let p = env.storage().persistent();
            let expiry = p.get::<_, u32>(&key)?;
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            Some(expiry)
        }

        /// Announce a plan's expiry the first time it is read at or after
        /// its expiry ledger (#479). The notified flag is what makes the
        /// announcement one-time; `set_plan_expiry` clears it, so a moved
        /// expiry is announced again when the new one passes.
        fn maybe_notify_plan_expired(env: &Env, plan: &Plan) {
            let Some(expiry_ledger) = Self::read_plan_expiry(env, plan.id) else {
                return;
            };
            if env.ledger().sequence() < expiry_ledger {
                return;
            }
            let key = DataKey::PlanExpiryNotified(plan.id);
            let p = env.storage().persistent();
            if p.get::<_, bool>(&key).unwrap_or(false) {
                return;
            }
            p.set(&key, &true);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            PlanExpired {
                merchant: plan.merchant.clone(),
                plan_id: plan.id,
                expiry_ledger,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
        }

        fn read_next_plan_id(env: &Env) -> Result<u64, Error> {
            load_instance_or_err(env, &DataKey::NextPlanId, Error::NotInitialized)
        }

        fn set_next_plan_id(env: &Env, next: u64) {
            env.storage().instance().set(&DataKey::NextPlanId, &next);
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        }

        fn read_subscription_contract(env: &Env) -> Result<Address, Error> {
            env.storage()
                .instance()
                .get(&DataKey::SubscriptionContract)
                .ok_or(Error::NotInitialized)
        }

        fn validate_plan(
            env: &Env,
            params: &PlanParams,
            subscription: &Address,
        ) -> Result<(), Error> {
            // A zero payout would burn every charge's merchant share (#442).
            payflow_common::validate_optional_address(
                env,
                params.payout.as_ref(),
                Error::InvalidAddress,
            )?;
            for token in params.accepted_tokens.iter() {
                if token == env.current_contract_address() || &token == subscription {
                    return Err(Error::InvalidToken);
                }
                if !payflow_common::is_valid_token_address(env, &token) {
                    return Err(Error::InvalidAddress);
                }
            }
            if params.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            if params.amount < MIN_CHARGE_AMOUNT {
                return Err(Error::AmountTooLow);
            }
            if params.name.len() > MAX_NAME_LEN {
                return Err(Error::NameTooLong);
            }
            if params.description.len() > MAX_DESCRIPTION_LEN {
                return Err(Error::DescriptionTooLong);
            }
            if params.period < MIN_PERIOD {
                return Err(Error::InvalidPeriod);
            }
            if params.keeper_bps > MAX_KEEPER_BPS {
                return Err(Error::KeeperBpsTooHigh);
            }
            if params.terms_uri.len() > MAX_TERMS_LEN {
                return Err(Error::UriTooLong);
            }
            if params.referral_bps > MAX_REFERRAL_BPS {
                return Err(Error::ReferralBpsTooHigh);
            }
            if params.setup_fee < 0 || params.amount.checked_add(params.setup_fee).is_none() {
                return Err(Error::InvalidSetupFee);
            }
            if params.fee_bps.is_some_and(|bps| bps > MAX_FEE_BPS) {
                return Err(Error::PlanFeeBpsTooHigh);
            }
            Self::validate_categories(&params.categories)?;
            if params.accepted_tokens.is_empty() {
                return Err(Error::InvalidAcceptedTokens);
            }
            // A hard bound on the token list keeps the duplicate check below
            // and every later loop over the same list bounded (#234).
            if params.accepted_tokens.len() > MAX_ACCEPTED_TOKENS {
                return Err(Error::TooManyAcceptedTokens);
            }
            for i in 0..params.accepted_tokens.len() {
                let token = params.accepted_tokens.get(i).unwrap();
                for j in 0..i {
                    if params.accepted_tokens.get(j).unwrap() == token {
                        return Err(Error::InvalidAcceptedTokens);
                    }
                }
            }
            Ok(())
        }

        fn plans_share_token(first: &Plan, second: &Plan) -> bool {
            for first_token in first.accepted_tokens.iter() {
                for second_token in second.accepted_tokens.iter() {
                    if first_token == second_token {
                        return true;
                    }
                }
            }
            false
        }

        /// Persist one validated template, advance the template counter and
        /// emit `PlanTemplateCreated` (#470). The only writer of a template
        /// entry, always under a fresh ID, which is what makes them immutable.
        fn store_template(env: &Env, admin: &Address, template: &PlanTemplate, next_id: u64) {
            let key = DataKey::PlanTemplate(template.id);
            let p = env.storage().persistent();
            p.set(&key, template);
            p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            let i = env.storage().instance();
            i.set(&DataKey::NextPlanTemplateId, &next_id);
            i.extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);

            PlanTemplateCreated {
                admin: admin.clone(),
                template_id: template.id,
                name: template.name.clone(),
                description: template.description.clone(),
                period: template.period,
                keeper_bps: template.keeper_bps,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);
        }

        /// Persist one validated plan as `PlanCore` (charge fields) and
        /// `PlanMeta` (display fields), then emit its `PlanCreated` event.
        fn store_plan(env: &Env, merchant: &Address, id: u64, params: &PlanParams) {
            // A payout of None means "pay me"; anything else is an explicit
            // treasury address, which may be the merchant itself.
            let payout = params.payout.clone().unwrap_or_else(|| merchant.clone());

            let plan = Plan {
                id,
                merchant: merchant.clone(),
                payout: payout.clone(),
                name: params.name.clone(),
                description: params.description.clone(),
                accepted_tokens: params.accepted_tokens.clone(),
                amount: params.amount,
                period: params.period,
                active: true,
                keeper_bps: params.keeper_bps,
                referral_bps: params.referral_bps,
                category: params.category.clone(),
                categories: params.categories.clone(),
                successor_id: 0,
                terms_uri: params.terms_uri.clone(),
                available_until: params.available_until,
                max_subscribers: params.max_subscribers,
                retry_window_ledgers: params.retry_window_ledgers,
                allow_partial_charge: params.allow_partial_charge,
            };

            Self::write_plan(env, &plan);

            // One entry per position, so publishing a plan costs the same however
            // many plans the merchant already has. The position is also recorded
            // per plan (via `index_push`) so a later ownership transfer can
            // remove it in constant time.
            Self::index_push(env, merchant, id);

            let p = env.storage().persistent();

            if params.trial_period_secs != 0 {
                let key = DataKey::PlanTrialPeriod(id);
                p.set(&key, &params.trial_period_secs);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
            if params.setup_fee != 0 {
                let key = DataKey::PlanSetupFee(id);
                p.set(&key, &params.setup_fee);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }
            if let Some(fee_bps) = params.fee_bps {
                let key = DataKey::PlanFeeBps(id);
                p.set(&key, &fee_bps);
                p.extend_ttl(&key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            for token in params.accepted_tokens.iter() {
                let token_count_key = DataKey::TokenPlanCount(token.clone());
                let token_count: u32 = p.get(&token_count_key).unwrap_or(0);
                let token_slot_key = DataKey::TokenPlan(token.clone(), token_count);
                p.set(&token_slot_key, &id);
                p.extend_ttl(&token_slot_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                p.set(&token_count_key, &(token_count + 1));
                p.extend_ttl(&token_count_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            }

            PlanCreated {
                merchant: merchant.clone(),
                plan_id: id,
                accepted_tokens: params.accepted_tokens.clone(),
                amount: params.amount,
                period: params.period,
                name: params.name.clone(),
                description: params.description.clone(),
                keeper_bps: params.keeper_bps,
                category: params.category.clone(),
                terms_uri: params.terms_uri.clone(),
                available_until: params.available_until,
                referral_bps: params.referral_bps,
                payout,
                max_subscribers: params.max_subscribers,
                retry_window_ledgers: params.retry_window_ledgers,
                trial_period_secs: params.trial_period_secs,
                setup_fee: params.setup_fee,
                version: EVENT_SCHEMA_VERSION,
            }
            .publish(env);

            // Tags are announced separately so `PlanCreated` keeps its layout
            // and untagged plans cost no extra event (#434).
            if !params.categories.is_empty() {
                PlanCategoriesSet {
                    merchant: merchant.clone(),
                    plan_id: id,
                    categories: params.categories.clone(),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }

            // A per-plan fee override is announced separately too, so
            // `PlanCreated` keeps its layout (#224).
            if let Some(fee_bps) = params.fee_bps {
                PlanFeeBpsSet {
                    merchant: merchant.clone(),
                    plan_id: id,
                    fee_bps: Some(fee_bps),
                    version: EVENT_SCHEMA_VERSION,
                }
                .publish(env);
            }
        }

        /// Append `plan_id` to `merchant`'s plan index, recording the plan's
        /// position (`PlanIndex`) so an ownership transfer can remove it in
        /// constant time.
        fn index_push(env: &Env, merchant: &Address, plan_id: u64) {
            let p = env.storage().persistent();
            let count_key = DataKey::MerchantPlanCount(merchant.clone());
            let count: u32 = p.get(&count_key).unwrap_or(0);

            let slot_key = DataKey::MerchantPlan(merchant.clone(), count);
            p.set(&slot_key, &plan_id);
            p.extend_ttl(&slot_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            p.set(&count_key, &(count + 1));
            p.extend_ttl(&count_key, PERSIST_THRESHOLD, PERSIST_BUMP);

            let pos_key = DataKey::PlanIndex(plan_id);
            p.set(&pos_key, &count);
            p.extend_ttl(&pos_key, PERSIST_THRESHOLD, PERSIST_BUMP);
        }

        /// Remove `plan_id` from `merchant`'s plan index in constant time by
        /// moving the last entry into the vacated slot. The index is for
        /// enumeration only, so one position losing chronological order is
        /// acceptable; every remaining position still lists exactly one live
        /// plan.
        fn index_remove(env: &Env, merchant: &Address, plan_id: u64) {
            let p = env.storage().persistent();
            let count_key = DataKey::MerchantPlanCount(merchant.clone());
            let count: u32 = p.get(&count_key).unwrap_or(0);
            let pos_key = DataKey::PlanIndex(plan_id);
            let position: u32 = p.get(&pos_key).unwrap_or(count);
            if position >= count {
                // Defensive: the plan is not in this merchant's index.
                return;
            }

            let last = count - 1;
            let slot_key = DataKey::MerchantPlan(merchant.clone(), position);
            if position < last {
                if let Some(last_id) =
                    p.get::<_, u64>(&DataKey::MerchantPlan(merchant.clone(), last))
                {
                    p.set(&slot_key, &last_id);
                    p.extend_ttl(&slot_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                    let last_pos_key = DataKey::PlanIndex(last_id);
                    p.set(&last_pos_key, &position);
                    p.extend_ttl(&last_pos_key, PERSIST_THRESHOLD, PERSIST_BUMP);
                }
            } else {
                p.remove(&slot_key);
            }
            p.set(&count_key, &last);
            p.extend_ttl(&count_key, PERSIST_THRESHOLD, PERSIST_BUMP);
            p.remove(&pos_key);
        }
    }
}

pub use contract::{PlanRegistry, PlanRegistryClient};
