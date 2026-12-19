# Contract error codes

This page is the integration reference for the errors returned by the contracts in this repository. Error values are exposed as absolute `u32` codes. The ranges are intentionally separated by contract:

- **1000 range** — `plan-registry`
- **2000 range** — `subscription`
- **3000 range** — `vault`

The Rust enums remain the source of truth: [plan-registry errors](../contracts/plan-registry/src/error.rs), [subscription errors](../contracts/subscription/src/error.rs), and [vault errors](../contracts/vault/src/error.rs). Error variants are append-only so existing client mappings remain stable.

## Plan registry (1001–1033)

| Code | Variant | Returned when |
| --- | --- | --- |
| 1001 | `AlreadyInitialized` | Initialization has already been completed. |
| 1002 | `NotInitialized` | A method requires initialization or subscription-address wiring, but it has not happened. |
| 1003 | `PlanNotFound` | The requested plan does not exist. |
| 1004 | `NotPlanOwner` | The caller is not the plan owner. |
| 1005 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 1006 | `InvalidPeriod` | The supplied billing period is invalid. |
| 1007 | `NameTooLong` | A profile name exceeds its maximum length. |
| 1008 | `ProfileNotFound` | The requested profile does not exist. |
| 1009 | `ProfileNameTooLong` | A profile name exceeds the profile-name limit. |
| 1010 | `ProfileUrlTooLong` | A profile URL exceeds the profile-URL limit. |
| 1011 | `KeeperBpsTooHigh` | Keeper basis points exceed the configured maximum. |
| 1012 | `SuccessorNotFound` | The proposed successor profile cannot be found. |
| 1013 | `SelfSuccessor` | The owner attempted to set itself as successor. |
| 1014 | `SuccessorTokenMismatch` | The plans have no accepted token in common. |
| 1015 | `DescriptionTooLong` | A plan description exceeds the maximum length. |
| 1016 | `PlanNameTooLong` | A plan name exceeds the maximum length. |
| 1017 | `UriTooLong` | A plan URI exceeds the maximum length. |
| 1018 | `ReferralBpsTooHigh` | Referral basis points exceed the configured maximum. |
| 1019 | `AmountTooLow` | The amount is below the minimum accepted amount. |
| 1020 | `PendingOwnershipNotFound` | No pending ownership transfer exists. |
| 1021 | `NotPendingOwner` | The caller is not the pending owner. |
| 1022 | `EmptyBatch` | A batch operation was submitted without items. |
| 1023 | `BatchTooLarge` | A batch exceeds the contract's maximum size. |
| 1024 | `PlanIdOverflow` | The next plan ID would exceed `u64`; no plan is written. |
| 1025 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 1026 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 1027 | `InvalidAddress` | An address argument is the zero account or contract address (#442): any entry point's address argument, a plan token, or a plan payout. Also a plan token that is the zero/burn address. |
| 1028 | `InvalidToken` | The token address is the plan-registry or configured subscription contract itself. |
| 1029 | `InvalidAcceptedTokens` | A plan has no accepted tokens or lists the same token more than once. |
| 1033 | `SubscriptionCallFailed` | `delete_plan` could not cancel the plan's mandates through the subscription contract; nothing is deleted. |

## Subscription (2001–2071)

| Code | Variant | Returned when |
| --- | --- | --- |
| 2001 | `AlreadyInitialized` | Initialization has already been completed. |
| 2002 | `NotInitialized` | A method requires initialization, but it has not happened. |
| 2003 | `MandateNotFound` | The requested subscription mandate does not exist. |
| 2004 | `NotSubscriber` | The caller is not the mandate subscriber. |
| 2005 | `MandateNotActive` | The mandate is not active. |
| 2006 | `NotDue` | A charge was attempted before its due time. |
| 2007 | `PlanInactive` | The referenced plan is inactive. |
| 2008 | `FeeTooHigh` | The configured fee exceeds the allowed maximum. |
| 2009 | `MaxChargesReached` | The mandate has reached its maximum number of charges. |
| 2010 | `InvalidMaxCharges` | The maximum-charge value is invalid. |
| 2011 | `NotMerchant` | The caller is not the merchant for the mandate. |
| 2012 | `AmountOverflow` | Arithmetic overflow occurred while calculating an amount. |
| 2013 | `InvalidUntil` | The supplied expiry/`until` value is invalid. |
| 2014 | `RefundExceedsReceived` | The requested refund exceeds the amount received. |
| 2015 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 2016 | `DifferentToken` | A token differs from the token recorded for the mandate or plan. |
| 2017 | `DifferentMerchant` | A merchant differs from the merchant recorded for the mandate. |
| 2018 | `ScheduleOverflow` | The next scheduled charge cannot be represented safely. |
| 2019 | `InvalidSeats` | The supplied seat count is invalid. |
| 2020 | `SeatsNotApplicable` | Seats were supplied for a plan that does not use seats. |
| 2021 | `SeatsOverflow` | Seat arithmetic overflowed. |
| 2022 | `InvalidMaxTotal` | The maximum total amount is invalid. |
| 2023 | `PauseNotExpired` | A paused mandate cannot be resumed yet. |
| 2024 | `PauseExpired` | An operation requires a currently valid pause, but it has expired. |
| 2025 | `BatchTooLarge` | A batch exceeds the contract's maximum size. |
| 2026 | `EmptyBatch` | A batch operation was submitted without items. |
| 2027 | `InvalidStart` | The supplied start time is invalid. |
| 2028 | `InvalidCancelReason` | The cancellation reason is not recognized or allowed. |
| 2029 | `InvalidSubscriberIndex` | The subscriber index is outside the mandate's subscriber list. |
| 2030 | `NoPendingTransfer` | No subscriber transfer is pending. |
| 2031 | `NotProposedOwner` | The caller is not the proposed owner. |
| 2032 | `SameSubscriber` | The proposed subscriber is already the current subscriber. |
| 2033 | `MandateIndexFull` | No more mandates can be stored for the subscriber. |
| 2034 | `PlanFull` | The plan has reached its mandate capacity. |
| 2035 | `ChargeWouldSucceed` | A dry-run/check expected the charge to succeed, so no failure was produced. |
| 2036 | `PlanNotFound` | The referenced plan does not exist. |
| 2037 | `VaultCallFailed` | A call to the vault contract failed. |
| 2038 | `PlanChargesPaused` | Charges are paused for the referenced plan. |
| 2039 | `ProtocolPaused` | Protocol-wide operations are paused. |
| 2040 | `UnexpectedTransferAmount` | A refund transfer did not deliver the exact amount (for example a fee-on-transfer token); the refund is rolled back. |
| 2041 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 2042 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 2043 | `MandateIdTombstoned` | The requested mandate ID has been tombstoned after deletion and cannot be reused. |
| 2044 | `MandateAlreadyExists` | The requested mandate ID is already assigned to an existing mandate. |
| 2045 | `InvalidMandateId` | The requested mandate ID is invalid (mandate IDs start at 1). |
| 2046 | `MandateStillActive` | An active or paused mandate cannot be deleted until it is cancelled or completed. |
| 2047 | `InvalidAddress` | An address argument is the zero account or contract address (#442), including an optional `referrer`; or a configured address is the contract itself or invalid for the required role (for example, vault equals plan registry). |
| 2048 | `RetryWindowActive` | `flag_failed_charge` was called inside the mandate's frozen retry window (#343); the charge may still succeed. |
| 2049 | `InvalidDiscount` | A discount of 10,000 basis points or more would make the charge amount zero or negative (#37). |
| 2050 | `MandatePastDue` | The mandate is in the `PastDue` state: it missed a charge and the vault balance is too low to settle it (#34). |
| 2051 | `NotPastDue` | `mark_past_due` was called on a mandate that is not due or whose vault balance covers the charge, or `expire_past_due` ran before the grace window elapsed (#34). |
| 2052 | `UsageNotForMerchant` | The mandate passed to `report_usage` does not belong to the calling merchant (#35). |
| 2053 | `UsageExceedsMaxAmount` | `report_usage` was given a negative amount or one above the mandate's `max_amount` (#35). |
| 2054 | `UsageAlreadyReported` | Usage was already reported for this mandate's current billing period (#35). |
| 2055 | `ExtraChargeNotAuthorized` | No subscriber-authorized one-off charge is pending. |
| 2056 | `ExtraChargeExceedsCap` | A one-off charge exceeds the subscriber-authorized cap. |
| 2057 | `ExtraChargeAlreadyUsed` | The mandate's one-time extra-charge authorization was already consumed. |
| 2058 | `MinimumCommitmentNotMet` | Cancellation or a mandate cap would end the mandate before its minimum committed number of billing periods. |
| 2059 | `InsufficientBalance` | The unreserved vault balance cannot cover one period's charge for a new mandate. |
| 2060 | `TokenNotAccepted` | The selected token is not on the plan's accepted-token list. |
| 2065 | `PlanNotDeleted` | `cancel_deleted_plan_page` was called for a plan that was not deleted. |
| 2066 | `NotAdmin` | The `admin` argument is not the contract admin. |
| 2067 | `NotOperator` | The `operator` argument is not the configured operator, or none is configured. |
| 2068 | `InvalidBatchSize` | A charge batch is empty or above the batch limit, or the requested limit is 0 or above `MAX_CHARGE_BATCH`. |
| 2069 | `FeeDelayTooShort` | A fee change was scheduled sooner than the minimum delay allows. |
| 2070 | `NoPendingFee` | `activate_fee` was called with no fee change pending. |
| 2071 | `FeeNotEffective` | The pending fee change has not reached its `effective_at` ledger. |

## Vault (3001–3031)

| Code | Variant | Returned when |
| --- | --- | --- |
| 3001 | `AlreadyInitialized` | Initialization has already been completed. |
| 3002 | `NotInitialized` | A method requires initialization, but it has not happened. |
| 3003 | `InvalidAmount` | An amount is zero or otherwise invalid for the operation. |
| 3004 | `InsufficientBalance` | The account or reserve lacks enough balance. |
| 3005 | `SubscriptionNotSet` | The required subscription configuration is missing. |
| 3006 | `TokenNotAllowed` | The token is not enabled by the vault. |
| 3007 | `DepositCapExceeded` | A deposit would exceed the configured cap. |
| 3008 | `AllowanceNotEnabled` | Allowance-based spending is disabled. |
| 3009 | `AllowanceInsufficient` | The allowance is smaller than the requested spend. |
| 3010 | `AllowanceExpired` | The allowance is no longer valid. |
| 3011 | `AmountOverflow` | Arithmetic overflow occurred while calculating an amount. |
| 3012 | `SpendLimitExceeded` | The requested spend exceeds the configured limit. |
| 3013 | `InvalidWindow` | The supplied rate-limit window is invalid. |
| 3014 | `ReserveExceedsBalance` | The requested reserve is greater than the available balance. |
| 3015 | `RateLimitExceeded` | The operation exceeds the configured rate limit. |
| 3016 | `UnexpectedTransferAmount` | A token transfer did not move the exact amount (for example a fee-on-transfer token); the operation is rolled back. |
| 3017 | `ZeroAddress` | An address argument is the zero/unset account or contract address (#442): a user, token, operator, co-signer, admin, or a withdrawal or payout destination. `set_token_allowed` keeps returning `InvalidAddress` (3022) for a zero token. |
| 3018 | `ReserveCapExceeded` | A reserve would take the subscriber's total reserve above the vault's configured reserve cap. |
| 3019 | `InvalidReserveCap` | The constructor was given a reserve cap above 10,000 basis points. |
| 3020 | `PendingAdminNotFound` | No admin handover is pending, or the proposal was already accepted. |
| 3021 | `NotPendingAdmin` | The accepting address is not the one the current admin proposed. |
| 3022 | `InvalidAddress` | A configured address is the contract itself or invalid for the required role. |
| 3023 | `TooManyTokens` | `balances` was given more than 20 tokens in one call. |
| 3024 | `EmptyReserveBatch` | A bulk reserve update contains no entries. |
| 3025 | `ReserveBatchTooLarge` | A bulk reserve update exceeds the configured maximum. |
| 3026 | `DuplicateReserve` | A bulk reserve update contains a mandate more than once. |
| 3030 | `CosignerNotSet` | `remove_withdrawal_cosigner` was called for a subscriber who has no co-signer. |
| 3031 | `InvalidCooldown` | The constructor was given a cooldown longer than 30 days of ledgers. |

When adding a new error, append it to the relevant enum and update this catalog in the same change. Clients should match on the numeric code and handle unknown future codes gracefully.
