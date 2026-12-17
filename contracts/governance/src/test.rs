#![cfg(test)]
extern crate std;

use super::*;
use payflow_treasury::{Treasury, TreasuryClient as RealTreasuryClient};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Symbol,
};

const DAY: u64 = 24 * 60 * 60;
const VOTING_PERIOD: u64 = 3 * DAY;
const TIMELOCK: u64 = 2 * DAY;
const QUORUM: i128 = 1_000;
const START: u64 = 1_000_000;

/// Stand-in for the subscription contract's governed surface: like the real
/// contract, it accepts a fee or treasury change only from its governance
/// address.
mod mock_subscription {
    use super::{contract, contractimpl, Address, Env, Symbol};

    #[contract]
    pub struct MockSubscription;

    #[contractimpl]
    impl MockSubscription {
        pub fn __constructor(env: Env, governance: Address, fee_bps: u32) {
            let s = env.storage().instance();
            s.set(&Symbol::new(&env, "gov"), &governance);
            s.set(&Symbol::new(&env, "fee"), &fee_bps);
        }

        pub fn set_fee_bps(env: Env, new_fee_bps: u32) {
            Self::governance(&env).require_auth();
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "fee"), &new_fee_bps);
        }

        pub fn set_treasury(env: Env, new_treasury: Address) {
            Self::governance(&env).require_auth();
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "treasury"), &new_treasury);
        }

        pub fn fee_bps(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "fee"))
                .unwrap()
        }

        pub fn treasury(env: Env) -> Option<Address> {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "treasury"))
        }
    }

    impl MockSubscription {
        fn governance(env: &Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(env, "gov"))
                .unwrap()
        }
    }
}

use mock_subscription::{MockSubscription, MockSubscriptionClient};

struct World<'a> {
    env: Env,
    gov: GovernanceClient<'a>,
    admin: Address,
    sub: MockSubscriptionClient<'a>,
    vote_token: Address,
    vote_token_client: TokenClient<'a>,
    vote_minter: StellarAssetClient<'a>,
}

impl World<'_> {
    /// A voter holding `balance` governance tokens.
    fn voter(&self, balance: i128) -> Address {
        let voter = Address::generate(&self.env);
        self.vote_minter.mint(&voter, &balance);
        voter
    }

    fn jump(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
    }

    /// Move past voting and the timelock, into the enactment window.
    fn to_executable(&self) {
        self.jump(VOTING_PERIOD + TIMELOCK);
    }
}

fn world() -> World<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let admin = Address::generate(&env);
    let vote_token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();

    let gov_id = env.register(
        Governance,
        (
            admin.clone(),
            vote_token.clone(),
            QUORUM,
            VOTING_PERIOD,
            TIMELOCK,
        ),
    );
    let gov = GovernanceClient::new(&env, &gov_id);

    let sub_id = env.register(MockSubscription, (gov_id.clone(), 100u32));
    let sub = MockSubscriptionClient::new(&env, &sub_id);
    gov.set_subscription(&admin, &sub_id);

    World {
        vote_token_client: TokenClient::new(&env, &vote_token),
        vote_minter: StellarAssetClient::new(&env, &vote_token),
        env,
        gov,
        admin,
        sub,
        vote_token,
    }
}

// ---------------------------------------------------------------------------
// Construction and configuration
// ---------------------------------------------------------------------------

#[test]
fn constructor_stores_the_configurable_governance_token() {
    let w = world();
    let config = w.gov.config();
    assert_eq!(config.token, w.vote_token);
    assert_eq!(config.quorum, QUORUM);
    assert_eq!(config.voting_period, VOTING_PERIOD);
    assert_eq!(config.timelock, TIMELOCK);
    assert_eq!(w.gov.admin(), w.admin);
    assert_eq!(w.gov.subscription(), w.sub.address);
    assert_eq!(w.gov.next_proposal_id(), 1);
}

