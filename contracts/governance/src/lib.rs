//! On-chain governance for the Payflow protocol fee (#438) and treasury (#439).
//!
//! The protocol fee used to change by a unilateral admin call. The
//! subscription contract now accepts `set_fee_bps` and `set_treasury` only
//! from its configured governance address, and in production that address is
//! this contract. A change therefore goes through four steps:
//!
//! 1. **Propose.** The governance admin opens a proposal with
//!    [`Governance::propose_fee_change`] (or [`Governance::propose_treasury_change`]
//!    / [`Governance::propose_treasury_withdrawal`]). The admin can propose
//!    and cancel, but cannot enact anything alone.
//! 2. **Vote.** For `voting_period` seconds, holders of the configured
//!    governance token call [`Governance::vote`]. A vote is weighted by the
//!    voter's whole token balance, and those tokens are moved into escrow in
//!    this contract until the vote ends. Escrow is what makes the weighting
//!    sound: Soroban tokens have no balance checkpoints, so without it the
//!    same tokens could vote, be transferred, and vote again.
//! 3. **Timelock.** A proposal passes when for + against reaches the quorum
//!    and for is a strict majority. It then waits `timelock` seconds, so
//!    anyone affected can see the change coming before it lands.
//! 4. **Enact.** Anyone may call [`Governance::enact_proposal`] within
//!    `ENACT_WINDOW_SECS` of the timelock ending; it executes the action
//!    against the subscription or treasury contract, authorizing as this
//!    contract.
//!
//! Voters take their tokens back with [`Governance::reclaim_votes`] once
//! voting has closed (or the proposal was cancelled), whatever the outcome.
//!
//! ## Resource costs
//!
//! | Entry point | Instance reads | Instance writes | Persistent reads | Persistent writes | Notes |
//! |---|---|---|---|---|---|
//! | `__constructor` | 0 | 3 (Admin, Config, NextProposalId) | 0 | 0 | Extends instance TTL |
//! | `set_subscription` | 2 (Admin, Subscription) | 1 (Subscription) | 0 | 0 | One-shot |
//! | `propose_*` | 3–4 (Admin, Config, NextProposalId, Subscription) | 1 (NextProposalId) | 0 | 1 (Proposal) | |
//! | `vote` | 1 (Config) | 0 | 2 (Proposal, Vote) | 2 (Proposal, Vote) | Token balance + escrow transfer |
//! | `enact_proposal` | 1–2 (Config, Subscription) | 0 | 1 (Proposal) | 1 (Proposal) | One cross-contract call |
//! | `cancel_proposal` | 1 (Admin) | 0 | 1 (Proposal) | 1 (Proposal) | |
//! | `reclaim_votes` | 1 (Config) | 0 | 2 (Proposal, Vote) | 1 (Vote) | Escrow transfer back |

#![no_std]
#![deny(missing_docs)]
#![deny(unsafe_code)]

#[allow(missing_docs)]
mod error;
#[allow(missing_docs)]
mod events;
#[allow(missing_docs)]
mod interfaces;
#[allow(missing_docs)]
mod types;

#[cfg(test)]
mod test;

pub use error::Error;
pub use events::{
    AdminChanged, ProposalCancelled, ProposalCreated, ProposalEnacted, SubscriptionBound, VoteCast,
    VotesReclaimed,
};
pub use interfaces::{SubscriptionClient, TreasuryClient};
pub use payflow_shared::MAX_PROTOCOL_FEE_BPS;
pub use types::{
    DataKey, GovernanceConfig, Proposal, ProposalAction, ProposalState, ProposalStatus,
    TreasuryWithdrawal, VoteRecord,
};

use soroban_sdk::{contract, contractimpl, token, Address, Env, String};

/// Longest voting period the constructor accepts: 30 days.
pub const MAX_VOTING_PERIOD_SECS: u64 = 30 * 24 * 60 * 60;

/// Longest timelock the constructor accepts: 30 days.
pub const MAX_TIMELOCK_SECS: u64 = 30 * 24 * 60 * 60;

/// How long after its timelock ends a passed proposal stays enactable: 14
/// days. A passed change that nobody enacts in that time expires, so a stale
/// vote cannot be executed months later under different conditions.
pub const ENACT_WINDOW_SECS: u64 = 14 * 24 * 60 * 60;

