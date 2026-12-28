# Contract error codes

This page is the integration reference for the errors returned by the contracts in this repository. Error values are exposed as absolute `u32` codes. The ranges are intentionally separated by contract:

- **100–199 range** — `plan-registry`
- **200–299 range** — `vault`
- **300–399 range** — `subscription`

The Rust enums remain the source of truth: [plan-registry errors](../contracts/plan-registry/src/error.rs), [subscription errors](../contracts/subscription/src/error.rs), and [vault errors](../contracts/vault/src/error.rs). Error variants are append-only so existing client mappings remain stable.

## Plan registry (101–153)

| Code | Variant | Returned when |
| --- | --- | --- |
| 101 | `AlreadyInitialized` | Initialization has already been completed. |
| 102 | `NotInitialized` | A method requires initialization or subscription-address wiring, but it has not happened. |
| 103 | `PlanNotFound` | The requested plan does not exist. |
| 104 | `NotPlanOwner` | The caller is not the plan owner. |
| 105 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 106 | `InvalidPeriod` | The supplied billing period is invalid. |
| 107 | `NameTooLong` | A profile name exceeds its maximum length. |
| 108 | `ProfileNotFound` | The requested profile does not exist. |
| 109 | `ProfileNameTooLong` | A profile name exceeds the profile-name limit. |
| 110 | `ProfileUrlTooLong` | A profile URL exceeds the profile-URL limit. |
| 111 | `KeeperBpsTooHigh` | Keeper basis points exceed the configured maximum. |
| 112 | `SuccessorNotFound` | The proposed successor profile cannot be found. |
| 113 | `SelfSuccessor` | The owner attempted to set itself as successor. |
| 114 | `SuccessorTokenMismatch` | The plans have no accepted token in common. |
| 115 | `DescriptionTooLong` | A plan description exceeds the maximum length. |
| 116 | `PlanNameTooLong` | A plan name exceeds the maximum length. |
| 117 | `UriTooLong` | A plan URI exceeds the maximum length. |
| 118 | `ReferralBpsTooHigh` | Referral basis points exceed the configured maximum. |
| 119 | `AmountTooLow` | The amount is below the minimum accepted amount. |
| 120 | `PendingOwnershipNotFound` | No pending ownership transfer exists. |
| 121 | `NotPendingOwner` | The caller is not the pending owner. |
| 122 | `EmptyBatch` | A batch operation was submitted without items. |
| 123 | `BatchTooLarge` | A batch exceeds the contract's maximum size. |
| 124 | `PlanIdOverflow` | The next plan ID would exceed `u64`; no plan is written. |
| 125 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 126 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 127 | `InvalidAddress` | An address argument is the zero account or contract address (#442): any entry point's address argument, a plan token, or a plan payout. Also a plan token that is the zero/burn address. |
| 128 | `InvalidToken` | The token address is the plan-registry or configured subscription contract itself. |
| 129 | `InvalidAcceptedTokens` | A plan has no accepted tokens or lists the same token more than once. |
| 130 | `TooManyCategories` | A plan was given more than `MAX_CATEGORIES` category tags (#434). |
| 131 | `InvalidCategory` | A category tag is empty, too long, contains a character other than an ASCII letter, digit or hyphen, or is repeated (#434). |
| 132 | `PreChargeNoticeTooLong` | `set_plan_pre_charge_notice` was given a notice window longer than `MAX_PRE_CHARGE_NOTICE_LEDGERS` (#437). |
| 133 | `SubscriptionCallFailed` | `delete_plan` could not cancel the plan's mandates through the subscription contract; nothing is deleted. |
| 134 | `InvalidExpiryLedger` | `set_plan_expiry` was given an expiry ledger that is not in the future (#479). |
| 135 | `InvalidSetupFee` | A setup fee is negative or would overflow when added to the plan's charge (#217). |
| 136 | `MerchantOwnerProposalNotFound` | `accept_merchant_owner` was called without a pending catalogue-ownership proposal (#219). |
| 137 | `NotPendingMerchantOwner` | The accepting address is not the proposed merchant owner (#219). |
| 139 | `TooManyAcceptedTokens` | A plan lists more than `MAX_ACCEPTED_TOKENS` (10) accepted tokens; nothing is written (#234). |
| 140 | `TemplateNotFound` | The requested plan template does not exist (#470). |
| 141 | `TemplateIdOverflow` | The template ID counter is exhausted; no template is created (#470). |
| 142 | `InvalidTombstoneReason` | `soft_delete_plan` was given an empty reason or one longer than `MAX_TOMBSTONE_REASON_LEN` bytes (#218). |
| 143 | `PlanSoftDeleted` | `soft_delete_plan` was called for a plan that is already soft-deleted, or `set_plan_active(true)` tried to reactivate one (#218). |
| 144 | `InvalidActivationLedger` | `set_plan_activation_ledger` was given an activation ledger that is not in the future (#216). |
| 145 | `PlanFeeBpsTooHigh` | `set_plan_fee_bps` or `create_plans` was given a fee above `MAX_FEE_BPS` (#224). |
| 146 | `MultisigRequired` | A critical admin operation was called directly while an admin multisig is configured; use `propose_admin_op` and `approve_admin_op`. |
| 147 | `MultisigNotConfigured` | A multisig operation was proposed before any admin signers were configured. |
| 148 | `NotAdminSigner` | The caller is not in the configured admin signer set. |
| 149 | `InvalidAdminThreshold` | The admin multisig threshold is zero or larger than the signer set. |
| 150 | `InvalidAdminSigners` | The admin signer set is empty, too large, or contains duplicates. |
| 151 | `PendingAdminOpNotFound` | No pending admin operation exists for the given ID. |
| 152 | `AdminOpAlreadyApproved` | This signer has already approved the pending admin operation. |
| 153 | `AdminOpIdOverflow` | The pending admin operation ID counter would overflow `u64`. |

## Subscription (301–391)

| Code | Variant | Returned when |
| --- | --- | --- |
| 301 | `AlreadyInitialized` | Initialization has already been completed. |
| 302 | `NotInitialized` | A method requires initialization, but it has not happened. |
| 303 | `MandateNotFound` | The requested subscription mandate does not exist. |
| 304 | `NotSubscriber` | The caller is not the mandate subscriber. |
| 305 | `MandateNotActive` | The mandate is not active. |
| 306 | `NotDue` | A charge was attempted before its due time. |
| 307 | `PlanInactive` | The referenced plan is inactive. |
| 308 | `FeeTooHigh` | The configured fee exceeds the allowed maximum. |
| 309 | `MaxChargesReached` | The mandate has reached its maximum number of charges. |
| 310 | `InvalidMaxCharges` | The maximum-charge value is invalid. |
| 311 | `NotMerchant` | The caller is not the merchant for the mandate. |
| 312 | `AmountOverflow` | Arithmetic overflow occurred while calculating an amount. |
| 313 | `InvalidUntil` | The supplied expiry/`until` value is invalid. |
| 314 | `RefundExceedsReceived` | The requested refund exceeds the amount received. |
| 315 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 316 | `DifferentToken` | A token differs from the token recorded for the mandate or plan. |
| 317 | `DifferentMerchant` | A merchant differs from the merchant recorded for the mandate. |
| 318 | `ScheduleOverflow` | The next scheduled charge cannot be represented safely. |
| 319 | `InvalidSeats` | The supplied seat count is invalid. |
| 320 | `SeatsNotApplicable` | Seats were supplied for a plan that does not use seats. |
| 321 | `SeatsOverflow` | Seat arithmetic overflowed. |
| 322 | `InvalidMaxTotal` | The maximum total amount is invalid. |
| 323 | `PauseNotExpired` | A paused mandate cannot be resumed yet. |
| 324 | `PauseExpired` | An operation requires a currently valid pause, but it has expired. |
| 325 | `BatchTooLarge` | A batch exceeds the contract's maximum size. |
| 326 | `EmptyBatch` | A batch operation was submitted without items. |
| 327 | `InvalidStart` | The supplied start time is invalid, or `start_ledger` is before the current ledger sequence (#508). |
| 328 | `InvalidCancelReason` | The cancellation reason is not recognized or allowed. |
| 329 | `InvalidSubscriberIndex` | The subscriber index is outside the mandate's subscriber list. |
| 330 | `NoPendingTransfer` | No subscriber transfer is pending. |
| 331 | `NotProposedOwner` | The caller is not the proposed owner. |
| 332 | `SameSubscriber` | The proposed subscriber is already the current subscriber. |
| 333 | `MandateIndexFull` | No more mandates can be stored for the subscriber. |
| 334 | `PlanFull` | The plan has reached its mandate capacity. |
| 335 | `ChargeWouldSucceed` | A dry-run/check expected the charge to succeed, so no failure was produced. |
| 336 | `PlanNotFound` | The referenced plan does not exist. |
| 337 | `VaultCallFailed` | A call to the vault contract failed. |
| 338 | `PlanChargesPaused` | Charges are paused for the referenced plan. |
| 339 | `ProtocolPaused` | Protocol-wide operations are paused. |
| 340 | `UnexpectedTransferAmount` | A refund transfer did not deliver the exact amount (for example a fee-on-transfer token); the refund is rolled back. |
| 341 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 342 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 343 | `MandateIdTombstoned` | The requested mandate ID has been tombstoned after deletion and cannot be reused. |
| 344 | `MandateAlreadyExists` | The requested mandate ID is already assigned to an existing mandate. |
| 345 | `InvalidMandateId` | The requested mandate ID is invalid (mandate IDs start at 1). |
| 346 | `MandateStillActive` | An active or paused mandate cannot be deleted until it is cancelled or completed. |
| 347 | `InvalidAddress` | An address argument is the zero account or contract address (#442), including an optional `referrer`; or a configured address is the contract itself or invalid for the required role (for example, vault equals plan registry). |
| 348 | `RetryWindowActive` | `flag_failed_charge` was called inside the mandate's frozen retry window (#343); the charge may still succeed. |
| 349 | `InvalidDiscount` | A discount of 10,000 basis points or more would make the charge amount zero or negative (#37). |
| 350 | `MandatePastDue` | The mandate is `PastDue` and its frozen grace window has elapsed: `charge` or `charge_extra` refuses to revive it, and `expire_past_due`, `mark_past_due` or `flag_failed_charge` cancels it (#34, #469). |
| 351 | `NotPastDue` | `mark_past_due` was called on a mandate that is not due or whose vault balance covers the charge, or on a `PastDue` mandate whose grace window has not elapsed; or `expire_past_due` ran before the grace window elapsed or without a grace window (#34, #469). |
| 352 | `UsageNotForMerchant` | The mandate passed to `report_usage` does not belong to the calling merchant (#35). |
| 353 | `UsageExceedsMaxAmount` | `report_usage` was given a negative amount or one above the mandate's `max_amount` (#35). |
| 354 | `UsageAlreadyReported` | Usage was already reported for this mandate's current billing period (#35). |
| 355 | `ExtraChargeNotAuthorized` | No subscriber-authorized one-off charge is pending. |
| 356 | `ExtraChargeExceedsCap` | A one-off charge exceeds the subscriber-authorized cap. |
| 357 | `ExtraChargeAlreadyUsed` | The mandate's one-time extra-charge authorization was already consumed. |
| 358 | `MinimumCommitmentNotMet` | Cancellation or a mandate cap would end the mandate before its minimum committed number of billing periods. |
| 359 | `InsufficientBalance` | The unreserved vault balance cannot cover one period's charge for a new mandate. |
| 360 | `TokenNotAccepted` | The selected token is not on the plan's accepted-token list. |
| 365 | `PlanNotDeleted` | `cancel_deleted_plan_page` was called for a plan that was not deleted. |
| 366 | `NotAdmin` | The `admin` argument is not the contract admin. |
| 367 | `NotOperator` | The `operator` argument is not the configured operator, or none is configured. |
| 368 | `InvalidBatchSize` | A charge batch is empty or above the batch limit, or the requested limit is 0 or above `MAX_CHARGE_BATCH`. |
| 369 | `FeeDelayTooShort` | A fee change was scheduled sooner than the minimum delay allows. |
| 370 | `NoPendingFee` | `activate_fee` was called with no fee change pending. |
| 371 | `FeeNotEffective` | The pending fee change has not reached its `effective_at` ledger. |
| 372 | `NotYetActive` | `charge`, `charge_extra`, `flag_failed_charge` or `mark_past_due` ran before the mandate's `start_ledger` (#508). |
| 373 | `PlanExpired` | A new subscription was rejected because the plan's expiry ledger has been reached (#479); existing mandates keep charging. |
| 374 | `DuplicateSubscriber` | `subscribe_batch` was given the same subscriber more than once (#473). |
| 375 | `PlanNotYetActive` | A new subscription or upgrade was rejected because the plan's activation ledger has not been reached yet (#216). |
| 376 | `SpendLimitExceeded` | A charge would push the mandate past the ceiling of its rolling spend window (#480); nothing settles until the window rolls over. |
| 377 | `InvalidWindow` | `set_spend_limit` was given a negative ceiling, or a non-zero ceiling with a zero ledger window (#480). |
| 378 | `MandateDisputed` | `charge` or `charge_batch` ran while the mandate had an open dispute (#483). |
| 379 | `NoOpenDispute` | The dispute entry point ran for a mandate with no open dispute (#483). |
| 380 | `DisputeAlreadyOpen` | `dispute_charge` ran while a dispute was already open on the mandate (#483). |
| 381 | `DisputeNotExpired` | `finalize_dispute` ran before the dispute's resolution timeout passed (#483). |
| 382 | `InvalidDisputeTimeout` | `set_dispute_timeout` was given 0 or more than `MAX_DISPUTE_TIMEOUT_LEDGERS` ledgers (#483). |
| 383 | `NothingToDispute` | `dispute_charge` ran for a mandate that has never settled a charge (#483). |
| 384 | `MultisigRequired` | A critical admin operation was called directly while an admin multisig is configured; use `propose_admin_op` and `approve_admin_op`. |
| 385 | `MultisigNotConfigured` | A multisig operation was proposed before any admin signers were configured. |
| 386 | `NotAdminSigner` | The caller is not in the configured admin signer set. |
| 387 | `InvalidAdminThreshold` | The admin multisig threshold is zero or larger than the signer set. |
| 388 | `InvalidAdminSigners` | The admin signer set is empty, too large, or contains duplicates. |
| 389 | `PendingAdminOpNotFound` | No pending admin operation exists for the given ID. |
| 390 | `AdminOpAlreadyApproved` | This signer has already approved the pending admin operation. |
| 391 | `AdminOpIdOverflow` | The pending admin operation ID counter would overflow `u64`. |

## Vault (201–255)

| Code | Variant | Returned when |
| --- | --- | --- |
| 201 | `AlreadyInitialized` | Initialization has already been completed. |
| 202 | `NotInitialized` | A method requires initialization, but it has not happened. |
| 203 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 204 | `InsufficientBalance` | The account or reserve lacks enough balance. |
| 205 | `SubscriptionNotSet` | The required subscription configuration is missing. |
| 206 | `TokenNotAllowed` | The token is not enabled by the vault. |
| 207 | `DepositCapExceeded` | A deposit would exceed the configured cap. |
| 208 | `AllowanceNotEnabled` | Allowance-based spending is disabled. |
| 209 | `AllowanceInsufficient` | The allowance is smaller than the requested spend. |
| 210 | `AllowanceExpired` | The allowance is no longer valid. |
| 211 | `AmountOverflow` | Arithmetic overflow occurred while calculating an amount. |
| 212 | `SpendLimitExceeded` | The requested spend exceeds the configured limit. |
| 213 | `InvalidWindow` | The supplied rate-limit window is invalid. |
| 214 | `ReserveExceedsBalance` | The requested reserve is greater than the available balance. |
| 215 | `RateLimitExceeded` | The operation exceeds the configured rate limit. |
| 216 | `UnexpectedTransferAmount` | A token transfer did not move the exact amount (for example a fee-on-transfer token); the operation is rolled back. |
| 217 | `ZeroAddress` | An address argument is the zero/unset account or contract address (#442): a user, token, operator, co-signer, admin, or a withdrawal or payout destination. `set_token_allowed` keeps returning `InvalidAddress` (222) for a zero token. |
| 218 | `ReserveCapExceeded` | A reserve would take the subscriber's total reserve above the vault's configured reserve cap. |
| 219 | `InvalidReserveCap` | The constructor was given a reserve cap above 10,000 basis points. |
| 220 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 221 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 222 | `InvalidAddress` | A configured address is the contract itself or invalid for the required role. |
| 223 | `TooManyTokens` | `balances` was given more than 20 tokens in one call. |
| 224 | `EmptyReserveBatch` | A bulk reserve update contains no entries. |
| 225 | `ReserveBatchTooLarge` | A bulk reserve update exceeds the configured maximum. |
| 226 | `DuplicateReserve` | A bulk reserve update contains a mandate more than once. |
| 227 | `BelowMinBalance` | A `withdraw` or `withdraw_to` would leave the subscriber's balance below the admin-configured minimum (#432). |
| 228 | `NotOperator` | `deposit_for` was called by an account that is not the subscriber's designated operator (#431). |
| 229 | `NotAdmin` | The `admin` argument to an admin entry point is not the configured admin (#432). |
| 230 | `CosignerNotSet` | `remove_withdrawal_cosigner` was called for a subscriber who has no co-signer. |
| 231 | `InvalidCooldown` | The constructor was given a cooldown longer than 30 days of ledgers. |
| 232 | `VaultOwnerMismatch` | A cross-vault transfer or trust registration was attempted between vaults with different admins/owners. |
| 233 | `VaultNotTrusted` | `credit_from_vault` was called by a vault that the destination's admin has not registered as a trusted peer. |
| 234 | `InvalidSnapshotInterval` | `set_snapshot_interval` was given an interval longer than 30 days of ledgers (#481). |
| 235 | `Paused` | A debit was attempted while the vault is in emergency pause (#204); withdrawals stay allowed. |
| 236 | `AlreadyPaused` | `pause` was called while the vault is already paused (#204). |
| 237 | `NotPaused` | `unpause` was called while the vault is not paused (#204). |
| 238 | `InvalidRecoveryConfig` | The constructor was given a social-recovery configuration that cannot hold (#506). |
| 239 | `RecoveryNotConfigured` | A recovery entry point was called on a vault deployed without recovery addresses (#506). |
| 240 | `NotRecoveryAddress` | A signer offered to `initiate_recovery` is not a configured recovery address (#506). |
| 241 | `InsufficientRecoverySignatures` | `initiate_recovery` was given fewer signers than the configured threshold (#506). |
| 242 | `DuplicateRecoverySigner` | The same recovery address appears more than once in one `initiate_recovery` call (#506). |
| 243 | `NoPendingRecovery` | `complete_recovery` or `cancel_recovery` was called with no recovery pending (#506). |
| 244 | `RecoveryDelayNotElapsed` | `complete_recovery` was called before the configured delay elapsed (#506). |
| 245 | `SubscriptionAlreadySet` | `set_subscription` was called after a subscription contract was already configured; the pointer is one-time fixed wiring (#212). |
| 246 | `BalanceAboveDustThreshold` | `sweep_dust` was called while the unreserved balance exceeds the caller's dust threshold (#206); nothing moves. |
| 247 | `NotDelegate` | The caller is not the stored spending delegate for the vault owner, or the owner has no delegate to revoke. |
| 248 | `MultisigRequired` | A critical admin operation was called directly while an admin multisig is configured; use `propose_admin_op` and `approve_admin_op`. |
| 249 | `MultisigNotConfigured` | A multisig operation was proposed before any admin signers were configured. |
| 250 | `NotAdminSigner` | The caller is not in the configured admin signer set. |
| 251 | `InvalidAdminThreshold` | The admin multisig threshold is zero or larger than the signer set. |
| 252 | `InvalidAdminSigners` | The admin signer set is empty, too large, or contains duplicates. |
| 253 | `PendingAdminOpNotFound` | No pending admin operation exists for the given ID. |
| 254 | `AdminOpAlreadyApproved` | This signer has already approved the pending admin operation. |
| 255 | `AdminOpIdOverflow` | The pending admin operation ID counter would overflow `u64`. |

When adding a new error, append it to the relevant enum and update this catalog in the same change. Clients should match on the numeric code and handle unknown future codes gracefully.