#[test]
fn constructor_rejects_invalid_config() {
    for (quorum, voting_period, timelock) in [
        (0i128, VOTING_PERIOD, TIMELOCK),
        (-1, VOTING_PERIOD, TIMELOCK),
        (QUORUM, 0, TIMELOCK),
        (QUORUM, MAX_VOTING_PERIOD_SECS + 1, TIMELOCK),
        (QUORUM, VOTING_PERIOD, MAX_TIMELOCK_SECS + 1),
    ] {
        // A fresh Env per case: a panicking constructor must not leave
        // shared host state behind for the next case.
        let result = std::panic::catch_unwind(|| {
            let env = Env::default();
            let admin = Address::generate(&env);
            let token = env
                .register_stellar_asset_contract_v2(Address::generate(&env))
                .address();
            env.register(Governance, (admin, token, quorum, voting_period, timelock));
        });
        assert!(result.is_err(), "{quorum} {voting_period} {timelock}");
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #4004)")]
fn constructor_reports_invalid_config_error() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    env.register(Governance, (admin, token, 0i128, VOTING_PERIOD, TIMELOCK));
}

#[test]
fn set_subscription_is_one_shot() {
    let w = world();
    let other = Address::generate(&w.env);
    assert_eq!(
        w.gov.try_set_subscription(&w.admin, &other),
        Err(Ok(Error::AlreadyInitialized))
    );
}

#[test]
fn set_subscription_requires_admin_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let gov_id = env.register(
        Governance,
        (admin.clone(), token, QUORUM, VOTING_PERIOD, TIMELOCK),
    );
    let gov = GovernanceClient::new(&env, &gov_id);
    let sub = Address::generate(&env);
    // No auths mocked: the admin has not signed.
    assert!(gov.try_set_subscription(&admin, &sub).is_err());
    // A different signer claiming the role is rejected too.
    env.mock_all_auths();
    let impostor = Address::generate(&env);
    assert_eq!(
        gov.try_set_subscription(&impostor, &sub),
        Err(Ok(Error::NotAdmin))
    );
}

// ---------------------------------------------------------------------------
// Fee change: the end-to-end flow from #438
// ---------------------------------------------------------------------------

#[test]
fn fee_change_is_enacted_after_quorum_majority_and_timelock() {
    let w = world();
    let alice = w.voter(700);
    let bob = w.voter(400);
    let carol = w.voter(200);

    let id = w.gov.propose_fee_change(&w.admin, &250);
    assert_eq!(id, 1);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Voting);

    w.gov.vote(&alice, &id, &true);
    w.gov.vote(&bob, &id, &true);
    w.gov.vote(&carol, &id, &false);

    let p = w.gov.get_proposal(&id);
    assert_eq!((p.votes_for, p.votes_against), (1_100, 200));

    // Voting still open.
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::VotingNotEnded))
    );

    // Voting over, timelock running.
    w.jump(VOTING_PERIOD);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Queued);
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::TimelockActive))
    );
    assert_eq!(w.sub.fee_bps(), 100);

    // Timelock elapsed: anyone can enact, with no signatures at all.
    w.jump(TIMELOCK);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Executable);
    w.env.set_auths(&[]);
    w.gov.enact_proposal(&id);

    assert_eq!(w.sub.fee_bps(), 250);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Enacted);
    assert_eq!(w.gov.get_proposal(&id).status, ProposalStatus::Enacted);
}

#[test]
fn enacted_proposal_cannot_be_enacted_twice() {
    let w = world();
    let alice = w.voter(QUORUM);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.to_executable();
    w.gov.enact_proposal(&id);
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::ProposalNotActive))
    );
}

#[test]
fn admin_cannot_change_the_fee_unilaterally() {
    let w = world();
    // The admin's own signature does not satisfy the subscription contract:
    // only the governance contract can.
    w.env.set_auths(&[]);
    assert!(w.sub.try_set_fee_bps(&999).is_err());
    assert_eq!(w.sub.fee_bps(), 100);
}

#[test]
fn proposal_without_quorum_is_not_enacted() {
    let w = world();
    let alice = w.voter(QUORUM - 1);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.to_executable();
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Defeated);
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::QuorumNotReached))
    );
    assert_eq!(w.sub.fee_bps(), 100);
}

#[test]
fn quorum_counts_votes_against() {
    let w = world();
    let alice = w.voter(600);
    let bob = w.voter(400);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.gov.vote(&bob, &id, &false);
    w.to_executable();
    // 600 + 400 = quorum, 600 > 400: passes.
    w.gov.enact_proposal(&id);
    assert_eq!(w.sub.fee_bps(), 250);
}

