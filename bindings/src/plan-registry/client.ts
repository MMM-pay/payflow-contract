import {Error, ContractHealth, Profile, Plan, PlanListing, PlanParams, PlanMetadata, PlanTombstone, UpgradeRecord, PlanTemplate, PlanChargeTerms, StorageOperation, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * Address of the contract administrator.
   */
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Read-only deployment identity and wiring information.
   */
  health(options?: MethodOptions): Promise<AssembledTransaction<ContractHealth>>;
  /**
   * `merchant`'s self-declared profile, if one has been set.
   */
  profile(args: { merchant: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<Profile, Error>>>;
  /**
   * This contract's name and version, as `name\@semver`, for example
   * `payflow-plan-registry\@1.0.0`. Both parts come from Cargo at compile
   * time (#423). [`ContractHealth::version`] stays the bare semver.
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Look up a published plan by its unique ID.
   *
   * Reading a plan also refreshes its TTL (#247). A plan that is used by
   * every charge but never edited is still a hot key; leaving its rent
   * unchanged until the next write would let it expire while mandates
   * are open against it. The bump is conditional: an entry already past
   * the threshold keeps its TTL exactly as it was.
   *
   * The first successful read at or after the plan's expiry ledger
   * also emits [`PlanExpired`], once per expiry (#479). No transaction
   * marks the expiry itself, so the announcement rides on this read:
   * a subscribe attempt against the expired plan reads the plan, then
   * fails and rolls back, announcement included, so the event fires
   * on the first access that succeeds instead.
   */
  get_plan(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Plan, Error>>>;
  /**
   * The discovery tags a merchant attached to a plan. Reads the same
   * list as `get_plan(plan_id).categories`.
   *
   * # Auth
   * None.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_tags(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<string>, Error>>>;
  /**
   * Listing rows for every plan, oldest first, optionally filtered by
   * category tag (#434).
   *
   * Scans the plan IDs `start_id .. start_id + min(limit, MAX_PAGE)`
   * (IDs start at 1; a `start_id` of 0 is read as 1) and returns a row
   * for each existing plan in that window whose `categories` contain
   * `category`, or for every plan when `category` is `None`. Matching
   * is exact and case-sensitive. Because the window is a range of IDs,
   * a filtered page can hold fewer rows than `limit`, or none: page
   * on by calling again with `start_id + min(limit, MAX_PAGE)` until
   * that reaches [`PlanRegistry::next_plan_id`]. Each call reads at
   * most [`MAX_PAGE`] plan entries. Inactive plans are included; check
   * the row's `active` flag.
   */
  list_plans(args: { start_id: bigint; limit: number; category: string | null }, options?: MethodOptions): Promise<AssembledTransaction<Array<PlanListing>>>;
  /**
   * Publish a new plan. Only the merchant may publish plans in its own name.
   *
   * `keeper_bps` is the share of each charge paid to whoever settles it,
   * taken out of the merchant's share, capped at `MAX_KEEPER_BPS`. It is
   * part of the plan's immutable terms: a mandate opened against this plan
   * keeps the tip it was opened with, so raising the tip later cannot take
   * money from an existing subscriber or merchant.
   *
   * `terms_uri` links to the plan's description and terms of service, so a
   * subscriber can read what they are agreeing to before opening a
   * mandate. It may be empty, is capped at `MAX_TERMS_LEN` bytes, and is
   * self-declared by the merchant: the contract does not fetch or verify it.
   *
   * A plan published here starts with no category tags; add them with
   * [`PlanRegistry::set_plan_categories`], or publish through
   * `create_plans`, whose `PlanParams` carry them (#434).
   *
   * `retry_window_ledgers` is how long a failed charge may be retried
   * before the subscription contract allows the failure to be marked
   * (#343). It is frozen into each mand
   */
  create_plan(args: { merchant: string | Address; accepted_tokens: Array<string | Address>; amount: bigint; period: bigint; name: string; description: string; keeper_bps: number; category: string; terms_uri: string; available_until: bigint; referral_bps: number; payout: string | Address | null; max_subscribers: number; retry_window_ledgers: number | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Permanently delete a plan and cancel the mandates open against it
   * (#428).
   *
   * The plan record and its settings are removed, so from this call on
   * nobody can subscribe to it and no mandate on it can be charged. The
   * subscription contract then cancels the first page of the plan's
   * mandates in the same transaction. A plan with more mandates than
   * fit in one transaction returns a non-zero count: anyone may finish
   * the job with the subscription contract's
   * `cancel_deleted_plan_page`, called until it returns 0.
   *
   * Plan IDs are never reused. `token_plans` and `list_plans_by_token`
   * may still return a deleted plan's ID; `get_plan` reports it as
   * missing and the listing views skip it.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanDeleted`]. The subscription contract emits one
   * `MandateCancelled` with reason `plan_deleted` per mandate.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist,
   * [`Error::NotPlanOwner`] if `merchant` does not own it,
   * [`Error::NotInitialized`] if no subscription contra
   */
  delete_plan(args: { merchant: string | Address; plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Alias for [`PlanRegistry::plan_charges_paused`].
   */
  plan_paused(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * Set or replace `merchant`'s self-declared profile: a display name and a
   * URL (website or terms). The profile is not verified by the contract;
   * subscribers should treat it as a claim the merchant makes about itself.
   * Only the merchant may set its own profile.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`ProfileUpdated`].
   *
   * # Errors
   * Returns [`Error::ProfileNameTooLong`] if `name` exceeds [`MAX_NAME_LEN`], or
   * [`Error::ProfileUrlTooLong`] if `url` exceeds [`MAX_URL_LEN`].
   */
  set_profile(args: { merchant: string | Address; name: string; url: string }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Ids of the plans accepting `token`, oldest first, starting at
   * position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
   */
  token_plans(args: { token: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Accept a pending admin handover (#238). Step two of the handshake:
   * only the address the current admin proposed may accept, and the
   * role moves only when it does. The pending proposal is consumed, so
   * a second accept by the same address fails.
   *
   * # Auth
   * Requires authorization from `new_admin`.
   *
   * # Errors
   * Returns [`Error::PendingAdminNotFound`] if no handover is pending,
   * or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
   * successor.
   */
  accept_admin(args: { new_admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Publish several plans in one transaction.
   *
   * Every plan is validated before any is written, so a batch that
   * contains one invalid plan creates none of them. IDs are allocated
   * sequentially in request order, exactly as if each plan had been
   * published with `create_plan`.
   *
   * The batch is capped at [`MAX_BATCH_PLANS`] plans to stay inside
   * Soroban's per-transaction resource limits.
   *
   * # Auth
   * Requires authorization from `merchant`. The same merchant owns every
   * plan in the batch.
   *
   * # Events
   * Emits one [`PlanCreated`] per plan (followed by a
   * [`PlanCategoriesSet`] for each plan published with category tags),
   * then one [`PlansCreated`] summarising the batch.
   *
   * # Errors
   * Returns [`Error::EmptyBatch`] if `plans` is empty,
   * [`Error::BatchTooLarge`] if it holds more than [`MAX_BATCH_PLANS`]
   * plans, [`Error::PlanIdOverflow`] if the batch would carry the plan
   * ID counter past `u64::MAX`, and otherwise the same validation errors
   * as `create_plan` for the first invalid plan.
   */
  create_plans(args: { merchant: string | Address; plans: Array<PlanParams> }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<bigint>, Error>>>;
  /**
   * The id the next published plan will get. Plans are numbered from 1, so
   * `next_plan_id() - 1` is the number of plans published so far.
   */
  next_plan_id(options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Whether `plan_id`'s expiry ledger has been reached (#479): the
   * plan accepts no new subscribers, though mandates opened before
   * the expiry keep charging. Reading this does not emit
   * [`PlanExpired`]; the announcement rides on [`PlanRegistry::get_plan`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_expired(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * A plan's protocol fee override in basis points (#224), or `None`
   * when the plan uses the subscription contract's global fee. A
   * `Some(0)` is a real override: new mandates pay no protocol fee.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_fee_bps(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number | null, Error>>>;
  /**
   * Replace this contract's wasm with code at `new_wasm_hash`. Only the
   * admin may upgrade; persistent state is untouched. (From #158.)
   *
   * Records the upgrade in the contract's upgrade history, which can be
   * queried via `upgrade_history` for transparency.
   *
   * # Role
   * **admin** (#424).
   */
  upgrade_wasm(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The metadata hashes `plan_id`'s merchant published (#474), or
   * `None` when none have been set.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_metadata(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanMetadata | null, Error>>>;
  /**
   * Propose handing the admin role to `new_admin` (#238).
   *
   * This is step one of a two-step handover. The current admin keeps
   * the role until `new_admin` accepts with `accept_admin`; proposing
   * alone changes no authority, so a mistyped or hostile proposal can
   * be replaced before anyone accepts it. A later proposal to another
   * address overwrites the pending one.
   *
   * # Auth
   * Requires authorization from the current admin.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if no admin is configured.
   *
   * # Role
   * **admin** (#424).
   */
  propose_admin(args: { new_admin: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Rename a plan. Only the plan's own merchant may do this, and only
   * the label changes: price, period, token and status are frozen once
   * a plan is published, because subscribers' mandates are priced from
   * them.
   *
   * # Errors
   * [`Error::PlanNameTooLong`] if `name` exceeds [`MAX_NAME_LEN`],
   * [`Error::PlanNotFound`] if no such plan exists, and
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanRenamed`].
   */
  set_plan_name(args: { merchant: string | Address; plan_id: bigint; name: string }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Replace a plan's discovery tags, for example `saas`, `media` or
   * `services`. Tags are the same merchant-defined list as
   * [`set_plan_categories`](Self::set_plan_categories); this alias makes
   * the tag wording explicit and emits [`PlanTagsSet`].
   *
   * Each tag is 1 to [`MAX_CATEGORY_LEN`] bytes of ASCII letters,
   * digits and hyphens, and a plan carries at most [`MAX_CATEGORIES`]
   * distinct tags. Matching is exact and case-sensitive.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanTagsSet`].
   *
   * # Errors
   * Returns the same errors as
   * [`set_plan_categories`](Self::set_plan_categories).
   */
  set_plan_tags(args: { merchant: string | Address; plan_id: bigint; tags: Array<string> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Point a plan at the plan that replaces it, if any.
   *
   * A merchant that replaces a plan retires the old one and opens a new one
   * carrying the new terms, so subscribers of the old plan need an on-chain
   * pointer to the new one to be able to be offered the replacement. The
   * pointer is stored on the retiring plan itself (`Plan.successor_id`, 0
   * when there is none) rather than in a side key, so `get_plan` hands back
   * the answer in the same read that returns the plan, and apps never need a
   * second lookup. Because the pointer lives on the old plan it never
   * touches an open mandate's frozen terms.
   *
   * The retiring plan may be re-pointed, which is how a merchant that
   * replaces a replacement retires the middle plan. Both plans must belong
   * to `merchant` and be denominated in the same token; a replacement from
   * another merchant's catalogue or another asset would be meaningless, and
   * a plan cannot be its own successor.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanSuccessorSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotF
   */
  set_successor(args: { merchant: string | Address; plan_id: bigint; successor_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Ids of the plans `merchant` published, oldest first, starting at
   * position `start`. Returns at most `min(limit, MAX_PAGE)` ids.
   *
   * This uses a per-merchant index (`MerchantPlanCount` + `MerchantPlan`)
   * where each plan occupies a fixed position. Reading a page touches
   * exactly `min(limit, MAX_PAGE)` storage entries — one per plan — so
   * listing a merchant's plans is O(1) per entry and does not scan
   * unrelated merchants' plans.
   */
  merchant_plans(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * Whether `plan_id` has reached its activation ledger (#216).
   * Returns `true` when no activation ledger is set.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_activated(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * The plan's one-time setup fee (#217), in the token's smallest unit;
   * `0` means none.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_setup_fee(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * The tombstone recorded when `plan_id` was soft-deleted (#218), or
   * `None` when the plan was not soft-deleted.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist; a
   * hard-deleted plan is reported as missing too.
   */
  plan_tombstone(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanTombstone | null, Error>>>;
  /**
   * Deactivate up to `limit` of `merchant`'s plans, starting at position
   * `start` of its plan index. Only plans in `merchant`'s own index are
   * touched, so a merchant can never deactivate another merchant's plans.
   * Already-inactive plans are skipped. Returns how many plans were
   * deactivated in this page. At most `min(limit, MAX_PAGE)` plans are
   * touched, so the call stays within the ledger entry footprint budget.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanStatusChanged`] for each plan deactivated.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if an index slot points to a missing plan.
   */
  deactivate_page(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Activate or deactivate a plan. Deactivating stops new subscriptions but
   * does not cancel mandates already open against the plan. A plan
   * soft-deleted with [`PlanRegistry::soft_delete_plan`] cannot be
   * reactivated (#218).
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanStatusChanged`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or [`Error::NotPlanOwner`]
   * if the caller does not own the plan, or [`Error::PlanSoftDeleted`] if
   * `active` is `true` and the plan is soft-deleted.
   */
  set_plan_active(args: { merchant: string | Address; plan_id: bigint; active: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set, move or clear the ledger at which a plan stops accepting new
   * subscribers (#479). `Some(expiry_ledger)` must be in the future;
   * `None` clears the expiry, so the plan never expires.
   *
   * Expiry only stops new sign-ups: the subscription contract rejects
   * a subscribe at or after the expiry ledger with its `PlanExpired`
   * error, while mandates opened before it keep charging on their
   * frozen terms. This is the ledger-sequence counterpart of the
   * plan's `available_until` timestamp, for merchants who think in
   * ledgers. Any change re-arms the one-time [`PlanExpired`]
   * announcement, so a moved expiry is announced when it passes.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanExpirySet`].
   *
   * # Errors
   * Returns [`Error::InvalidExpiryLedger`] if `expiry_ledger` is not
   * after the current ledger sequence, [`Error::PlanNotFound`] if the
   * plan does not exist, or [`Error::NotPlanOwner`] if `merchant`
   * does not own it.
   */
  set_plan_expiry(args: { merchant: string | Address; plan_id: bigint; expiry_ledger: number | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Alias for [`PlanRegistry::set_plan_charges_paused`].
   */
  set_plan_paused(args: { merchant: string | Address; plan_id: bigint; paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Get the contract's upgrade history.
   *
   * Returns a vector of upgrade records, oldest first. Each record
   * contains the version, ledger sequence, and wasm hash. The initial
   * deployment is not recorded; only explicit upgrades via `upgrade_wasm`
   * appear here.
   */
  upgrade_history(options?: MethodOptions): Promise<AssembledTransaction<Array<UpgradeRecord>>>;
  /**
   * Set, change or clear a plan's protocol fee override (#224).
   *
   * `Some(fee_bps)` makes every mandate opened after this call pay that
   * fee instead of the subscription contract's global fee, which is how
   * a merchant runs a promotional or partner rate. The value must be at
   * most the shared protocol ceiling [`MAX_FEE_BPS`] (10%); `Some(0)`
   * makes the plan fee-free. `None` clears the override so new mandates
   * use the global fee again. The subscription contract clamps the value
   * again at sign-up, so a registry that failed to enforce the cap still
   * cannot freeze a fee above policy.
   *
   * The chosen rate is copied into each mandate when it opens and never
   * re-read: changing the override affects only mandates opened after
   * the change, never existing subscribers.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanFeeBpsSet`].
   *
   * # Errors
   * Returns [`Error::PlanFeeBpsTooHigh`] if `fee_bps` is above
   * [`MAX_FEE_BPS`], [`Error::PlanNotFound`] if the plan does not exist,
   * or [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_fee_bps(args: { merchant: string | Address; plan_id: bigint; fee_bps: number | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Retire a plan with a tombstone reason while keeping it readable
   * (#218).
   *
   * Soft-deleting deactivates the plan: no new subscription can open
   * against it (`PlanInactive`), and it can never be reactivated. The
   * plan record, its metadata and its indexes stay in place, so
   * existing mandates keep charging and history stays readable;
   * [`PlanRegistry::plan_tombstone`] returns the reason and the ledger
   * the plan was retired at. This is the non-destructive alternative to
   * [`PlanRegistry::delete_plan`], which removes the record and cancels
   * open mandates.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanSoftDeleted`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist,
   * [`Error::NotPlanOwner`] if `merchant` does not own it,
   * [`Error::InvalidTombstoneReason`] if `reason` is empty or longer
   * than [`MAX_TOMBSTONE_REASON_LEN`] bytes, or
   * [`Error::PlanSoftDeleted`] if the plan is already soft-deleted.
   */
  soft_delete_plan(args: { merchant: string | Address; plan_id: bigint; reason: string }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * How many plans accept `token`, active or not.
   */
  token_plan_count(args: { token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Accept a proposed ownership transfer. Only the proposed `new_owner`
   * may accept, and the plan moves between the two merchants' plan
   * indexes. Mandates already open against the plan keep paying the
   * `payout` address frozen at their sign-up; a transfer never reprices
   * or redirects an existing subscriber, it only changes who manages the
   * plan and which merchant newly opened mandates are attributed to.
   */
  accept_plan_owner(args: { new_owner: string | Address; plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * A plan template by ID (#470).
   *
   * # Errors
   * Returns [`Error::TemplateNotFound`] if no such template exists.
   */
  get_plan_template(args: { template_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanTemplate, Error>>>;
  /**
   * Listing rows for plans that carry `tag`, in the same order and
   * paging as [`list_plans`](Self::list_plans).
   *
   * Matching is exact and case-sensitive. `start_id` is the first plan
   * ID in the window (0 is read as 1) and `limit` is capped at
   * [`MAX_PAGE`]. A page can hold fewer rows than `limit` when some
   * plans in the window do not carry the tag.
   *
   * # Auth
   * None.
   */
  list_plans_by_tag(args: { tag: string; start_id: bigint; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<PlanListing>>>;
  /**
   * The plan fields that settling a charge needs (merchant, token,
   * period and the charges-paused flag), in one call. The plan entry is
   * loaded once, where `plan_charges_paused` followed by `get_plan`
   * loads it twice.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_charge_terms(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanChargeTerms, Error>>>;
  /**
   * Grace window in seconds for new mandates against `plan_id` (#312).
   * Existing mandates keep the window frozen into them at sign-up.
   * Defaults to `0`, which disables the grace view.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_grace_period(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * The plan's free trial length in seconds (#217); `0` means none.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_trial_period(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Publish or replace a plan's metadata hashes (#474): SHA-256
   * digests of the display name, description and image a frontend
   * shows for the plan, each optional. The merchant may update them
   * at any time; subscribers' mandates are priced from the plan's
   * frozen terms, never from its presentation, so an update cannot
   * reprice anyone. Each hash is a fixed 32 bytes, so the entry
   * stays bounded however large the off-chain content is.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanMetadataUpdated`] with the complete new set.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_metadata(args: { merchant: string | Address; plan_id: bigint; metadata: PlanMetadata }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The ledger at which `plan_id` stops accepting new subscribers
   * (#479), or `None` when the plan never expires.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_expiry_ledger(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number | null, Error>>>;
  /**
   * Propose transferring a plan to `new_owner`. Step one of a two-step
   * handshake: only the plan's current `merchant` may propose, and the
   * transfer takes effect only once `new_owner` accepts. (Merged from
   * #136.)
   */
  propose_plan_owner(args: { merchant: string | Address; plan_id: bigint; new_owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set a plan's one-time setup fee (#217), in the token's smallest
   * unit. The fee is added to each new mandate's first charge and `0`
   * disables it. The value is copied into each new mandate at sign-up,
   * so a change affects only mandates opened after it.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanSetupFeeSet`].
   *
   * # Errors
   * Returns [`Error::InvalidSetupFee`] if `setup_fee` is negative or
   * adding it to the plan amount overflows `i128`,
   * [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_setup_fee(args: { merchant: string | Address; plan_id: bigint; setup_fee: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Search the catalogue for every plan that accepts `token` (#435),
   * active or not, oldest first.
   *
   * Pagination: `start` is the position in the token's index (0 for
   * the first page) and at most `min(limit, MAX_PAGE)` ids come back.
   * Ask for the next page with `start + returned.len()`; a page shorter
   * than the requested limit is the last one. `token_plan_count(token)`
   * gives the total up front.
   *
   * The lookup reads the per-token index that `create_plan` and
   * `create_plans` append to (`TokenPlanCount` + `TokenPlan`), never the
   * plans themselves. A page costs one storage read for the count plus
   * one per returned id, however many plans other tokens have, so the
   * view stays within Soroban's read limits as the registry grows. A
   * multi-token plan is indexed under every token it accepts, and a
   * plan's tokens are frozen at creation, so the index never goes stale.
   */
  list_plans_by_token(args: { token: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  /**
   * How many plans `merchant` has published, active or not.
   */
  merchant_plan_count(args: { merchant: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Whether charging is paused for `plan_id` (#315).
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_charges_paused(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  /**
   * Replace a plan's category tags (#434), for example `saas`,
   * `media` or `services`. Tags are discovery metadata, not billing
   * terms, so the merchant may retag a plan at any time; an empty list
   * clears them. [`PlanRegistry::list_plans`] filters on them.
   *
   * Each tag is 1 to [`MAX_CATEGORY_LEN`] bytes of ASCII letters,
   * digits and hyphens, and a plan carries at most [`MAX_CATEGORIES`]
   * distinct tags. Matching is exact and case-sensitive.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanCategoriesSet`].
   *
   * # Errors
   * Returns [`Error::TooManyCategories`] if more than
   * [`MAX_CATEGORIES`] tags are given, [`Error::InvalidCategory`] if a
   * tag is empty, too long, has a disallowed character or is repeated,
   * [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_categories(args: { merchant: string | Address; plan_id: bigint; categories: Array<string> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Listing rows for the plans accepting `token`, in the same order and
   * paging as [`token_plans`](Self::token_plans) (#288).
   */
  token_plan_listings(args: { token: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<PlanListing>>>;
  /**
   * Create a plan template that any merchant can publish plans from
   * (#470).
   *
   * Templates are immutable: there is no entry point to edit or remove
   * one, so a mistake is corrected by creating another template.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits [`PlanTemplateCreated`].
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if the registry has no admin,
   * [`Error::NameTooLong`] if `name` exceeds [`MAX_NAME_LEN`],
   * [`Error::DescriptionTooLong`] if `description` exceeds
   * [`MAX_DESCRIPTION_LEN`], [`Error::InvalidPeriod`] if
   * `period < MIN_PERIOD`, [`Error::KeeperBpsTooHigh`] if
   * `keeper_bps > MAX_KEEPER_BPS`, or [`Error::TemplateIdOverflow`] if
   * the next template ID would exceed `u64`.
   *
   * # Role
   * **admin** (#424).
   */
  create_plan_template(args: { name: string; description: string; period: bigint; keeper_bps: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * Accept a proposed catalogue ownership transfer (#219). Only the
   * proposed `new_owner` may accept. Transfers one page of `merchant`'s
   * plans per call, starting at index position `start` and transferring
   * at most `limit` (capped at [`MAX_PAGE`]). Returns the number of
   * plans transferred in this page; call again with `start` advanced by
   * the returned count until fewer plans are transferred than
   * requested, which means the catalogue is fully handed over.
   *
   * Each transferred plan moves from `merchant`'s plan index to
   * `new_owner`'s plan index, and its `merchant` field is updated.
   * Mandates already open against a plan keep paying the `payout`
   * address frozen at sign-up; a transfer never redirects existing
   * subscribers.
   *
   * # Auth
   * Requires authorization from `new_owner`.
   *
   * # Events
   * Emits [`MerchantPlanTransferred`] for each plan transferred.
   *
   * # Errors
   * Returns [`Error::MerchantOwnerProposalNotFound`] if no catalogue
   * transfer is pending for `merchant`, or
   * [`Error::NotPendingMerchantOwner`] if `new_owner` is not the
   * proposed successor
   */
  accept_merchant_owner(args: { merchant: string | Address; new_owner: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Estimate the XLM rent, in stroops, of the storage a Payflow
   * operation creates (#487): publishing a plan, opening a vault
   * balance or opening a mandate.
   *
   * A pure view: it reads nothing from storage, writes nothing and
   * charges no authorization, so a UI can call it before a user signs
   * and show the expected cost. It covers the rent of the entries the
   * operation writes for their 90-day lifetime, and nothing else. See
   * [`payflow_common::estimate_storage_cost`] for the model.
   *
   * # Auth
   * None.
   *
   * # Events
   * Emits no events.
   */
  estimate_storage_cost(args: { operation: StorageOperation }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * The ID the next plan template will get (#470). Templates are
   * numbered from 1, so every ID below this one can be read with
   * `get_plan_template`.
   */
  next_plan_template_id(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Set a plan's grace window in seconds (#312, #469). The window is
   * copied into each new mandate at sign-up, so a later change affects
   * only subscriptions opened after it. `0` disables the grace window.
   *
   * After a due charge fails and the mandate is marked `PastDue`, the
   * frozen window gives the subscriber time to top up: subscription's
   * `is_in_grace_period` reports the recoverable time, a
   * `GracePeriodStarted` event announces the deadline, a successful
   * `charge` restores the mandate, and an expired window cancels it.
   *
   * # Auth
   * Requires authorization from the plan's merchant.
   *
   * # Events
   * Emits [`PlanGracePeriodSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_grace_period(args: { merchant: string | Address; plan_id: bigint; grace_period_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set a plan's free trial length in seconds (#217). Billing starts
   * `trial_period_secs` after the mandate's scheduled start, so `0`
   * disables the trial. The value is copied into each new mandate at
   * sign-up, so a change affects only mandates opened after it.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanTrialPeriodSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_trial_period(args: { merchant: string | Address; plan_id: bigint; trial_period_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Listing rows for the plans `merchant` published, in the same order
   * and paging as [`merchant_plans`](Self::merchant_plans). Each row
   * carries the plan's complete accepted-token list (#288).
   */
  merchant_plan_listings(args: { merchant: string | Address; start: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<PlanListing>>>;
  /**
   * The ledger from which `plan_id` accepts new subscribers (#216),
   * or `None` when it has no activation schedule.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  plan_activation_ledger(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number | null, Error>>>;
  /**
   * Propose transferring all of `merchant`'s plans to `new_owner`
   * (#219). Step one of a two-step handshake: only the merchant may
   * propose, and the transfer takes effect only once `new_owner`
   * accepts with [`accept_merchant_owner`](Self::accept_merchant_owner).
   * Proposing alone changes no authority; a later proposal to another
   * address overwrites the pending one.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`MerchantOwnershipProposed`].
   *
   * # Errors
   * Returns [`Error::InvalidAddress`] if either address is invalid.
   */
  propose_merchant_owner(args: { merchant: string | Address; new_owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Minimum billing periods required before cancellation. Defaults to `0`.
   */
  plan_minimum_commitment(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Pause or resume charging for every mandate against one plan (#315).
   *
   * Pausing does not deactivate the plan: it keeps accepting new
   * subscribers, and its open mandates are not cancelled or moved. Both
   * `charge` and `flag_failed_charge` reject a mandate whose plan is
   * paused, so no charge settles until the merchant resumes. This lets a
   * merchant stop billing during a dispute without forcing subscribers
   * to re-subscribe afterwards.
   *
   * # Auth
   * Requires authorization from the plan's merchant.
   *
   * # Events
   * Emits [`PlanChargesPausedChanged`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_charges_paused(args: { merchant: string | Address; plan_id: bigint; paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Allow or forbid partial charges on a plan (#429).
   *
   * While allowed, a due charge the subscriber's vault cannot fully
   * cover bills what is there instead of being skipped. It can only
   * ever reduce what a subscriber pays for a cycle: the shortfall is
   * not carried over, and the next cycle asks for the full price. The
   * setting is read at each charge, so it applies to open mandates too.
   *
   * Plans start with partial charges off unless published through
   * `create_plans` with `allow_partial_charge` set.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanPartialChargeSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_partial_charge(args: { merchant: string | Address; plan_id: bigint; allow_partial_charge: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set, change or remove the most mandates that may be open on a plan
   * at once (#214). `0` removes the cap.
   *
   * The subscription contract reads the cap at every sign-up, and at
   * every `upgrade` onto the plan, and refuses with its `PlanFull`
   * error once that many mandates are open. Paused and past-due
   * mandates hold their seat; a cancelled, ended or completed one
   * frees it.
   *
   * A cap below the number of mandates already open is accepted and
   * closes none of them: they keep charging on their frozen terms, and
   * the plan takes no new subscriber until enough of them have closed.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanMaxSubscribersSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_max_subscribers(args: { merchant: string | Address; plan_id: bigint; max_subscribers: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Publish a plan from a template, supplying only the token it is
   * priced in and the price (#470).
   *
   * The plan's name, description, period and keeper tip are copied from
   * the template. Everything else takes `create_plan`'s neutral value:
   * no terms link, category, availability cutoff, referral share,
   * subscriber cap or retry window, and the merchant is the payout. The
   * result is an ordinary plan, so the per-plan setters apply to it.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanCreated`].
   *
   * # Errors
   * Returns [`Error::TemplateNotFound`] if no such template exists, and
   * otherwise the same errors as `create_plan` for `token` and `amount`.
   */
  create_plan_from_template(args: { merchant: string | Address; template_id: bigint; token: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * The plan's pre-charge notice window in ledgers (#437); `0` means
   * notices are off.
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist.
   */
  pre_charge_notice_ledgers(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Configure the subscription contract whose address cannot be used as
   * a plan token. This is set after deployment because the registry is
   * deployed before the subscription contract, which depends on it.
   *
   * # Auth
   * Requires authorization from the contract admin.
   *
   * # Events
   * Emits no events.
   *
   * # Errors
   * Returns [`Error::NotInitialized`] if the registry has no admin.
   *
   * # Role
   * **admin** (#424).
   */
  set_subscription_contract(args: { subscription: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Schedule, move or clear the ledger at which a plan becomes
   * subscribable (#216), for coordinated launches.
   *
   * `Some(activation_ledger)` starts the plan in the future: the
   * subscription contract rejects a sign-up before that ledger with
   * its `PlanNotYetActive` error, and accepts sign-ups from that
   * ledger on. `None` clears the schedule, so the plan is subscribable
   * as soon as it is active. The plan's `active` flag is unchanged:
   * a deactivated plan still rejects every sign-up until reactivated.
   * Mandates opened after the activation ledger keep charging on
   * their frozen terms if the plan is later deactivated or expires.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanActivationSet`].
   *
   * # Errors
   * Returns [`Error::InvalidActivationLedger`] if `activation_ledger`
   * is not after the current ledger sequence,
   * [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_activation_ledger(args: { merchant: string | Address; plan_id: bigint; activation_ledger: number | null }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set how many ledgers before a charge falls due a `ChargeUpcoming`
   * notice may be emitted for mandates on this plan (#437), so the
   * backend can warn subscribers ahead of the debit. `0`, the default,
   * turns notices off. A ledger closes about every 5 seconds, so
   * `17_280` is roughly one day.
   *
   * The setting is read live by the subscription contract's
   * `notify_upcoming_charge` (a keeper or indexer triggers the
   * emission), so a change applies to every open mandate's next notice.
   * It never affects when or how much is charged.
   *
   * # Auth
   * Requires authorization from the plan's merchant.
   *
   * # Events
   * Emits [`PlanPreChargeNoticeSet`].
   *
   * # Errors
   * Returns [`Error::PreChargeNoticeTooLong`] if
   * `pre_charge_notice_ledgers` exceeds
   * [`MAX_PRE_CHARGE_NOTICE_LEDGERS`], [`Error::PlanNotFound`] if the
   * plan does not exist, or [`Error::NotPlanOwner`] if `merchant` does
   * not own it.
   */
  set_plan_pre_charge_notice(args: { merchant: string | Address; plan_id: bigint; pre_charge_notice_ledgers: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Set the minimum number of billing periods a mandate must complete
   * before its subscriber may cancel it.
   *
   * `0` disables the commitment. Existing mandates keep the value copied
   * when they were opened; changing this setting does not reprice or
   * rewrite them.
   *
   * # Auth
   * Requires authorization from `merchant`.
   *
   * # Events
   * Emits [`PlanMinimumCommitmentSet`].
   *
   * # Errors
   * Returns [`Error::PlanNotFound`] if the plan does not exist, or
   * [`Error::NotPlanOwner`] if `merchant` does not own it.
   */
  set_plan_minimum_commitment(args: { merchant: string | Address; plan_id: bigint; minimum_periods: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec([
        "AAAABAAAAC5FcnJvcnMgcmV0dXJuZWQgYnkgdGhlIHBsYW4gcmVnaXN0cnkgY29udHJhY3QuAAAAAAAAAAAABUVycm9yAAAAAAAALQAAACpUaGUgY29udHJhY3QgaGFzIGFscmVhZHkgYmVlbiBpbml0aWFsaXplZC4AAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAGUAAABCVGhlIGNvbnRyYWN0IG9yIGl0cyBzdWJzY3JpcHRpb24gYWRkcmVzcyBoYXMgbm90IGJlZW4gaW5pdGlhbGl6ZWQuAAAAAAAOTm90SW5pdGlhbGl6" +
        "ZWQAAAAAAGYAAAAwVGhlIHJlcXVlc3RlZCBwbGFuIElEIGRvZXMgbm90IGV4aXN0IGluIHN0b3JhZ2UuAAAADFBsYW5Ob3RGb3VuZAAAAGcAAAAyVGhlIGNhbGxlciBpcyBub3QgdGhlIG1lcmNoYW50IHRoYXQgb3ducyB0aGUgcGxhbi4AAAAAAAxOb3RQbGFuT3duZXIAAABoAAAAIVRoZSBwbGFuIGFtb3VudCBtdXN0IGJlIHBvc2l0aXZlLgAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAAaQAAADFUaGUgYmlsbGluZyBwZXJp" +
        "b2QgbXVzdCBiZSBhdCBsZWFzdCBgTUlOX1BFUklPRGAuAAAAAAAADUludmFsaWRQZXJpb2QAAAAAAABqAAAAK1RoZSBwbGFuIG5hbWUgZXhjZWVkcyBgTUFYX05BTUVfTEVOYCBieXRlcy4AAAAAC05hbWVUb29Mb25nAAAAAGsAAAArQSBnZXR0ZXIgZm91bmQgbm8gcHJvZmlsZSBmb3IgdGhlIG1lcmNoYW50LgAAAAAPUHJvZmlsZU5vdEZvdW5kAAAAAGwAAABAYHNldF9wcm9maWxlYCB3YXMgZ2l2ZW4gYSBuYW1lIGxvbmdl" +
        "ciB0aGFuIGBNQVhfTkFNRV9MRU5gIGJ5dGVzLgAAABJQcm9maWxlTmFtZVRvb0xvbmcAAAAAAG0AAAA+YHNldF9wcm9maWxlYCB3YXMgZ2l2ZW4gYSBVUkwgbG9uZ2VyIHRoYW4gYE1BWF9VUkxfTEVOYCBieXRlcy4AAAAAABFQcm9maWxlVXJsVG9vTG9uZwAAAAAAAG4AAAA8YGNyZWF0ZV9wbGFuYCB3YXMgZ2l2ZW4gYSBrZWVwZXIgdGlwIGFib3ZlIGBNQVhfS0VFUEVSX0JQU2AuAAAAEEtlZXBlckJwc1Rvb0hpZ2gAAABv" +
        "AAAANWBzZXRfc3VjY2Vzc29yYCB3YXMgZ2l2ZW4gYSBwbGFuIHRoYXQgZG9lcyBub3QgZXhpc3QuAAAAAAAAEVN1Y2Nlc3Nvck5vdEZvdW5kAAAAAAAAcAAAACNBIHBsYW4gY2Fubm90IGJlIGl0cyBvd24gc3VjY2Vzc29yLgAAAAANU2VsZlN1Y2Nlc3NvcgAAAAAAAHEAAACFVGhlIHJlcGxhY2VtZW50IHBsYW4gaGFzIG5vIGFjY2VwdGVkIHRva2VuIGluIGNvbW1vbiB3aXRoIHRoZSBwbGFuIGl0CnJlcGxhY2VzLCBzbyBh" +
        "IHN1YnNjcmliZXIgY2Fubm90IGNhcnJ5IGl0cyBtYW5kYXRlIHRva2VuIHRvIGl0LgAAAAAAABZTdWNjZXNzb3JUb2tlbk1pc21hdGNoAAAAAAByAAAATmBjcmVhdGVfcGxhbmAgd2FzIGdpdmVuIGEgZGVzY3JpcHRpb24gbG9uZ2VyIHRoYW4KYE1BWF9ERVNDUklQVElPTl9MRU5gIGJ5dGVzLgAAAAAAEkRlc2NyaXB0aW9uVG9vTG9uZwAAAAAAcwAAAEJgc2V0X3BsYW5fbmFtZWAgd2FzIGdpdmVuIGEgbmFtZSBsb25nZXIg" +
        "dGhhbiBgTUFYX05BTUVfTEVOYCBieXRlcy4AAAAAAA9QbGFuTmFtZVRvb0xvbmcAAAAAdAAAAEZgY3JlYXRlX3BsYW5gIHdhcyBnaXZlbiBhIHRlcm1zIFVSSSBsb25nZXIgdGhhbiBgTUFYX1RFUk1TX0xFTmAgYnl0ZXMuAAAAAAAKVXJpVG9vTG9uZwAAAAAAdQAAAEFgY3JlYXRlX3BsYW5gIHdhcyBnaXZlbiBhIHJlZmVycmFsIHJhdGUgYWJvdmUgYE1BWF9SRUZFUlJBTF9CUFNgLgAAAAAAABJSZWZlcnJhbEJwc1Rvb0hp" +
        "Z2gAAAAAAHYAAAA8YGNyZWF0ZV9wbGFuYCB3YXMgZ2l2ZW4gYW4gYW1vdW50IGJlbG93IGBNSU5fQ0hBUkdFX0FNT1VOVGAuAAAADEFtb3VudFRvb0xvdwAAAHcAAAB5YGFjY2VwdF9wbGFuX293bmVyYCB3YXMgY2FsbGVkIGZvciBhIHBsYW4gd2l0aCBubyBwZW5kaW5nIG93bmVyc2hpcApwcm9wb3NhbCwgb3IgYWZ0ZXIgdGhlIHByb3Bvc2FsIHdhcyBhbHJlYWR5IGFjY2VwdGVkLgAAAAAAABhQZW5kaW5nT3duZXJzaGlw" +
        "Tm90Rm91bmQAAAB4AAAAYlRoZSBhZGRyZXNzIGFjY2VwdGluZyBvd25lcnNoaXAgaXMgbm90IHRoZSBvbmUgdGhlIGN1cnJlbnQgb3duZXIKcHJvcG9zZWQgaW4gYHByb3Bvc2VfcGxhbl9vd25lcmAuAAAAAAAPTm90UGVuZGluZ093bmVyAAAAAHkAAAAiYGNyZWF0ZV9wbGFuc2Agd2FzIGdpdmVuIG5vIHBsYW5zLgAAAAAACkVtcHR5QmF0Y2gAAAAAAHoAAAA7YGNyZWF0ZV9wbGFuc2Agd2FzIGdpdmVuIG1vcmUgcGxhbnMg" +
        "dGhhbiBgTUFYX0JBVENIX1BMQU5TYC4AAAAADUJhdGNoVG9vTGFyZ2UAAAAAAAB7AAAAhFRoZSBuZXh0IHBsYW4gSUQgY2Fubm90IGJlIHJlcHJlc2VudGVkOiB0aGUgY291bnRlciBpcyBhdCBgdTY0OjpNQVhgLApvciBhIGJhdGNoIHdvdWxkIGNhcnJ5IGl0IHBhc3QgYHU2NDo6TUFYYC4gTm8gcGxhbiBpcyB3cml0dGVuLgAAAA5QbGFuSWRPdmVyZmxvdwAAAAAAfAAAAGxgYWNjZXB0X2FkbWluYCB3YXMgY2FsbGVkIHdp" +
        "dGggbm8gcGVuZGluZyBhZG1pbiBoYW5kb3Zlciwgb3IgYWZ0ZXIgdGhlCnByb3Bvc2FsIHdhcyBhbHJlYWR5IGFjY2VwdGVkICgjMjM4KS4AAAAUUGVuZGluZ0FkbWluTm90Rm91bmQAAAB9AAAAaVRoZSBhZGRyZXNzIGFjY2VwdGluZyB0aGUgYWRtaW4gcm9sZSBpcyBub3QgdGhlIG9uZSB0aGUgY3VycmVudCBhZG1pbgpwcm9wb3NlZCBpbiBgcHJvcG9zZV9hZG1pbmAgKCMyMzgpLgAAAAAAAA9Ob3RQZW5kaW5nQWRtaW4A" +
        "AAAAfgAAAN9BIGNvbmZpZ3VyZWQgdG9rZW4gYWRkcmVzcyBpcyB6ZXJvL2J1cm4gb3Igb3RoZXJ3aXNlIGludmFsaWQgKCMyMzUpLgoKRXZlcnkgZW50cnkgcG9pbnQgdGhhdCB0YWtlcyBhbiBgQWRkcmVzc2AgYW5kIHJldHVybnMgYSBgUmVzdWx0YApyZWZ1c2VzIHRoZSB6ZXJvIGFjY291bnQgYW5kIGNvbnRyYWN0IGFkZHJlc3NlcyB3aXRoIHRoaXMsIGFzIGRvZXMgYQpwbGFuIHBheW91dCAoIzQ0MikuAAAAAA5JbnZh" +
        "bGlkQWRkcmVzcwAAAAAAfwAAAD5UaGUgcGxhbiB0b2tlbiBhZGRyZXNzIGlzIGEgcmVzZXJ2ZWQgUGF5ZmxvdyBjb250cmFjdCBhZGRyZXNzLgAAAAAADEludmFsaWRUb2tlbgAAAIAAAABMYGNyZWF0ZV9wbGFuYCB3YXMgZ2l2ZW4gbm8gYWNjZXB0ZWQgdG9rZW5zIG9yIGxpc3RlZCBhIHRva2VuIG1vcmUgdGhhbgpvbmNlLgAAABVJbnZhbGlkQWNjZXB0ZWRUb2tlbnMAAAAAAACBAAAAQUEgcGxhbiB3YXMgZ2l2ZW4gbW9y" +
        "ZSB0aGFuIGBNQVhfQ0FURUdPUklFU2AgY2F0ZWdvcnkgdGFncyAoIzQzNCkuAAAAAAAAEVRvb01hbnlDYXRlZ29yaWVzAAAAAAAAggAAAKpBIGNhdGVnb3J5IHRhZyBpcyBlbXB0eSwgbG9uZ2VyIHRoYW4gYE1BWF9DQVRFR09SWV9MRU5gIGJ5dGVzLApjb250YWlucyBhIGNoYXJhY3RlciBvdGhlciB0aGFuIGFuIEFTQ0lJIGxldHRlciwgZGlnaXQgb3IgaHlwaGVuLCBvcgphcHBlYXJzIHR3aWNlIG9uIHRoZSBzYW1lIHBs" +
        "YW4gKCM0MzQpLgAAAAAAD0ludmFsaWRDYXRlZ29yeQAAAACDAAAAWGBzZXRfcGxhbl9wcmVfY2hhcmdlX25vdGljZWAgd2FzIGdpdmVuIG1vcmUgdGhhbgpgTUFYX1BSRV9DSEFSR0VfTk9USUNFX0xFREdFUlNgICgjNDM3KS4AAAAWUHJlQ2hhcmdlTm90aWNlVG9vTG9uZwAAAAAAhAAAAI5gZGVsZXRlX3BsYW5gIGNvdWxkIG5vdCBjYW5jZWwgdGhlIHBsYW4ncyBtYW5kYXRlcyBiZWNhdXNlIHRoZSBjYWxsIHRvCnRoZSBj" +
        "b25maWd1cmVkIHN1YnNjcmlwdGlvbiBjb250cmFjdCBmYWlsZWQgKCM0MjgpLiBOb3RoaW5nIGlzIGRlbGV0ZWQuAAAAAAAWU3Vic2NyaXB0aW9uQ2FsbEZhaWxlZAAAAAAAhQAAAHFgc2V0X3BsYW5fZXhwaXJ5YCB3YXMgZ2l2ZW4gYW4gZXhwaXJ5IGxlZGdlciB0aGF0IGlzIG5vdCBpbiB0aGUKZnV0dXJlOiB0aGUgcGxhbiB3b3VsZCBhbHJlYWR5IGJlIGV4cGlyZWQgKCM0NzkpLgAAAAAAABNJbnZhbGlkRXhwaXJ5TGVk" +
        "Z2VyAAAAAIYAAABDQSBwbGFuIHNldHVwIGZlZSBpcyBuZWdhdGl2ZSBvciBvdmVyZmxvd3Mgd2hlbiBhZGRlZCB0byBpdHMgY2hhcmdlLgAAAAAPSW52YWxpZFNldHVwRmVlAAAAAIcAAACSYGFjY2VwdF9tZXJjaGFudF9vd25lcmAgd2FzIGNhbGxlZCBmb3IgYSBtZXJjaGFudCB3aXRoIG5vIHBlbmRpbmcKY2F0YWxvZ3VlLW93bmVyc2hpcCBwcm9wb3NhbCwgb3IgYWZ0ZXIgdGhlIHByb3Bvc2FsIHdhcyBhbHJlYWR5CmNv" +
        "bnN1bWVkICgjMjE5KS4AAAAAAB1NZXJjaGFudE93bmVyUHJvcG9zYWxOb3RGb3VuZAAAAAAAAIgAAABoVGhlIGFkZHJlc3MgYWNjZXB0aW5nIG93bmVyc2hpcCBpcyBub3QgdGhlIG9uZSB0aGUgbWVyY2hhbnQgcHJvcG9zZWQKaW4gYHByb3Bvc2VfbWVyY2hhbnRfb3duZXJgICgjMjE5KS4AAAAXTm90UGVuZGluZ01lcmNoYW50T3duZXIAAAAAiQAAACpUaGUgcmVxdWVzdGVkIHBsYW4gdmVyc2lvbiBkb2VzIG5vdCBleGlz" +
        "dC4AAAAAABNQbGFuVmVyc2lvbk5vdEZvdW5kAAAAAIoAAAB1YGNyZWF0ZV9wbGFuYCBvciBgY3JlYXRlX3BsYW5zYCB3YXMgZ2l2ZW4gbW9yZSB0aGFuCmBNQVhfQUNDRVBURURfVE9LRU5TYCBhY2NlcHRlZCB0b2tlbnMgKCMyMzQpLiBOb3RoaW5nIGlzIHdyaXR0ZW4uAAAAAAAAFVRvb01hbnlBY2NlcHRlZFRva2VucwAAAAAAAIsAAAAyVGhlIHJlcXVlc3RlZCBwbGFuIHRlbXBsYXRlIGRvZXMgbm90IGV4aXN0ICgjNDcw" +
        "KS4AAAAAABBUZW1wbGF0ZU5vdEZvdW5kAAAAjAAAAGhUaGUgbmV4dCB0ZW1wbGF0ZSBJRCBjYW5ub3QgYmUgcmVwcmVzZW50ZWQ6IHRoZSBjb3VudGVyIGlzIGF0CmB1NjQ6Ok1BWGAgKCM0NzApLiBObyB0ZW1wbGF0ZSBpcyB3cml0dGVuLgAAABJUZW1wbGF0ZUlkT3ZlcmZsb3cAAAAAAI0AAABoYHNvZnRfZGVsZXRlX3BsYW5gIHdhcyBnaXZlbiBhbiBlbXB0eSByZWFzb24gb3Igb25lIGxvbmdlciB0aGFuCmBNQVhfVE9N" +
        "QlNUT05FX1JFQVNPTl9MRU5gIGJ5dGVzICgjMjE4KS4AAAAWSW52YWxpZFRvbWJzdG9uZVJlYXNvbgAAAAAAjgAAAIFgc29mdF9kZWxldGVfcGxhbmAgd2FzIGNhbGxlZCBmb3IgYSBwbGFuIHRoYXQgaXMgYWxyZWFkeSBzb2Z0LWRlbGV0ZWQsCm9yIGBzZXRfcGxhbl9hY3RpdmUodHJ1ZSlgIHRyaWVkIHRvIHJlYWN0aXZhdGUgb25lICgjMjE4KS4AAAAAAAAPUGxhblNvZnREZWxldGVkAAAAAI8AAABdYHNldF9wbGFuX2Fj" +
        "dGl2YXRpb25fbGVkZ2VyYCB3YXMgZ2l2ZW4gYW4gYWN0aXZhdGlvbiBsZWRnZXIgdGhhdCBpcwpub3QgaW4gdGhlIGZ1dHVyZSAoIzIxNikuAAAAAAAAF0ludmFsaWRBY3RpdmF0aW9uTGVkZ2VyAAAAAJAAAABoYHNldF9wbGFuX2ZlZV9icHNgIG9yIGBjcmVhdGVfcGxhbnNgIHdhcyBnaXZlbiBhIGZlZSBhYm92ZQpgTUFYX0ZFRV9CUFNgICgjMjI0KS4gTm8gb3ZlcnJpZGUgaXMgd3JpdHRlbi4AAAARUGxhbkZlZUJwc1Rv" +
        "b0hpZ2gAAAAAAACR",
        "AAAAAQAAAM1BIG1lcmNoYW50J3Mgc2VsZi1kZWNsYXJlZCBwcm9maWxlLCBzaG93biB0byBzdWJzY3JpYmVycyBhbG9uZ3NpZGUgdGhlCm1lcmNoYW50J3MgcGxhbnMgc28gdGhleSBjYW4gdGVsbCB3aG8gdGhleSBhcmUgcGF5aW5nLiBUaGUgcHJvZmlsZSBpcwpzZWxmLWRlY2xhcmVkOiB0aGUgY29udHJhY3QgZG9lcyBub3QgdmVyaWZ5IHRoZSBuYW1lIG9yIHRoZSBVUkwuAAAAAAAAAAAAAAdQcm9maWxlAAAAAAMAAAAg" +
        "QWNjb3VudCBhZGRyZXNzIG9mIHRoZSBtZXJjaGFudC4AAAAIbWVyY2hhbnQAAAATAAAAPURpc3BsYXkgbmFtZSwgZS5nLiAiQWNtZSBDb3JwIi4gQXQgbW9zdCBgTUFYX05BTUVfTEVOYCBieXRlcy4AAAAAAAAEbmFtZQAAABAAAAAyV2Vic2l0ZSBvciB0ZXJtcyBVUkwuIEF0IG1vc3QgYE1BWF9VUkxfTEVOYCBieXRlcy4AAAAAAAN1cmwAAAAAEA==",
        "AAAAAQAAANBUaGUgbXV0YWJsZSBpbnB1dHMgc2hhcmVkIGJ5IGBjcmVhdGVfcGxhbmAgYW5kIGBjcmVhdGVfcGxhbnNgLgoKVGhlIG1lcmNoYW50IGlzIHN1cHBsaWVkIHNlcGFyYXRlbHkgdG8gdGhlIGJhdGNoIGNhbGwgYW5kIGlzIHRoZSBzYW1lIGZvcgpldmVyeSBwbGFuIGluIGl0OyBldmVyeXRoaW5nIGVsc2UgdGhhdCBkZWZpbmVzIGEgcGxhbiBpcyBjYXJyaWVkIGhlcmUuAAAAAAAAAApQbGFuUGFyYW1zAAAAAAAS" +
        "AAAAMlNFUC00MSB0b2tlbiBjb250cmFjdCBhZGRyZXNzZXMgdGhpcyBwbGFuIGFjY2VwdHMuAAAAAAAPYWNjZXB0ZWRfdG9rZW5zAAAAA+oAAAATAAAAWldoZXRoZXIgYSBjaGFyZ2UgbWF5IGJpbGwgd2hhdCB0aGUgdmF1bHQgaG9sZHMgd2hlbiBpdCBjYW5ub3QgY292ZXIKdGhlIGZ1bGwgcHJpY2UgKCM0MjkpLgAAAAAAFGFsbG93X3BhcnRpYWxfY2hhcmdlAAAAAQAAAEBBbW91bnQgY2hhcmdlZCBwZXIgYmlsbGluZyBw" +
        "ZXJpb2QsIGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQuAAAABmFtb3VudAAAAAAACwAAAE9Vbml4IHNlY29uZHMgYWZ0ZXIgd2hpY2ggdGhlIHBsYW4gc3RvcHMgYWNjZXB0aW5nIHN1YnNjcmliZXJzOwowIG1lYW5zIGZvcmV2ZXIuAAAAAA9hdmFpbGFibGVfdW50aWwAAAAABgAAAHhUYXhvbm9teSB0YWdzICgjNDM0KTogYXQgbW9zdCBgTUFYX0NBVEVHT1JJRVNgLCBlYWNoIDEgdG8KYE1BWF9DQVRFR09SWV9MRU5g" +
        "IGJ5dGVzIG9mIEFTQ0lJIGxldHRlcnMsIGRpZ2l0cyBhbmQgaHlwaGVucy4AAAAKY2F0ZWdvcmllcwAAAAAD6gAAABAAAAAhRGlzY292ZXJ5IGNhdGVnb3J5OyBtYXkgYmUgZW1wdHkuAAAAAAAACGNhdGVnb3J5AAAAEQAAADNTaG9ydCBzdW1tYXJ5LCBhdCBtb3N0IGBNQVhfREVTQ1JJUFRJT05fTEVOYCBieXRlcy4AAAAAC2Rlc2NyaXB0aW9uAAAAABAAAACkUGVyLXBsYW4gcHJvdG9jb2wgZmVlIG92ZXJyaWRlIGluIGJh" +
        "c2lzIHBvaW50cyAoIzIyNCksIGF0IG1vc3QKYE1BWF9GRUVfQlBTYC4gYE5vbmVgIHVzZXMgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCdzIGdsb2JhbCBmZWU7CmBTb21lKDApYCBtYWtlcyB0aGUgcGxhbiBmZWUtZnJlZS4AAAAHZmVlX2JwcwAAAAPoAAAABAAAAEtLZWVwZXIgdGlwIGluIGJhc2lzIHBvaW50cyBvZiB0aGUgbWVyY2hhbnQgc2hhcmUuIEF0IG1vc3QKYE1BWF9LRUVQRVJfQlBTYC4AAAAACmtlZXBlcl9i" +
        "cHMAAAAAAAQAAABCTWF4aW11bSBudW1iZXIgb2Ygc2ltdWx0YW5lb3VzbHktb3BlbiBtYW5kYXRlczsgMCBtZWFucyB1bmxpbWl0ZWQuAAAAAAAPbWF4X3N1YnNjcmliZXJzAAAAAAQAAAArRGlzcGxheSBuYW1lLCBhdCBtb3N0IGBNQVhfTkFNRV9MRU5gIGJ5dGVzLgAAAAAEbmFtZQAAABAAAABbQWNjb3VudCB0aGF0IHJlY2VpdmVzIHRoZSBtZXJjaGFudCdzIHNoYXJlIG9mIGVhY2ggY2hhcmdlLiBgTm9uZWAKZGVmYXVs" +
        "dHMgdG8gdGhlIG1lcmNoYW50LgAAAAAGcGF5b3V0AAAAAAPoAAAAEwAAADFCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLiBBdCBsZWFzdCBgTUlOX1BFUklPRGAuAAAAAAAABnBlcmlvZAAAAAAABgAAAFtSZWZlcnJhbCBzaGFyZSBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIG1lcmNoYW50J3Mgc2hhcmU7IDAgZGlzYWJsZXMKcmVmZXJyYWxzIGZvciB0aGlzIHBsYW4uAAAAAAxyZWZlcnJhbF9icHMAAAAEAAAAvUxlZGdlcnMg" +
        "YWZ0ZXIgYSBjaGFyZ2UgZmFsbHMgZHVlIGR1cmluZyB3aGljaCBhIGZhaWxlZCBjaGFyZ2UgbWF5IGJlCnJldHJpZWQgYmVmb3JlIHRoZSBtYW5kYXRlIGlzIG1hcmtlZCBmYWlsZWQgKCMzNDMpLiBgTm9uZWAgZGlzYWJsZXMgdGhlCndpbmRvdy4gRnJvemVuIGludG8gZWFjaCBuZXcgbWFuZGF0ZSBhdCBzaWduLXVwLgAAAAAAABRyZXRyeV93aW5kb3dfbGVkZ2VycwAAA+gAAAAEAAAARE9uZS10aW1lIHNldHVwIGZlZSBh" +
        "ZGRlZCB0byB0aGUgZmlyc3QgY2hhcmdlICgjMjE3KS4gYDBgIG1lYW5zIG5vbmUuAAAACXNldHVwX2ZlZQAAAAAAAAsAAAA4TGluayB0byB0aGUgcGxhbidzIHRlcm1zLCBhdCBtb3N0IGBNQVhfVEVSTVNfTEVOYCBieXRlcy4AAAAJdGVybXNfdXJpAAAAAAAAEAAAADhGcmVlIHRyaWFsIGxlbmd0aCBpbiBzZWNvbmRzICgjMjE3KS4gYDBgIG1lYW5zIG5vIHRyaWFsLgAAABF0cmlhbF9wZXJpb2Rfc2VjcwAAAAAAAAY=",
        "AAAAAQAAAKlPbmUgcm93IG9mIGEgcGxhbiBsaXN0aW5nICgjMjg4KS4gQ2FycmllcyB0aGUgYWNjZXB0ZWQgdG9rZW5zIGFsb25nc2lkZSB0aGUKcHJpY2Ugc28gYSBjYXRhbG9ndWUgY2FuIHNob3cgZXZlcnkgc2V0dGxlbWVudCBvcHRpb24gd2l0aG91dCBhIGZvbGxvdy11cApgZ2V0X3BsYW5gIHBlciByb3cuAAAAAAAAAAAAAAtQbGFuTGlzdGluZwAAAAAIAAAAI1NFUC00MSB0b2tlbnMgYWNjZXB0ZWQgYnkgdGhlIHBs" +
        "YW4uAAAAAA9hY2NlcHRlZF90b2tlbnMAAAAD6gAAABMAAAApV2hldGhlciB0aGUgcGxhbiBhY2NlcHRzIG5ldyBzdWJzY3JpYmVycy4AAAAAAAAGYWN0aXZlAAAAAAABAAAALlByaWNlIHBlciBwZXJpb2QgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4AAAAAAAZhbW91bnQAAAAAAAsAAAA3VGF4b25vbXkgdGFncyB0aGUgbWVyY2hhbnQgYXR0YWNoZWQgdG8gdGhlIHBsYW4gKCM0MzQpLgAAAAAKY2F0ZWdvcmllcwAA" +
        "AAAD6gAAABAAAAAIUGxhbiBpZC4AAAACaWQAAAAAAAYAAAAhTWVyY2hhbnQgdGhhdCBwdWJsaXNoZWQgdGhlIHBsYW4uAAAAAAAACG1lcmNoYW50AAAAEwAAAA1EaXNwbGF5IG5hbWUuAAAAAAAABG5hbWUAAAAQAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAG",
        "AAAAAQAAAdBIYXNoZXMgb2YgYSBwbGFuJ3Mgb2ZmLWNoYWluIHByZXNlbnRhdGlvbiBtZXRhZGF0YSAoIzQ3NCk6IHRoZSBkaXNwbGF5Cm5hbWUsIGRlc2NyaXB0aW9uIGFuZCBpbWFnZSBhIGZyb250ZW5kIHNob3dzIGZvciB0aGUgcGxhbiwgcGlubmVkIGJ5CnRoZWlyIFNIQS0yNTYgZGlnZXN0cyBzbyBhIHN1YnNjcmliZXIgY2FuIGNoZWNrIHRoYXQgd2hhdCB0aGV5IGFyZSBzaG93bgppcyB3aGF0IHRoZSBtZXJjaGFu" +
        "dCBwdWJsaXNoZWQuIEVhY2ggaGFzaCBpcyBvcHRpb25hbCBhbmQgZml4ZWQgYXQgMzIKYnl0ZXMsIHNvIHRoZSBzdG9yZWQgZW50cnkgaXMgYm91bmRlZCBob3dldmVyIGxhcmdlIHRoZSBvZmYtY2hhaW4KY29udGVudCBpcy4gVGhlIGNvbnRyYWN0IHN0b3JlcyBhbmQgYW5ub3VuY2VzIHRoZSBoYXNoZXMgb25seTsgaXQgZG9lcwpub3QgZmV0Y2ggb3IgdmVyaWZ5IHRoZSBjb250ZW50IGJlaGluZCB0aGVtLgAAAAAAAAAM" +
        "UGxhbk1ldGFkYXRhAAAAAwAAAEFTSEEtMjU2IG9mIHRoZSBwbGFuJ3MgZGVzY3JpcHRpb24sIGlmIHRoZSBtZXJjaGFudCBwdWJsaXNoZWQgb25lLgAAAAAAABBkZXNjcmlwdGlvbl9oYXNoAAAD6AAAA+4AAAAgAAAAO1NIQS0yNTYgb2YgdGhlIHBsYW4ncyBpbWFnZSwgaWYgdGhlIG1lcmNoYW50IHB1Ymxpc2hlZCBvbmUuAAAAAAppbWFnZV9oYXNoAAAAAAPoAAAD7gAAACAAAABCU0hBLTI1NiBvZiB0aGUgcGxhbidzIGRp" +
        "c3BsYXkgbmFtZSwgaWYgdGhlIG1lcmNoYW50IHB1Ymxpc2hlZCBvbmUuAAAAAAAJbmFtZV9oYXNoAAAAAAAD6AAAA+4AAAAg",
        "AAAAAQAAAN1CaWxsaW5nIHBhdHRlcm4gYSBtZXJjaGFudCBjYW4gcHVibGlzaCBhIHBsYW4gZnJvbSBieSBzdXBwbHlpbmcgb25seSBhCnRva2VuIGFuZCBhIHByaWNlICgjNDcwKS4KCkltbXV0YWJsZTogbm8gZW50cnkgcG9pbnQgY2hhbmdlcyBvciByZW1vdmVzIGEgc3RvcmVkIHRlbXBsYXRlLCBzbyBhbiBJRCBhCmNsaWVudCBoYXMgcmV2aWV3ZWQgYWx3YXlzIG1lYW5zIHRoZSBzYW1lIHRlcm1zLgAAAAAAAAAAAAAM" +
        "UGxhblRlbXBsYXRlAAAABQAAADhTaG9ydCBzdW1tYXJ5IGdpdmVuIHRvIHBsYW5zIGNyZWF0ZWQgZnJvbSB0aGlzIHRlbXBsYXRlLgAAAAtkZXNjcmlwdGlvbgAAAAAQAAAAK1RlbXBsYXRlIGlkLiBUZW1wbGF0ZXMgYXJlIG51bWJlcmVkIGZyb20gMS4AAAAAAmlkAAAAAAAGAAAAS0tlZXBlciB0aXAgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtZXJjaGFudCBzaGFyZS4gQXQgbW9zdApgTUFYX0tFRVBFUl9CUFNgLgAAAAAK" +
        "a2VlcGVyX2JwcwAAAAAABAAAADdEaXNwbGF5IG5hbWUgZ2l2ZW4gdG8gcGxhbnMgY3JlYXRlZCBmcm9tIHRoaXMgdGVtcGxhdGUuAAAAAARuYW1lAAAAEAAAADFCaWxsaW5nIHBlcmlvZCBpbiBzZWNvbmRzLiBBdCBsZWFzdCBgTUlOX1BFUklPRGAuAAAAAAAABnBlcmlvZAAAAAAABg==",
        "AAAAAQAAANlUb21ic3RvbmUgcmVjb3JkZWQgd2hlbiBhIG1lcmNoYW50IHNvZnQtZGVsZXRlcyBhIHBsYW4gKCMyMTgpLiBUaGUgcGxhbgpyZWNvcmQgc3RheXMgcmVhZGFibGU7IHRoaXMgc2lkZSBlbnRyeSBjYXJyaWVzIHdoeSB0aGUgcGxhbiBzdG9wcGVkIHRha2luZwpuZXcgc3Vic2NyaWJlcnMgYW5kIHdoZW4uIE1pc3NpbmcgbWVhbnMgdGhlIHBsYW4gd2FzIG5vdCBzb2Z0LWRlbGV0ZWQuAAAAAAAAAAAAAA1QbGFu" +
        "VG9tYnN0b25lAAAAAAAAAgAAADNMZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggdGhlIHBsYW4gd2FzIHNvZnQtZGVsZXRlZC4AAAAAEWRlbGV0ZWRfYXRfbGVkZ2VyAAAAAAAABAAAAFZNZXJjaGFudC1zdXBwbGllZCByZWFzb24gZm9yIHJldGlyaW5nIHRoZSBwbGFuLiAxIHRvCmBNQVhfVE9NQlNUT05FX1JFQVNPTl9MRU5gIGJ5dGVzLgAAAAAABnJlYXNvbgAAAAAAEA==",
        "AAAAAQAAACFBIHNpbmdsZSBjb250cmFjdCB1cGdyYWRlIHJlY29yZC4AAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAADAAAANExlZGdlciBzZXF1ZW5jZSBudW1iZXIgd2hlbiB0aGUgdXBncmFkZSB3YXMgYXBwbGllZC4AAAAGbGVkZ2VyAAAAAAAEAAAAPFNlbWFudGljIHZlcnNpb24gb2YgdGhlIG5ldyBjb2RlIChmcm9tIGBDQVJHT19QS0dfVkVSU0lPTmApLgAAAAd2ZXJzaW9uAAAAABAAAAAaSGFzaCBvZiB0aGUg" +
        "bmV3IHdhc20gY29kZS4AAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIA==",
        "AAAABQAAAC1FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwdWJsaXNoZXMgYSBuZXcgcGxhbi4AAAAAAAAAAAAAC1BsYW5DcmVhdGVkAAAAAAEAAAAMcGxhbl9jcmVhdGVkAAAAEgAAACBBY2NvdW50IHRoYXQgcHVibGlzaGVkIHRoZSBwbGFuLgAAAAhtZXJjaGFudAAAABMAAAABAAAAMVVuaXF1ZSBJRCBhbGxvY2F0ZWQgZm9yIHRoZSBuZXdseSBwdWJsaXNoZWQgcGxhbi4AAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAADVTRVAt" +
        "NDEgdG9rZW4gY29udHJhY3QgYWRkcmVzc2VzIGFjY2VwdGVkIGJ5IHRoZSBwbGFuLgAAAAAAAA9hY2NlcHRlZF90b2tlbnMAAAAD6gAAABMAAAAAAAAAIkFtb3VudCBjaGFyZ2VkIHBlciBiaWxsaW5nIHBlcmlvZC4AAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAAEFDYXJyaWVkIGluIHRoZSBldmVudCBzbyBpbmRleGVycyBuZWVkIG5v" +
        "IGZvbGxvdy11cCBjb250cmFjdCByZWFkLgAAAAAAAARuYW1lAAAAEAAAAAAAAAA2U2hvcnQgc3VtbWFyeSBvZiB3aGF0IHRoZSBwbGFuIGluY2x1ZGVzLiBNYXkgYmUgZW1wdHkuAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAAAAABHS2VlcGVyIHRpcCBmcm96ZW4gaW50byB0aGUgcGxhbiwgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZSBtZXJjaGFudCBzaGFyZS4AAAAACmtlZXBlcl9icHMAAAAAAAQAAAAAAAAAQERpc2NvdmVy" +
        "eSBjYXRlZ29yeSB0aGUgbWVyY2hhbnQgY2hvc2UsIGVtcHR5IHdoZW4gaXQgY2hvc2Ugbm9uZS4AAAAIY2F0ZWdvcnkAAAARAAAAAAAAAH1MaW5rIHRvIHRoZSBwbGFuJ3MgdGVybXMsIGNhcnJpZWQgaW4gdGhlIGV2ZW50IHNvIGZyb250ZW5kcyBuZWVkIG5vCmZvbGxvdy11cCBjb250cmFjdCByZWFkLiBBdCBtb3N0IDIwMCBieXRlczsgbWF5IGJlIGVtcHR5LgAAAAAAAAl0ZXJtc191cmkAAAAAAAAQAAAAAAAAAIhVbml4" +
        "IHNlY29uZHMgYWZ0ZXIgd2hpY2ggdGhlIHBsYW4gc3RvcHMgYWNjZXB0aW5nIG5ldyBzdWJzY3JpYmVycywKMCA9IGZvcmV2ZXIuIENhcnJpZWQgaW4gdGhlIGV2ZW50IHNvIGluZGV4ZXJzIG5lZWQgbm8gZm9sbG93LXVwIHJlYWQuAAAAD2F2YWlsYWJsZV91bnRpbAAAAAAGAAAAAAAAAFtSZWZlcnJhbCBzaGFyZSBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIG1lcmNoYW50J3Mgc2hhcmU7IDAgZGlzYWJsZXMKcmVmZXJyYWxz" +
        "IGZvciB0aGlzIHBsYW4uAAAAAAxyZWZlcnJhbF9icHMAAAAEAAAAAAAAAFtBY2NvdW50IHRoYXQgcmVjZWl2ZXMgdGhlIG1lcmNoYW50J3Mgc2hhcmUgb2YgZWFjaCBjaGFyZ2U7IGRlZmF1bHRzIHRvCnRoZSBtZXJjaGFudCBpdHNlbGYuAAAAAAZwYXlvdXQAAAAAABMAAAAAAAAAc1NlYXQgY2FwIGZyb3plbiBpbnRvIHRoZSBwbGFuOyAwIG1lYW5zIHVubGltaXRlZC4gQ2FycmllZCBpbiB0aGUgZXZlbnQKc28gaW5kZXhl" +
        "cnMgbmVlZCBubyBmb2xsb3ctdXAgY29udHJhY3QgcmVhZC4AAAAAD21heF9zdWJzY3JpYmVycwAAAAAEAAAAAAAAAI5MZWRnZXJzIGFmdGVyIGEgY2hhcmdlIGZhbGxzIGR1ZSBkdXJpbmcgd2hpY2ggYSBmYWlsdXJlIG1heSBiZSByZXRyaWVkCmJlZm9yZSBpdCBpcyBmbGFnZ2VkICgjMzQzKS4gYE5vbmVgIG1lYW5zIHRoZSBwbGFuIGhhcyBubyByZXRyeSB3aW5kb3cuAAAAAAAUcmV0cnlfd2luZG93X2xlZGdlcnMAAAPo" +
        "AAAABAAAAAAAAAA4RnJlZSB0cmlhbCBsZW5ndGggaW4gc2Vjb25kcyAoIzIxNykuIGAwYCBtZWFucyBubyB0cmlhbC4AAAARdHJpYWxfcGVyaW9kX3NlY3MAAAAAAAAGAAAAAAAAAERPbmUtdGltZSBzZXR1cCBmZWUgYWRkZWQgdG8gdGhlIGZpcnN0IGNoYXJnZSAoIzIxNykuIGAwYCBtZWFucyBub25lLgAAAAlzZXR1cF9mZWUAAAAAAAALAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5U" +
        "X1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAItFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwZXJtYW5lbnRseSBkZWxldGVzIGEgcGxhbiAoIzQyOCkuIFRoZSBzdWJzY3JpcHRpb24KY29udHJhY3QgZW1pdHMgb25lIGBNYW5kYXRlQ2FuY2VsbGVkYCBwZXIgbWFuZGF0ZSB0aGlzIGNhbmNlbHMuAAAAAAAAAAALUGxhbkRlbGV0ZWQAAAAAAQAAAAxwbGFuX2RlbGV0ZWQAAAAEAAAAHU1lcmNoYW50IHRoYXQgb3duZWQgdGhlIHBsYW4uAAAAAAAACG1lcmNoYW50" +
        "AAAAEwAAAAEAAAAuUGxhbiB0aGF0IHdhcyBkZWxldGVkLiBUaGUgSUQgaXMgbmV2ZXIgcmV1c2VkLgAAAAAAB3BsYW5faWQAAAAABgAAAAEAAABpTWFuZGF0ZSBpbmRleCBwb3NpdGlvbnMgbm90IHlldCBzY2FubmVkIGZvciBjYW5jZWxsYXRpb247IDAgbWVhbnMgZXZlcnkKbWFuZGF0ZSBvbiB0aGUgcGxhbiBpcyBjYW5jZWxsZWQuAAAAAAAACXJlbWFpbmluZwAAAAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRo" +
        "aXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAYZFbWl0dGVkIG9uY2UsIG9uIHRoZSBmaXJzdCBzdWNjZXNzZnVsIGBnZXRfcGxhbmAgYXQgb3IgYWZ0ZXIgYSBwbGFuJ3MKZXhwaXJ5IGxlZGdlciAoIzQ3OSksIHNvIGluZGV4ZXJzIGxlYXJuIHRoZSBwbGFuIGhhcyBleHBpcmVkIGV2ZW4gdGhvdWdoCm5vIHRyYW5zYWN0aW9uIG1hcmtzIHRoZSBtb21lbnQgaXRzZWxmLiBBIHN1YnNjcmliZSBhdHRlbXB0IGFnYWluc3QgdGhlCmV4cGlyZWQgcGxhbiBpcyBy" +
        "ZWplY3RlZCBhbmQgcm9sbGVkIGJhY2ssIHNvIGl0IGNhbm5vdCBjYXJyeSB0aGlzIGV2ZW50Owp0aGUgbmV4dCBzdWNjZXNzZnVsIHJlYWQgZW1pdHMgaXQuIE1hbmRhdGVzIG9wZW5lZCBiZWZvcmUgdGhlIGV4cGlyeSBhcmUKdW5hZmZlY3RlZCBhbmQga2VlcCBjaGFyZ2luZy4AAAAAAAAAAAALUGxhbkV4cGlyZWQAAAAAAQAAAAxwbGFuX2V4cGlyZWQAAAAEAAAAHE1lcmNoYW50IHRoYXQgb3ducyB0aGUgcGxhbi4AAAAI" +
        "bWVyY2hhbnQAAAATAAAAAQAAABZQbGFuIHRoYXQgaGFzIGV4cGlyZWQuAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAERMZWRnZXIgc2VxdWVuY2UgYXQgd2hpY2ggdGhlIHBsYW4gc3RvcHBlZCBhY2NlcHRpbmcgbmV3IHN1YnNjcmliZXJzLgAAAA1leHBpcnlfbGVkZ2VyAAAAAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24A" +
        "AAAABAAAAAAAAAAC",
        "AAAABQAAACdFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCByZW5hbWVzIGEgcGxhbi4AAAAAAAAAAAtQbGFuUmVuYW1lZAAAAAABAAAADHBsYW5fcmVuYW1lZAAAAAQAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAABG5hbWUAAAAQAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAE" +
        "AAAAAAAAAAI=",
        "AAAABQAAALBFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzIG9yIHJlcGxhY2VzIGEgcGxhbidzIGRpc2NvdmVyeSB0YWdzIHRocm91Z2gKYHNldF9wbGFuX3RhZ3NgLiBUaGUgdGFncyBhcmUgdGhlIHNhbWUgbGlzdCBzdG9yZWQgYXMgYGNhdGVnb3JpZXNgLCBzbwpgbGlzdF9wbGFuc2AgY2FuIGZpbHRlciBvbiB0aGVtLgAAAAAAAAALUGxhblRhZ3NTZXQAAAAAAQAAAA1wbGFuX3RhZ3Nfc2V0AAAAAAAABAAAABxNZXJj" +
        "aGFudCB0aGF0IG93bnMgdGhlIHBsYW4uAAAACG1lcmNoYW50AAAAEwAAAAEAAAAYUGxhbiB3aG9zZSB0YWdzIGNoYW5nZWQuAAAAB3BsYW5faWQAAAAABgAAAAEAAAAhVGhlIHBsYW4ncyBjb21wbGV0ZSBuZXcgdGFnIGxpc3QuAAAAAAAABHRhZ3MAAAPqAAAAEAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAK1FbWl0dGVkIG9uY2UgYWZ0ZXIgYSBzdWNjZXNzZnVsIGBjcmVhdGVfcGxhbnNgIGJhdGNoLiBJbmRpdmlkdWFsCltgUGxhbkNyZWF0ZWRgXSBldmVudHMgcHJlY2VkZSBpdDsgdGhpcyBldmVudCBsZXRzIGFuIGluZGV4ZXIgZ3JvdXAgdGhlCnBsYW5zIHRoYXQgd2VyZSBjcmVhdGVkIGJ5IG9uZSBjYWxsLgAAAAAAAAAAAAAMUGxhbnNDcmVhdGVkAAAAAQAAAA1wbGFuc19jcmVhdGVkAAAAAAAAAwAAACFBY2Nv" +
        "dW50IHRoYXQgcHVibGlzaGVkIHRoZSBwbGFucy4AAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAACtJRHMgb2YgdGhlIGNyZWF0ZWQgcGxhbnMsIGluIHJlcXVlc3Qgb3JkZXIuAAAAAAhwbGFuX2lkcwAAA+oAAAAGAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAHVFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzLCBtb3ZlcyBvciBjbGVhcnMgYSBwbGFuJ3MgZXhwaXJ5IGxlZGdlcgooIzQ3OSkuIGBOb25lYCBtZWFucyB0aGUgcGxhbiBubyBsb25nZXIgZXhwaXJlcy4AAAAAAAAAAAAADVBsYW5FeHBpcnlTZXQAAAAAAAABAAAAD3BsYW5fZXhwaXJ5X3NldAAAAAAEAAAAHE1lcmNoYW50IHRoYXQgb3ducyB0aGUgcGxhbi4AAAAIbWVyY2hhbnQAAAATAAAAAQAAABpQbGFu" +
        "IHdob3NlIGV4cGlyeSBjaGFuZ2VkLgAAAAAAB3BsYW5faWQAAAAABgAAAAEAAABpTGVkZ2VyIHNlcXVlbmNlIGF0IHdoaWNoIHRoZSBwbGFuIHN0b3BzIGFjY2VwdGluZyBuZXcgc3Vic2NyaWJlcnMsCm9yIGBOb25lYCB3aGVuIHRoZSBleHBpcnkgd2FzIGNsZWFyZWQuAAAAAAAADWV4cGlyeV9sZWRnZXIAAAAAAAPoAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFf" +
        "VkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAARJFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzLCBjaGFuZ2VzIG9yIGNsZWFycyBhIHBsYW4ncyBwcm90b2NvbCBmZWUKb3ZlcnJpZGUgKCMyMjQpLiBUaGUgb3ZlcnJpZGUgYXBwbGllcyBvbmx5IHRvIG1hbmRhdGVzIG9wZW5lZCBhZnRlciB0aGUKY2hhbmdlOyBvcGVuIG1hbmRhdGVzIGtlZXAgdGhlIGZlZSBmcm96ZW4gYXQgdGhlaXIgc2lnbi11cC4gYE5vbmVgIG1lYW5zCnRoZSBwbGFuIHVzZXMgdGhl" +
        "IHN1YnNjcmlwdGlvbiBjb250cmFjdCdzIGdsb2JhbCBmZWUgYWdhaW4uAAAAAAAAAAAADVBsYW5GZWVCcHNTZXQAAAAAAAABAAAAEHBsYW5fZmVlX2Jwc19zZXQAAAAEAAAAHE1lcmNoYW50IHRoYXQgb3ducyB0aGUgcGxhbi4AAAAIbWVyY2hhbnQAAAATAAAAAQAAACBQbGFuIHdob3NlIGZlZSBvdmVycmlkZSBjaGFuZ2VkLgAAAAdwbGFuX2lkAAAAAAYAAAABAAAAXU5ldyBvdmVycmlkZSBpbiBiYXNpcyBwb2ludHMsIGF0" +
        "IG1vc3QgYE1BWF9GRUVfQlBTYCwgb3IgYE5vbmVgIHdoZW4gdGhlCm92ZXJyaWRlIHdhcyBjbGVhcmVkLgAAAAAAAAdmZWVfYnBzAAAAA+gAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAG9FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzIG9yIHVwZGF0ZXMgaXRzIHNlbGYtZGVjbGFyZWQgcHJvZmlsZS4gVGhlCnByb2ZpbGUgaXMgbm90IHZlcmlmaWVkIGJ5IHRoZSBjb250cmFjdC4AAAAAAAAAAA5Qcm9maWxlVXBkYXRlZAAAAAAAAQAAAA9wcm9maWxlX3VwZGF0ZWQAAAAABAAAACNNZXJjaGFudCB3aG9zZSBwcm9maWxlIHdhcyB1cGRhdGVkLgAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAB1EaXNw" +
        "bGF5IG5hbWUgb2YgdGhlIG1lcmNoYW50LgAAAAAAAARuYW1lAAAAEAAAAAAAAAAlV2Vic2l0ZSBvciB0ZXJtcyBVUkwgb2YgdGhlIG1lcmNoYW50LgAAAAAAAAN1cmwAAAAAEAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAHpFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBjaGFuZ2VzIGEgcGxhbidzIG9uZS10aW1lIHNldHVwIGZlZSAoIzIxNykuIE9ubHkKbWFuZGF0ZXMgb3BlbmVkIGFmdGVyIHRoZSBjaGFuZ2UgZ2V0IHRoZSBuZXcgZmVlLgAAAAAAAAAAAA9QbGFuU2V0dXBGZWVTZXQAAAAAAQAAABJwbGFuX3NldHVwX2ZlZV9zZXQAAAAAAAQAAAAcTWVyY2hhbnQgdGhhdCBvd25zIHRoZSBwbGFuLgAAAAhtZXJjaGFudAAAABMAAAAB" +
        "AAAAHVBsYW4gd2hvc2Ugc2V0dXAgZmVlIGNoYW5nZWQuAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAABFTmV3IG9uZS10aW1lIHNldHVwIGZlZSBpbiB0aGUgdG9rZW4ncyBzbWFsbGVzdCB1bml0LiBgMGAgZGlzYWJsZXMgaXQuAAAAAAAACXNldHVwX2ZlZQAAAAAAAAsAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAA" +
        "AAAAAg==",
        "AAAABQAAANhFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzb2Z0LWRlbGV0ZXMgYSBwbGFuICgjMjE4KTogdGhlIHBsYW4gc3RvcHMgdGFraW5nCm5ldyBzdWJzY3JpYmVycyBhbmQgY2Fubm90IGJlIHJlYWN0aXZhdGVkLCB3aGlsZSBpdHMgcmVjb3JkIHN0YXlzIHJlYWRhYmxlCmZvciBleGlzdGluZyBtYW5kYXRlcyBhbmQgaGlzdG9yeS4gRXhpc3RpbmcgbWFuZGF0ZXMga2VlcCBjaGFyZ2luZy4AAAAAAAAAD1BsYW5Tb2Z0" +
        "RGVsZXRlZAAAAAABAAAAEXBsYW5fc29mdF9kZWxldGVkAAAAAAAABAAAAB1NZXJjaGFudCB0aGF0IG93bmVkIHRoZSBwbGFuLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAG1BsYW4gdGhhdCB3YXMgc29mdC1kZWxldGVkLgAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAC9NZXJjaGFudC1zdXBwbGllZCByZWFzb24gZm9yIHJldGlyaW5nIHRoZSBwbGFuLgAAAAAGcmVhc29uAAAAAAAQAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBv" +
        "ZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAHxFbWl0dGVkIHdoZW4gdGhlIHByb3Bvc2VkIG93bmVyIGFjY2VwdHMgYW5kIHRoZSBwbGFuIGJlY29tZXMgdGhlaXJzLiBUaGUKcGxhbiBtb3ZlcyBiZXR3ZWVuIHRoZSB0d28gbWVyY2hhbnRzJyBwbGFuIGluZGV4ZXMuAAAAAAAAAA9QbGFuVHJhbnNmZXJyZWQAAAAAAQAAABBwbGFuX3RyYW5zZmVycmVkAAAABAAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAJ" +
        "bmV3X293bmVyAAAAAAAAEwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAJJFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJlcGxhY2VzIHRoaXMgY29udHJhY3QncyB3YXNtLiBQZXJzaXN0ZW50IHN0YXRlIGlzCnVudG91Y2hlZCBieSBhbiB1cGdyYWRlOyB0aGUgbmV3IGNvZGUgcmVhZHMgdGhlIGtleXMgdGhlIG9sZCBjb2RlIHdyb3RlLgAAAAAAAAAAABBDb250cmFjdFVwZ3JhZGVkAAAAAQAAABFjb250cmFjdF91cGdyYWRlZAAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAA" +
        "AAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAEtFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwb2ludHMgYSBwbGFuIGF0IHRoZSBwbGFuIHRoYXQgcmVwbGFjZXMgaXQsIGlmIGFueS4AAAAAAAAAABBQbGFuU3VjY2Vzc29yU2V0AAAAAQAAABJwbGFuX3N1Y2Nlc3Nvcl9zZXQAAAAAAAQAAAAZTWVyY2hhbnQgb3duaW5nIHRoZSBwbGFuLgAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAGElEIG9mIHRoZSByZXRpcmluZyBwbGFuLgAAAAdwbGFuX2lkAAAAAAYAAAAB" +
        "AAAAJUlEIG9mIHRoZSBzdWNjZXNzb3IgcmVwbGFjZW1lbnQgcGxhbi4AAAAAAAAMc3VjY2Vzc29yX2lkAAAABgAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAKdFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzY2hlZHVsZXMsIG1vdmVzIG9yIGNsZWFycyB0aGUgbGVkZ2VyIGF0IHdoaWNoIGEKcGxhbiBiZWNvbWVzIHN1YnNjcmliYWJsZSAoIzIxNikuIGBOb25lYCBtZWFucyB0aGUgcGxhbiBpcyBzdWJzY3JpYmFibGUKd2hlbmV2ZXIgaXQgaXMgYWN0aXZlLgAAAAAAAAAAEVBsYW5BY3RpdmF0aW9uU2V0AAAAAAAAAQAAABNwbGFuX2FjdGl2YXRpb25fc2V0AAAAAAQAAAAc" +
        "TWVyY2hhbnQgdGhhdCBvd25zIHRoZSBwbGFuLgAAAAhtZXJjaGFudAAAABMAAAABAAAAJVBsYW4gd2hvc2UgYWN0aXZhdGlvbiBsZWRnZXIgY2hhbmdlZC4AAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAGVMZWRnZXIgc2VxdWVuY2UgZnJvbSB3aGljaCB0aGUgcGxhbiBhY2NlcHRzIG5ldyBzdWJzY3JpYmVycywgb3IKYE5vbmVgIHdoZW4gdGhlIHNjaGVkdWxlIHdhcyBjbGVhcmVkLgAAAAAAABFhY3RpdmF0aW9uX2xlZGdl" +
        "cgAAAAAAA+gAAAAEAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAALZFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzIG9yIHJlcGxhY2VzIGEgcGxhbidzIGNhdGVnb3J5IHRhZ3MgKCM0MzQpLAppbmNsdWRpbmcgd2hlbiBhIGJhdGNoLWNyZWF0ZWQgcGxhbiBpcyBwdWJsaXNoZWQgd2l0aCB0YWdzLiBBbiBlbXB0eQpgY2F0ZWdvcmllc2AgbWVhbnMgdGhlIHRhZ3Mgd2VyZSBjbGVhcmVkLgAAAAAAAAAAABFQbGFuQ2F0ZWdvcmllc1NldAAAAAAAAAEAAAATcGxhbl9jYXRlZ29y" +
        "aWVzX3NldAAAAAAEAAAAHE1lcmNoYW50IHRoYXQgb3ducyB0aGUgcGxhbi4AAAAIbWVyY2hhbnQAAAATAAAAAQAAABhQbGFuIHdob3NlIHRhZ3MgY2hhbmdlZC4AAAAHcGxhbl9pZAAAAAAGAAAAAQAAACFUaGUgcGxhbidzIGNvbXBsZXRlIG5ldyB0YWcgbGlzdC4AAAAAAAAKY2F0ZWdvcmllcwAAAAAD6gAAABAAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05g" +
        "LgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAADhFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBhY3RpdmF0ZXMgb3IgZGVhY3RpdmF0ZXMgYSBwbGFuLgAAAAAAAAARUGxhblN0YXR1c0NoYW5nZWQAAAAAAAABAAAAE3BsYW5fc3RhdHVzX2NoYW5nZWQAAAAABAAAABlNZXJjaGFudCBvd25pbmcgdGhlIHBsYW4uAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAkSUQgb2YgdGhlIHBsYW4gd2hvc2Ugc3RhdHVzIGNoYW5nZWQuAAAAB3BsYW5faWQAAAAABgAAAAEAAAA7" +
        "V2hldGhlciB0aGUgcGxhbiBpcyBhY3RpdmUgYW5kIGFjY2VwdGluZyBuZXcgc3Vic2NyaXB0aW9ucy4AAAAABmFjdGl2ZQAAAAAAAQAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAAH1FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBjaGFuZ2VzIGEgcGxhbidzIGdyYWNlIHdpbmRvdyAoIzMxMikuIE9ubHkgbmV3Cm1hbmRhdGVzIG9wZW5lZCBhZnRlciB0aGUgY2hhbmdlIGNhcnJ5IHRoZSBuZXcgd2luZG93LgAAAAAAAAAAAAASUGxhbkdyYWNlUGVyaW9kU2V0AAAAAAABAAAAFXBsYW5fZ3JhY2VfcGVyaW9kX3NldAAAAAAAAAQAAAAZTWVyY2hhbnQgb3duaW5nIHRoZSBwbGFuLgAAAAAAAAhtZXJj" +
        "aGFudAAAABMAAAABAAAAKklEIG9mIHRoZSBwbGFuIHdob3NlIGdyYWNlIHdpbmRvdyBjaGFuZ2VkLgAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAA1R3JhY2Ugd2luZG93IGluIHNlY29uZHMuIGAwYCBkaXNhYmxlcyB0aGUgZ3JhY2Ugdmlldy4AAAAAAAARZ3JhY2VfcGVyaW9kX3NlY3MAAAAAAAAGAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAH" +
        "dmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAHtFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBjaGFuZ2VzIGEgcGxhbidzIGZyZWUgdHJpYWwgbGVuZ3RoICgjMjE3KS4gT25seQptYW5kYXRlcyBvcGVuZWQgYWZ0ZXIgdGhlIGNoYW5nZSBnZXQgdGhlIG5ldyB0cmlhbC4AAAAAAAAAABJQbGFuVHJpYWxQZXJpb2RTZXQAAAAAAAEAAAAVcGxhbl90cmlhbF9wZXJpb2Rfc2V0AAAAAAAABAAAABxNZXJjaGFudCB0aGF0IG93bnMgdGhlIHBsYW4uAAAACG1lcmNoYW50" +
        "AAAAEwAAAAEAAAAgUGxhbiB3aG9zZSB0cmlhbCBsZW5ndGggY2hhbmdlZC4AAAAHcGxhbl9pZAAAAAAGAAAAAQAAADlOZXcgZnJlZSB0cmlhbCBsZW5ndGggaW4gc2Vjb25kcy4gYDBgIGRpc2FibGVzIHRoZSB0cmlhbC4AAAAAAAARdHJpYWxfcGVyaW9kX3NlY3MAAAAAAAAGAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAE" +
        "AAAAAAAAAAI=",
        "AAAABQAAANBFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwdWJsaXNoZXMgb3IgcmVwbGFjZXMgYSBwbGFuJ3MgbWV0YWRhdGEgaGFzaGVzCigjNDc0KSwgY2FycnlpbmcgdGhlIGNvbXBsZXRlIG5ldyBzZXQgc28gYW4gaW5kZXhlciBuZWVkcyBubyBmb2xsb3ctdXAKcmVhZC4gQSBgTm9uZWAgaGFzaCBtZWFucyB0aGF0IHBpZWNlIG9mIG1ldGFkYXRhIGlzIG5vdCBwdWJsaXNoZWQuAAAAAAAAABNQbGFuTWV0YWRhdGFVcGRh" +
        "dGVkAAAAAAEAAAAVcGxhbl9tZXRhZGF0YV91cGRhdGVkAAAAAAAABgAAABxNZXJjaGFudCB0aGF0IG93bnMgdGhlIHBsYW4uAAAACG1lcmNoYW50AAAAEwAAAAEAAAAcUGxhbiB3aG9zZSBtZXRhZGF0YSBjaGFuZ2VkLgAAAAdwbGFuX2lkAAAAAAYAAAABAAAAMVNIQS0yNTYgb2YgdGhlIHBsYW4ncyBkaXNwbGF5IG5hbWUsIGlmIHB1Ymxpc2hlZC4AAAAAAAAJbmFtZV9oYXNoAAAAAAAD6AAAA+4AAAAgAAAAAAAAADBTSEEt" +
        "MjU2IG9mIHRoZSBwbGFuJ3MgZGVzY3JpcHRpb24sIGlmIHB1Ymxpc2hlZC4AAAAQZGVzY3JpcHRpb25faGFzaAAAA+gAAAPuAAAAIAAAAAAAAAAqU0hBLTI1NiBvZiB0aGUgcGxhbidzIGltYWdlLCBpZiBwdWJsaXNoZWQuAAAAAAAKaW1hZ2VfaGFzaAAAAAAD6AAAA+4AAAAgAAAAAAAAADlMYXlvdXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAE" +
        "AAAAAAAAAAI=",
        "AAAABQAAAM9FbWl0dGVkIHdoZW4gYSBwbGFuIHRlbXBsYXRlIGlzIGNyZWF0ZWQgKCM0NzApLCBpbmNsdWRpbmcgdGhlIG1vbnRobHksCnF1YXJ0ZXJseSBhbmQgYW5udWFsIHRlbXBsYXRlcyBldmVyeSBuZXcgZGVwbG95bWVudCBzdGFydHMgd2l0aC4gVGVtcGxhdGVzCmFyZSBpbW11dGFibGUsIHNvIHRoaXMgaXMgdGhlIG9ubHkgZXZlbnQgYSB0ZW1wbGF0ZSBldmVyIGhhcy4AAAAAAAAAABNQbGFuVGVtcGxhdGVDcmVh" +
        "dGVkAAAAAAEAAAAVcGxhbl90ZW1wbGF0ZV9jcmVhdGVkAAAAAAAABwAAACBBZG1pbiB0aGF0IGNyZWF0ZWQgdGhlIHRlbXBsYXRlLgAAAAVhZG1pbgAAAAAAABMAAAABAAAAHElEIGFzc2lnbmVkIHRvIHRoZSB0ZW1wbGF0ZS4AAAALdGVtcGxhdGVfaWQAAAAABgAAAAEAAAA2RGlzcGxheSBuYW1lIGdpdmVuIHRvIHBsYW5zIGNyZWF0ZWQgZnJvbSB0aGUgdGVtcGxhdGUuAAAAAAAEbmFtZQAAABAAAAAAAAAAN1Nob3J0IHN1" +
        "bW1hcnkgZ2l2ZW4gdG8gcGxhbnMgY3JlYXRlZCBmcm9tIHRoZSB0ZW1wbGF0ZS4AAAAAC2Rlc2NyaXB0aW9uAAAAABAAAAAAAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAGcGVyaW9kAAAAAAAGAAAAAAAAADFLZWVwZXIgdGlwIGluIGJhc2lzIHBvaW50cyBvZiB0aGUgbWVyY2hhbnQgc2hhcmUuAAAAAAAACmtlZXBlcl9icHMAAAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNl" +
        "ZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAEtFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBhbGxvd3Mgb3IgZm9yYmlkcyBwYXJ0aWFsIGNoYXJnZXMgb24gYSBwbGFuICgjNDI5KS4AAAAAAAAAABRQbGFuUGFydGlhbENoYXJnZVNldAAAAAEAAAAXcGxhbl9wYXJ0aWFsX2NoYXJnZV9zZXQAAAAABAAAABxNZXJjaGFudCB0aGF0IG93bnMgdGhlIHBsYW4uAAAACG1lcmNoYW50AAAAEwAAAAEAAAAbUGxhbiB3aG9zZSBzZXR0aW5nIGNoYW5nZWQuAAAAAAdwbGFu" +
        "X2lkAAAAAAYAAAABAAAAOVdoZXRoZXIgYSBjaGFyZ2UgbWF5IHNldHRsZSBmb3IgbGVzcyB0aGFuIHRoZSBmdWxsIHByaWNlLgAAAAAAABRhbGxvd19wYXJ0aWFsX2NoYXJnZQAAAAEAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAMFFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBzZXRzLCBjaGFuZ2VzIG9yIHJlbW92ZXMgYSBwbGFuJ3Mgc2VhdCBjYXAgKCMyMTQpLgpPbmx5IHNpZ24tdXBzIGFmdGVyIHRoZSBjaGFuZ2UgYXJlIGNoZWNrZWQgYWdhaW5zdCB0aGUgbmV3IGNhcDsgbWFuZGF0ZXMKdGhhdCBhcmUgYWxyZWFkeSBvcGVuIGFyZSBuZXZlciBjbG9zZWQgYnkgaXQuAAAAAAAAAAAAABVQbGFuTWF4U3Vic2NyaWJlcnNTZXQAAAAAAAAB" +
        "AAAAGHBsYW5fbWF4X3N1YnNjcmliZXJzX3NldAAAAAQAAAAcTWVyY2hhbnQgdGhhdCBvd25zIHRoZSBwbGFuLgAAAAhtZXJjaGFudAAAABMAAAABAAAAHFBsYW4gd2hvc2Ugc2VhdCBjYXAgY2hhbmdlZC4AAAAHcGxhbl9pZAAAAAAGAAAAAQAAADxNb3N0IG1hbmRhdGVzIHRoYXQgbWF5IGJlIG9wZW4gYXQgb25jZS4gYDBgIG1lYW5zIHVubGltaXRlZC4AAAAPbWF4X3N1YnNjcmliZXJzAAAAAAQAAAAAAAAAOUxheW91dCB2" +
        "ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAIdFbWl0dGVkIHdoZW4gYSBwbGFuJ3MgY3VycmVudCBvd25lciBwcm9wb3NlcyB0cmFuc2ZlcnJpbmcgaXQgdG8gYSBuZXcgb3duZXIuClRoZSB0cmFuc2ZlciB0YWtlcyBlZmZlY3Qgb25seSBvbmNlIHRoZSBuZXcgb3duZXIgYWNjZXB0cy4AAAAAAAAAABVQbGFuT3duZXJzaGlwUHJvcG9zZWQAAAAAAAABAAAAF3BsYW5fb3duZXJzaGlwX3Byb3Bvc2VkAAAAAAQAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAA" +
        "AAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAACW5ld19vd25lcgAAAAAAABMAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAI9FbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBjaGFuZ2VzIGhvdyBtYW55IGxlZGdlcnMgYmVmb3JlIGEgY2hhcmdlIGZhbGxzIGR1ZQpzdWJzY3JpYmVycyBvbiB0aGUgcGxhbiBtYXkgYmUgbm90aWZpZWQgKCM0MzcpLiAwIHR1cm5zIG5vdGljZXMgb2ZmLgAAAAAAAAAAFlBsYW5QcmVDaGFyZ2VOb3RpY2VTZXQAAAAAAAEAAAAacGxhbl9wcmVfY2hhcmdlX25vdGljZV9zZXQAAAAAAAQAAAAcTWVyY2hhbnQgdGhh" +
        "dCBvd25zIHRoZSBwbGFuLgAAAAhtZXJjaGFudAAAABMAAAABAAAAIVBsYW4gd2hvc2Ugbm90aWNlIHdpbmRvdyBjaGFuZ2VkLgAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAANE5ldyBub3RpY2Ugd2luZG93IGluIGxlZGdlcnMgKGFib3V0IDUgc2Vjb25kcyBlYWNoKS4AAAAZcHJlX2NoYXJnZV9ub3RpY2VfbGVkZ2VycwAAAAAAAAQAAAAAAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NI" +
        "RU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAFRFbWl0dGVkIHdoZW4gYSBwbGFuIGlzIHRyYW5zZmVycmVkIGFzIHBhcnQgb2YgYSBjYXRhbG9ndWUgb3duZXJzaGlwCmhhbmRvdmVyICgjMjE5KS4AAAAAAAAAF01lcmNoYW50UGxhblRyYW5zZmVycmVkAAAAAAEAAAAZbWVyY2hhbnRfcGxhbl90cmFuc2ZlcnJlZAAAAAAAAAQAAAApTWVyY2hhbnQgd2hvc2UgcGxhbiBpcyBiZWluZyB0cmFuc2ZlcnJlZC4AAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAABdQbGFu" +
        "IGJlaW5nIHRyYW5zZmVycmVkLgAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAABZOZXcgb3duZXIgb2YgdGhlIHBsYW4uAAAAAAAJbmV3X293bmVyAAAAAAAAEwAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBldmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAALVFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwYXVzZXMgb3IgcmVzdW1lcyBjaGFyZ2luZyBmb3Igb25lIHBsYW4gKCMzMTUpLgpFdmVyeSBtYW5kYXRlIGFnYWluc3QgdGhlIHBsYW4gaXMgYWZmZWN0ZWQ7IHRoZSBwbGFuIGl0c2VsZiBzdGF5cyBhY3RpdmUgYW5kCmtlZXBzIGFjY2VwdGluZyBuZXcgc3Vic2NyaWJlcnMuAAAAAAAAAAAAABhQbGFuQ2hhcmdlc1BhdXNlZENoYW5nZWQAAAABAAAAG3BsYW5fY2hh" +
        "cmdlc19wYXVzZWRfY2hhbmdlZAAAAAAEAAAAGU1lcmNoYW50IG93bmluZyB0aGUgcGxhbi4AAAAAAAAIbWVyY2hhbnQAAAATAAAAAQAAACtJRCBvZiB0aGUgcGxhbiB3aG9zZSBjaGFyZ2Ugc3RhdHVzIGNoYW5nZWQuAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAPVdoZXRoZXIgY2hhcmdpbmcgaXMgbm93IHBhdXNlZCAoYHRydWVgKSBvciByZXN1bWVkIChgZmFsc2VgKS4AAAAAAAAGcGF1c2VkAAAAAAABAAAAAAAAADlMYXlv" +
        "dXQgdmVyc2lvbiBvZiB0aGlzIGV2ZW50LCBzZWUgYEVWRU5UX1NDSEVNQV9WRVJTSU9OYC4AAAAAAAAHdmVyc2lvbgAAAAAEAAAAAAAAAAI=",
        "AAAABQAAADRFbWl0dGVkIHdoZW4gYSBwbGFuJ3MgbWluaW11bSBjb21taXRtZW50IGlzIGNoYW5nZWQuAAAAAAAAABhQbGFuTWluaW11bUNvbW1pdG1lbnRTZXQAAAABAAAAG3BsYW5fbWluaW11bV9jb21taXRtZW50X3NldAAAAAAEAAAAAAAAAAhtZXJjaGFudAAAABMAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAA9taW5pbXVtX3BlcmlvZHMAAAAABAAAAAAAAAA5TGF5b3V0IHZlcnNpb24gb2YgdGhpcyBl" +
        "dmVudCwgc2VlIGBFVkVOVF9TQ0hFTUFfVkVSU0lPTmAuAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAABQAAALNFbWl0dGVkIHdoZW4gYSBtZXJjaGFudCBwcm9wb3NlcyB0cmFuc2ZlcnJpbmcgdGhlaXIgZW50aXJlIGNhdGFsb2d1ZSB0byBhCm5ldyBvd25lciAoIzIxOSkuIFRoZSB0cmFuc2ZlciB0YWtlcyBlZmZlY3Qgb25seSBvbmNlIHRoZSBuZXcgb3duZXIKYWNjZXB0cyB3aXRoIGBhY2NlcHRfbWVyY2hhbnRfb3duZXJgLgAAAAAAAAAAGU1lcmNoYW50T3duZXJzaGlwUHJvcG9zZWQAAAAAAAABAAAAG21lcmNoYW50" +
        "X293bmVyc2hpcF9wcm9wb3NlZAAAAAADAAAAIE1lcmNoYW50IHByb3Bvc2luZyB0aGUgdHJhbnNmZXIuAAAACG1lcmNoYW50AAAAEwAAAAEAAAAwUHJvcG9zZWQgbmV3IG93bmVyIG9mIGFsbCBvZiBgbWVyY2hhbnRgJ3MgcGxhbnMuAAAACW5ld19vd25lcgAAAAAAABMAAAABAAAAOUxheW91dCB2ZXJzaW9uIG9mIHRoaXMgZXZlbnQsIHNlZSBgRVZFTlRfU0NIRU1BX1ZFUlNJT05gLgAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAA" +
        "AAAAAg==",
        "AAAAAAAAACZBZGRyZXNzIG9mIHRoZSBjb250cmFjdCBhZG1pbmlzdHJhdG9yLgAAAAAABWFkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAZoZWFsdGgAAAAAAAAAAAABAAAH0AAAAA5Db250cmFjdEhlYWx0aAAA",
        "AAAAAAAAADhgbWVyY2hhbnRgJ3Mgc2VsZi1kZWNsYXJlZCBwcm9maWxlLCBpZiBvbmUgaGFzIGJlZW4gc2V0LgAAAAdwcm9maWxlAAAAAAEAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAPpAAAH0AAAAAdQcm9maWxlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAMRUaGlzIGNvbnRyYWN0J3MgbmFtZSBhbmQgdmVyc2lvbiwgYXMgYG5hbWVAc2VtdmVyYCwgZm9yIGV4YW1wbGUKYHBheWZsb3ctcGxhbi1yZWdpc3RyeUAxLjAuMGAuIEJvdGggcGFydHMgY29tZSBmcm9tIENhcmdvIGF0IGNvbXBpbGUKdGltZSAoIzQyMykuIFtgQ29udHJhY3RIZWFsdGg6OnZlcnNpb25gXSBzdGF5cyB0aGUgYmFyZSBzZW12ZXIuAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAQ",
        "AAAAAAAAAtlMb29rIHVwIGEgcHVibGlzaGVkIHBsYW4gYnkgaXRzIHVuaXF1ZSBJRC4KClJlYWRpbmcgYSBwbGFuIGFsc28gcmVmcmVzaGVzIGl0cyBUVEwgKCMyNDcpLiBBIHBsYW4gdGhhdCBpcyB1c2VkIGJ5CmV2ZXJ5IGNoYXJnZSBidXQgbmV2ZXIgZWRpdGVkIGlzIHN0aWxsIGEgaG90IGtleTsgbGVhdmluZyBpdHMgcmVudAp1bmNoYW5nZWQgdW50aWwgdGhlIG5leHQgd3JpdGUgd291bGQgbGV0IGl0IGV4cGlyZSB3" +
        "aGlsZSBtYW5kYXRlcwphcmUgb3BlbiBhZ2FpbnN0IGl0LiBUaGUgYnVtcCBpcyBjb25kaXRpb25hbDogYW4gZW50cnkgYWxyZWFkeSBwYXN0CnRoZSB0aHJlc2hvbGQga2VlcHMgaXRzIFRUTCBleGFjdGx5IGFzIGl0IHdhcy4KClRoZSBmaXJzdCBzdWNjZXNzZnVsIHJlYWQgYXQgb3IgYWZ0ZXIgdGhlIHBsYW4ncyBleHBpcnkgbGVkZ2VyCmFsc28gZW1pdHMgW2BQbGFuRXhwaXJlZGBdLCBvbmNlIHBlciBleHBpcnkgKCM0" +
        "NzkpLiBObyB0cmFuc2FjdGlvbgptYXJrcyB0aGUgZXhwaXJ5IGl0c2VsZiwgc28gdGhlIGFubm91bmNlbWVudCByaWRlcyBvbiB0aGlzIHJlYWQ6CmEgc3Vic2NyaWJlIGF0dGVtcHQgYWdhaW5zdCB0aGUgZXhwaXJlZCBwbGFuIHJlYWRzIHRoZSBwbGFuLCB0aGVuCmZhaWxzIGFuZCByb2xscyBiYWNrLCBhbm5vdW5jZW1lbnQgaW5jbHVkZWQsIHNvIHRoZSBldmVudCBmaXJlcwpvbiB0aGUgZmlyc3QgYWNjZXNzIHRoYXQg" +
        "c3VjY2VlZHMgaW5zdGVhZC4AAAAAAAAIZ2V0X3BsYW4AAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAEUGxhbgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAALxUaGUgZGlzY292ZXJ5IHRhZ3MgYSBtZXJjaGFudCBhdHRhY2hlZCB0byBhIHBsYW4uIFJlYWRzIHRoZSBzYW1lCmxpc3QgYXMgYGdldF9wbGFuKHBsYW5faWQpLmNhdGVnb3JpZXNgLgoKIyBBdXRoCk5vbmUuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LgAAAAlwbGFuX3RhZ3MAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAB" +
        "AAAD6QAAA+oAAAAQAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAr5MaXN0aW5nIHJvd3MgZm9yIGV2ZXJ5IHBsYW4sIG9sZGVzdCBmaXJzdCwgb3B0aW9uYWxseSBmaWx0ZXJlZCBieQpjYXRlZ29yeSB0YWcgKCM0MzQpLgoKU2NhbnMgdGhlIHBsYW4gSURzIGBzdGFydF9pZCAuLiBzdGFydF9pZCArIG1pbihsaW1pdCwgTUFYX1BBR0UpYAooSURzIHN0YXJ0IGF0IDE7IGEgYHN0YXJ0X2lkYCBvZiAwIGlzIHJlYWQgYXMgMSkgYW5kIHJldHVybnMgYSByb3cKZm9yIGVhY2ggZXhp" +
        "c3RpbmcgcGxhbiBpbiB0aGF0IHdpbmRvdyB3aG9zZSBgY2F0ZWdvcmllc2AgY29udGFpbgpgY2F0ZWdvcnlgLCBvciBmb3IgZXZlcnkgcGxhbiB3aGVuIGBjYXRlZ29yeWAgaXMgYE5vbmVgLiBNYXRjaGluZwppcyBleGFjdCBhbmQgY2FzZS1zZW5zaXRpdmUuIEJlY2F1c2UgdGhlIHdpbmRvdyBpcyBhIHJhbmdlIG9mIElEcywKYSBmaWx0ZXJlZCBwYWdlIGNhbiBob2xkIGZld2VyIHJvd3MgdGhhbiBgbGltaXRgLCBvciBu" +
        "b25lOiBwYWdlCm9uIGJ5IGNhbGxpbmcgYWdhaW4gd2l0aCBgc3RhcnRfaWQgKyBtaW4obGltaXQsIE1BWF9QQUdFKWAgdW50aWwKdGhhdCByZWFjaGVzIFtgUGxhblJlZ2lzdHJ5OjpuZXh0X3BsYW5faWRgXS4gRWFjaCBjYWxsIHJlYWRzIGF0Cm1vc3QgW2BNQVhfUEFHRWBdIHBsYW4gZW50cmllcy4gSW5hY3RpdmUgcGxhbnMgYXJlIGluY2x1ZGVkOyBjaGVjawp0aGUgcm93J3MgYGFjdGl2ZWAgZmxhZy4AAAAAAApsaXN0" +
        "X3BsYW5zAAAAAAADAAAAAAAAAAhzdGFydF9pZAAAAAYAAAAAAAAABWxpbWl0AAAAAAAABAAAAAAAAAAIY2F0ZWdvcnkAAAPoAAAAEAAAAAEAAAPqAAAH0AAAAAtQbGFuTGlzdGluZwA=",
        "AAAAAAAABABQdWJsaXNoIGEgbmV3IHBsYW4uIE9ubHkgdGhlIG1lcmNoYW50IG1heSBwdWJsaXNoIHBsYW5zIGluIGl0cyBvd24gbmFtZS4KCmBrZWVwZXJfYnBzYCBpcyB0aGUgc2hhcmUgb2YgZWFjaCBjaGFyZ2UgcGFpZCB0byB3aG9ldmVyIHNldHRsZXMgaXQsCnRha2VuIG91dCBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZSwgY2FwcGVkIGF0IGBNQVhfS0VFUEVSX0JQU2AuIEl0IGlzCnBhcnQgb2YgdGhlIHBsYW4ncyBp" +
        "bW11dGFibGUgdGVybXM6IGEgbWFuZGF0ZSBvcGVuZWQgYWdhaW5zdCB0aGlzIHBsYW4Ka2VlcHMgdGhlIHRpcCBpdCB3YXMgb3BlbmVkIHdpdGgsIHNvIHJhaXNpbmcgdGhlIHRpcCBsYXRlciBjYW5ub3QgdGFrZQptb25leSBmcm9tIGFuIGV4aXN0aW5nIHN1YnNjcmliZXIgb3IgbWVyY2hhbnQuCgpgdGVybXNfdXJpYCBsaW5rcyB0byB0aGUgcGxhbidzIGRlc2NyaXB0aW9uIGFuZCB0ZXJtcyBvZiBzZXJ2aWNlLCBzbyBh" +
        "CnN1YnNjcmliZXIgY2FuIHJlYWQgd2hhdCB0aGV5IGFyZSBhZ3JlZWluZyB0byBiZWZvcmUgb3BlbmluZyBhCm1hbmRhdGUuIEl0IG1heSBiZSBlbXB0eSwgaXMgY2FwcGVkIGF0IGBNQVhfVEVSTVNfTEVOYCBieXRlcywgYW5kIGlzCnNlbGYtZGVjbGFyZWQgYnkgdGhlIG1lcmNoYW50OiB0aGUgY29udHJhY3QgZG9lcyBub3QgZmV0Y2ggb3IgdmVyaWZ5IGl0LgoKQSBwbGFuIHB1Ymxpc2hlZCBoZXJlIHN0YXJ0cyB3aXRo" +
        "IG5vIGNhdGVnb3J5IHRhZ3M7IGFkZCB0aGVtIHdpdGgKW2BQbGFuUmVnaXN0cnk6OnNldF9wbGFuX2NhdGVnb3JpZXNgXSwgb3IgcHVibGlzaCB0aHJvdWdoCmBjcmVhdGVfcGxhbnNgLCB3aG9zZSBgUGxhblBhcmFtc2AgY2FycnkgdGhlbSAoIzQzNCkuCgpgcmV0cnlfd2luZG93X2xlZGdlcnNgIGlzIGhvdyBsb25nIGEgZmFpbGVkIGNoYXJnZSBtYXkgYmUgcmV0cmllZApiZWZvcmUgdGhlIHN1YnNjcmlwdGlvbiBjb250" +
        "cmFjdCBhbGxvd3MgdGhlIGZhaWx1cmUgdG8gYmUgbWFya2VkCigjMzQzKS4gSXQgaXMgZnJvemVuIGludG8gZWFjaCBtYW5kAAAAC2NyZWF0ZV9wbGFuAAAAAA4AAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAPYWNjZXB0ZWRfdG9rZW5zAAAAA+oAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAAEbmFtZQAAABAAAAAAAAAAC2Rlc2NyaXB0aW9uAAAAABAAAAAAAAAACmtlZXBlcl9i" +
        "cHMAAAAAAAQAAAAAAAAACGNhdGVnb3J5AAAAEQAAAAAAAAAJdGVybXNfdXJpAAAAAAAAEAAAAAAAAAAPYXZhaWxhYmxlX3VudGlsAAAAAAYAAAAAAAAADHJlZmVycmFsX2JwcwAAAAQAAAAAAAAABnBheW91dAAAAAAD6AAAABMAAAAAAAAAD21heF9zdWJzY3JpYmVycwAAAAAEAAAAAAAAABRyZXRyeV93aW5kb3dfbGVkZ2VycwAAA+gAAAAEAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABQZXJtYW5lbnRseSBkZWxldGUgYSBwbGFuIGFuZCBjYW5jZWwgdGhlIG1hbmRhdGVzIG9wZW4gYWdhaW5zdCBpdAooIzQyOCkuCgpUaGUgcGxhbiByZWNvcmQgYW5kIGl0cyBzZXR0aW5ncyBhcmUgcmVtb3ZlZCwgc28gZnJvbSB0aGlzIGNhbGwgb24Kbm9ib2R5IGNhbiBzdWJzY3JpYmUgdG8gaXQgYW5kIG5vIG1hbmRhdGUgb24gaXQgY2FuIGJlIGNoYXJnZWQuIFRoZQpzdWJzY3JpcHRpb24gY29udHJhY3Qg" +
        "dGhlbiBjYW5jZWxzIHRoZSBmaXJzdCBwYWdlIG9mIHRoZSBwbGFuJ3MKbWFuZGF0ZXMgaW4gdGhlIHNhbWUgdHJhbnNhY3Rpb24uIEEgcGxhbiB3aXRoIG1vcmUgbWFuZGF0ZXMgdGhhbgpmaXQgaW4gb25lIHRyYW5zYWN0aW9uIHJldHVybnMgYSBub24temVybyBjb3VudDogYW55b25lIG1heSBmaW5pc2gKdGhlIGpvYiB3aXRoIHRoZSBzdWJzY3JpcHRpb24gY29udHJhY3QncwpgY2FuY2VsX2RlbGV0ZWRfcGxhbl9wYWdl" +
        "YCwgY2FsbGVkIHVudGlsIGl0IHJldHVybnMgMC4KClBsYW4gSURzIGFyZSBuZXZlciByZXVzZWQuIGB0b2tlbl9wbGFuc2AgYW5kIGBsaXN0X3BsYW5zX2J5X3Rva2VuYAptYXkgc3RpbGwgcmV0dXJuIGEgZGVsZXRlZCBwbGFuJ3MgSUQ7IGBnZXRfcGxhbmAgcmVwb3J0cyBpdCBhcwptaXNzaW5nIGFuZCB0aGUgbGlzdGluZyB2aWV3cyBza2lwIGl0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVy" +
        "Y2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuRGVsZXRlZGBdLiBUaGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IGVtaXRzIG9uZQpgTWFuZGF0ZUNhbmNlbGxlZGAgd2l0aCByZWFzb24gYHBsYW5fZGVsZXRlZGAgcGVyIG1hbmRhdGUuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LApbYEVycm9yOjpOb3RQbGFuT3duZXJgXSBpZiBgbWVyY2hh" +
        "bnRgIGRvZXMgbm90IG93biBpdCwKW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBzdWJzY3JpcHRpb24gY29udHJhAAAAC2RlbGV0ZV9wbGFuAAAAAAIAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAADBBbGlhcyBmb3IgW2BQbGFuUmVnaXN0cnk6OnBsYW5fY2hhcmdlc19wYXVzZWRgXS4AAAALcGxhbl9wYXVzZWQAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAABAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAelTZXQgb3IgcmVwbGFjZSBgbWVyY2hhbnRgJ3Mgc2VsZi1kZWNsYXJlZCBwcm9maWxlOiBhIGRpc3BsYXkgbmFtZSBhbmQgYQpVUkwgKHdlYnNpdGUgb3IgdGVybXMpLiBUaGUgcHJvZmlsZSBpcyBub3QgdmVyaWZpZWQgYnkgdGhlIGNvbnRyYWN0OwpzdWJzY3JpYmVycyBzaG91bGQgdHJlYXQgaXQgYXMgYSBjbGFpbSB0aGUgbWVyY2hhbnQgbWFrZXMgYWJvdXQgaXRzZWxmLgpPbmx5IHRoZSBtZXJjaGFudCBt" +
        "YXkgc2V0IGl0cyBvd24gcHJvZmlsZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG1lcmNoYW50YC4KCiMgRXZlbnRzCkVtaXRzIFtgUHJvZmlsZVVwZGF0ZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UHJvZmlsZU5hbWVUb29Mb25nYF0gaWYgYG5hbWVgIGV4Y2VlZHMgW2BNQVhfTkFNRV9MRU5gXSwgb3IKW2BFcnJvcjo6UHJvZmlsZVVybFRvb0xvbmdgXSBpZiBgdXJsYCBleGNlZWRz" +
        "IFtgTUFYX1VSTF9MRU5gXS4AAAAAAAALc2V0X3Byb2ZpbGUAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAARuYW1lAAAAEAAAAAAAAAADdXJsAAAAABAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAHtJZHMgb2YgdGhlIHBsYW5zIGFjY2VwdGluZyBgdG9rZW5gLCBvbGRlc3QgZmlyc3QsIHN0YXJ0aW5nIGF0CnBvc2l0aW9uIGBzdGFydGAuIFJldHVybnMgYXQgbW9zdCBgbWluKGxpbWl0LCBNQVhfUEFHRSlgIGlkcy4AAAAAC3Rva2VuX3BsYW5zAAAAAAMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6gAAAAY=",
        "AAAAAAAAAbpBY2NlcHQgYSBwZW5kaW5nIGFkbWluIGhhbmRvdmVyICgjMjM4KS4gU3RlcCB0d28gb2YgdGhlIGhhbmRzaGFrZToKb25seSB0aGUgYWRkcmVzcyB0aGUgY3VycmVudCBhZG1pbiBwcm9wb3NlZCBtYXkgYWNjZXB0LCBhbmQgdGhlCnJvbGUgbW92ZXMgb25seSB3aGVuIGl0IGRvZXMuIFRoZSBwZW5kaW5nIHByb3Bvc2FsIGlzIGNvbnN1bWVkLCBzbwphIHNlY29uZCBhY2NlcHQgYnkgdGhlIHNhbWUgYWRkcmVz" +
        "cyBmYWlscy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG5ld19hZG1pbmAuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBlbmRpbmdBZG1pbk5vdEZvdW5kYF0gaWYgbm8gaGFuZG92ZXIgaXMgcGVuZGluZywKb3IgW2BFcnJvcjo6Tm90UGVuZGluZ0FkbWluYF0gaWYgYG5ld19hZG1pbmAgaXMgbm90IHRoZSBwcm9wb3NlZApzdWNjZXNzb3IuAAAAAAAMYWNjZXB0X2FkbWluAAAAAQAAAAAAAAAJ" +
        "bmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA7pQdWJsaXNoIHNldmVyYWwgcGxhbnMgaW4gb25lIHRyYW5zYWN0aW9uLgoKRXZlcnkgcGxhbiBpcyB2YWxpZGF0ZWQgYmVmb3JlIGFueSBpcyB3cml0dGVuLCBzbyBhIGJhdGNoIHRoYXQKY29udGFpbnMgb25lIGludmFsaWQgcGxhbiBjcmVhdGVzIG5vbmUgb2YgdGhlbS4gSURzIGFyZSBhbGxvY2F0ZWQKc2VxdWVudGlhbGx5IGluIHJlcXVlc3Qgb3JkZXIsIGV4YWN0bHkgYXMgaWYgZWFjaCBwbGFuIGhhZCBi" +
        "ZWVuCnB1Ymxpc2hlZCB3aXRoIGBjcmVhdGVfcGxhbmAuCgpUaGUgYmF0Y2ggaXMgY2FwcGVkIGF0IFtgTUFYX0JBVENIX1BMQU5TYF0gcGxhbnMgdG8gc3RheSBpbnNpZGUKU29yb2JhbidzIHBlci10cmFuc2FjdGlvbiByZXNvdXJjZSBsaW1pdHMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuIFRoZSBzYW1lIG1lcmNoYW50IG93bnMgZXZlcnkKcGxhbiBpbiB0aGUgYmF0Y2guCgoj" +
        "IEV2ZW50cwpFbWl0cyBvbmUgW2BQbGFuQ3JlYXRlZGBdIHBlciBwbGFuIChmb2xsb3dlZCBieSBhCltgUGxhbkNhdGVnb3JpZXNTZXRgXSBmb3IgZWFjaCBwbGFuIHB1Ymxpc2hlZCB3aXRoIGNhdGVnb3J5IHRhZ3MpLAp0aGVuIG9uZSBbYFBsYW5zQ3JlYXRlZGBdIHN1bW1hcmlzaW5nIHRoZSBiYXRjaC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6RW1wdHlCYXRjaGBdIGlmIGBwbGFuc2AgaXMgZW1wdHksCltgRXJy" +
        "b3I6OkJhdGNoVG9vTGFyZ2VgXSBpZiBpdCBob2xkcyBtb3JlIHRoYW4gW2BNQVhfQkFUQ0hfUExBTlNgXQpwbGFucywgW2BFcnJvcjo6UGxhbklkT3ZlcmZsb3dgXSBpZiB0aGUgYmF0Y2ggd291bGQgY2FycnkgdGhlIHBsYW4KSUQgY291bnRlciBwYXN0IGB1NjQ6Ok1BWGAsIGFuZCBvdGhlcndpc2UgdGhlIHNhbWUgdmFsaWRhdGlvbiBlcnJvcnMKYXMgYGNyZWF0ZV9wbGFuYCBmb3IgdGhlIGZpcnN0IGludmFsaWQgcGxh" +
        "bi4AAAAAAAxjcmVhdGVfcGxhbnMAAAACAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABXBsYW5zAAAAAAAD6gAAB9AAAAAKUGxhblBhcmFtcwAAAAAAAQAAA+kAAAPqAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIRUaGUgaWQgdGhlIG5leHQgcHVibGlzaGVkIHBsYW4gd2lsbCBnZXQuIFBsYW5zIGFyZSBudW1iZXJlZCBmcm9tIDEsIHNvCmBuZXh0X3BsYW5faWQoKSAtIDFgIGlzIHRoZSBudW1iZXIgb2YgcGxhbnMgcHVibGlzaGVkIHNvIGZhci4AAAAMbmV4dF9wbGFuX2lkAAAAAAAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAT9XaGV0aGVyIGBwbGFuX2lkYCdzIGV4cGlyeSBsZWRnZXIgaGFzIGJlZW4gcmVhY2hlZCAoIzQ3OSk6IHRoZQpwbGFuIGFjY2VwdHMgbm8gbmV3IHN1YnNjcmliZXJzLCB0aG91Z2ggbWFuZGF0ZXMgb3BlbmVkIGJlZm9yZQp0aGUgZXhwaXJ5IGtlZXAgY2hhcmdpbmcuIFJlYWRpbmcgdGhpcyBkb2VzIG5vdCBlbWl0CltgUGxhbkV4cGlyZWRgXTsgdGhlIGFubm91bmNlbWVudCByaWRlcyBvbiBbYFBsYW5SZWdp" +
        "c3RyeTo6Z2V0X3BsYW5gXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAxwbGFuX2V4cGlyZWQAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAQNBIHBsYW4ncyBwcm90b2NvbCBmZWUgb3ZlcnJpZGUgaW4gYmFzaXMgcG9pbnRzICgjMjI0KSwgb3IgYE5vbmVgCndoZW4gdGhlIHBsYW4gdXNlcyB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0J3MgZ2xvYmFsIGZlZS4gQQpgU29tZSgwKWAgaXMgYSByZWFsIG92ZXJyaWRlOiBuZXcgbWFuZGF0ZXMgcGF5IG5vIHByb3RvY29sIGZlZS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0g" +
        "aWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAxwbGFuX2ZlZV9icHMAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAA+gAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAARFSZXBsYWNlIHRoaXMgY29udHJhY3QncyB3YXNtIHdpdGggY29kZSBhdCBgbmV3X3dhc21faGFzaGAuIE9ubHkgdGhlCmFkbWluIG1heSB1cGdyYWRlOyBwZXJzaXN0ZW50IHN0YXRlIGlzIHVudG91Y2hlZC4gKEZyb20gIzE1OC4pCgpSZWNvcmRzIHRoZSB1cGdyYWRlIGluIHRoZSBjb250cmFjdCdzIHVwZ3JhZGUgaGlzdG9yeSwgd2hpY2ggY2FuIGJlCnF1ZXJpZWQgdmlhIGB1cGdyYWRlX2hpc3RvcnlgIGZv" +
        "ciB0cmFuc3BhcmVuY3kuCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAMdXBncmFkZV93YXNtAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAhdSdW5zIG9uY2UsIGluIHRoZSBzYW1lIHRyYW5zYWN0aW9uIHRoYXQgZGVwbG95cyB0aGUgY29udHJhY3QuIFdpdGggYQpzZXBhcmF0ZSBgaW5pdGlhbGl6ZWAgY2FsbCwgYW55b25lIHdhdGNoaW5nIHRoZSBsZWRnZXIgY291bGQgY2FsbCBpdApiZXR3ZWVuIHRoZSBkZXBsb3kgYW5kIHRoZSBvd25lcidzIG93biBjYWxsIGFuZCBtYWtlIHRoZW1zZWx2ZXMgYWRtaW4uCgpBbHNvIGNyZWF0ZXMgdGhlIGJ1aWx0" +
        "LWluIHBsYW4gdGVtcGxhdGVzICgjNDcwKToKW2BURU1QTEFURV9NT05USExZYF0sIFtgVEVNUExBVEVfUVVBUlRFUkxZYF0gYW5kCltgVEVNUExBVEVfQU5OVUFMYF0uIEEgcmVnaXN0cnkgdXBncmFkZWQgaW4gcGxhY2UgbmV2ZXIgcnVucyB0aGlzCmFnYWluOyBpdHMgYWRtaW4gY3JlYXRlcyB0aGVtIHdpdGggYGNyZWF0ZV9wbGFuX3RlbXBsYXRlYCwgaW4gdGhhdApvcmRlciwgdG8gZ2V0IHRoZSBzYW1lIElEcy4KCiMg" +
        "RXZlbnRzCkVtaXRzIG9uZSBbYFBsYW5UZW1wbGF0ZUNyZWF0ZWRgXSBwZXIgYnVpbHQtaW4gdGVtcGxhdGUuAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAKNUaGUgbWV0YWRhdGEgaGFzaGVzIGBwbGFuX2lkYCdzIG1lcmNoYW50IHB1Ymxpc2hlZCAoIzQ3NCksIG9yCmBOb25lYCB3aGVuIG5vbmUgaGF2ZSBiZWVuIHNldC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAA1wbGFuX21ldGFkYXRhAAAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAPoAAAH0AAAAAxQbGFu" +
        "TWV0YWRhdGEAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAflQcm9wb3NlIGhhbmRpbmcgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAgKCMyMzgpLgoKVGhpcyBpcyBzdGVwIG9uZSBvZiBhIHR3by1zdGVwIGhhbmRvdmVyLiBUaGUgY3VycmVudCBhZG1pbiBrZWVwcwp0aGUgcm9sZSB1bnRpbCBgbmV3X2FkbWluYCBhY2NlcHRzIHdpdGggYGFjY2VwdF9hZG1pbmA7IHByb3Bvc2luZwphbG9uZSBjaGFuZ2VzIG5vIGF1dGhvcml0eSwgc28gYSBtaXN0eXBlZCBvciBo" +
        "b3N0aWxlIHByb3Bvc2FsIGNhbgpiZSByZXBsYWNlZCBiZWZvcmUgYW55b25lIGFjY2VwdHMgaXQuIEEgbGF0ZXIgcHJvcG9zYWwgdG8gYW5vdGhlcgphZGRyZXNzIG92ZXJ3cml0ZXMgdGhlIHBlbmRpbmcgb25lLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgY3VycmVudCBhZG1pbi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiBubyBhZG1pbiBpcyBjb25m" +
        "aWd1cmVkLgoKIyBSb2xlCioqYWRtaW4qKiAoIzQyNCkuAAAAAAAADXByb3Bvc2VfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAdJSZW5hbWUgYSBwbGFuLiBPbmx5IHRoZSBwbGFuJ3Mgb3duIG1lcmNoYW50IG1heSBkbyB0aGlzLCBhbmQgb25seQp0aGUgbGFiZWwgY2hhbmdlczogcHJpY2UsIHBlcmlvZCwgdG9rZW4gYW5kIHN0YXR1cyBhcmUgZnJvemVuIG9uY2UKYSBwbGFuIGlzIHB1Ymxpc2hlZCwgYmVjYXVzZSBzdWJzY3JpYmVycycgbWFuZGF0ZXMgYXJlIHByaWNlZCBmcm9tCnRoZW0uCgojIEVycm9ycwpbYEVycm9yOjpQbGFuTmFt" +
        "ZVRvb0xvbmdgXSBpZiBgbmFtZWAgZXhjZWVkcyBbYE1BWF9OQU1FX0xFTmBdLApbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiBubyBzdWNoIHBsYW4gZXhpc3RzLCBhbmQKW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5SZW5hbWVkYF0uAAAAAAAN" +
        "c2V0X3BsYW5fbmFtZQAAAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAARuYW1lAAAAEAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAk9SZXBsYWNlIGEgcGxhbidzIGRpc2NvdmVyeSB0YWdzLCBmb3IgZXhhbXBsZSBgc2Fhc2AsIGBtZWRpYWAgb3IKYHNlcnZpY2VzYC4gVGFncyBhcmUgdGhlIHNhbWUgbWVyY2hhbnQtZGVmaW5lZCBsaXN0IGFzCltgc2V0X3BsYW5fY2F0ZWdvcmllc2BdKFNlbGY6OnNldF9wbGFuX2NhdGVnb3JpZXMpOyB0aGlzIGFsaWFzIG1ha2VzCnRoZSB0YWcgd29yZGluZyBleHBsaWNpdCBhbmQgZW1pdHMgW2BQbGFuVGFn" +
        "c1NldGBdLgoKRWFjaCB0YWcgaXMgMSB0byBbYE1BWF9DQVRFR09SWV9MRU5gXSBieXRlcyBvZiBBU0NJSSBsZXR0ZXJzLApkaWdpdHMgYW5kIGh5cGhlbnMsIGFuZCBhIHBsYW4gY2FycmllcyBhdCBtb3N0IFtgTUFYX0NBVEVHT1JJRVNgXQpkaXN0aW5jdCB0YWdzLiBNYXRjaGluZyBpcyBleGFjdCBhbmQgY2FzZS1zZW5zaXRpdmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgoj" +
        "IEV2ZW50cwpFbWl0cyBbYFBsYW5UYWdzU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIHRoZSBzYW1lIGVycm9ycyBhcwpbYHNldF9wbGFuX2NhdGVnb3JpZXNgXShTZWxmOjpzZXRfcGxhbl9jYXRlZ29yaWVzKS4AAAAADXNldF9wbGFuX3RhZ3MAAAAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAEdGFncwAAA+oAAAAQAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAABABQb2ludCBhIHBsYW4gYXQgdGhlIHBsYW4gdGhhdCByZXBsYWNlcyBpdCwgaWYgYW55LgoKQSBtZXJjaGFudCB0aGF0IHJlcGxhY2VzIGEgcGxhbiByZXRpcmVzIHRoZSBvbGQgb25lIGFuZCBvcGVucyBhIG5ldyBvbmUKY2FycnlpbmcgdGhlIG5ldyB0ZXJtcywgc28gc3Vic2NyaWJlcnMgb2YgdGhlIG9sZCBwbGFuIG5lZWQgYW4gb24tY2hhaW4KcG9pbnRlciB0byB0aGUgbmV3IG9uZSB0byBiZSBhYmxlIHRv" +
        "IGJlIG9mZmVyZWQgdGhlIHJlcGxhY2VtZW50LiBUaGUKcG9pbnRlciBpcyBzdG9yZWQgb24gdGhlIHJldGlyaW5nIHBsYW4gaXRzZWxmIChgUGxhbi5zdWNjZXNzb3JfaWRgLCAwCndoZW4gdGhlcmUgaXMgbm9uZSkgcmF0aGVyIHRoYW4gaW4gYSBzaWRlIGtleSwgc28gYGdldF9wbGFuYCBoYW5kcyBiYWNrCnRoZSBhbnN3ZXIgaW4gdGhlIHNhbWUgcmVhZCB0aGF0IHJldHVybnMgdGhlIHBsYW4sIGFuZCBhcHBzIG5ldmVy" +
        "IG5lZWQgYQpzZWNvbmQgbG9va3VwLiBCZWNhdXNlIHRoZSBwb2ludGVyIGxpdmVzIG9uIHRoZSBvbGQgcGxhbiBpdCBuZXZlcgp0b3VjaGVzIGFuIG9wZW4gbWFuZGF0ZSdzIGZyb3plbiB0ZXJtcy4KClRoZSByZXRpcmluZyBwbGFuIG1heSBiZSByZS1wb2ludGVkLCB3aGljaCBpcyBob3cgYSBtZXJjaGFudCB0aGF0CnJlcGxhY2VzIGEgcmVwbGFjZW1lbnQgcmV0aXJlcyB0aGUgbWlkZGxlIHBsYW4uIEJvdGggcGxhbnMg" +
        "bXVzdCBiZWxvbmcKdG8gYG1lcmNoYW50YCBhbmQgYmUgZGVub21pbmF0ZWQgaW4gdGhlIHNhbWUgdG9rZW47IGEgcmVwbGFjZW1lbnQgZnJvbQphbm90aGVyIG1lcmNoYW50J3MgY2F0YWxvZ3VlIG9yIGFub3RoZXIgYXNzZXQgd291bGQgYmUgbWVhbmluZ2xlc3MsIGFuZAphIHBsYW4gY2Fubm90IGJlIGl0cyBvd24gc3VjY2Vzc29yLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoK" +
        "IyBFdmVudHMKRW1pdHMgW2BQbGFuU3VjY2Vzc29yU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGAAAADXNldF9zdWNjZXNzb3IAAAAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAMc3VjY2Vzc29yX2lkAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAalJZHMgb2YgdGhlIHBsYW5zIGBtZXJjaGFudGAgcHVibGlzaGVkLCBvbGRlc3QgZmlyc3QsIHN0YXJ0aW5nIGF0CnBvc2l0aW9uIGBzdGFydGAuIFJldHVybnMgYXQgbW9zdCBgbWluKGxpbWl0LCBNQVhfUEFHRSlgIGlkcy4KClRoaXMgdXNlcyBhIHBlci1tZXJjaGFudCBpbmRleCAoYE1lcmNoYW50UGxhbkNvdW50YCArIGBNZXJjaGFudFBsYW5gKQp3aGVyZSBlYWNoIHBsYW4gb2NjdXBpZXMgYSBmaXhlZCBw" +
        "b3NpdGlvbi4gUmVhZGluZyBhIHBhZ2UgdG91Y2hlcwpleGFjdGx5IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgc3RvcmFnZSBlbnRyaWVzIOKAlCBvbmUgcGVyIHBsYW4g4oCUIHNvCmxpc3RpbmcgYSBtZXJjaGFudCdzIHBsYW5zIGlzIE8oMSkgcGVyIGVudHJ5IGFuZCBkb2VzIG5vdCBzY2FuCnVucmVsYXRlZCBtZXJjaGFudHMnIHBsYW5zLgAAAAAAAA5tZXJjaGFudF9wbGFucwAAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAAT" +
        "AAAAAAAAAAVzdGFydAAAAAAAAAQAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAABg==",
        "AAAAAAAAALJXaGV0aGVyIGBwbGFuX2lkYCBoYXMgcmVhY2hlZCBpdHMgYWN0aXZhdGlvbiBsZWRnZXIgKCMyMTYpLgpSZXR1cm5zIGB0cnVlYCB3aGVuIG5vIGFjdGl2YXRpb24gbGVkZ2VyIGlzIHNldC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAAOcGxhbl9hY3RpdmF0ZWQAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPp" +
        "AAAAAQAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAJlUaGUgcGxhbidzIG9uZS10aW1lIHNldHVwIGZlZSAoIzIxNyksIGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQ7CmAwYCBtZWFucyBub25lLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBkb2VzIG5vdCBleGlzdC4AAAAAAAAOcGxhbl9zZXR1cF9mZWUAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAOJUaGUgdG9tYnN0b25lIHJlY29yZGVkIHdoZW4gYHBsYW5faWRgIHdhcyBzb2Z0LWRlbGV0ZWQgKCMyMTgpLCBvcgpgTm9uZWAgd2hlbiB0aGUgcGxhbiB3YXMgbm90IHNvZnQtZGVsZXRlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3Q7IGEKaGFyZC1kZWxldGVkIHBsYW4gaXMgcmVwb3J0ZWQgYXMgbWlzc2luZyB0b28uAAAAAAAO" +
        "cGxhbl90b21ic3RvbmUAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAD6AAAB9AAAAANUGxhblRvbWJzdG9uZQAAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAlxEZWFjdGl2YXRlIHVwIHRvIGBsaW1pdGAgb2YgYG1lcmNoYW50YCdzIHBsYW5zLCBzdGFydGluZyBhdCBwb3NpdGlvbgpgc3RhcnRgIG9mIGl0cyBwbGFuIGluZGV4LiBPbmx5IHBsYW5zIGluIGBtZXJjaGFudGAncyBvd24gaW5kZXggYXJlCnRvdWNoZWQsIHNvIGEgbWVyY2hhbnQgY2FuIG5ldmVyIGRlYWN0aXZhdGUgYW5vdGhlciBtZXJjaGFudCdzIHBsYW5zLgpBbHJlYWR5LWluYWN0aXZlIHBsYW5zIGFy" +
        "ZSBza2lwcGVkLiBSZXR1cm5zIGhvdyBtYW55IHBsYW5zIHdlcmUKZGVhY3RpdmF0ZWQgaW4gdGhpcyBwYWdlLiBBdCBtb3N0IGBtaW4obGltaXQsIE1BWF9QQUdFKWAgcGxhbnMgYXJlCnRvdWNoZWQsIHNvIHRoZSBjYWxsIHN0YXlzIHdpdGhpbiB0aGUgbGVkZ2VyIGVudHJ5IGZvb3RwcmludCBidWRnZXQuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBb" +
        "YFBsYW5TdGF0dXNDaGFuZ2VkYF0gZm9yIGVhY2ggcGxhbiBkZWFjdGl2YXRlZC4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgYW4gaW5kZXggc2xvdCBwb2ludHMgdG8gYSBtaXNzaW5nIHBsYW4uAAAAD2RlYWN0aXZhdGVfcGFnZQAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJv" +
        "cgAAAA==",
        "AAAAAAAAAghBY3RpdmF0ZSBvciBkZWFjdGl2YXRlIGEgcGxhbi4gRGVhY3RpdmF0aW5nIHN0b3BzIG5ldyBzdWJzY3JpcHRpb25zIGJ1dApkb2VzIG5vdCBjYW5jZWwgbWFuZGF0ZXMgYWxyZWFkeSBvcGVuIGFnYWluc3QgdGhlIHBsYW4uIEEgcGxhbgpzb2Z0LWRlbGV0ZWQgd2l0aCBbYFBsYW5SZWdpc3RyeTo6c29mdF9kZWxldGVfcGxhbmBdIGNhbm5vdCBiZQpyZWFjdGl2YXRlZCAoIzIxOCkuCgojIEF1dGgKUmVxdWly" +
        "ZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5TdGF0dXNDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LCBvciBbYEVycm9yOjpOb3RQbGFuT3duZXJgXQppZiB0aGUgY2FsbGVyIGRvZXMgbm90IG93biB0aGUgcGxhbiwgb3IgW2BFcnJvcjo6UGxhblNvZnREZWxldGVkYF0gaWYK" +
        "YGFjdGl2ZWAgaXMgYHRydWVgIGFuZCB0aGUgcGxhbiBpcyBzb2Z0LWRlbGV0ZWQuAAAAD3NldF9wbGFuX2FjdGl2ZQAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAGYWN0aXZlAAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAA5pTZXQsIG1vdmUgb3IgY2xlYXIgdGhlIGxlZGdlciBhdCB3aGljaCBhIHBsYW4gc3RvcHMgYWNjZXB0aW5nIG5ldwpzdWJzY3JpYmVycyAoIzQ3OSkuIGBTb21lKGV4cGlyeV9sZWRnZXIpYCBtdXN0IGJlIGluIHRoZSBmdXR1cmU7CmBOb25lYCBjbGVhcnMgdGhlIGV4cGlyeSwgc28gdGhlIHBsYW4gbmV2ZXIgZXhwaXJlcy4KCkV4cGlyeSBvbmx5IHN0b3BzIG5ldyBzaWduLXVwczogdGhlIHN1YnNjcmlwdGlv" +
        "biBjb250cmFjdCByZWplY3RzCmEgc3Vic2NyaWJlIGF0IG9yIGFmdGVyIHRoZSBleHBpcnkgbGVkZ2VyIHdpdGggaXRzIGBQbGFuRXhwaXJlZGAKZXJyb3IsIHdoaWxlIG1hbmRhdGVzIG9wZW5lZCBiZWZvcmUgaXQga2VlcCBjaGFyZ2luZyBvbiB0aGVpcgpmcm96ZW4gdGVybXMuIFRoaXMgaXMgdGhlIGxlZGdlci1zZXF1ZW5jZSBjb3VudGVycGFydCBvZiB0aGUKcGxhbidzIGBhdmFpbGFibGVfdW50aWxgIHRpbWVzdGFt" +
        "cCwgZm9yIG1lcmNoYW50cyB3aG8gdGhpbmsgaW4KbGVkZ2Vycy4gQW55IGNoYW5nZSByZS1hcm1zIHRoZSBvbmUtdGltZSBbYFBsYW5FeHBpcmVkYF0KYW5ub3VuY2VtZW50LCBzbyBhIG1vdmVkIGV4cGlyeSBpcyBhbm5vdW5jZWQgd2hlbiBpdCBwYXNzZXMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5FeHBpcnlTZXRgXS4KCiMgRXJyb3Jz" +
        "ClJldHVybnMgW2BFcnJvcjo6SW52YWxpZEV4cGlyeUxlZGdlcmBdIGlmIGBleHBpcnlfbGVkZ2VyYCBpcyBub3QKYWZ0ZXIgdGhlIGN1cnJlbnQgbGVkZ2VyIHNlcXVlbmNlLCBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUKcGxhbiBkb2VzIG5vdCBleGlzdCwgb3IgW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YApkb2VzIG5vdCBvd24gaXQuAAAAAAAPc2V0X3BsYW5fZXhwaXJ5AAAAAAMAAAAA" +
        "AAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAA1leHBpcnlfbGVkZ2VyAAAAAAAD6AAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADRBbGlhcyBmb3IgW2BQbGFuUmVnaXN0cnk6OnNldF9wbGFuX2NoYXJnZXNfcGF1c2VkYF0uAAAAD3NldF9wbGFuX3BhdXNlZAAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAPhHZXQgdGhlIGNvbnRyYWN0J3MgdXBncmFkZSBoaXN0b3J5LgoKUmV0dXJucyBhIHZlY3RvciBvZiB1cGdyYWRlIHJlY29yZHMsIG9sZGVzdCBmaXJzdC4gRWFjaCByZWNvcmQKY29udGFpbnMgdGhlIHZlcnNpb24sIGxlZGdlciBzZXF1ZW5jZSwgYW5kIHdhc20gaGFzaC4gVGhlIGluaXRpYWwKZGVwbG95bWVudCBpcyBub3QgcmVjb3JkZWQ7IG9ubHkgZXhwbGljaXQgdXBncmFkZXMgdmlhIGB1cGdyYWRlX3dh" +
        "c21gCmFwcGVhciBoZXJlLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA",
        "AAAAAAAABABTZXQsIGNoYW5nZSBvciBjbGVhciBhIHBsYW4ncyBwcm90b2NvbCBmZWUgb3ZlcnJpZGUgKCMyMjQpLgoKYFNvbWUoZmVlX2JwcylgIG1ha2VzIGV2ZXJ5IG1hbmRhdGUgb3BlbmVkIGFmdGVyIHRoaXMgY2FsbCBwYXkgdGhhdApmZWUgaW5zdGVhZCBvZiB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0J3MgZ2xvYmFsIGZlZSwgd2hpY2ggaXMgaG93CmEgbWVyY2hhbnQgcnVucyBhIHByb21vdGlvbmFsIG9yIHBh" +
        "cnRuZXIgcmF0ZS4gVGhlIHZhbHVlIG11c3QgYmUgYXQKbW9zdCB0aGUgc2hhcmVkIHByb3RvY29sIGNlaWxpbmcgW2BNQVhfRkVFX0JQU2BdICgxMCUpOyBgU29tZSgwKWAKbWFrZXMgdGhlIHBsYW4gZmVlLWZyZWUuIGBOb25lYCBjbGVhcnMgdGhlIG92ZXJyaWRlIHNvIG5ldyBtYW5kYXRlcwp1c2UgdGhlIGdsb2JhbCBmZWUgYWdhaW4uIFRoZSBzdWJzY3JpcHRpb24gY29udHJhY3QgY2xhbXBzIHRoZSB2YWx1ZQphZ2Fp" +
        "biBhdCBzaWduLXVwLCBzbyBhIHJlZ2lzdHJ5IHRoYXQgZmFpbGVkIHRvIGVuZm9yY2UgdGhlIGNhcCBzdGlsbApjYW5ub3QgZnJlZXplIGEgZmVlIGFib3ZlIHBvbGljeS4KClRoZSBjaG9zZW4gcmF0ZSBpcyBjb3BpZWQgaW50byBlYWNoIG1hbmRhdGUgd2hlbiBpdCBvcGVucyBhbmQgbmV2ZXIKcmUtcmVhZDogY2hhbmdpbmcgdGhlIG92ZXJyaWRlIGFmZmVjdHMgb25seSBtYW5kYXRlcyBvcGVuZWQgYWZ0ZXIKdGhlIGNo" +
        "YW5nZSwgbmV2ZXIgZXhpc3Rpbmcgc3Vic2NyaWJlcnMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5GZWVCcHNTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbkZlZUJwc1Rvb0hpZ2hgXSBpZiBgZmVlX2Jwc2AgaXMgYWJvdmUKW2BNQVhfRkVFX0JQU2BdLCBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBk" +
        "b2VzIG5vdCBleGlzdCwKb3IgW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQuAAAAEHNldF9wbGFuX2ZlZV9icHMAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAHZmVlX2JwcwAAAAPoAAAABAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA5xSZXRpcmUgYSBwbGFuIHdpdGggYSB0b21ic3RvbmUgcmVhc29uIHdoaWxlIGtlZXBpbmcgaXQgcmVhZGFibGUKKCMyMTgpLgoKU29mdC1kZWxldGluZyBkZWFjdGl2YXRlcyB0aGUgcGxhbjogbm8gbmV3IHN1YnNjcmlwdGlvbiBjYW4gb3BlbgphZ2FpbnN0IGl0IChgUGxhbkluYWN0aXZlYCksIGFuZCBpdCBjYW4gbmV2ZXIgYmUgcmVhY3RpdmF0ZWQuIFRoZQpwbGFuIHJlY29yZCwgaXRzIG1ldGFkYXRhIGFu" +
        "ZCBpdHMgaW5kZXhlcyBzdGF5IGluIHBsYWNlLCBzbwpleGlzdGluZyBtYW5kYXRlcyBrZWVwIGNoYXJnaW5nIGFuZCBoaXN0b3J5IHN0YXlzIHJlYWRhYmxlOwpbYFBsYW5SZWdpc3RyeTo6cGxhbl90b21ic3RvbmVgXSByZXR1cm5zIHRoZSByZWFzb24gYW5kIHRoZSBsZWRnZXIKdGhlIHBsYW4gd2FzIHJldGlyZWQgYXQuIFRoaXMgaXMgdGhlIG5vbi1kZXN0cnVjdGl2ZSBhbHRlcm5hdGl2ZSB0bwpbYFBsYW5SZWdpc3Ry" +
        "eTo6ZGVsZXRlX3BsYW5gXSwgd2hpY2ggcmVtb3ZlcyB0aGUgcmVjb3JkIGFuZCBjYW5jZWxzCm9wZW4gbWFuZGF0ZXMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5Tb2Z0RGVsZXRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBkb2VzIG5vdCBleGlzdCwKW2BFcnJvcjo6Tm90UGxh" +
        "bk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQsCltgRXJyb3I6OkludmFsaWRUb21ic3RvbmVSZWFzb25gXSBpZiBgcmVhc29uYCBpcyBlbXB0eSBvciBsb25nZXIKdGhhbiBbYE1BWF9UT01CU1RPTkVfUkVBU09OX0xFTmBdIGJ5dGVzLCBvcgpbYEVycm9yOjpQbGFuU29mdERlbGV0ZWRgXSBpZiB0aGUgcGxhbiBpcyBhbHJlYWR5IHNvZnQtZGVsZXRlZC4AAAAQc29mdF9kZWxldGVfcGxhbgAAAAMAAAAA" +
        "AAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAZyZWFzb24AAAAAABAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAC1Ib3cgbWFueSBwbGFucyBhY2NlcHQgYHRva2VuYCwgYWN0aXZlIG9yIG5vdC4AAAAAAAAQdG9rZW5fcGxhbl9jb3VudAAAAAEAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAE",
        "AAAAAAAAAYxBY2NlcHQgYSBwcm9wb3NlZCBvd25lcnNoaXAgdHJhbnNmZXIuIE9ubHkgdGhlIHByb3Bvc2VkIGBuZXdfb3duZXJgCm1heSBhY2NlcHQsIGFuZCB0aGUgcGxhbiBtb3ZlcyBiZXR3ZWVuIHRoZSB0d28gbWVyY2hhbnRzJyBwbGFuCmluZGV4ZXMuIE1hbmRhdGVzIGFscmVhZHkgb3BlbiBhZ2FpbnN0IHRoZSBwbGFuIGtlZXAgcGF5aW5nIHRoZQpgcGF5b3V0YCBhZGRyZXNzIGZyb3plbiBhdCB0aGVpciBzaWdu" +
        "LXVwOyBhIHRyYW5zZmVyIG5ldmVyIHJlcHJpY2VzCm9yIHJlZGlyZWN0cyBhbiBleGlzdGluZyBzdWJzY3JpYmVyLCBpdCBvbmx5IGNoYW5nZXMgd2hvIG1hbmFnZXMgdGhlCnBsYW4gYW5kIHdoaWNoIG1lcmNoYW50IG5ld2x5IG9wZW5lZCBtYW5kYXRlcyBhcmUgYXR0cmlidXRlZCB0by4AAAARYWNjZXB0X3BsYW5fb3duZXIAAAAAAAACAAAAAAAAAAluZXdfb3duZXIAAAAAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAB" +
        "AAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAGdBIHBsYW4gdGVtcGxhdGUgYnkgSUQgKCM0NzApLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpUZW1wbGF0ZU5vdEZvdW5kYF0gaWYgbm8gc3VjaCB0ZW1wbGF0ZSBleGlzdHMuAAAAABFnZXRfcGxhbl90ZW1wbGF0ZQAAAAAAAAEAAAAAAAAAC3RlbXBsYXRlX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAMUGxhblRlbXBsYXRlAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAWFMaXN0aW5nIHJvd3MgZm9yIHBsYW5zIHRoYXQgY2FycnkgYHRhZ2AsIGluIHRoZSBzYW1lIG9yZGVyIGFuZApwYWdpbmcgYXMgW2BsaXN0X3BsYW5zYF0oU2VsZjo6bGlzdF9wbGFucykuCgpNYXRjaGluZyBpcyBleGFjdCBhbmQgY2FzZS1zZW5zaXRpdmUuIGBzdGFydF9pZGAgaXMgdGhlIGZpcnN0IHBsYW4KSUQgaW4gdGhlIHdpbmRvdyAoMCBpcyByZWFkIGFzIDEpIGFuZCBgbGltaXRgIGlzIGNhcHBlZCBh" +
        "dApbYE1BWF9QQUdFYF0uIEEgcGFnZSBjYW4gaG9sZCBmZXdlciByb3dzIHRoYW4gYGxpbWl0YCB3aGVuIHNvbWUKcGxhbnMgaW4gdGhlIHdpbmRvdyBkbyBub3QgY2FycnkgdGhlIHRhZy4KCiMgQXV0aApOb25lLgAAAAAAABFsaXN0X3BsYW5zX2J5X3RhZwAAAAAAAAMAAAAAAAAAA3RhZwAAAAAQAAAAAAAAAAhzdGFydF9pZAAAAAYAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAAtQbGFuTGlzdGluZwA=",
        "AAAAAAAAARhUaGUgcGxhbiBmaWVsZHMgdGhhdCBzZXR0bGluZyBhIGNoYXJnZSBuZWVkcyAobWVyY2hhbnQsIHRva2VuLApwZXJpb2QgYW5kIHRoZSBjaGFyZ2VzLXBhdXNlZCBmbGFnKSwgaW4gb25lIGNhbGwuIFRoZSBwbGFuIGVudHJ5IGlzCmxvYWRlZCBvbmNlLCB3aGVyZSBgcGxhbl9jaGFyZ2VzX3BhdXNlZGAgZm9sbG93ZWQgYnkgYGdldF9wbGFuYApsb2FkcyBpdCB0d2ljZS4KCiMgRXJyb3JzClJldHVybnMgW2BF" +
        "cnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAEXBsYW5fY2hhcmdlX3Rlcm1zAAAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAfQAAAAD1BsYW5DaGFyZ2VUZXJtcwAAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAPdHcmFjZSB3aW5kb3cgaW4gc2Vjb25kcyBmb3IgbmV3IG1hbmRhdGVzIGFnYWluc3QgYHBsYW5faWRgICgjMzEyKS4KRXhpc3RpbmcgbWFuZGF0ZXMga2VlcCB0aGUgd2luZG93IGZyb3plbiBpbnRvIHRoZW0gYXQgc2lnbi11cC4KRGVmYXVsdHMgdG8gYDBgLCB3aGljaCBkaXNhYmxlcyB0aGUgZ3JhY2Ugdmlldy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4g" +
        "ZG9lcyBub3QgZXhpc3QuAAAAABFwbGFuX2dyYWNlX3BlcmlvZAAAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIVUaGUgcGxhbidzIGZyZWUgdHJpYWwgbGVuZ3RoIGluIHNlY29uZHMgKCMyMTcpOyBgMGAgbWVhbnMgbm9uZS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAAAEXBsYW5fdHJpYWxfcGVyaW9kAAAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAptQdWJsaXNoIG9yIHJlcGxhY2UgYSBwbGFuJ3MgbWV0YWRhdGEgaGFzaGVzICgjNDc0KTogU0hBLTI1NgpkaWdlc3RzIG9mIHRoZSBkaXNwbGF5IG5hbWUsIGRlc2NyaXB0aW9uIGFuZCBpbWFnZSBhIGZyb250ZW5kCnNob3dzIGZvciB0aGUgcGxhbiwgZWFjaCBvcHRpb25hbC4gVGhlIG1lcmNoYW50IG1heSB1cGRhdGUgdGhlbQphdCBhbnkgdGltZTsgc3Vic2NyaWJlcnMnIG1hbmRhdGVzIGFyZSBwcmljZWQg" +
        "ZnJvbSB0aGUgcGxhbidzCmZyb3plbiB0ZXJtcywgbmV2ZXIgZnJvbSBpdHMgcHJlc2VudGF0aW9uLCBzbyBhbiB1cGRhdGUgY2Fubm90CnJlcHJpY2UgYW55b25lLiBFYWNoIGhhc2ggaXMgYSBmaXhlZCAzMiBieXRlcywgc28gdGhlIGVudHJ5CnN0YXlzIGJvdW5kZWQgaG93ZXZlciBsYXJnZSB0aGUgb2ZmLWNoYWluIGNvbnRlbnQgaXMuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAu" +
        "CgojIEV2ZW50cwpFbWl0cyBbYFBsYW5NZXRhZGF0YVVwZGF0ZWRgXSB3aXRoIHRoZSBjb21wbGV0ZSBuZXcgc2V0LgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBkb2VzIG5vdCBleGlzdCwgb3IKW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQuAAAAABFzZXRfcGxhbl9tZXRhZGF0YQAAAAAAAAMAAAAAAAAACG1lcmNoYW50" +
        "AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhtZXRhZGF0YQAAB9AAAAAMUGxhbk1ldGFkYXRhAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAALJUaGUgbGVkZ2VyIGF0IHdoaWNoIGBwbGFuX2lkYCBzdG9wcyBhY2NlcHRpbmcgbmV3IHN1YnNjcmliZXJzCigjNDc5KSwgb3IgYE5vbmVgIHdoZW4gdGhlIHBsYW4gbmV2ZXIgZXhwaXJlcy4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAAScGxhbl9leHBpcnlfbGVkZ2VyAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAB" +
        "AAAD6QAAA+gAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAM5Qcm9wb3NlIHRyYW5zZmVycmluZyBhIHBsYW4gdG8gYG5ld19vd25lcmAuIFN0ZXAgb25lIG9mIGEgdHdvLXN0ZXAKaGFuZHNoYWtlOiBvbmx5IHRoZSBwbGFuJ3MgY3VycmVudCBgbWVyY2hhbnRgIG1heSBwcm9wb3NlLCBhbmQgdGhlCnRyYW5zZmVyIHRha2VzIGVmZmVjdCBvbmx5IG9uY2UgYG5ld19vd25lcmAgYWNjZXB0cy4gKE1lcmdlZCBmcm9tCiMxMzYuKQAAAAAAEnByb3Bvc2VfcGxhbl9vd25lcgAA" +
        "AAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACW5ld19vd25lcgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAjRTZXQgYSBwbGFuJ3Mgb25lLXRpbWUgc2V0dXAgZmVlICgjMjE3KSwgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QKdW5pdC4gVGhlIGZlZSBpcyBhZGRlZCB0byBlYWNoIG5ldyBtYW5kYXRlJ3MgZmlyc3QgY2hhcmdlIGFuZCBgMGAKZGlzYWJsZXMgaXQuIFRoZSB2YWx1ZSBpcyBjb3BpZWQgaW50byBlYWNoIG5ldyBtYW5kYXRlIGF0IHNpZ24tdXAsCnNvIGEgY2hhbmdlIGFmZmVjdHMgb25seSBtYW5kYXRlcyBv" +
        "cGVuZWQgYWZ0ZXIgaXQuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5TZXR1cEZlZVNldGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpJbnZhbGlkU2V0dXBGZWVgXSBpZiBgc2V0dXBfZmVlYCBpcyBuZWdhdGl2ZSBvcgphZGRpbmcgaXQgdG8gdGhlIHBsYW4gYW1vdW50IG92ZXJmbG93cyBgaTEyOGAsCltgRXJyb3I6OlBsYW5Ob3RG" +
        "b3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LCBvcgpbYEVycm9yOjpOb3RQbGFuT3duZXJgXSBpZiBgbWVyY2hhbnRgIGRvZXMgbm90IG93biBpdC4AAAASc2V0X3BsYW5fc2V0dXBfZmVlAAAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAJc2V0dXBfZmVlAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAA09TZWFyY2ggdGhlIGNhdGFsb2d1ZSBmb3IgZXZlcnkgcGxhbiB0aGF0IGFjY2VwdHMgYHRva2VuYCAoIzQzNSksCmFjdGl2ZSBvciBub3QsIG9sZGVzdCBmaXJzdC4KClBhZ2luYXRpb246IGBzdGFydGAgaXMgdGhlIHBvc2l0aW9uIGluIHRoZSB0b2tlbidzIGluZGV4ICgwIGZvcgp0aGUgZmlyc3QgcGFnZSkgYW5kIGF0IG1vc3QgYG1pbihsaW1pdCwgTUFYX1BBR0UpYCBpZHMgY29tZSBiYWNrLgpBc2sgZm9y" +
        "IHRoZSBuZXh0IHBhZ2Ugd2l0aCBgc3RhcnQgKyByZXR1cm5lZC5sZW4oKWA7IGEgcGFnZSBzaG9ydGVyCnRoYW4gdGhlIHJlcXVlc3RlZCBsaW1pdCBpcyB0aGUgbGFzdCBvbmUuIGB0b2tlbl9wbGFuX2NvdW50KHRva2VuKWAKZ2l2ZXMgdGhlIHRvdGFsIHVwIGZyb250LgoKVGhlIGxvb2t1cCByZWFkcyB0aGUgcGVyLXRva2VuIGluZGV4IHRoYXQgYGNyZWF0ZV9wbGFuYCBhbmQKYGNyZWF0ZV9wbGFuc2AgYXBwZW5kIHRv" +
        "IChgVG9rZW5QbGFuQ291bnRgICsgYFRva2VuUGxhbmApLCBuZXZlciB0aGUKcGxhbnMgdGhlbXNlbHZlcy4gQSBwYWdlIGNvc3RzIG9uZSBzdG9yYWdlIHJlYWQgZm9yIHRoZSBjb3VudCBwbHVzCm9uZSBwZXIgcmV0dXJuZWQgaWQsIGhvd2V2ZXIgbWFueSBwbGFucyBvdGhlciB0b2tlbnMgaGF2ZSwgc28gdGhlCnZpZXcgc3RheXMgd2l0aGluIFNvcm9iYW4ncyByZWFkIGxpbWl0cyBhcyB0aGUgcmVnaXN0cnkgZ3Jvd3Mu" +
        "IEEKbXVsdGktdG9rZW4gcGxhbiBpcyBpbmRleGVkIHVuZGVyIGV2ZXJ5IHRva2VuIGl0IGFjY2VwdHMsIGFuZCBhCnBsYW4ncyB0b2tlbnMgYXJlIGZyb3plbiBhdCBjcmVhdGlvbiwgc28gdGhlIGluZGV4IG5ldmVyIGdvZXMgc3RhbGUuAAAAABNsaXN0X3BsYW5zX2J5X3Rva2VuAAAAAAMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6gAAAAY=",
        "AAAAAAAAADdIb3cgbWFueSBwbGFucyBgbWVyY2hhbnRgIGhhcyBwdWJsaXNoZWQsIGFjdGl2ZSBvciBub3QuAAAAABNtZXJjaGFudF9wbGFuX2NvdW50AAAAAAEAAAAAAAAACG1lcmNoYW50AAAAEwAAAAEAAAAE",
        "AAAAAAAAAHZXaGV0aGVyIGNoYXJnaW5nIGlzIHBhdXNlZCBmb3IgYHBsYW5faWRgICgjMzE1KS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAAAATcGxhbl9jaGFyZ2VzX3BhdXNlZAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAzVSZXBsYWNlIGEgcGxhbidzIGNhdGVnb3J5IHRhZ3MgKCM0MzQpLCBmb3IgZXhhbXBsZSBgc2Fhc2AsCmBtZWRpYWAgb3IgYHNlcnZpY2VzYC4gVGFncyBhcmUgZGlzY292ZXJ5IG1ldGFkYXRhLCBub3QgYmlsbGluZwp0ZXJtcywgc28gdGhlIG1lcmNoYW50IG1heSByZXRhZyBhIHBsYW4gYXQgYW55IHRpbWU7IGFuIGVtcHR5IGxpc3QKY2xlYXJzIHRoZW0uIFtgUGxhblJlZ2lzdHJ5OjpsaXN0X3BsYW5zYF0g" +
        "ZmlsdGVycyBvbiB0aGVtLgoKRWFjaCB0YWcgaXMgMSB0byBbYE1BWF9DQVRFR09SWV9MRU5gXSBieXRlcyBvZiBBU0NJSSBsZXR0ZXJzLApkaWdpdHMgYW5kIGh5cGhlbnMsIGFuZCBhIHBsYW4gY2FycmllcyBhdCBtb3N0IFtgTUFYX0NBVEVHT1JJRVNgXQpkaXN0aW5jdCB0YWdzLiBNYXRjaGluZyBpcyBleGFjdCBhbmQgY2FzZS1zZW5zaXRpdmUuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJj" +
        "aGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5DYXRlZ29yaWVzU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlRvb01hbnlDYXRlZ29yaWVzYF0gaWYgbW9yZSB0aGFuCltgTUFYX0NBVEVHT1JJRVNgXSB0YWdzIGFyZSBnaXZlbiwgW2BFcnJvcjo6SW52YWxpZENhdGVnb3J5YF0gaWYgYQp0YWcgaXMgZW1wdHksIHRvbyBsb25nLCBoYXMgYSBkaXNhbGxvd2VkIGNoYXJhY3RlciBvciBpcyByZXBlYXRlZCwK" +
        "W2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QsIG9yCltgRXJyb3I6Ok5vdFBsYW5Pd25lcmBdIGlmIGBtZXJjaGFudGAgZG9lcyBub3Qgb3duIGl0LgAAAAAAABNzZXRfcGxhbl9jYXRlZ29yaWVzAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAApjYXRlZ29yaWVzAAAAAAPqAAAAEAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAHhMaXN0aW5nIHJvd3MgZm9yIHRoZSBwbGFucyBhY2NlcHRpbmcgYHRva2VuYCwgaW4gdGhlIHNhbWUgb3JkZXIgYW5kCnBhZ2luZyBhcyBbYHRva2VuX3BsYW5zYF0oU2VsZjo6dG9rZW5fcGxhbnMpICgjMjg4KS4AAAATdG9rZW5fcGxhbl9saXN0aW5ncwAAAAADAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAfQAAAAC1BsYW5MaXN0" +
        "aW5nAA==",
        "AAAAAAAAAtZDcmVhdGUgYSBwbGFuIHRlbXBsYXRlIHRoYXQgYW55IG1lcmNoYW50IGNhbiBwdWJsaXNoIHBsYW5zIGZyb20KKCM0NzApLgoKVGVtcGxhdGVzIGFyZSBpbW11dGFibGU6IHRoZXJlIGlzIG5vIGVudHJ5IHBvaW50IHRvIGVkaXQgb3IgcmVtb3ZlCm9uZSwgc28gYSBtaXN0YWtlIGlzIGNvcnJlY3RlZCBieSBjcmVhdGluZyBhbm90aGVyIHRlbXBsYXRlLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24g" +
        "ZnJvbSB0aGUgY29udHJhY3QgYWRtaW4uCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5UZW1wbGF0ZUNyZWF0ZWRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6Tm90SW5pdGlhbGl6ZWRgXSBpZiB0aGUgcmVnaXN0cnkgaGFzIG5vIGFkbWluLApbYEVycm9yOjpOYW1lVG9vTG9uZ2BdIGlmIGBuYW1lYCBleGNlZWRzIFtgTUFYX05BTUVfTEVOYF0sCltgRXJyb3I6OkRlc2NyaXB0aW9uVG9vTG9uZ2BdIGlmIGBkZXNjcmlw" +
        "dGlvbmAgZXhjZWVkcwpbYE1BWF9ERVNDUklQVElPTl9MRU5gXSwgW2BFcnJvcjo6SW52YWxpZFBlcmlvZGBdIGlmCmBwZXJpb2QgPCBNSU5fUEVSSU9EYCwgW2BFcnJvcjo6S2VlcGVyQnBzVG9vSGlnaGBdIGlmCmBrZWVwZXJfYnBzID4gTUFYX0tFRVBFUl9CUFNgLCBvciBbYEVycm9yOjpUZW1wbGF0ZUlkT3ZlcmZsb3dgXSBpZgp0aGUgbmV4dCB0ZW1wbGF0ZSBJRCB3b3VsZCBleGNlZWQgYHU2NGAuCgojIFJvbGUKKiph" +
        "ZG1pbioqICgjNDI0KS4AAAAAABRjcmVhdGVfcGxhbl90ZW1wbGF0ZQAAAAQAAAAAAAAABG5hbWUAAAAQAAAAAAAAAAtkZXNjcmlwdGlvbgAAAAAQAAAAAAAAAAZwZXJpb2QAAAAAAAYAAAAAAAAACmtlZXBlcl9icHMAAAAAAAQAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAABABBY2NlcHQgYSBwcm9wb3NlZCBjYXRhbG9ndWUgb3duZXJzaGlwIHRyYW5zZmVyICgjMjE5KS4gT25seSB0aGUKcHJvcG9zZWQgYG5ld19vd25lcmAgbWF5IGFjY2VwdC4gVHJhbnNmZXJzIG9uZSBwYWdlIG9mIGBtZXJjaGFudGAncwpwbGFucyBwZXIgY2FsbCwgc3RhcnRpbmcgYXQgaW5kZXggcG9zaXRpb24gYHN0YXJ0YCBhbmQgdHJhbnNmZXJyaW5nCmF0IG1vc3QgYGxpbWl0YCAoY2FwcGVkIGF0IFtgTUFY" +
        "X1BBR0VgXSkuIFJldHVybnMgdGhlIG51bWJlciBvZgpwbGFucyB0cmFuc2ZlcnJlZCBpbiB0aGlzIHBhZ2U7IGNhbGwgYWdhaW4gd2l0aCBgc3RhcnRgIGFkdmFuY2VkIGJ5CnRoZSByZXR1cm5lZCBjb3VudCB1bnRpbCBmZXdlciBwbGFucyBhcmUgdHJhbnNmZXJyZWQgdGhhbgpyZXF1ZXN0ZWQsIHdoaWNoIG1lYW5zIHRoZSBjYXRhbG9ndWUgaXMgZnVsbHkgaGFuZGVkIG92ZXIuCgpFYWNoIHRyYW5zZmVycmVkIHBsYW4g" +
        "bW92ZXMgZnJvbSBgbWVyY2hhbnRgJ3MgcGxhbiBpbmRleCB0bwpgbmV3X293bmVyYCdzIHBsYW4gaW5kZXgsIGFuZCBpdHMgYG1lcmNoYW50YCBmaWVsZCBpcyB1cGRhdGVkLgpNYW5kYXRlcyBhbHJlYWR5IG9wZW4gYWdhaW5zdCBhIHBsYW4ga2VlcCBwYXlpbmcgdGhlIGBwYXlvdXRgCmFkZHJlc3MgZnJvemVuIGF0IHNpZ24tdXA7IGEgdHJhbnNmZXIgbmV2ZXIgcmVkaXJlY3RzIGV4aXN0aW5nCnN1YnNjcmliZXJzLgoK" +
        "IyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbmV3X293bmVyYC4KCiMgRXZlbnRzCkVtaXRzIFtgTWVyY2hhbnRQbGFuVHJhbnNmZXJyZWRgXSBmb3IgZWFjaCBwbGFuIHRyYW5zZmVycmVkLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpNZXJjaGFudE93bmVyUHJvcG9zYWxOb3RGb3VuZGBdIGlmIG5vIGNhdGFsb2d1ZQp0cmFuc2ZlciBpcyBwZW5kaW5nIGZvciBgbWVyY2hhbnRgLCBvcgpbYEVycm9y" +
        "OjpOb3RQZW5kaW5nTWVyY2hhbnRPd25lcmBdIGlmIGBuZXdfb3duZXJgIGlzIG5vdCB0aGUKcHJvcG9zZWQgc3VjY2Vzc29yAAAAFWFjY2VwdF9tZXJjaGFudF9vd25lcgAAAAAAAAQAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAJbmV3X293bmVyAAAAAAAAEwAAAAAAAAAFc3RhcnQAAAAAAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6QAAAAQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAf5Fc3RpbWF0ZSB0aGUgWExNIHJlbnQsIGluIHN0cm9vcHMsIG9mIHRoZSBzdG9yYWdlIGEgUGF5ZmxvdwpvcGVyYXRpb24gY3JlYXRlcyAoIzQ4Nyk6IHB1Ymxpc2hpbmcgYSBwbGFuLCBvcGVuaW5nIGEgdmF1bHQKYmFsYW5jZSBvciBvcGVuaW5nIGEgbWFuZGF0ZS4KCkEgcHVyZSB2aWV3OiBpdCByZWFkcyBub3RoaW5nIGZyb20gc3RvcmFnZSwgd3JpdGVzIG5vdGhpbmcgYW5kCmNoYXJnZXMgbm8gYXV0aG9y" +
        "aXphdGlvbiwgc28gYSBVSSBjYW4gY2FsbCBpdCBiZWZvcmUgYSB1c2VyIHNpZ25zCmFuZCBzaG93IHRoZSBleHBlY3RlZCBjb3N0LiBJdCBjb3ZlcnMgdGhlIHJlbnQgb2YgdGhlIGVudHJpZXMgdGhlCm9wZXJhdGlvbiB3cml0ZXMgZm9yIHRoZWlyIDkwLWRheSBsaWZldGltZSwgYW5kIG5vdGhpbmcgZWxzZS4gU2VlCltgcGF5Zmxvd19jb21tb246OmVzdGltYXRlX3N0b3JhZ2VfY29zdGBdIGZvciB0aGUgbW9kZWwuCgoj" +
        "IEF1dGgKTm9uZS4KCiMgRXZlbnRzCkVtaXRzIG5vIGV2ZW50cy4AAAAAABVlc3RpbWF0ZV9zdG9yYWdlX2Nvc3QAAAAAAAABAAAAAAAAAAlvcGVyYXRpb24AAAAAAAfQAAAAEFN0b3JhZ2VPcGVyYXRpb24AAAABAAAACw==",
        "AAAAAAAAAI5UaGUgSUQgdGhlIG5leHQgcGxhbiB0ZW1wbGF0ZSB3aWxsIGdldCAoIzQ3MCkuIFRlbXBsYXRlcyBhcmUKbnVtYmVyZWQgZnJvbSAxLCBzbyBldmVyeSBJRCBiZWxvdyB0aGlzIG9uZSBjYW4gYmUgcmVhZCB3aXRoCmBnZXRfcGxhbl90ZW1wbGF0ZWAuAAAAAAAVbmV4dF9wbGFuX3RlbXBsYXRlX2lkAAAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAuJTZXQgYSBwbGFuJ3MgZ3JhY2Ugd2luZG93IGluIHNlY29uZHMgKCMzMTIsICM0NjkpLiBUaGUgd2luZG93IGlzCmNvcGllZCBpbnRvIGVhY2ggbmV3IG1hbmRhdGUgYXQgc2lnbi11cCwgc28gYSBsYXRlciBjaGFuZ2UgYWZmZWN0cwpvbmx5IHN1YnNjcmlwdGlvbnMgb3BlbmVkIGFmdGVyIGl0LiBgMGAgZGlzYWJsZXMgdGhlIGdyYWNlIHdpbmRvdy4KCkFmdGVyIGEgZHVlIGNoYXJnZSBmYWlscyBhbmQgdGhl" +
        "IG1hbmRhdGUgaXMgbWFya2VkIGBQYXN0RHVlYCwgdGhlCmZyb3plbiB3aW5kb3cgZ2l2ZXMgdGhlIHN1YnNjcmliZXIgdGltZSB0byB0b3AgdXA6IHN1YnNjcmlwdGlvbidzCmBpc19pbl9ncmFjZV9wZXJpb2RgIHJlcG9ydHMgdGhlIHJlY292ZXJhYmxlIHRpbWUsIGEKYEdyYWNlUGVyaW9kU3RhcnRlZGAgZXZlbnQgYW5ub3VuY2VzIHRoZSBkZWFkbGluZSwgYSBzdWNjZXNzZnVsCmBjaGFyZ2VgIHJlc3RvcmVzIHRoZSBt" +
        "YW5kYXRlLCBhbmQgYW4gZXhwaXJlZCB3aW5kb3cgY2FuY2VscyBpdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHBsYW4ncyBtZXJjaGFudC4KCiMgRXZlbnRzCkVtaXRzIFtgUGxhbkdyYWNlUGVyaW9kU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LCBvcgpbYEVycm9yOjpOb3RQbGFuT3duZXJgXSBpZiBg" +
        "bWVyY2hhbnRgIGRvZXMgbm90IG93biBpdC4AAAAAABVzZXRfcGxhbl9ncmFjZV9wZXJpb2QAAAAAAAADAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAARZ3JhY2VfcGVyaW9kX3NlY3MAAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAdVTZXQgYSBwbGFuJ3MgZnJlZSB0cmlhbCBsZW5ndGggaW4gc2Vjb25kcyAoIzIxNykuIEJpbGxpbmcgc3RhcnRzCmB0cmlhbF9wZXJpb2Rfc2Vjc2AgYWZ0ZXIgdGhlIG1hbmRhdGUncyBzY2hlZHVsZWQgc3RhcnQsIHNvIGAwYApkaXNhYmxlcyB0aGUgdHJpYWwuIFRoZSB2YWx1ZSBpcyBjb3BpZWQgaW50byBlYWNoIG5ldyBtYW5kYXRlIGF0CnNpZ24tdXAsIHNvIGEgY2hhbmdlIGFmZmVjdHMgb25seSBtYW5k" +
        "YXRlcyBvcGVuZWQgYWZ0ZXIgaXQuCgojIEF1dGgKUmVxdWlyZXMgYXV0aG9yaXphdGlvbiBmcm9tIGBtZXJjaGFudGAuCgojIEV2ZW50cwpFbWl0cyBbYFBsYW5UcmlhbFBlcmlvZFNldGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBkb2VzIG5vdCBleGlzdCwgb3IKW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQuAAAA" +
        "AAAAFXNldF9wbGFuX3RyaWFsX3BlcmlvZAAAAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAABF0cmlhbF9wZXJpb2Rfc2VjcwAAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAALtMaXN0aW5nIHJvd3MgZm9yIHRoZSBwbGFucyBgbWVyY2hhbnRgIHB1Ymxpc2hlZCwgaW4gdGhlIHNhbWUgb3JkZXIKYW5kIHBhZ2luZyBhcyBbYG1lcmNoYW50X3BsYW5zYF0oU2VsZjo6bWVyY2hhbnRfcGxhbnMpLiBFYWNoIHJvdwpjYXJyaWVzIHRoZSBwbGFuJ3MgY29tcGxldGUgYWNjZXB0ZWQtdG9rZW4gbGlzdCAoIzI4OCkuAAAAABZtZXJjaGFudF9wbGFuX2xpc3RpbmdzAAAAAAADAAAAAAAAAAhtZXJj" +
        "aGFudAAAABMAAAAAAAAABXN0YXJ0AAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAfQAAAAC1BsYW5MaXN0aW5nAA==",
        "AAAAAAAAALNUaGUgbGVkZ2VyIGZyb20gd2hpY2ggYHBsYW5faWRgIGFjY2VwdHMgbmV3IHN1YnNjcmliZXJzICgjMjE2KSwKb3IgYE5vbmVgIHdoZW4gaXQgaGFzIG5vIGFjdGl2YXRpb24gc2NoZWR1bGUuCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LgAAAAAWcGxhbl9hY3RpdmF0aW9uX2xlZGdlcgAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAG" +
        "AAAAAQAAA+kAAAPoAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAg5Qcm9wb3NlIHRyYW5zZmVycmluZyBhbGwgb2YgYG1lcmNoYW50YCdzIHBsYW5zIHRvIGBuZXdfb3duZXJgCigjMjE5KS4gU3RlcCBvbmUgb2YgYSB0d28tc3RlcCBoYW5kc2hha2U6IG9ubHkgdGhlIG1lcmNoYW50IG1heQpwcm9wb3NlLCBhbmQgdGhlIHRyYW5zZmVyIHRha2VzIGVmZmVjdCBvbmx5IG9uY2UgYG5ld19vd25lcmAKYWNjZXB0cyB3aXRoIFtgYWNjZXB0X21lcmNoYW50X293bmVyYF0oU2VsZjo6" +
        "YWNjZXB0X21lcmNoYW50X293bmVyKS4KUHJvcG9zaW5nIGFsb25lIGNoYW5nZXMgbm8gYXV0aG9yaXR5OyBhIGxhdGVyIHByb3Bvc2FsIHRvIGFub3RoZXIKYWRkcmVzcyBvdmVyd3JpdGVzIHRoZSBwZW5kaW5nIG9uZS4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gYG1lcmNoYW50YC4KCiMgRXZlbnRzCkVtaXRzIFtgTWVyY2hhbnRPd25lcnNoaXBQcm9wb3NlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBb" +
        "YEVycm9yOjpJbnZhbGlkQWRkcmVzc2BdIGlmIGVpdGhlciBhZGRyZXNzIGlzIGludmFsaWQuAAAAAAAWcHJvcG9zZV9tZXJjaGFudF9vd25lcgAAAAAAAgAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAluZXdfb3duZXIAAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEZNaW5pbXVtIGJpbGxpbmcgcGVyaW9kcyByZXF1aXJlZCBiZWZvcmUgY2FuY2VsbGF0aW9uLiBEZWZhdWx0cyB0byBgMGAuAAAAAAAXcGxhbl9taW5pbXVtX2NvbW1pdG1lbnQAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAApFQYXVzZSBvciByZXN1bWUgY2hhcmdpbmcgZm9yIGV2ZXJ5IG1hbmRhdGUgYWdhaW5zdCBvbmUgcGxhbiAoIzMxNSkuCgpQYXVzaW5nIGRvZXMgbm90IGRlYWN0aXZhdGUgdGhlIHBsYW46IGl0IGtlZXBzIGFjY2VwdGluZyBuZXcKc3Vic2NyaWJlcnMsIGFuZCBpdHMgb3BlbiBtYW5kYXRlcyBhcmUgbm90IGNhbmNlbGxlZCBvciBtb3ZlZC4gQm90aApgY2hhcmdlYCBhbmQgYGZsYWdfZmFpbGVkX2NoYXJnZWAg" +
        "cmVqZWN0IGEgbWFuZGF0ZSB3aG9zZSBwbGFuIGlzCnBhdXNlZCwgc28gbm8gY2hhcmdlIHNldHRsZXMgdW50aWwgdGhlIG1lcmNoYW50IHJlc3VtZXMuIFRoaXMgbGV0cyBhCm1lcmNoYW50IHN0b3AgYmlsbGluZyBkdXJpbmcgYSBkaXNwdXRlIHdpdGhvdXQgZm9yY2luZyBzdWJzY3JpYmVycwp0byByZS1zdWJzY3JpYmUgYWZ0ZXJ3YXJkcy4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZyb20gdGhlIHBsYW4n" +
        "cyBtZXJjaGFudC4KCiMgRXZlbnRzCkVtaXRzIFtgUGxhbkNoYXJnZXNQYXVzZWRDaGFuZ2VkYF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZSBwbGFuIGRvZXMgbm90IGV4aXN0LCBvcgpbYEVycm9yOjpOb3RQbGFuT3duZXJgXSBpZiBgbWVyY2hhbnRgIGRvZXMgbm90IG93biBpdC4AAAAAAAAXc2V0X3BsYW5fY2hhcmdlc19wYXVzZWQAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAAT" +
        "AAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAsJBbGxvdyBvciBmb3JiaWQgcGFydGlhbCBjaGFyZ2VzIG9uIGEgcGxhbiAoIzQyOSkuCgpXaGlsZSBhbGxvd2VkLCBhIGR1ZSBjaGFyZ2UgdGhlIHN1YnNjcmliZXIncyB2YXVsdCBjYW5ub3QgZnVsbHkKY292ZXIgYmlsbHMgd2hhdCBpcyB0aGVyZSBpbnN0ZWFkIG9mIGJlaW5nIHNraXBwZWQuIEl0IGNhbiBvbmx5CmV2ZXIgcmVkdWNlIHdoYXQgYSBzdWJzY3JpYmVyIHBheXMgZm9yIGEgY3ljbGU6IHRoZSBz" +
        "aG9ydGZhbGwgaXMKbm90IGNhcnJpZWQgb3ZlciwgYW5kIHRoZSBuZXh0IGN5Y2xlIGFza3MgZm9yIHRoZSBmdWxsIHByaWNlLiBUaGUKc2V0dGluZyBpcyByZWFkIGF0IGVhY2ggY2hhcmdlLCBzbyBpdCBhcHBsaWVzIHRvIG9wZW4gbWFuZGF0ZXMgdG9vLgoKUGxhbnMgc3RhcnQgd2l0aCBwYXJ0aWFsIGNoYXJnZXMgb2ZmIHVubGVzcyBwdWJsaXNoZWQgdGhyb3VnaApgY3JlYXRlX3BsYW5zYCB3aXRoIGBhbGxvd19wYXJ0" +
        "aWFsX2NoYXJnZWAgc2V0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuUGFydGlhbENoYXJnZVNldGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpQbGFuTm90Rm91bmRgXSBpZiB0aGUgcGxhbiBkb2VzIG5vdCBleGlzdCwgb3IKW2BFcnJvcjo6Tm90UGxhbk93bmVyYF0gaWYgYG1lcmNoYW50YCBkb2VzIG5vdCBvd24gaXQuAAAAAAAX" +
        "c2V0X3BsYW5fcGFydGlhbF9jaGFyZ2UAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAAFGFsbG93X3BhcnRpYWxfY2hhcmdlAAAAAQAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAw5TZXQsIGNoYW5nZSBvciByZW1vdmUgdGhlIG1vc3QgbWFuZGF0ZXMgdGhhdCBtYXkgYmUgb3BlbiBvbiBhIHBsYW4KYXQgb25jZSAoIzIxNCkuIGAwYCByZW1vdmVzIHRoZSBjYXAuCgpUaGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0IHJlYWRzIHRoZSBjYXAgYXQgZXZlcnkgc2lnbi11cCwgYW5kIGF0CmV2ZXJ5IGB1cGdyYWRlYCBvbnRvIHRoZSBwbGFuLCBhbmQgcmVmdXNlcyB3aXRoIGl0cyBgUGxhbkZ1bGxg" +
        "CmVycm9yIG9uY2UgdGhhdCBtYW55IG1hbmRhdGVzIGFyZSBvcGVuLiBQYXVzZWQgYW5kIHBhc3QtZHVlCm1hbmRhdGVzIGhvbGQgdGhlaXIgc2VhdDsgYSBjYW5jZWxsZWQsIGVuZGVkIG9yIGNvbXBsZXRlZCBvbmUKZnJlZXMgaXQuCgpBIGNhcCBiZWxvdyB0aGUgbnVtYmVyIG9mIG1hbmRhdGVzIGFscmVhZHkgb3BlbiBpcyBhY2NlcHRlZCBhbmQKY2xvc2VzIG5vbmUgb2YgdGhlbTogdGhleSBrZWVwIGNoYXJnaW5nIG9u" +
        "IHRoZWlyIGZyb3plbiB0ZXJtcywgYW5kCnRoZSBwbGFuIHRha2VzIG5vIG5ldyBzdWJzY3JpYmVyIHVudGlsIGVub3VnaCBvZiB0aGVtIGhhdmUgY2xvc2VkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuTWF4U3Vic2NyaWJlcnNTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9l" +
        "cyBub3QgZXhpc3QsIG9yCltgRXJyb3I6Ok5vdFBsYW5Pd25lcmBdIGlmIGBtZXJjaGFudGAgZG9lcyBub3Qgb3duIGl0LgAAAAAAGHNldF9wbGFuX21heF9zdWJzY3JpYmVycwAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAA9tYXhfc3Vic2NyaWJlcnMAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAo1QdWJsaXNoIGEgcGxhbiBmcm9tIGEgdGVtcGxhdGUsIHN1cHBseWluZyBvbmx5IHRoZSB0b2tlbiBpdCBpcwpwcmljZWQgaW4gYW5kIHRoZSBwcmljZSAoIzQ3MCkuCgpUaGUgcGxhbidzIG5hbWUsIGRlc2NyaXB0aW9uLCBwZXJpb2QgYW5kIGtlZXBlciB0aXAgYXJlIGNvcGllZCBmcm9tCnRoZSB0ZW1wbGF0ZS4gRXZlcnl0aGluZyBlbHNlIHRha2VzIGBjcmVhdGVfcGxhbmAncyBuZXV0cmFsIHZhbHVlOgpu" +
        "byB0ZXJtcyBsaW5rLCBjYXRlZ29yeSwgYXZhaWxhYmlsaXR5IGN1dG9mZiwgcmVmZXJyYWwgc2hhcmUsCnN1YnNjcmliZXIgY2FwIG9yIHJldHJ5IHdpbmRvdywgYW5kIHRoZSBtZXJjaGFudCBpcyB0aGUgcGF5b3V0LiBUaGUKcmVzdWx0IGlzIGFuIG9yZGluYXJ5IHBsYW4sIHNvIHRoZSBwZXItcGxhbiBzZXR0ZXJzIGFwcGx5IHRvIGl0LgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRg" +
        "LgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuQ3JlYXRlZGBdLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpUZW1wbGF0ZU5vdEZvdW5kYF0gaWYgbm8gc3VjaCB0ZW1wbGF0ZSBleGlzdHMsIGFuZApvdGhlcndpc2UgdGhlIHNhbWUgZXJyb3JzIGFzIGBjcmVhdGVfcGxhbmAgZm9yIGB0b2tlbmAgYW5kIGBhbW91bnRgLgAAAAAAABljcmVhdGVfcGxhbl9mcm9tX3RlbXBsYXRlAAAAAAAABAAAAAAAAAAIbWVyY2hhbnQAAAAT" +
        "AAAAAAAAAAt0ZW1wbGF0ZV9pZAAAAAAGAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAJdUaGUgcGxhbidzIHByZS1jaGFyZ2Ugbm90aWNlIHdpbmRvdyBpbiBsZWRnZXJzICgjNDM3KTsgYDBgIG1lYW5zCm5vdGljZXMgYXJlIG9mZi4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QuAAAAABlwcmVfY2hhcmdlX25vdGljZV9sZWRnZXJzAAAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJv" +
        "cgAAAA==",
        "AAAAAAAAAX1Db25maWd1cmUgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCB3aG9zZSBhZGRyZXNzIGNhbm5vdCBiZSB1c2VkIGFzCmEgcGxhbiB0b2tlbi4gVGhpcyBpcyBzZXQgYWZ0ZXIgZGVwbG95bWVudCBiZWNhdXNlIHRoZSByZWdpc3RyeSBpcwpkZXBsb3llZCBiZWZvcmUgdGhlIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgd2hpY2ggZGVwZW5kcyBvbiBpdC4KCiMgQXV0aApSZXF1aXJlcyBhdXRob3JpemF0aW9uIGZy" +
        "b20gdGhlIGNvbnRyYWN0IGFkbWluLgoKIyBFdmVudHMKRW1pdHMgbm8gZXZlbnRzLgoKIyBFcnJvcnMKUmV0dXJucyBbYEVycm9yOjpOb3RJbml0aWFsaXplZGBdIGlmIHRoZSByZWdpc3RyeSBoYXMgbm8gYWRtaW4uCgojIFJvbGUKKiphZG1pbioqICgjNDI0KS4AAAAAAAAZc2V0X3N1YnNjcmlwdGlvbl9jb250cmFjdAAAAAAAAAEAAAAAAAAADHN1YnNjcmlwdGlvbgAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA6FTY2hlZHVsZSwgbW92ZSBvciBjbGVhciB0aGUgbGVkZ2VyIGF0IHdoaWNoIGEgcGxhbiBiZWNvbWVzCnN1YnNjcmliYWJsZSAoIzIxNiksIGZvciBjb29yZGluYXRlZCBsYXVuY2hlcy4KCmBTb21lKGFjdGl2YXRpb25fbGVkZ2VyKWAgc3RhcnRzIHRoZSBwbGFuIGluIHRoZSBmdXR1cmU6IHRoZQpzdWJzY3JpcHRpb24gY29udHJhY3QgcmVqZWN0cyBhIHNpZ24tdXAgYmVmb3JlIHRoYXQgbGVkZ2VyIHdpdGgK" +
        "aXRzIGBQbGFuTm90WWV0QWN0aXZlYCBlcnJvciwgYW5kIGFjY2VwdHMgc2lnbi11cHMgZnJvbSB0aGF0CmxlZGdlciBvbi4gYE5vbmVgIGNsZWFycyB0aGUgc2NoZWR1bGUsIHNvIHRoZSBwbGFuIGlzIHN1YnNjcmliYWJsZQphcyBzb29uIGFzIGl0IGlzIGFjdGl2ZS4gVGhlIHBsYW4ncyBgYWN0aXZlYCBmbGFnIGlzIHVuY2hhbmdlZDoKYSBkZWFjdGl2YXRlZCBwbGFuIHN0aWxsIHJlamVjdHMgZXZlcnkgc2lnbi11cCB1" +
        "bnRpbCByZWFjdGl2YXRlZC4KTWFuZGF0ZXMgb3BlbmVkIGFmdGVyIHRoZSBhY3RpdmF0aW9uIGxlZGdlciBrZWVwIGNoYXJnaW5nIG9uCnRoZWlyIGZyb3plbiB0ZXJtcyBpZiB0aGUgcGxhbiBpcyBsYXRlciBkZWFjdGl2YXRlZCBvciBleHBpcmVzLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuQWN0aXZhdGlvblNldGBdLgoKIyBFcnJvcnMK" +
        "UmV0dXJucyBbYEVycm9yOjpJbnZhbGlkQWN0aXZhdGlvbkxlZGdlcmBdIGlmIGBhY3RpdmF0aW9uX2xlZGdlcmAKaXMgbm90IGFmdGVyIHRoZSBjdXJyZW50IGxlZGdlciBzZXF1ZW5jZSwKW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QsIG9yCltgRXJyb3I6Ok5vdFBsYW5Pd25lcmBdIGlmIGBtZXJjaGFudGAgZG9lcyBub3Qgb3duIGl0LgAAAAAAABpzZXRfcGxhbl9hY3RpdmF0" +
        "aW9uX2xlZGdlcgAAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAAEWFjdGl2YXRpb25fbGVkZ2VyAAAAAAAD6AAAAAQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAA1RTZXQgaG93IG1hbnkgbGVkZ2VycyBiZWZvcmUgYSBjaGFyZ2UgZmFsbHMgZHVlIGEgYENoYXJnZVVwY29taW5nYApub3RpY2UgbWF5IGJlIGVtaXR0ZWQgZm9yIG1hbmRhdGVzIG9uIHRoaXMgcGxhbiAoIzQzNyksIHNvIHRoZQpiYWNrZW5kIGNhbiB3YXJuIHN1YnNjcmliZXJzIGFoZWFkIG9mIHRoZSBkZWJpdC4gYDBgLCB0aGUgZGVmYXVsdCwKdHVybnMgbm90aWNlcyBvZmYuIEEgbGVkZ2VyIGNsb3NlcyBh" +
        "Ym91dCBldmVyeSA1IHNlY29uZHMsIHNvCmAxN18yODBgIGlzIHJvdWdobHkgb25lIGRheS4KClRoZSBzZXR0aW5nIGlzIHJlYWQgbGl2ZSBieSB0aGUgc3Vic2NyaXB0aW9uIGNvbnRyYWN0J3MKYG5vdGlmeV91cGNvbWluZ19jaGFyZ2VgIChhIGtlZXBlciBvciBpbmRleGVyIHRyaWdnZXJzIHRoZQplbWlzc2lvbiksIHNvIGEgY2hhbmdlIGFwcGxpZXMgdG8gZXZlcnkgb3BlbiBtYW5kYXRlJ3MgbmV4dCBub3RpY2UuCkl0" +
        "IG5ldmVyIGFmZmVjdHMgd2hlbiBvciBob3cgbXVjaCBpcyBjaGFyZ2VkLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSB0aGUgcGxhbidzIG1lcmNoYW50LgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuUHJlQ2hhcmdlTm90aWNlU2V0YF0uCgojIEVycm9ycwpSZXR1cm5zIFtgRXJyb3I6OlByZUNoYXJnZU5vdGljZVRvb0xvbmdgXSBpZgpgcHJlX2NoYXJnZV9ub3RpY2VfbGVkZ2Vyc2AgZXhjZWVkcwpbYE1B" +
        "WF9QUkVfQ0hBUkdFX05PVElDRV9MRURHRVJTYF0sIFtgRXJyb3I6OlBsYW5Ob3RGb3VuZGBdIGlmIHRoZQpwbGFuIGRvZXMgbm90IGV4aXN0LCBvciBbYEVycm9yOjpOb3RQbGFuT3duZXJgXSBpZiBgbWVyY2hhbnRgIGRvZXMKbm90IG93biBpdC4AAAAac2V0X3BsYW5fcHJlX2NoYXJnZV9ub3RpY2UAAAAAAAMAAAAAAAAACG1lcmNoYW50AAAAEwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAABlwcmVfY2hhcmdlX25vdGlj" +
        "ZV9sZWRnZXJzAAAAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAdlTZXQgdGhlIG1pbmltdW0gbnVtYmVyIG9mIGJpbGxpbmcgcGVyaW9kcyBhIG1hbmRhdGUgbXVzdCBjb21wbGV0ZQpiZWZvcmUgaXRzIHN1YnNjcmliZXIgbWF5IGNhbmNlbCBpdC4KCmAwYCBkaXNhYmxlcyB0aGUgY29tbWl0bWVudC4gRXhpc3RpbmcgbWFuZGF0ZXMga2VlcCB0aGUgdmFsdWUgY29waWVkCndoZW4gdGhleSB3ZXJlIG9wZW5lZDsgY2hhbmdpbmcgdGhpcyBzZXR0aW5nIGRvZXMgbm90IHJlcHJp" +
        "Y2Ugb3IKcmV3cml0ZSB0aGVtLgoKIyBBdXRoClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgbWVyY2hhbnRgLgoKIyBFdmVudHMKRW1pdHMgW2BQbGFuTWluaW11bUNvbW1pdG1lbnRTZXRgXS4KCiMgRXJyb3JzClJldHVybnMgW2BFcnJvcjo6UGxhbk5vdEZvdW5kYF0gaWYgdGhlIHBsYW4gZG9lcyBub3QgZXhpc3QsIG9yCltgRXJyb3I6Ok5vdFBsYW5Pd25lcmBdIGlmIGBtZXJjaGFudGAgZG9lcyBub3Qgb3duIGl0" +
        "LgAAAAAAABtzZXRfcGxhbl9taW5pbXVtX2NvbW1pdG1lbnQAAAAAAwAAAAAAAAAIbWVyY2hhbnQAAAATAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAAD21pbmltdW1fcGVyaW9kcwAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAgAAANxBIFBheWZsb3cgb3BlcmF0aW9uIHdob3NlIGxlZGdlci1zdG9yYWdlIHJlbnQgY2FuIGJlIGVzdGltYXRlZCAoIzQ4NykuCgpFYWNoIHZhcmlhbnQgbmFtZXMgdGhlIGVudHJpZXMgYSBzdWNjZXNzZnVsIGNhbGwgY3JlYXRlcyBhbmQgdGhlbiBrZWVwcwphbGl2ZSBmb3IgW2BQRVJTSVNUX0JVTVBgXSBsZWRnZXJzICg5MCBkYXlzKS4gU2VlIFtgZXN0aW1hdGVfc3RvcmFnZV9jb3N0YF0uAAAAAAAAABBTdG9y" +
        "YWdlT3BlcmF0aW9uAAAAAwAAAAAAAAB1UHVibGlzaGluZyBhIHBsYW4gdGhyb3VnaCBgcGxhbi1yZWdpc3RyeWA6IHRoZSBgUGxhbmAgZW50cnkgYW5kIHRoZQptZXJjaGFudCBhbmQgdG9rZW4gaW5kZXggZW50cmllcyB3cml0dGVuIHdpdGggaXQuAAAAAAAABFBsYW4AAAAAAAAAbU9wZW5pbmcgYSB2YXVsdCBiYWxhbmNlIGZvciBvbmUgdG9rZW46IHRoZSBgQmFsYW5jZWAgZW50cnkgYW5kIHRoZQpwZXItdG9rZW4gY2Fw" +
        "IGFuZCBsaW1pdCBlbnRyaWVzIGJlc2lkZSBpdC4AAAAAAAAFVmF1bHQAAAAAAAAAAAAApE9wZW5pbmcgYSBtYW5kYXRlIHRocm91Z2ggYHN1YnNjcmlwdGlvbmA6IHRoZSBgTWFuZGF0ZWAgZW50cnksIGl0cwpzdWJzY3JpYmVyLCBtZXJjaGFudCBhbmQgcGxhbiBpbmRleCBzbG90cywgdGhlIHNlYXQgY291bnRlciBhbmQgdGhlCm1lcmNoYW50LXNsb3QgcG9zaXRpb24gZW50cnkuAAAAB01hbmRhdGUA",
        "AAAAAQAAARpBIG1lcmNoYW50LXB1Ymxpc2hlZCBjaGFyZ2UgdGVtcGxhdGUuIEl0cyBiaWxsaW5nIHRlcm1zIGFyZSBpbW11dGFibGU6CmNoYW5naW5nIHByaWNlLCBwZXJpb2Qgb3Iga2VlcGVyIHRpcCByZXF1aXJlcyBwdWJsaXNoaW5nIGEgbmV3IHBsYW4gc28KZXhpc3RpbmcgbWFuZGF0ZXMgY2FuIG5ldmVyIGJlIHJlcHJpY2VkIHVuZGVyIGEgc3Vic2NyaWJlci4gVGhlIG1lcmNoYW50Cm1heSByZW5hbWUgdGhlIHBs" +
        "YW4gb3IgdXBkYXRlIGl0cyBgYWN0aXZlYCBmbGFnIGFuZCBgc3VjY2Vzc29yX2lkYC4AAAAAAAAAAAAEUGxhbgAAABMAAABAU0VQLTQxIHRva2VucyB0aGlzIHBsYW4gYWNjZXB0cyBmb3Igc3Vic2NyaXB0aW9uIGFuZCBzZXR0bGVtZW50LgAAAA9hY2NlcHRlZF90b2tlbnMAAAAD6gAAABMAAABTV2hldGhlciB0aGUgcGxhbiBhY2NlcHRzIG5ldyBzdWJzY3JpcHRpb25zLiBJbmFjdGl2ZSBwbGFucyBjYW5ub3QgYmUgc3Vi" +
        "c2NyaWJlZCB0by4AAAAABmFjdGl2ZQAAAAAAAQAAAP9XaGV0aGVyIGBjaGFyZ2VgIG1heSBiaWxsIHdoYXRldmVyIHRoZSBzdWJzY3JpYmVyJ3MgdmF1bHQgY2FuIGNvdmVyCndoZW4gaXQgaG9sZHMgbGVzcyB0aGFuIHRoZSBmdWxsIHByaWNlICgjNDI5KS4gYGZhbHNlYCwgdGhlCmRlZmF1bHQsIHNraXBzIHN1Y2ggYSBjaGFyZ2UgZW50aXJlbHkuIFRoZSBzaG9ydGZhbGwgaXMgbm90IGNhcnJpZWQKb3ZlciwgYW5kIHRo" +
        "ZSBuZXh0IGN5Y2xlIGlzIGJpbGxlZCBhdCB0aGUgZnVsbCBwcmljZSBhZ2Fpbi4AAAAAFGFsbG93X3BhcnRpYWxfY2hhcmdlAAAAAQAAAL1BbW91bnQgY2hhcmdlZCBwZXIgcGVyaW9kLCBpbiB0aGUgdG9rZW4ncyBzbWFsbGVzdCB1bml0LiBUaGlzIGlzIHdoYXQKdGhlIHN1YnNjcmliZXIgcGF5cyBpbiB0b3RhbDsgdGhlIHByb3RvY29sIGZlZSBhbmQgdGhlIGtlZXBlciB0aXAgYXJlCmJvdGggdGFrZW4gb3V0IG9mIGl0" +
        "IGJlZm9yZSB0aGUgbWVyY2hhbnQgaXMgcGFpZC4AAAAAAAAGYW1vdW50AAAAAAALAAAA9lVuaXggc2Vjb25kcyBhZnRlciB3aGljaCB0aGUgcGxhbiBzdG9wcyBhY2NlcHRpbmcgbmV3IHN1YnNjcmliZXJzOwowIG1lYW5zIGl0IGlzIGF2YWlsYWJsZSBmb3JldmVyLiBPbmx5IG5ldyBzdWJzY3JpcHRpb25zIGFyZQphZmZlY3RlZDogbWFuZGF0ZXMgb3BlbmVkIGJlZm9yZSB0aGUgY3V0b2ZmIGtlZXAgYmlsbGluZy4gVGhl" +
        "CnN1YnNjcmlwdGlvbiBjb250cmFjdCBlbmZvcmNlcyB0aGUgY3V0b2ZmIGluIGBzdWJzY3JpYmVgLgAAAAAAD2F2YWlsYWJsZV91bnRpbAAAAAAGAAABN01lcmNoYW50LWNob3NlbiB0YXhvbm9teSB0YWdzIHN1Y2ggYXMgYHNhYXNgLCBgbWVkaWFgIG9yCmBzZXJ2aWNlc2AgKCM0MzQpLiBBdCBtb3N0IGBNQVhfQ0FURUdPUklFU2AgZW50cmllcywgZWFjaCAxIHRvCmBNQVhfQ0FURUdPUllfTEVOYCBieXRlcyBvZiBBU0NJ" +
        "SSBsZXR0ZXJzLCBkaWdpdHMgYW5kIGh5cGhlbnMsIG5vCmR1cGxpY2F0ZXMuIFVubGlrZSBgY2F0ZWdvcnlgIHRoZXNlIGFyZSBtZXRhZGF0YSwgbm90IGZyb3plbgp0ZXJtczogdGhlIG1lcmNoYW50IG1heSByZXRhZyBhIHBsYW4gd2l0aCBgc2V0X3BsYW5fY2F0ZWdvcmllc2AuAAAAAApjYXRlZ29yaWVzAAAAAAPqAAAAEAAAAQlNZXJjaGFudC1zZWxlY3RlZCBkaXNjb3ZlcnkgY2F0ZWdvcnksIHNvIHN1YnNjcmliZXJz" +
        "IGNhbiBicm93c2UKcGxhbnMgYnkgd2hhdCB0aGV5IGFyZSBmb3IuIFNvcm9iYW4gc3ltYm9scyBhcmUgc2hvcnQgYW5kIGxpbWl0ZWQgdG8KdGhlIHN5bWJvbCBhbHBoYWJldCwgd2hpY2ggaXMgd2hhdCBtYWtlcyB0aGVtIGNoZWFwIHRvIGluZGV4OyB0aGlzCm1heSBiZSBlbXB0eSwgYW5kIGl0IGlzIGZyb3plbiB3aXRoIHRoZSByZXN0IG9mIHRoZSBwbGFuJ3MgdGVybXMuAAAAAAAACGNhdGVnb3J5AAAAEQAAAIlTaG9y" +
        "dCwgcGxhaW4gc3VtbWFyeSBvZiB3aGF0IHRoZSBwbGFuIGluY2x1ZGVzLCBzaG93biB0bwpzdWJzY3JpYmVycyBuZXh0IHRvIHRoZSBuYW1lLiBBdCBtb3N0IGBNQVhfREVTQ1JJUFRJT05fTEVOYCBieXRlczsKbWF5IGJlIGVtcHR5LgAAAAAAAAtkZXNjcmlwdGlvbgAAAAAQAAAAR1VuaXF1ZSBpZGVudGlmaWVyIGZvciB0aGUgcGxhbiwgYWxsb2NhdGVkIHNlcXVlbnRpYWxseSBzdGFydGluZyBmcm9tIDEuAAAAAAJpZAAA" +
        "AAAABgAAAMZTaGFyZSBvZiBlYWNoIGNoYXJnZSBwYWlkIHRvIHdoaWNoZXZlciBhY2NvdW50IHNldHRsZXMgaXQsIGluIGJhc2lzCnBvaW50cyBvZiB0aGUgbWVyY2hhbnQncyBzaGFyZS4gMCBtZWFucyB0aGUgbWVyY2hhbnQga2VlcHMgaXQgYWxsLgpBdCBtb3N0IGBNQVhfS0VFUEVSX0JQU2A7IHRoZSByZWdpc3RyeSByZWplY3RzIGFueXRoaW5nIGhpZ2hlci4AAAAAAAprZWVwZXJfYnBzAAAAAAAEAAAAhk1heGltdW0g" +
        "bnVtYmVyIG9mIHNpbXVsdGFuZW91c2x5LW9wZW4gbWFuZGF0ZXMgdGhlIHBsYW4gYWNjZXB0czsgMAptZWFucyB1bmxpbWl0ZWQuIEZyb3plbiBpbnRvIHRoZSBwbGFuLCBjaGVja2VkIG9uIGVhY2ggbmV3IHNpZ24tdXAuAAAAAAAPbWF4X3N1YnNjcmliZXJzAAAAAAQAAABDQWNjb3VudCB0aGF0IHB1Ymxpc2hlcyB0aGUgcGxhbiBhbmQgcmVjZWl2ZXMgc3Vic2NyaXB0aW9uIHBheW1lbnRzLgAAAAAIbWVyY2hhbnQAAAAT" +
        "AAAAakh1bWFuLXJlYWRhYmxlIGxhYmVsIHNob3duIHRvIHN1YnNjcmliZXJzLCBlLmcuICJQcm8gTW9udGhseSIuCkF0IG1vc3QgYE1BWF9OQU1FX0xFTmAgYnl0ZXM7IG1heSBiZSBlbXB0eS4AAAAAAARuYW1lAAAAEAAAAMhBY2NvdW50IHRoYXQgYWN0dWFsbHkgcmVjZWl2ZXMgdGhlIG1lcmNoYW50J3Mgc2hhcmUgb2YgZWFjaCBjaGFyZ2UuCkZyb3plbiBpbnRvIGV2ZXJ5IG1hbmRhdGUgYXQgc2lnbi11cCwgc28gYSBs" +
        "YXRlciBwYXlvdXQgY2hhbmdlIG9yIGEKcGxhbi1vd25lcnNoaXAgdHJhbnNmZXIgbmV2ZXIgcmVkaXJlY3RzIGFuIG9wZW4gbWFuZGF0ZSdzIGZ1bmRzLgAAAAZwYXlvdXQAAAAAABMAAAAaQmlsbGluZyBwZXJpb2QgaW4gc2Vjb25kcy4AAAAAAAZwZXJpb2QAAAAAAAYAAAC/UmVmZXJyYWwgc2hhcmUgcGFpZCB0byBhIG1hbmRhdGUncyByZWZlcnJlciwgaW4gYmFzaXMgcG9pbnRzIG9mIHRoZQptZXJjaGFudCdzIHNoYXJl" +
        "IChvdXQgb2YgdGhlIG1lcmNoYW50J3Mgb3duIG1vbmV5LCBuZXZlciB0aGUgZmVlIG9yCnRpcCkuIDAgZGlzYWJsZXMgcmVmZXJyYWxzLiBBdCBtb3N0IGBNQVhfUkVGRVJSQUxfQlBTYC4AAAAADHJlZmVycmFsX2JwcwAAAAQAAAEFTnVtYmVyIG9mIGxlZGdlcnMgYWZ0ZXIgYSBjaGFyZ2UgZmFsbHMgZHVlIGR1cmluZyB3aGljaCBhIGZhaWxlZApjaGFyZ2UgbWF5IGJlIHJldHJpZWQgYmVmb3JlIHRoZSBtYW5kYXRlIGlz" +
        "IG1hcmtlZCBmYWlsZWQgKCMzNDMpLgpGcm96ZW4gaW50byBlYWNoIG1hbmRhdGUgYXQgc2lnbi11cC4gYE5vbmVgIGtlZXBzIHRoZSBoaXN0b3JpY2FsCmJlaGF2aW91cjogYSBmYWlsdXJlIGNhbiBiZSBmbGFnZ2VkIGFzIHNvb24gYXMgdGhlIGNoYXJnZSBpcyBkdWUuAAAAAAAAFHJldHJ5X3dpbmRvd19sZWRnZXJzAAAD6AAAAAQAAAFIVGhlIHBsYW4gdGhhdCByZXBsYWNlcyB0aGlzIG9uZSwgaWYgdGhlIG1lcmNoYW50" +
        "IHJldGlyZWQgaXQuIFNldCBieQpgc2V0X3N1Y2Nlc3NvcmAgYW5kIHJlYWQgdGhyb3VnaCBgZ2V0X3BsYW5gLCBzbyBhcHBzIGNhbiBwb2ludCBhCnN1YnNjcmliZXIgYXQgdGhlIHJlcGxhY2VtZW50IHdpdGhvdXQgYSBzZWNvbmQgbG9va3VwLiAwIG1lYW5zIHRoZSBwbGFuCmhhcyBubyBzdWNjZXNzb3IuIFRoZSBwb2ludGVyIG5ldmVyIHJlLXByaWNlcyBhbiBvcGVuIG1hbmRhdGU6IGEgbWFuZGF0ZQprZWVwcyB0aGUg" +
        "dGVybXMgb2YgdGhlIHBsYW4gaXQgd2FzIG9wZW5lZCBhZ2FpbnN0LgAAAAxzdWNjZXNzb3JfaWQAAAAGAAAA7kxpbmsgdG8gdGhlIHBsYW4ncyBkZXNjcmlwdGlvbiBhbmQgdGVybXMgb2Ygc2VydmljZSwgc2hvd24gdG8Kc3Vic2NyaWJlcnMgYmVmb3JlIHRoZXkgb3BlbiBhIG1hbmRhdGUuIEF0IG1vc3QgYE1BWF9URVJNU19MRU5gCigyMDApIGJ5dGVzOyBtYXkgYmUgZW1wdHkuIFNlbGYtZGVjbGFyZWQgYnkgdGhlIG1l" +
        "cmNoYW50LCBsaWtlIHRoZQpwcm9maWxlIFVSTDogdGhlIGNvbnRyYWN0IGRvZXMgbm90IHZlcmlmeSBpdC4AAAAAAAl0ZXJtc191cmkAAAAAAAAQ",
        "AAAAAQAAAX5UaGUgc2xpY2Ugb2YgYSBwbGFuIHRoYXQgc2V0dGxpbmcgYSBjaGFyZ2UgbmVlZHMsIHJldHVybmVkIGJ5IHRoZQpyZWdpc3RyeSdzIGBwbGFuX2NoYXJnZV90ZXJtc2AgaW4gb25lIGNhbGwuIGBjaGFyZ2VgIHVzZWQgdG8gbWFrZSB0d28KcmVnaXN0cnkgY2FsbHMgcGVyIHNldHRsZW1lbnQgKGBwbGFuX2NoYXJnZXNfcGF1c2VkYCwgdGhlbiBgZ2V0X3BsYW5gCmZvciB0aGUgY29tbWl0dGVkLXJldmVudWUg" +
        "cmVmcmVzaCksIGFuZCBlYWNoIG9uZSBsb2FkZWQgdGhlIHdob2xlCmBQbGFuYCBlbnRyeS4gYG1lcmNoYW50YCBpcyByZWFkIGxpdmUsIG5vdCBjYWNoZWQgYnkgdGhlIGNhbGxlciwKYmVjYXVzZSBhIHBsYW4tb3duZXJzaGlwIHRyYW5zZmVyIGNoYW5nZXMgaXQuAAAAAAAAAAAAD1BsYW5DaGFyZ2VUZXJtcwAAAAAFAAAAW1doZXRoZXIgYSBjaGFyZ2UgbWF5IHNldHRsZSBmb3IgbGVzcyB0aGFuIHRoZSBmdWxsIHByaWNl" +
        "IHdoZW4gdGhlCnZhdWx0IGZhbGxzIHNob3J0ICgjNDI5KS4AAAAAFGFsbG93X3BhcnRpYWxfY2hhcmdlAAAAAQAAAD1XaGV0aGVyIHRoZSBtZXJjaGFudCBoYXMgcGF1c2VkIGNoYXJnaW5nIGZvciB0aGUgcGxhbiAoIzMxNSkuAAAAAAAADmNoYXJnZXNfcGF1c2VkAAAAAAABAAAAGkN1cnJlbnQgb3duZXIgb2YgdGhlIHBsYW4uAAAAAAAIbWVyY2hhbnQAAAATAAAAGkJpbGxpbmcgcGVyaW9kIGluIHNlY29uZHMuAAAAAAAG" +
        "cGVyaW9kAAAAAAAGAAAAKFNFUC00MSB0b2tlbiB0aGUgcGxhbiBpcyBkZW5vbWluYXRlZCBpbi4AAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAADVSZWFkLW9ubHkgZGVwbG95bWVudCBpZGVudGl0eSBhbmQgd2lyaW5nIGluZm9ybWF0aW9uLgAAAAAAAAAAAAAOQ29udHJhY3RIZWFsdGgAAAAAAAUAAAA6TGlua2VkIHBsYW4gcmVnaXN0cnkgY29udHJhY3QsIGlmIHRoaXMgY29udHJhY3Qga25vd3Mgb25lLgAAAAAACHJlZ2lzdHJ5AAAD6AAAABMAAAA5TGlua2VkIHN1YnNjcmlwdGlvbiBjb250cmFjdCwgaWYgdGhpcyBjb250cmFjdCBrbm93cyBvbmUuAAAA" +
        "AAAADHN1YnNjcmlwdGlvbgAAA+gAAAATAAAAQ0xpbmtlZCB0b2tlbiBjb250cmFjdCwgaWYgdGhlIGRlcGxveW1lbnQgaGFzIGEgc2luZ2xlIGdsb2JhbCB0b2tlbi4AAAAABXRva2VuAAAAAAAD6AAAABMAAAAyTGlua2VkIHZhdWx0IGNvbnRyYWN0LCBpZiB0aGlzIGNvbnRyYWN0IGtub3dzIG9uZS4AAAAAAAV2YXVsdAAAAAAAA+gAAAATAAAAGkNvbnRyYWN0IHNlbWFudGljIHZlcnNpb24uAAAAAAAHdmVyc2lvbgAAAAAQ",
      ]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, Error>>,
    health : this.txFromJson<ContractHealth>,
    profile : this.txFromJson<Result<Profile, Error>>,
    version : this.txFromJson<string>,
    get_plan : this.txFromJson<Result<Plan, Error>>,
    plan_tags : this.txFromJson<Result<Array<string>, Error>>,
    list_plans : this.txFromJson<Array<PlanListing>>,
    create_plan : this.txFromJson<Result<bigint, Error>>,
    delete_plan : this.txFromJson<Result<number, Error>>,
    plan_paused : this.txFromJson<Result<boolean, Error>>,
    set_profile : this.txFromJson<Result<null, Error>>,
    token_plans : this.txFromJson<Array<bigint>>,
    accept_admin : this.txFromJson<Result<null, Error>>,
    create_plans : this.txFromJson<Result<Array<bigint>, Error>>,
    next_plan_id : this.txFromJson<Result<bigint, Error>>,
    plan_expired : this.txFromJson<Result<boolean, Error>>,
    plan_fee_bps : this.txFromJson<Result<number | null, Error>>,
    upgrade_wasm : this.txFromJson<Result<null, Error>>,
    plan_metadata : this.txFromJson<Result<PlanMetadata | null, Error>>,
    propose_admin : this.txFromJson<Result<null, Error>>,
    set_plan_name : this.txFromJson<Result<null, Error>>,
    set_plan_tags : this.txFromJson<Result<null, Error>>,
    set_successor : this.txFromJson<Result<null, Error>>,
    merchant_plans : this.txFromJson<Array<bigint>>,
    plan_activated : this.txFromJson<Result<boolean, Error>>,
    plan_setup_fee : this.txFromJson<Result<bigint, Error>>,
    plan_tombstone : this.txFromJson<Result<PlanTombstone | null, Error>>,
    deactivate_page : this.txFromJson<Result<number, Error>>,
    set_plan_active : this.txFromJson<Result<null, Error>>,
    set_plan_expiry : this.txFromJson<Result<null, Error>>,
    set_plan_paused : this.txFromJson<Result<null, Error>>,
    upgrade_history : this.txFromJson<Array<UpgradeRecord>>,
    set_plan_fee_bps : this.txFromJson<Result<null, Error>>,
    soft_delete_plan : this.txFromJson<Result<null, Error>>,
    token_plan_count : this.txFromJson<number>,
    accept_plan_owner : this.txFromJson<Result<null, Error>>,
    get_plan_template : this.txFromJson<Result<PlanTemplate, Error>>,
    list_plans_by_tag : this.txFromJson<Array<PlanListing>>,
    plan_charge_terms : this.txFromJson<Result<PlanChargeTerms, Error>>,
    plan_grace_period : this.txFromJson<Result<bigint, Error>>,
    plan_trial_period : this.txFromJson<Result<bigint, Error>>,
    set_plan_metadata : this.txFromJson<Result<null, Error>>,
    plan_expiry_ledger : this.txFromJson<Result<number | null, Error>>,
    propose_plan_owner : this.txFromJson<Result<null, Error>>,
    set_plan_setup_fee : this.txFromJson<Result<null, Error>>,
    list_plans_by_token : this.txFromJson<Array<bigint>>,
    merchant_plan_count : this.txFromJson<number>,
    plan_charges_paused : this.txFromJson<Result<boolean, Error>>,
    set_plan_categories : this.txFromJson<Result<null, Error>>,
    token_plan_listings : this.txFromJson<Array<PlanListing>>,
    create_plan_template : this.txFromJson<Result<bigint, Error>>,
    accept_merchant_owner : this.txFromJson<Result<number, Error>>,
    estimate_storage_cost : this.txFromJson<bigint>,
    next_plan_template_id : this.txFromJson<bigint>,
    set_plan_grace_period : this.txFromJson<Result<null, Error>>,
    set_plan_trial_period : this.txFromJson<Result<null, Error>>,
    merchant_plan_listings : this.txFromJson<Array<PlanListing>>,
    plan_activation_ledger : this.txFromJson<Result<number | null, Error>>,
    propose_merchant_owner : this.txFromJson<Result<null, Error>>,
    plan_minimum_commitment : this.txFromJson<Result<number, Error>>,
    set_plan_charges_paused : this.txFromJson<Result<null, Error>>,
    set_plan_partial_charge : this.txFromJson<Result<null, Error>>,
    set_plan_max_subscribers : this.txFromJson<Result<null, Error>>,
    create_plan_from_template : this.txFromJson<Result<bigint, Error>>,
    pre_charge_notice_ledgers : this.txFromJson<Result<number, Error>>,
    set_subscription_contract : this.txFromJson<Result<null, Error>>,
    set_plan_activation_ledger : this.txFromJson<Result<null, Error>>,
    set_plan_pre_charge_notice : this.txFromJson<Result<null, Error>>,
    set_plan_minimum_commitment : this.txFromJson<Result<null, Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "PlanCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planCreatedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanDeleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planDeletedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanDeleted", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanExpired" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planExpiredEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanExpired", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanRenamed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planRenamedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanRenamed", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanTagsSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planTagsSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanTagsSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlansCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  plansCreatedEventFilter(topicValues?: { merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("PlansCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanExpirySet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planExpirySetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanExpirySet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanFeeBpsSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planFeeBpsSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanFeeBpsSet", topicValues);
  }
  /**
   * Build a topics filter row for the "ProfileUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  profileUpdatedEventFilter(topicValues?: { merchant?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ProfileUpdated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanSetupFeeSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planSetupFeeSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanSetupFeeSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanSoftDeleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planSoftDeletedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanSoftDeleted", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanTransferred" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planTransferredEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanTransferred", topicValues);
  }
  /**
   * Build a topics filter row for the "ContractUpgraded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  contractUpgradedEventFilter(topicValues?: { admin?: string | Address }): string[] {
    return this.spec.eventTopicFilter("ContractUpgraded", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanSuccessorSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planSuccessorSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanSuccessorSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanActivationSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planActivationSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanActivationSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanCategoriesSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planCategoriesSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanCategoriesSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanStatusChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planStatusChangedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanStatusChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanGracePeriodSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planGracePeriodSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanGracePeriodSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanTrialPeriodSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planTrialPeriodSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanTrialPeriodSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanMetadataUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planMetadataUpdatedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanMetadataUpdated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanTemplateCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planTemplateCreatedEventFilter(topicValues?: { admin?: string | Address; template_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanTemplateCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanPartialChargeSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planPartialChargeSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanPartialChargeSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanMaxSubscribersSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planMaxSubscribersSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanMaxSubscribersSet", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanOwnershipProposed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planOwnershipProposedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanOwnershipProposed", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanPreChargeNoticeSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planPreChargeNoticeSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanPreChargeNoticeSet", topicValues);
  }
  /**
   * Build a topics filter row for the "MerchantPlanTransferred" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  merchantPlanTransferredEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("MerchantPlanTransferred", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanChargesPausedChanged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planChargesPausedChangedEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanChargesPausedChanged", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanMinimumCommitmentSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planMinimumCommitmentSetEventFilter(topicValues?: { merchant?: string | Address; plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanMinimumCommitmentSet", topicValues);
  }
  /**
   * Build a topics filter row for the "MerchantOwnershipProposed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  merchantOwnershipProposedEventFilter(topicValues?: { merchant?: string | Address; new_owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("MerchantOwnershipProposed", topicValues);
  }
}