#[allow(missing_docs)]
mod contract {
    use super::{
        contract, contractimpl, token, Address, AdminChanged, DataKey, Env, Error,
        GovernanceConfig, Proposal, ProposalAction, ProposalCancelled, ProposalCreated,
        ProposalEnacted, ProposalState, ProposalStatus, String, SubscriptionBound,
        SubscriptionClient, TreasuryClient, TreasuryWithdrawal, VoteCast, VoteRecord,
        VotesReclaimed, ENACT_WINDOW_SECS, MAX_PROTOCOL_FEE_BPS, MAX_TIMELOCK_SECS,
        MAX_VOTING_PERIOD_SECS,
    };
    use payflow_common::{
        extend_instance_ttl, extend_persistent_ttl, is_valid_token_address, load_instance_or_err,
        load_or_err,
    };

    /// Token-weighted, timelocked governance over the protocol fee and
    /// treasury.
    #[contract]
    pub struct Governance;

    #[contractimpl]
    impl Governance {
        /// The version of this contract's crate.
        pub fn version(env: Env) -> String {
            String::from_str(&env, env!("CARGO_PKG_VERSION"))
        }

        /// Runs once, in the deploying transaction.
        ///
        /// `token` is the configurable governance token whose balances weight
        /// votes. `quorum` is the minimum total votes (in token units) a
        /// proposal needs; `voting_period` and `timelock` are in seconds.
        ///
        /// # Errors
        /// Returns [`Error::InvalidConfig`] if `quorum <= 0`,
        /// `voting_period == 0`, `voting_period > MAX_VOTING_PERIOD_SECS` or
        /// `timelock > MAX_TIMELOCK_SECS`, and [`Error::InvalidAddress`] if
        /// `token` is the zero address or this contract.
        pub fn __constructor(
            env: Env,
            admin: Address,
            token: Address,
            quorum: i128,
            voting_period: u64,
            timelock: u64,
        ) -> Result<(), Error> {
            if quorum <= 0
                || voting_period == 0
                || voting_period > MAX_VOTING_PERIOD_SECS
                || timelock > MAX_TIMELOCK_SECS
            {
                return Err(Error::InvalidConfig);
            }
            if !is_valid_token_address(&env, &token) {
                return Err(Error::InvalidAddress);
            }

            let s = env.storage().instance();
            s.set(&DataKey::Admin, &admin);
            s.set(
                &DataKey::Config,
                &GovernanceConfig {
                    token,
                    quorum,
                    voting_period,
                    timelock,
                },
            );
            s.set(&DataKey::NextProposalId, &1u64);
            extend_instance_ttl(&env);
            Ok(())
        }

        /// Bind the subscription contract this contract governs. One-shot:
        /// the subscription contract is deployed with this contract's address
        /// as its governance, so the two are created in either order and then
        /// linked here.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the admin.
        ///
        /// # Events
        /// Emits [`SubscriptionBound`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` is not the admin,
        /// [`Error::AlreadyInitialized`] if a subscription is already bound,
        /// or [`Error::InvalidAddress`] if `subscription` is this contract.
        pub fn set_subscription(
            env: Env,
            admin: Address,
            subscription: Address,
        ) -> Result<(), Error> {
            Self::require_admin(&env, &admin)?;
            if env.storage().instance().has(&DataKey::Subscription) {
                return Err(Error::AlreadyInitialized);
            }
            if subscription == env.current_contract_address() {
                return Err(Error::InvalidAddress);
            }
            env.storage()
                .instance()
                .set(&DataKey::Subscription, &subscription);
            extend_instance_ttl(&env);
            SubscriptionBound { subscription }.publish(&env);
            Ok(())
        }

        /// Open a vote on changing the protocol fee for new mandates to
        /// `new_bps` basis points. Returns the proposal ID.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the admin.
        ///
        /// # Events
        /// Emits [`ProposalCreated`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` is not the admin,
        /// [`Error::FeeTooHigh`] if `new_bps > MAX_PROTOCOL_FEE_BPS`, or
        /// [`Error::NotInitialized`] if no subscription contract is bound.
        pub fn propose_fee_change(env: Env, admin: Address, new_bps: u32) -> Result<u64, Error> {
            Self::require_admin(&env, &admin)?;
            if new_bps > MAX_PROTOCOL_FEE_BPS {
                return Err(Error::FeeTooHigh);
            }
            Self::subscription(env.clone())?;
            Self::create_proposal(&env, admin, ProposalAction::SetFeeBps(new_bps))
        }