#[test]
fn proposal_without_majority_is_defeated() {
    let w = world();
    let alice = w.voter(600);
    let bob = w.voter(600);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.gov.vote(&bob, &id, &false);
    w.to_executable();
    // A tie is not a majority.
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::ProposalDefeated))
    );
}

#[test]
fn passed_proposal_expires_after_the_enactment_window() {
    let w = world();
    let alice = w.voter(QUORUM);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.to_executable();
    w.jump(ENACT_WINDOW_SECS);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Expired);
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::ProposalExpired))
    );
}

#[test]
fn propose_fee_change_rejects_a_fee_above_the_ceiling() {
    let w = world();
    assert_eq!(
        w.gov
            .try_propose_fee_change(&w.admin, &(MAX_PROTOCOL_FEE_BPS + 1)),
        Err(Ok(Error::FeeTooHigh))
    );
    // The ceiling itself is allowed.
    w.gov.propose_fee_change(&w.admin, &MAX_PROTOCOL_FEE_BPS);
}

#[test]
fn propose_fee_change_requires_a_bound_subscription() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let gov_id = env.register(
        Governance,
        (admin.clone(), token, QUORUM, VOTING_PERIOD, TIMELOCK),
    );
    let gov = GovernanceClient::new(&env, &gov_id);
    assert_eq!(
        gov.try_propose_fee_change(&admin, &100),
        Err(Ok(Error::NotInitialized))
    );
}

#[test]
fn propose_fee_change_requires_admin_auth() {
    let w = world();
    w.env.set_auths(&[]);
    assert!(w.gov.try_propose_fee_change(&w.admin, &250).is_err());
    assert_eq!(w.gov.next_proposal_id(), 1);
}

#[test]
fn only_the_admin_can_propose() {
    let w = world();
    let someone = w.voter(1_000_000);
    assert_eq!(
        w.gov.try_propose_fee_change(&someone, &250),
        Err(Ok(Error::NotAdmin))
    );
}

// ---------------------------------------------------------------------------
// Voting and escrow
// ---------------------------------------------------------------------------

#[test]
fn vote_escrows_the_voters_tokens() {
    let w = world();
    let alice = w.voter(700);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);

    assert_eq!(w.vote_token_client.balance(&alice), 0);
    assert_eq!(w.vote_token_client.balance(&w.gov.address), 700);
    assert_eq!(
        w.gov.get_vote(&id, &alice),
        Some(VoteRecord {
            support: true,
            weight: 700,
            reclaimed: false,
        })
    );
}

#[test]
fn tokens_cannot_vote_twice_on_one_proposal() {
    let w = world();
    let alice = w.voter(700);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);

    // The same voter again.
    assert_eq!(
        w.gov.try_vote(&alice, &id, &false),
        Err(Ok(Error::AlreadyVoted))
    );
    // The escrowed tokens are not in alice's hands to pass to a friend, so a
    // second account has nothing to vote with.
    let friend = Address::generate(&w.env);
    assert_eq!(
        w.gov.try_vote(&friend, &id, &true),
        Err(Ok(Error::NoVotingPower))
    );
    assert_eq!(w.gov.get_proposal(&id).votes_for, 700);
}

#[test]
fn vote_after_voting_ends_is_rejected() {
    let w = world();
    let alice = w.voter(700);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.jump(VOTING_PERIOD);
    assert_eq!(
        w.gov.try_vote(&alice, &id, &true),
        Err(Ok(Error::VotingClosed))
    );
}

#[test]
fn vote_on_a_missing_proposal_is_rejected() {
    let w = world();
    let alice = w.voter(700);
    assert_eq!(
        w.gov.try_vote(&alice, &42, &true),
        Err(Ok(Error::ProposalNotFound))
    );
}

#[test]
fn vote_requires_voter_auth() {
    let w = world();
    let alice = w.voter(700);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.env.set_auths(&[]);
    assert!(w.gov.try_vote(&alice, &id, &true).is_err());
    assert_eq!(w.gov.get_proposal(&id).votes_for, 0);
    assert_eq!(w.vote_token_client.balance(&alice), 700);
}

