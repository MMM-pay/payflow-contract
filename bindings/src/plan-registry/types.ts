import {Address} from '@stellar/stellar-sdk';

    /**
 * Errors returned by the plan registry contract.
 */
export const Error = {
  /**
   * The contract has already been initialized.
   */
  101 : { message: "AlreadyInitialized" },
  /**
   * The contract or its subscription address has not been initialized.
   */
  102 : { message: "NotInitialized" },
  /**
   * The requested plan ID does not exist in storage.
   */
  103 : { message: "PlanNotFound" },
  /**
   * The caller is not the merchant that owns the plan.
   */
  104 : { message: "NotPlanOwner" },
  /**
   * The plan amount must be positive.
   */
  105 : { message: "InvalidAmount" },
  /**
   * The billing period must be at least `MIN_PERIOD`.
   */
  106 : { message: "InvalidPeriod" },
  /**
   * The plan name exceeds `MAX_NAME_LEN` bytes.
   */
  107 : { message: "NameTooLong" },
  /**
   * A getter found no profile for the merchant.
   */
  108 : { message: "ProfileNotFound" },
  /**
   * `set_profile` was given a name longer than `MAX_NAME_LEN` bytes.
   */
  109 : { message: "ProfileNameTooLong" },
  /**
   * `set_profile` was given a URL longer than `MAX_URL_LEN` bytes.
   */
  110 : { message: "ProfileUrlTooLong" },
  /**
   * `create_plan` was given a keeper tip above `MAX_KEEPER_BPS`.
   */
  111 : { message: "KeeperBpsTooHigh" },
  /**
   * `set_successor` was given a plan that does not exist.
   */
  112 : { message: "SuccessorNotFound" },
  /**
   * A plan cannot be its own successor.
   */
  113 : { message: "SelfSuccessor" },
  /**
   * The replacement plan has no accepted token in common with the plan it
   * replaces, so a subscriber cannot carry its mandate token to it.
   */
  114 : { message: "SuccessorTokenMismatch" },
  /**
   * `create_plan` was given a description longer than
   * `MAX_DESCRIPTION_LEN` bytes.
   */
  115 : { message: "DescriptionTooLong" },
  /**
   * `set_plan_name` was given a name longer than `MAX_NAME_LEN` bytes.
   */
  116 : { message: "PlanNameTooLong" },
  /**
   * `create_plan` was given a terms URI longer than `MAX_TERMS_LEN` bytes.
   */
  117 : { message: "UriTooLong" },
  /**
   * `create_plan` was given a referral rate above `MAX_REFERRAL_BPS`.
   */
  118 : { message: "ReferralBpsTooHigh" },
  /**
   * `create_plan` was given an amount below `MIN_CHARGE_AMOUNT`.
   */
  119 : { message: "AmountTooLow" },
  /**
   * `accept_plan_owner` was called for a plan with no pending ownership
   * proposal, or after the proposal was already accepted.
   */
  120 : { message: "PendingOwnershipNotFound" },
  /**
   * The address accepting ownership is not the one the current owner
   * proposed in `propose_plan_owner`.
   */
  121 : { message: "NotPendingOwner" },
  /**
   * `create_plans` was given no plans.
   */
  122 : { message: "EmptyBatch" },
  /**
   * `create_plans` was given more plans than `MAX_BATCH_PLANS`.
   */
  123 : { message: "BatchTooLarge" },
  /**
   * The next plan ID cannot be represented: the counter is at `u64::MAX`,
   * or a batch would carry it past `u64::MAX`. No plan is written.
   */
  124 : { message: "PlanIdOverflow" },
  /**
   * `accept_admin` was called with no pending admin handover, or after the
   * proposal was already accepted (#238).
   */
  125 : { message: "PendingAdminNotFound" },
  /**
   * The address accepting the admin role is not the one the current admin
   * proposed in `propose_admin` (#238).
   */
  126 : { message: "NotPendingAdmin" },
  /**
   * A configured token address is zero/burn or otherwise invalid (#235).
   *
   * Every entry point that takes an `Address` and returns a `Result`
   * refuses the zero account and contract addresses with this, as does a
   * plan payout (#442).
   */
  127 : { message: "InvalidAddress" },
  /**
   * The plan token address is a reserved Payflow contract address.
   */
  128 : { message: "InvalidToken" },
  /**
   * `create_plan` was given no accepted tokens or listed a token more than
   * once.
   */
  129 : { message: "InvalidAcceptedTokens" },
  /**
   * A plan was given more than `MAX_CATEGORIES` category tags (#434).
   */
  130 : { message: "TooManyCategories" },
  /**
   * A category tag is empty, longer than `MAX_CATEGORY_LEN` bytes,
   * contains a character other than an ASCII letter, digit or hyphen, or
   * appears twice on the same plan (#434).
   */
  131 : { message: "InvalidCategory" },
  /**
   * `set_plan_pre_charge_notice` was given more than
   * `MAX_PRE_CHARGE_NOTICE_LEDGERS` (#437).
   */
  132 : { message: "PreChargeNoticeTooLong" },
  /**
   * `delete_plan` could not cancel the plan's mandates because the call to
   * the configured subscription contract failed (#428). Nothing is deleted.
   */
  133 : { message: "SubscriptionCallFailed" },
  /**
   * `set_plan_expiry` was given an expiry ledger that is not in the
   * future: the plan would already be expired (#479).
   */
  134 : { message: "InvalidExpiryLedger" },
  /**
   * A plan setup fee is negative or overflows when added to its charge.
   */
  135 : { message: "InvalidSetupFee" },
  /**
   * `accept_merchant_owner` was called for a merchant with no pending
   * catalogue-ownership proposal, or after the proposal was already
   * consumed (#219).
   */
  136 : { message: "MerchantOwnerProposalNotFound" },
  /**
   * The address accepting ownership is not the one the merchant proposed
   * in `propose_merchant_owner` (#219).
   */
  137 : { message: "NotPendingMerchantOwner" },
  /**
   * The requested plan version does not exist.
   */
  138 : { message: "PlanVersionNotFound" },
  /**
   * `create_plan` or `create_plans` was given more than
   * `MAX_ACCEPTED_TOKENS` accepted tokens (#234). Nothing is written.
   */
  139 : { message: "TooManyAcceptedTokens" },
  /**
   * The requested plan template does not exist (#470).
   */
  140 : { message: "TemplateNotFound" },
  /**
   * The next template ID cannot be represented: the counter is at
   * `u64::MAX` (#470). No template is written.
   */
  141 : { message: "TemplateIdOverflow" },
  /**
   * `soft_delete_plan` was given an empty reason or one longer than
   * `MAX_TOMBSTONE_REASON_LEN` bytes (#218).
   */
  142 : { message: "InvalidTombstoneReason" },
  /**
   * `soft_delete_plan` was called for a plan that is already soft-deleted,
   * or `set_plan_active(true)` tried to reactivate one (#218).
   */
  143 : { message: "PlanSoftDeleted" },
  /**
   * `set_plan_activation_ledger` was given an activation ledger that is
   * not in the future (#216).
   */
  144 : { message: "InvalidActivationLedger" },
  /**
   * `set_plan_fee_bps` or `create_plans` was given a fee above
   * `MAX_FEE_BPS` (#224). No override is written.
   */
  145 : { message: "PlanFeeBpsTooHigh" }
}