        /// Open a vote on sending the protocol fee to `new_treasury` from
        /// now on (#439). Returns the proposal ID.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the admin.
        ///
        /// # Events
        /// Emits [`ProposalCreated`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` is not the admin,
        /// [`Error::InvalidAddress`] if `new_treasury` is this contract or
        /// the subscription contract, or [`Error::NotInitialized`] if no
        /// subscription contract is bound.
        pub fn propose_treasury_change(
            env: Env,
            admin: Address,
            new_treasury: Address,
        ) -> Result<u64, Error> {
            Self::require_admin(&env, &admin)?;
            let subscription = Self::subscription(env.clone())?;
            if new_treasury == env.current_contract_address() || new_treasury == subscription {
                return Err(Error::InvalidAddress);
            }
            Self::create_proposal(&env, admin, ProposalAction::SetTreasury(new_treasury))
        }

        /// Open a vote on withdrawing `amount` of `token` from `treasury` to
        /// `to`. Also how fees are migrated to a new treasury: withdraw them
        /// to the new treasury's address. Returns the proposal ID.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the admin.
        ///
        /// # Events
        /// Emits [`ProposalCreated`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` is not the admin,
        /// [`Error::InvalidAmount`] if `amount <= 0`, or
        /// [`Error::InvalidAddress`] if `to` is the treasury itself.
        pub fn propose_treasury_withdrawal(
            env: Env,
            admin: Address,
            treasury: Address,
            token: Address,
            to: Address,
            amount: i128,
        ) -> Result<u64, Error> {
            Self::require_admin(&env, &admin)?;
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            if to == treasury {
                return Err(Error::InvalidAddress);
            }
            Self::create_proposal(
                &env,
                admin,
                ProposalAction::WithdrawTreasury(TreasuryWithdrawal {
                    treasury,
                    token,
                    to,
                    amount,
                }),
            )
        }

        /// Vote on a proposal, weighted by the voter's whole balance of the
        /// governance token. That balance is transferred into escrow in this
        /// contract and returned by [`Governance::reclaim_votes`] once voting
        /// closes, so the same tokens can never be counted twice on one
        /// proposal.
        ///
        /// # Auth
        /// Requires authorization from `voter` (which also covers the nested
        /// escrow transfer).
        ///
        /// # Events
        /// Emits [`VoteCast`].
        ///
        /// # Errors
        /// Returns [`Error::ProposalNotFound`] if the proposal does not exist,
        /// [`Error::VotingClosed`] if voting has ended or the proposal was
        /// cancelled, [`Error::AlreadyVoted`] if `voter` already voted on it,
        /// [`Error::NoVotingPower`] if `voter` holds no governance tokens, or
        /// [`Error::ArithmeticOverflow`] if a tally overflows.
        pub fn vote(
            env: Env,
            voter: Address,
            proposal_id: u64,
            support: bool,
        ) -> Result<(), Error> {
            voter.require_auth();

            let mut proposal = Self::read_proposal(&env, proposal_id)?;
            let now = env.ledger().timestamp();
            if proposal.status != ProposalStatus::Open || now >= proposal.voting_ends_at {
                return Err(Error::VotingClosed);
            }
            let vote_key = DataKey::Vote(proposal_id, voter.clone());
            if env.storage().persistent().has(&vote_key) {
                return Err(Error::AlreadyVoted);
            }

            let config = Self::config(env.clone())?;
            let token = token::TokenClient::new(&env, &config.token);
            let weight = token.balance(&voter);
            if weight <= 0 {
                return Err(Error::NoVotingPower);
            }

            // Tallies are sums of token balances; checked so a token with a
            // pathological supply reports an error instead of wrapping.
            if support {
                proposal.votes_for = proposal
                    .votes_for
                    .checked_add(weight)
                    .ok_or(Error::ArithmeticOverflow)?;
            } else {
                proposal.votes_against = proposal
                    .votes_against
                    .checked_add(weight)
                    .ok_or(Error::ArithmeticOverflow)?;
            }

            token.transfer(&voter, env.current_contract_address(), &weight);

            env.storage().persistent().set(
                &vote_key,
                &VoteRecord {
                    support,
                    weight,
                    reclaimed: false,
                },
            );
            extend_persistent_ttl(&env, &vote_key);
            Self::write_proposal(&env, &proposal);

            VoteCast {
                proposal_id,
                voter,
                support,
                weight,
                votes_for: proposal.votes_for,
                votes_against: proposal.votes_against,
            }
            .publish(&env);
            Ok(())
        }