#[test]
fn voters_reclaim_their_tokens_after_voting_ends() {
    let w = world();
    let alice = w.voter(700);
    let bob = w.voter(100);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.gov.vote(&bob, &id, &false);

    assert_eq!(
        w.gov.try_reclaim_votes(&alice, &id),
        Err(Ok(Error::VotingNotEnded))
    );

    w.jump(VOTING_PERIOD);
    // Defeated (no quorum) or not, the tokens come back.
    assert_eq!(w.gov.reclaim_votes(&alice, &id), 700);
    assert_eq!(w.gov.reclaim_votes(&bob, &id), 100);
    assert_eq!(w.vote_token_client.balance(&alice), 700);
    assert_eq!(w.vote_token_client.balance(&bob), 100);
    assert_eq!(w.vote_token_client.balance(&w.gov.address), 0);

    assert_eq!(
        w.gov.try_reclaim_votes(&alice, &id),
        Err(Ok(Error::AlreadyReclaimed))
    );
    let stranger = Address::generate(&w.env);
    assert_eq!(
        w.gov.try_reclaim_votes(&stranger, &id),
        Err(Ok(Error::VoteNotFound))
    );
}

#[test]
fn reclaimed_tokens_can_vote_on_a_later_proposal() {
    let w = world();
    let alice = w.voter(QUORUM);
    let first = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &first, &true);
    w.jump(VOTING_PERIOD);
    w.gov.reclaim_votes(&alice, &first);

    let second = w.gov.propose_fee_change(&w.admin, &300);
    w.gov.vote(&alice, &second, &true);
    assert_eq!(w.gov.get_proposal(&second).votes_for, QUORUM);
}

#[test]
fn reclaim_votes_requires_voter_auth() {
    let w = world();
    let alice = w.voter(700);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);
    w.jump(VOTING_PERIOD);
    w.env.set_auths(&[]);
    assert!(w.gov.try_reclaim_votes(&alice, &id).is_err());
    assert_eq!(w.vote_token_client.balance(&alice), 0);
}

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

#[test]
fn cancelled_proposal_cannot_be_enacted_and_frees_escrow_immediately() {
    let w = world();
    let alice = w.voter(QUORUM);
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.gov.vote(&alice, &id, &true);

    w.gov.cancel_proposal(&w.admin, &id);
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Cancelled);
    // No need to wait for the voting period to end.
    assert_eq!(w.gov.reclaim_votes(&alice, &id), QUORUM);
    assert_eq!(
        w.gov.try_vote(&alice, &id, &true),
        Err(Ok(Error::VotingClosed))
    );

    w.to_executable();
    assert_eq!(
        w.gov.try_enact_proposal(&id),
        Err(Ok(Error::ProposalNotActive))
    );
    assert_eq!(w.sub.fee_bps(), 100);
    assert_eq!(
        w.gov.try_cancel_proposal(&w.admin, &id),
        Err(Ok(Error::ProposalNotActive))
    );
}

#[test]
fn cancel_proposal_requires_admin_auth() {
    let w = world();
    let id = w.gov.propose_fee_change(&w.admin, &250);
    w.env.set_auths(&[]);
    assert!(w.gov.try_cancel_proposal(&w.admin, &id).is_err());
    assert_eq!(w.gov.proposal_state(&id), ProposalState::Voting);
}

// ---------------------------------------------------------------------------
// Treasury (#439)
// ---------------------------------------------------------------------------

#[test]
fn treasury_change_is_enacted_only_through_a_vote() {
    let w = world();
    let alice = w.voter(QUORUM);
    let new_treasury = Address::generate(&w.env);

    // The admin alone cannot repoint the fee.
    w.env.set_auths(&[]);
    assert!(w.sub.try_set_treasury(&new_treasury).is_err());
    w.env.mock_all_auths();

    let id = w.gov.propose_treasury_change(&w.admin, &new_treasury);
    w.gov.vote(&alice, &id, &true);
    w.to_executable();
    w.gov.enact_proposal(&id);
    assert_eq!(w.sub.treasury(), Some(new_treasury));
}

#[test]
fn propose_treasury_change_rejects_governance_and_subscription_addresses() {
    let w = world();
    let gov = w.gov.address.clone();
    let sub = w.sub.address.clone();
    assert_eq!(
        w.gov.try_propose_treasury_change(&w.admin, &gov),
        Err(Ok(Error::InvalidAddress))
    );
    assert_eq!(
        w.gov.try_propose_treasury_change(&w.admin, &sub),
        Err(Ok(Error::InvalidAddress))
    );
}