/**
 * A merchant's self-declared profile, shown to subscribers alongside the
 * merchant's plans so they can tell who they are paying. The profile is
 * self-declared: the contract does not verify the name or the URL.
 */
export interface Profile {
  /**
   * Account address of the merchant.
   */
  merchant: string;
  /**
   * Display name, e.g. "Acme Corp". At most `MAX_NAME_LEN` bytes.
   */
  name: string;
  /**
   * Website or terms URL. At most `MAX_URL_LEN` bytes.
   */
  url: string;
}

/**
 * The mutable inputs shared by `create_plan` and `create_plans`.
 *
 * The merchant is supplied separately to the batch call and is the same for
 * every plan in it; everything else that defines a plan is carried here.
 */
export interface PlanParams {
  /**
   * SEP-41 token contract addresses this plan accepts.
   */
  accepted_tokens: Array<string>;
  /**
   * Whether a charge may bill what the vault holds when it cannot cover
   * the full price (#429).
   */
  allow_partial_charge: boolean;
  /**
   * Amount charged per billing period, in the token's smallest unit.
   */
  amount: bigint;
  /**
   * Unix seconds after which the plan stops accepting subscribers;
   * 0 means forever.
   */
  available_until: bigint;
  /**
   * Taxonomy tags (#434): at most `MAX_CATEGORIES`, each 1 to
   * `MAX_CATEGORY_LEN` bytes of ASCII letters, digits and hyphens.
   */
  categories: Array<string>;
  /**
   * Discovery category; may be empty.
   */
  category: string;
  /**
   * Short summary, at most `MAX_DESCRIPTION_LEN` bytes.
   */
  description: string;
  /**
   * Per-plan protocol fee override in basis points (#224), at most
   * `MAX_FEE_BPS`. `None` uses the subscription contract's global fee;
   * `Some(0)` makes the plan fee-free.
   */
  fee_bps: number | null;
  /**
   * Keeper tip in basis points of the merchant share. At most
   * `MAX_KEEPER_BPS`.
   */
  keeper_bps: number;
  /**
   * Maximum number of simultaneously-open mandates; 0 means unlimited.
   */
  max_subscribers: number;
  /**
   * Display name, at most `MAX_NAME_LEN` bytes.
   */
  name: string;
  /**
   * Account that receives the merchant's share of each charge. `None`
   * defaults to the merchant.
   */
  payout: string | null;
  /**
   * Billing period in seconds. At least `MIN_PERIOD`.
   */
  period: bigint;
  /**
   * Referral share in basis points of the merchant's share; 0 disables
   * referrals for this plan.
   */
  referral_bps: number;
  /**
   * Ledgers after a charge falls due during which a failed charge may be
   * retried before the mandate is marked failed (#343). `None` disables the
   * window. Frozen into each new mandate at sign-up.
   */
  retry_window_ledgers: number | null;
  /**
   * One-time setup fee added to the first charge (#217). `0` means none.
   */
  setup_fee: bigint;
  /**
   * Link to the plan's terms, at most `MAX_TERMS_LEN` bytes.
   */
  terms_uri: string;
  /**
   * Free trial length in seconds (#217). `0` means no trial.
   */
  trial_period_secs: bigint;
}