        /// Execute a proposal that passed and whose timelock has elapsed.
        ///
        /// Permissionless, like `charge`: the vote is the authorization.
        /// The action runs as a call from this contract, which is the
        /// governance address the subscription and treasury contracts check.
        ///
        /// # Auth
        /// None.
        ///
        /// # Events
        /// Emits [`ProposalEnacted`], plus whatever the target contract emits
        /// (`FeeChanged`, `TreasuryChanged` or `Withdrawn`).
        ///
        /// # Errors
        /// Returns [`Error::ProposalNotFound`] if the proposal does not exist,
        /// [`Error::VotingNotEnded`] while voting is open,
        /// [`Error::QuorumNotReached`] or [`Error::ProposalDefeated`] if it
        /// did not pass, [`Error::TimelockActive`] before its timelock ends,
        /// [`Error::ProposalExpired`] after its enactment window,
        /// [`Error::ProposalNotActive`] if it was already enacted or
        /// cancelled, or [`Error::NotInitialized`] if a fee or treasury
        /// change has no subscription contract to apply to.
        pub fn enact_proposal(env: Env, proposal_id: u64) -> Result<(), Error> {
            let mut proposal = Self::read_proposal(&env, proposal_id)?;
            let now = env.ledger().timestamp();
            match Self::state_at(&proposal, now) {
                ProposalState::Executable => {}
                ProposalState::Voting => return Err(Error::VotingNotEnded),
                ProposalState::Defeated => {
                    return Err(if Self::reached_quorum(&proposal) {
                        Error::ProposalDefeated
                    } else {
                        Error::QuorumNotReached
                    });
                }
                ProposalState::Queued => return Err(Error::TimelockActive),
                ProposalState::Expired => return Err(Error::ProposalExpired),
                ProposalState::Enacted | ProposalState::Cancelled => {
                    return Err(Error::ProposalNotActive);
                }
            }

            // Mark enacted before the external call. Soroban forbids
            // re-entering this contract, but the order still keeps the
            // proposal from ever being observed as executable mid-call.
            proposal.status = ProposalStatus::Enacted;
            Self::write_proposal(&env, &proposal);

            match &proposal.action {
                ProposalAction::SetFeeBps(new_bps) => {
                    let subscription = Self::subscription(env.clone())?;
                    SubscriptionClient::new(&env, &subscription).set_fee_bps(new_bps);
                }
                ProposalAction::SetTreasury(new_treasury) => {
                    let subscription = Self::subscription(env.clone())?;
                    SubscriptionClient::new(&env, &subscription).set_treasury(new_treasury);
                }
                ProposalAction::WithdrawTreasury(w) => {
                    TreasuryClient::new(&env, &w.treasury).withdraw(&w.token, &w.to, &w.amount);
                }
            }

            ProposalEnacted {
                proposal_id,
                action: proposal.action,
                votes_for: proposal.votes_for,
                votes_against: proposal.votes_against,
            }
            .publish(&env);
            Ok(())
        }

        /// Withdraw a proposal before it is enacted. Voters can reclaim their
        /// escrowed tokens immediately afterwards.
        ///
        /// The admin can only stop a change this way, never make one: a
        /// cancelled proposal can no longer be enacted.
        ///
        /// # Auth
        /// Requires authorization from `admin`, which must be the admin.
        ///
        /// # Events
        /// Emits [`ProposalCancelled`].
        ///
        /// # Errors
        /// Returns [`Error::NotAdmin`] if `admin` is not the admin,
        /// [`Error::ProposalNotFound`] if the proposal does not exist, or
        /// [`Error::ProposalNotActive`] if it was already enacted or
        /// cancelled.
        pub fn cancel_proposal(env: Env, admin: Address, proposal_id: u64) -> Result<(), Error> {
            Self::require_admin(&env, &admin)?;
            let mut proposal = Self::read_proposal(&env, proposal_id)?;
            if proposal.status != ProposalStatus::Open {
                return Err(Error::ProposalNotActive);
            }
            proposal.status = ProposalStatus::Cancelled;
            Self::write_proposal(&env, &proposal);
            ProposalCancelled { proposal_id, admin }.publish(&env);
            Ok(())
        }