#[test]
fn propose_treasury_change_requires_admin_auth() {
    let w = world();
    let t = Address::generate(&w.env);
    w.env.set_auths(&[]);
    assert!(w.gov.try_propose_treasury_change(&w.admin, &t).is_err());
}

#[test]
fn treasury_withdrawal_is_enacted_through_a_vote() {
    let w = world();
    let alice = w.voter(QUORUM);

    // A real treasury governed by this governance contract, holding fees.
    let treasury_id = w.env.register(Treasury, (w.gov.address.clone(),));
    let treasury = RealTreasuryClient::new(&w.env, &treasury_id);
    let fee_token = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .address();
    StellarAssetClient::new(&w.env, &fee_token).mint(&treasury_id, &5_000);

    let grantee = Address::generate(&w.env);
    let id = w
        .gov
        .propose_treasury_withdrawal(&w.admin, &treasury_id, &fee_token, &grantee, &1_200);
    w.gov.vote(&alice, &id, &true);
    w.to_executable();

    // Enacting needs no signatures: governance is the treasury's governance.
    w.env.set_auths(&[]);
    w.gov.enact_proposal(&id);

    assert_eq!(TokenClient::new(&w.env, &fee_token).balance(&grantee), 1_200);
    assert_eq!(treasury.balance(&fee_token), 3_800);
}

#[test]
fn propose_treasury_withdrawal_validates_amount_and_recipient() {
    let w = world();
    let treasury = Address::generate(&w.env);
    let token = Address::generate(&w.env);
    let to = Address::generate(&w.env);
    assert_eq!(
        w.gov
            .try_propose_treasury_withdrawal(&w.admin, &treasury, &token, &to, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        w.gov
            .try_propose_treasury_withdrawal(&w.admin, &treasury, &token, &treasury, &1),
        Err(Ok(Error::InvalidAddress))
    );
}

#[test]
fn propose_treasury_withdrawal_requires_admin_auth() {
    let w = world();
    let treasury = Address::generate(&w.env);
    let token = Address::generate(&w.env);
    let to = Address::generate(&w.env);
    w.env.set_auths(&[]);
    assert!(w
        .gov
        .try_propose_treasury_withdrawal(&w.admin, &treasury, &token, &to, &1)
        .is_err());
}

// ---------------------------------------------------------------------------
// Admin handover
// ---------------------------------------------------------------------------

#[test]
fn admin_handover_is_two_step() {
    let w = world();
    let next = Address::generate(&w.env);
    w.gov.propose_admin(&next);
    assert_eq!(w.gov.admin(), w.admin);

    let wrong = Address::generate(&w.env);
    assert_eq!(
        w.gov.try_accept_admin(&wrong),
        Err(Ok(Error::NotPendingAdmin))
    );
    w.gov.accept_admin(&next);
    assert_eq!(w.gov.admin(), next);
    assert_eq!(
        w.gov.try_accept_admin(&next),
        Err(Ok(Error::PendingAdminNotFound))
    );
    // The old admin can no longer propose.
    assert_eq!(
        w.gov.try_propose_fee_change(&w.admin, &250),
        Err(Ok(Error::NotAdmin))
    );
}

#[test]
fn propose_admin_requires_admin_auth() {
    let w = world();
    let next = Address::generate(&w.env);
    w.env.set_auths(&[]);
    assert!(w.gov.try_propose_admin(&next).is_err());
}

#[test]
fn accept_admin_requires_new_admin_auth() {
    let w = world();
    let next = Address::generate(&w.env);
    w.gov.propose_admin(&next);
    w.env.set_auths(&[]);
    assert!(w.gov.try_accept_admin(&next).is_err());
    assert_eq!(w.gov.admin(), w.admin);
}

#[test]
fn error_codes_are_in_the_governance_range() {
    use payflow_shared::{ErrorCode, ErrorDomain};
    for error in [Error::NotInitialized, Error::ArithmeticOverflow] {
        assert_eq!(
            ErrorCode::from(error).domain(),
            Some(ErrorDomain::Governance)
        );
    }
}