/**
 * One row of a plan listing (#288). Carries the accepted tokens alongside the
 * price so a catalogue can show every settlement option without a follow-up
 * `get_plan` per row.
 */
export interface PlanListing {
  /**
   * SEP-41 tokens accepted by the plan.
   */
  accepted_tokens: Array<string>;
  /**
   * Whether the plan accepts new subscribers.
   */
  active: boolean;
  /**
   * Price per period in the token's smallest unit.
   */
  amount: bigint;
  /**
   * Taxonomy tags the merchant attached to the plan (#434).
   */
  categories: Array<string>;
  /**
   * Plan id.
   */
  id: bigint;
  /**
   * Merchant that published the plan.
   */
  merchant: string;
  /**
   * Display name.
   */
  name: string;
  /**
   * Billing period in seconds.
   */
  period: bigint;
}

/**
 * Hashes of a plan's off-chain presentation metadata (#474): the display
 * name, description and image a frontend shows for the plan, pinned by
 * their SHA-256 digests so a subscriber can check that what they are shown
 * is what the merchant published. Each hash is optional and fixed at 32
 * bytes, so the stored entry is bounded however large the off-chain
 * content is. The contract stores and announces the hashes only; it does
 * not fetch or verify the content behind them.
 */
export interface PlanMetadata {
  /**
   * SHA-256 of the plan's description, if the merchant published one.
   */
  description_hash: Uint8Array | null;
  /**
   * SHA-256 of the plan's image, if the merchant published one.
   */
  image_hash: Uint8Array | null;
  /**
   * SHA-256 of the plan's display name, if the merchant published one.
   */
  name_hash: Uint8Array | null;
}

/**
 * Billing pattern a merchant can publish a plan from by supplying only a
 * token and a price (#470).
 *
 * Immutable: no entry point changes or removes a stored template, so an ID a
 * client has reviewed always means the same terms.
 */
export interface PlanTemplate {
  /**
   * Short summary given to plans created from this template.
   */
  description: string;
  /**
   * Template id. Templates are numbered from 1.
   */
  id: bigint;
  /**
   * Keeper tip in basis points of the merchant share. At most
   * `MAX_KEEPER_BPS`.
   */
  keeper_bps: number;
  /**
   * Display name given to plans created from this template.
   */
  name: string;
  /**
   * Billing period in seconds. At least `MIN_PERIOD`.
   */
  period: bigint;
}

/**
 * Tombstone recorded when a merchant soft-deletes a plan (#218). The plan
 * record stays readable; this side entry carries why the plan stopped taking
 * new subscribers and when. Missing means the plan was not soft-deleted.
 */