        /// Return the governance tokens `voter` escrowed by voting on
        /// `proposal_id`. Allowed once voting has closed or the proposal was
        /// cancelled, whatever the outcome. Returns the amount returned.
        ///
        /// # Auth
        /// Requires authorization from `voter`.
        ///
        /// # Events
        /// Emits [`VotesReclaimed`].
        ///
        /// # Errors
        /// Returns [`Error::ProposalNotFound`] if the proposal does not exist,
        /// [`Error::VotingNotEnded`] while voting is still open,
        /// [`Error::VoteNotFound`] if `voter` did not vote on it, or
        /// [`Error::AlreadyReclaimed`] if the tokens were already returned.
        pub fn reclaim_votes(env: Env, voter: Address, proposal_id: u64) -> Result<i128, Error> {
            voter.require_auth();

            let proposal = Self::read_proposal(&env, proposal_id)?;
            let now = env.ledger().timestamp();
            if proposal.status == ProposalStatus::Open && now < proposal.voting_ends_at {
                return Err(Error::VotingNotEnded);
            }

            let vote_key = DataKey::Vote(proposal_id, voter.clone());
            let mut record: VoteRecord = load_or_err(&env, &vote_key, Error::VoteNotFound)?;
            if record.reclaimed {
                return Err(Error::AlreadyReclaimed);
            }
            record.reclaimed = true;
            env.storage().persistent().set(&vote_key, &record);
            extend_persistent_ttl(&env, &vote_key);

            let config = Self::config(env.clone())?;
            token::TokenClient::new(&env, &config.token).transfer(
                &env.current_contract_address(),
                &voter,
                &record.weight,
            );

            VotesReclaimed {
                proposal_id,
                voter,
                weight: record.weight,
            }
            .publish(&env);
            Ok(record.weight)
        }

        /// Propose `new_admin` as the next governance admin. Takes effect
        /// only when `new_admin` calls [`Governance::accept_admin`].
        ///
        /// # Auth
        /// Requires authorization from the current admin.
        ///
        /// # Errors
        /// Returns [`Error::NotInitialized`] if no admin is set.
        pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            let admin = Self::admin(env.clone())?;
            admin.require_auth();
            env.storage()
                .instance()
                .set(&DataKey::PendingAdmin, &new_admin);
            extend_instance_ttl(&env);
            Ok(())
        }

        /// Complete an admin handover started by `propose_admin`.
        ///
        /// # Auth
        /// Requires authorization from `new_admin`.
        ///
        /// # Events
        /// Emits [`AdminChanged`].
        ///
        /// # Errors
        /// Returns [`Error::PendingAdminNotFound`] if no handover is pending,
        /// or [`Error::NotPendingAdmin`] if `new_admin` is not the proposed
        /// admin.
        pub fn accept_admin(env: Env, new_admin: Address) -> Result<(), Error> {
            new_admin.require_auth();
            let pending: Address =
                load_instance_or_err(&env, &DataKey::PendingAdmin, Error::PendingAdminNotFound)?;
            if pending != new_admin {
                return Err(Error::NotPendingAdmin);
            }
            let old_admin = Self::admin(env.clone())?;
            let s = env.storage().instance();
            s.set(&DataKey::Admin, &new_admin);
            s.remove(&DataKey::PendingAdmin);
            extend_instance_ttl(&env);
            AdminChanged {
                old_admin,
                new_admin,
            }
            .publish(&env);
            Ok(())
        }