export interface PlanTombstone {
  /**
   * Ledger sequence at which the plan was soft-deleted.
   */
  deleted_at_ledger: number;
  /**
   * Merchant-supplied reason for retiring the plan. 1 to
   * `MAX_TOMBSTONE_REASON_LEN` bytes.
   */
  reason: string;
}

/**
 * A single contract upgrade record.
 */
export interface UpgradeRecord {
  /**
   * Ledger sequence number when the upgrade was applied.
   */
  ledger: number;
  /**
   * Semantic version of the new code (from `CARGO_PKG_VERSION`).
   */
  version: string;
  /**
   * Hash of the new wasm code.
   */
  wasm_hash: Uint8Array;
}

/**
 * Emitted when a merchant publishes a new plan.
 */
export interface PlanCreatedEvent {
  name: "PlanCreated";
  data: {
    /**
     * Account that published the plan.
     */
    merchant: string;
    /**
     * Unique ID allocated for the newly published plan.
     */
    plan_id: bigint;
    /**
     * SEP-41 token contract addresses accepted by the plan.
     */
    accepted_tokens?: Array<string>;
    /**
     * Amount charged per billing period.
     */
    amount?: bigint;
    /**
     * Billing period in seconds.
     */
    period?: bigint;
    /**
     * Carried in the event so indexers need no follow-up contract read.
     */
    name?: string;
    /**
     * Short summary of what the plan includes. May be empty.
     */
    description?: string;
    /**
     * Keeper tip frozen into the plan, in basis points of the merchant share.
     */
    keeper_bps?: number;
    /**
     * Discovery category the merchant chose, empty when it chose none.
     */
    category?: string;
    /**
     * Link to the plan's terms, carried in the event so frontends need no
     * follow-up contract read. At most 200 bytes; may be empty.
     */
    terms_uri?: string;
    /**
     * Unix seconds after which the plan stops accepting new subscribers,
     * 0 = forever. Carried in the event so indexers need no follow-up read.
     */
    available_until?: bigint;
    /**
     * Referral share in basis points of the merchant's share; 0 disables
     * referrals for this plan.
     */
    referral_bps?: number;
    /**
     * Account that receives the merchant's share of each charge; defaults to
     * the merchant itself.
     */
    payout?: string;
    /**
     * Seat cap frozen into the plan; 0 means unlimited. Carried in the event
     * so indexers need no follow-up contract read.
     */
    max_subscribers?: number;
    /**
     * Ledgers after a charge falls due during which a failure may be retried
     * before it is flagged (#343). `None` means the plan has no retry window.
     */
    retry_window_ledgers?: number | null;
    /**
     * Free trial length in seconds (#217). `0` means no trial.
     */
    trial_period_secs?: bigint;
    /**
     * One-time setup fee added to the first charge (#217). `0` means none.
     */
    setup_fee?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant permanently deletes a plan (#428). The subscription
 * contract emits one `MandateCancelled` per mandate this cancels.
 */
export interface PlanDeletedEvent {
  name: "PlanDeleted";
  data: {
    /**
     * Merchant that owned the plan.
     */
    merchant: string;
    /**
     * Plan that was deleted. The ID is never reused.
     */
    plan_id: bigint;
    /**
     * Mandate index positions not yet scanned for cancellation; 0 means every
     * mandate on the plan is cancelled.
     */
    remaining?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted once, on the first successful `get_plan` at or after a plan's
 * expiry ledger (#479), so indexers learn the plan has expired even though
 * no transaction marks the moment itself. A subscribe attempt against the
 * expired plan is rejected and rolled back, so it cannot carry this event;
 * the next successful read emits it. Mandates opened before the expiry are
 * unaffected and keep charging.
 */
export interface PlanExpiredEvent {
  name: "PlanExpired";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan that has expired.
     */
    plan_id: bigint;
    /**
     * Ledger sequence at which the plan stopped accepting new subscribers.
     */
    expiry_ledger?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant renames a plan.
 */
export interface PlanRenamedEvent {
  name: "PlanRenamed";
  data: {
    merchant: string;
    plan_id: bigint;
    name?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets or replaces a plan's discovery tags through
 * `set_plan_tags`. The tags are the same list stored as `categories`, so
 * `list_plans` can filter on them.
 */
export interface PlanTagsSetEvent {
  name: "PlanTagsSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose tags changed.
     */
    plan_id: bigint;
    /**
     * The plan's complete new tag list.
     */
    tags?: Array<string>;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted once after a successful `create_plans` batch. Individual
 * [`PlanCreated`] events precede it; this event lets an indexer group the
 * plans that were created by one call.
 */
export interface PlansCreatedEvent {
  name: "PlansCreated";
  data: {
    /**
     * Account that published the plans.
     */
    merchant: string;
    /**
     * IDs of the created plans, in request order.
     */
    plan_ids?: Array<bigint>;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets, moves or clears a plan's expiry ledger
 * (#479). `None` means the plan no longer expires.
 */
export interface PlanExpirySetEvent {
  name: "PlanExpirySet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose expiry changed.
     */
    plan_id: bigint;
    /**
     * Ledger sequence at which the plan stops accepting new subscribers,
     * or `None` when the expiry was cleared.
     */
    expiry_ledger?: number | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets, changes or clears a plan's protocol fee
 * override (#224). The override applies only to mandates opened after the
 * change; open mandates keep the fee frozen at their sign-up. `None` means
 * the plan uses the subscription contract's global fee again.
 */
export interface PlanFeeBpsSetEvent {
  name: "PlanFeeBpsSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose fee override changed.
     */
    plan_id: bigint;
    /**
     * New override in basis points, at most `MAX_FEE_BPS`, or `None` when the
     * override was cleared.
     */
    fee_bps?: number | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets or updates its self-declared profile. The
 * profile is not verified by the contract.
 */
export interface ProfileUpdatedEvent {
  name: "ProfileUpdated";
  data: {
    /**
     * Merchant whose profile was updated.
     */
    merchant: string;
    /**
     * Display name of the merchant.
     */
    name?: string;
    /**
     * Website or terms URL of the merchant.
     */
    url?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant changes a plan's one-time setup fee (#217). Only
 * mandates opened after the change get the new fee.
 */
export interface PlanSetupFeeSetEvent {
  name: "PlanSetupFeeSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose setup fee changed.
     */
    plan_id: bigint;
    /**
     * New one-time setup fee in the token's smallest unit. `0` disables it.
     */
    setup_fee?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant soft-deletes a plan (#218): the plan stops taking
 * new subscribers and cannot be reactivated, while its record stays readable
 * for existing mandates and history. Existing mandates keep charging.
 */
export interface PlanSoftDeletedEvent {
  name: "PlanSoftDeleted";
  data: {
    /**
     * Merchant that owned the plan.
     */
    merchant: string;
    /**
     * Plan that was soft-deleted.
     */
    plan_id: bigint;
    /**
     * Merchant-supplied reason for retiring the plan.
     */
    reason?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the proposed owner accepts and the plan becomes theirs. The
 * plan moves between the two merchants' plan indexes.
 */
export interface PlanTransferredEvent {
  name: "PlanTransferred";
  data: {
    merchant: string;
    plan_id: bigint;
    new_owner?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when the admin replaces this contract's wasm. Persistent state is
 * untouched by an upgrade; the new code reads the keys the old code wrote.
 */
export interface ContractUpgradedEvent {
  name: "ContractUpgraded";
  data: {
    admin: string;
    new_wasm_hash?: Uint8Array;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant points a plan at the plan that replaces it, if any.
 */
export interface PlanSuccessorSetEvent {
  name: "PlanSuccessorSet";
  data: {
    /**
     * Merchant owning the plan.
     */
    merchant: string;
    /**
     * ID of the retiring plan.
     */
    plan_id: bigint;
    /**
     * ID of the successor replacement plan.
     */
    successor_id?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant schedules, moves or clears the ledger at which a
 * plan becomes subscribable (#216). `None` means the plan is subscribable
 * whenever it is active.
 */
export interface PlanActivationSetEvent {
  name: "PlanActivationSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose activation ledger changed.
     */
    plan_id: bigint;
    /**
     * Ledger sequence from which the plan accepts new subscribers, or
     * `None` when the schedule was cleared.
     */
    activation_ledger?: number | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets or replaces a plan's category tags (#434),
 * including when a batch-created plan is published with tags. An empty
 * `categories` means the tags were cleared.
 */
export interface PlanCategoriesSetEvent {
  name: "PlanCategoriesSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose tags changed.
     */
    plan_id: bigint;
    /**
     * The plan's complete new tag list.
     */
    categories?: Array<string>;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant activates or deactivates a plan.
 */
export interface PlanStatusChangedEvent {
  name: "PlanStatusChanged";
  data: {
    /**
     * Merchant owning the plan.
     */
    merchant: string;
    /**
     * ID of the plan whose status changed.
     */
    plan_id: bigint;
    /**
     * Whether the plan is active and accepting new subscriptions.
     */
    active?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant changes a plan's grace window (#312). Only new
 * mandates opened after the change carry the new window.
 */
export interface PlanGracePeriodSetEvent {
  name: "PlanGracePeriodSet";
  data: {
    /**
     * Merchant owning the plan.
     */
    merchant: string;
    /**
     * ID of the plan whose grace window changed.
     */
    plan_id: bigint;
    /**
     * Grace window in seconds. `0` disables the grace view.
     */
    grace_period_secs?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant changes a plan's free trial length (#217). Only
 * mandates opened after the change get the new trial.
 */
export interface PlanTrialPeriodSetEvent {
  name: "PlanTrialPeriodSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose trial length changed.
     */
    plan_id: bigint;
    /**
     * New free trial length in seconds. `0` disables the trial.
     */
    trial_period_secs?: bigint;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant publishes or replaces a plan's metadata hashes
 * (#474), carrying the complete new set so an indexer needs no follow-up
 * read. A `None` hash means that piece of metadata is not published.
 */
export interface PlanMetadataUpdatedEvent {
  name: "PlanMetadataUpdated";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose metadata changed.
     */
    plan_id: bigint;
    /**
     * SHA-256 of the plan's display name, if published.
     */
    name_hash?: Uint8Array | null;
    /**
     * SHA-256 of the plan's description, if published.
     */
    description_hash?: Uint8Array | null;
    /**
     * SHA-256 of the plan's image, if published.
     */
    image_hash?: Uint8Array | null;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a plan template is created (#470), including the monthly,
 * quarterly and annual templates every new deployment starts with. Templates
 * are immutable, so this is the only event a template ever has.
 */
export interface PlanTemplateCreatedEvent {
  name: "PlanTemplateCreated";
  data: {
    /**
     * Admin that created the template.
     */
    admin: string;
    /**
     * ID assigned to the template.
     */
    template_id: bigint;
    /**
     * Display name given to plans created from the template.
     */
    name?: string;
    /**
     * Short summary given to plans created from the template.
     */
    description?: string;
    /**
     * Billing period in seconds.
     */
    period?: bigint;
    /**
     * Keeper tip in basis points of the merchant share.
     */
    keeper_bps?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant allows or forbids partial charges on a plan (#429).
 */
export interface PlanPartialChargeSetEvent {
  name: "PlanPartialChargeSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose setting changed.
     */
    plan_id: bigint;
    /**
     * Whether a charge may settle for less than the full price.
     */
    allow_partial_charge?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant sets, changes or removes a plan's seat cap (#214).
 * Only sign-ups after the change are checked against the new cap; mandates
 * that are already open are never closed by it.
 */
export interface PlanMaxSubscribersSetEvent {
  name: "PlanMaxSubscribersSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose seat cap changed.
     */
    plan_id: bigint;
    /**
     * Most mandates that may be open at once. `0` means unlimited.
     */
    max_subscribers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a plan's current owner proposes transferring it to a new owner.
 * The transfer takes effect only once the new owner accepts.
 */
export interface PlanOwnershipProposedEvent {
  name: "PlanOwnershipProposed";
  data: {
    merchant: string;
    plan_id: bigint;
    new_owner?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant changes how many ledgers before a charge falls due
 * subscribers on the plan may be notified (#437). 0 turns notices off.
 */
export interface PlanPreChargeNoticeSetEvent {
  name: "PlanPreChargeNoticeSet";
  data: {
    /**
     * Merchant that owns the plan.
     */
    merchant: string;
    /**
     * Plan whose notice window changed.
     */
    plan_id: bigint;
    /**
     * New notice window in ledgers (about 5 seconds each).
     */
    pre_charge_notice_ledgers?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a plan is transferred as part of a catalogue ownership
 * handover (#219).
 */
export interface MerchantPlanTransferredEvent {
  name: "MerchantPlanTransferred";
  data: {
    /**
     * Merchant whose plan is being transferred.
     */
    merchant: string;
    /**
     * Plan being transferred.
     */
    plan_id: bigint;
    /**
     * New owner of the plan.
     */
    new_owner?: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant pauses or resumes charging for one plan (#315).
 * Every mandate against the plan is affected; the plan itself stays active and
 * keeps accepting new subscribers.
 */
export interface PlanChargesPausedChangedEvent {
  name: "PlanChargesPausedChanged";
  data: {
    /**
     * Merchant owning the plan.
     */
    merchant: string;
    /**
     * ID of the plan whose charge status changed.
     */
    plan_id: bigint;
    /**
     * Whether charging is now paused (`true`) or resumed (`false`).
     */
    paused?: boolean;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a plan's minimum commitment is changed.
 */
export interface PlanMinimumCommitmentSetEvent {
  name: "PlanMinimumCommitmentSet";
  data: {
    merchant: string;
    plan_id: bigint;
    minimum_periods?: number;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * Emitted when a merchant proposes transferring their entire catalogue to a
 * new owner (#219). The transfer takes effect only once the new owner
 * accepts with `accept_merchant_owner`.
 */
export interface MerchantOwnershipProposedEvent {
  name: "MerchantOwnershipProposed";
  data: {
    /**
     * Merchant proposing the transfer.
     */
    merchant: string;
    /**
     * Proposed new owner of all of `merchant`'s plans.
     */
    new_owner: string;
    /**
     * Layout version of this event, see `EVENT_SCHEMA_VERSION`.
     */
    version?: number;
  };
}

/**
 * A Payflow operation whose ledger-storage rent can be estimated (#487).
 *
 * Each variant names the entries a successful call creates and then keeps
 * alive for [`PERSIST_BUMP`] ledgers (90 days). See [`estimate_storage_cost`].
 */
 export type StorageOperation =
  /**
   * Publishing a plan through `plan-registry`: the `Plan` entry and the
   * merchant and token index entries written with it.
   */
  { tag: "Plan"; values: void } |
  /**
   * Opening a vault balance for one token: the `Balance` entry and the
   * per-token cap and limit entries beside it.
   */
  { tag: "Vault"; values: void } |
  /**
   * Opening a mandate through `subscription`: the `Mandate` entry, its
   * subscriber, merchant and plan index slots, the seat counter and the
   * merchant-slot position entry.
   */
  { tag: "Mandate"; values: void };

/**
 * A merchant-published charge template. Its billing terms are immutable:
 * changing price, period or keeper tip requires publishing a new plan so
 * existing mandates can never be repriced under a subscriber. The merchant
 * may rename the plan or update its `active` flag and `successor_id`.
 */
export interface Plan {
  /**
   * SEP-41 tokens this plan accepts for subscription and settlement.
   */
  accepted_tokens: Array<string>;
  /**
   * Whether the plan accepts new subscriptions. Inactive plans cannot be subscribed to.
   */
  active: boolean;
  /**
   * Whether `charge` may bill whatever the subscriber's vault can cover
   * when it holds less than the full price (#429). `false`, the
   * default, skips such a charge entirely. The shortfall is not carried
   * over, and the next cycle is billed at the full price again.
   */
  allow_partial_charge: boolean;
  /**
   * Amount charged per period, in the token's smallest unit. This is what
   * the subscriber pays in total; the protocol fee and the keeper tip are
   * both taken out of it before the merchant is paid.
   */
  amount: bigint;
  /**
   * Unix seconds after which the plan stops accepting new subscribers;
   * 0 means it is available forever. Only new subscriptions are
   * affected: mandates opened before the cutoff keep billing. The
   * subscription contract enforces the cutoff in `subscribe`.
   */
  available_until: bigint;
  /**
   * Merchant-chosen taxonomy tags such as `saas`, `media` or
   * `services` (#434). At most `MAX_CATEGORIES` entries, each 1 to
   * `MAX_CATEGORY_LEN` bytes of ASCII letters, digits and hyphens, no
   * duplicates. Unlike `category` these are metadata, not frozen
   * terms: the merchant may retag a plan with `set_plan_categories`.
   */
  categories: Array<string>;
  /**
   * Merchant-selected discovery category, so subscribers can browse
   * plans by what they are for. Soroban symbols are short and limited to
   * the symbol alphabet, which is what makes them cheap to index; this
   * may be empty, and it is frozen with the rest of the plan's terms.
   */
  category: string;
  /**
   * Short, plain summary of what the plan includes, shown to
   * subscribers next to the name. At most `MAX_DESCRIPTION_LEN` bytes;
   * may be empty.
   */
  description: string;
  /**
   * Unique identifier for the plan, allocated sequentially starting from 1.
   */
  id: bigint;
  /**
   * Share of each charge paid to whichever account settles it, in basis
   * points of the merchant's share. 0 means the merchant keeps it all.
   * At most `MAX_KEEPER_BPS`; the registry rejects anything higher.
   */
  keeper_bps: number;
  /**
   * Maximum number of simultaneously-open mandates the plan accepts; 0
   * means unlimited. Frozen into the plan, checked on each new sign-up.
   */
  max_subscribers: number;
  /**
   * Account that publishes the plan and receives subscription payments.
   */
  merchant: string;
  /**
   * Human-readable label shown to subscribers, e.g. "Pro Monthly".
   * At most `MAX_NAME_LEN` bytes; may be empty.
   */
  name: string;
  /**
   * Account that actually receives the merchant's share of each charge.
   * Frozen into every mandate at sign-up, so a later payout change or a
   * plan-ownership transfer never redirects an open mandate's funds.
   */
  payout: string;
  /**
   * Billing period in seconds.
   */
  period: bigint;
  /**
   * Referral share paid to a mandate's referrer, in basis points of the
   * merchant's share (out of the merchant's own money, never the fee or
   * tip). 0 disables referrals. At most `MAX_REFERRAL_BPS`.
   */
  referral_bps: number;
  /**
   * Number of ledgers after a charge falls due during which a failed
   * charge may be retried before the mandate is marked failed (#343).
   * Frozen into each mandate at sign-up. `None` keeps the historical
   * behaviour: a failure can be flagged as soon as the charge is due.
   */
  retry_window_ledgers: number | null;
  /**
   * The plan that replaces this one, if the merchant retired it. Set by
   * `set_successor` and read through `get_plan`, so apps can point a
   * subscriber at the replacement without a second lookup. 0 means the plan
   * has no successor. The pointer never re-prices an open mandate: a mandate
   * keeps the terms of the plan it was opened against.
   */
  successor_id: bigint;
  /**
   * Link to the plan's description and terms of service, shown to
   * subscribers before they open a mandate. At most `MAX_TERMS_LEN`
   * (200) bytes; may be empty. Self-declared by the merchant, like the
   * profile URL: the contract does not verify it.
   */
  terms_uri: string;
}

/**
 * The slice of a plan that settling a charge needs, returned by the
 * registry's `plan_charge_terms` in one call. `charge` used to make two
 * registry calls per settlement (`plan_charges_paused`, then `get_plan`
 * for the committed-revenue refresh), and each one loaded the whole
 * `Plan` entry. `merchant` is read live, not cached by the caller,
 * because a plan-ownership transfer changes it.
 */
export interface PlanChargeTerms {
  /**
   * Whether a charge may settle for less than the full price when the
   * vault falls short (#429).
   */
  allow_partial_charge: boolean;
  /**
   * Whether the merchant has paused charging for the plan (#315).
   */
  charges_paused: boolean;
  /**
   * Current owner of the plan.
   */
  merchant: string;
  /**
   * Billing period in seconds.
   */
  period: bigint;
  /**
   * SEP-41 token the plan is denominated in.
   */
  token: string;
}

/**
 * Read-only deployment identity and wiring information.
 */
export interface ContractHealth {
  /**
   * Linked plan registry contract, if this contract knows one.
   */
  registry: string | null;
  /**
   * Linked subscription contract, if this contract knows one.
   */
  subscription: string | null;
  /**
   * Linked token contract, if the deployment has a single global token.
   */
  token: string | null;
  /**
   * Linked vault contract, if this contract knows one.
   */
  vault: string | null;
  /**
   * Contract semantic version.
   */
  version: string;
}
    export type ContractEvent = PlanCreatedEvent | PlanDeletedEvent | PlanExpiredEvent | PlanRenamedEvent | PlanTagsSetEvent | PlansCreatedEvent | PlanExpirySetEvent | PlanFeeBpsSetEvent | ProfileUpdatedEvent | PlanSetupFeeSetEvent | PlanSoftDeletedEvent | PlanTransferredEvent | ContractUpgradedEvent | PlanSuccessorSetEvent | PlanActivationSetEvent | PlanCategoriesSetEvent | PlanStatusChangedEvent | PlanGracePeriodSetEvent | PlanTrialPeriodSetEvent | PlanMetadataUpdatedEvent | PlanTemplateCreatedEvent | PlanPartialChargeSetEvent | PlanMaxSubscribersSetEvent | PlanOwnershipProposedEvent | PlanPreChargeNoticeSetEvent | MerchantPlanTransferredEvent | PlanChargesPausedChangedEvent | PlanMinimumCommitmentSetEvent | MerchantOwnershipProposedEvent;
    