        /// Account allowed to open and cancel proposals.
        pub fn admin(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Admin, Error::NotInitialized)
        }

        /// Voting parameters fixed at deployment, including the governance
        /// token.
        pub fn config(env: Env) -> Result<GovernanceConfig, Error> {
            load_instance_or_err(&env, &DataKey::Config, Error::NotInitialized)
        }

        /// Subscription contract this contract governs.
        pub fn subscription(env: Env) -> Result<Address, Error> {
            load_instance_or_err(&env, &DataKey::Subscription, Error::NotInitialized)
        }

        /// ID the next proposal will receive.
        pub fn next_proposal_id(env: Env) -> Result<u64, Error> {
            load_instance_or_err(&env, &DataKey::NextProposalId, Error::NotInitialized)
        }

        /// A proposal by ID.
        pub fn get_proposal(env: Env, proposal_id: u64) -> Result<Proposal, Error> {
            Self::read_proposal(&env, proposal_id)
        }

        /// Where a proposal stands right now.
        pub fn proposal_state(env: Env, proposal_id: u64) -> Result<ProposalState, Error> {
            let proposal = Self::read_proposal(&env, proposal_id)?;
            Ok(Self::state_at(&proposal, env.ledger().timestamp()))
        }

        /// `voter`'s vote on `proposal_id`, if any.
        pub fn get_vote(env: Env, proposal_id: u64, voter: Address) -> Option<VoteRecord> {
            env.storage()
                .persistent()
                .get(&DataKey::Vote(proposal_id, voter))
        }
    }

    impl Governance {
        fn require_admin(env: &Env, admin: &Address) -> Result<(), Error> {
            admin.require_auth();
            let stored = Self::admin(env.clone())?;
            if *admin != stored {
                return Err(Error::NotAdmin);
            }
            Ok(())
        }

        fn create_proposal(
            env: &Env,
            proposer: Address,
            action: ProposalAction,
        ) -> Result<u64, Error> {
            let config = Self::config(env.clone())?;
            let id = Self::next_proposal_id(env.clone())?;
            let next_id = id.checked_add(1).ok_or(Error::ArithmeticOverflow)?;

            let now = env.ledger().timestamp();
            let voting_ends_at = now
                .checked_add(config.voting_period)
                .ok_or(Error::ArithmeticOverflow)?;
            let executable_at = voting_ends_at
                .checked_add(config.timelock)
                .ok_or(Error::ArithmeticOverflow)?;
            let expires_at = executable_at
                .checked_add(ENACT_WINDOW_SECS)
                .ok_or(Error::ArithmeticOverflow)?;

            let proposal = Proposal {
                id,
                proposer: proposer.clone(),
                action: action.clone(),
                created_at: now,
                voting_ends_at,
                executable_at,
                expires_at,
                votes_for: 0,
                votes_against: 0,
                quorum: config.quorum,
                status: ProposalStatus::Open,
            };
            Self::write_proposal(env, &proposal);
            env.storage()
                .instance()
                .set(&DataKey::NextProposalId, &next_id);
            extend_instance_ttl(env);

            ProposalCreated {
                proposal_id: id,
                proposer,
                action,
                voting_ends_at,
                executable_at,
                expires_at,
                quorum: config.quorum,
            }
            .publish(env);
            Ok(id)
        }

        /// Quorum counts every vote cast, for or against.
        fn reached_quorum(proposal: &Proposal) -> bool {
            // Saturating is deliberate: a sum past i128::MAX is certainly
            // above any quorum, which is itself an i128.
            proposal.votes_for.saturating_add(proposal.votes_against) >= proposal.quorum
        }

        fn passed(proposal: &Proposal) -> bool {
            Self::reached_quorum(proposal) && proposal.votes_for > proposal.votes_against
        }

        fn state_at(proposal: &Proposal, now: u64) -> ProposalState {
            match proposal.status {
                ProposalStatus::Enacted => ProposalState::Enacted,
                ProposalStatus::Cancelled => ProposalState::Cancelled,
                ProposalStatus::Open => {
                    if now < proposal.voting_ends_at {
                        ProposalState::Voting
                    } else if !Self::passed(proposal) {
                        ProposalState::Defeated
                    } else if now < proposal.executable_at {
                        ProposalState::Queued
                    } else if now < proposal.expires_at {
                        ProposalState::Executable
                    } else {
                        ProposalState::Expired
                    }
                }
            }
        }

        fn read_proposal(env: &Env, proposal_id: u64) -> Result<Proposal, Error> {
            load_or_err(
                env,
                &DataKey::Proposal(proposal_id),
                Error::ProposalNotFound,
            )
        }

        fn write_proposal(env: &Env, proposal: &Proposal) {
            let key = DataKey::Proposal(proposal.id);
            env.storage().persistent().set(&key, proposal);
            extend_persistent_ttl(env, &key);
        }
    }
}

pub use contract::{Governance, GovernanceClient};
