//! Events emitted by the governance contract.

use crate::types::ProposalAction;
use soroban_sdk::{contractevent, Address};

/// Emitted when the admin opens a proposal.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCreated {
    /// ID of the new proposal.
    #[topic]
    pub proposal_id: u64,
    /// Admin that opened it.
    #[topic]
    pub proposer: Address,
    /// What it changes once enacted.
    pub action: ProposalAction,
    /// Unix seconds when voting closes.
    pub voting_ends_at: u64,
    /// Unix seconds from which it may be enacted if it passes.
    pub executable_at: u64,
    /// Unix seconds after which it can no longer be enacted.
    pub expires_at: u64,
    /// Total votes it needs to reach quorum.
    pub quorum: i128,
}

/// Emitted when a token holder votes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VoteCast {
    /// Proposal voted on.
    #[topic]
    pub proposal_id: u64,
    /// Voter.
    #[topic]
    pub voter: Address,
    /// `true` for, `false` against.
    pub support: bool,
    /// Token weight counted and escrowed.
    pub weight: i128,
    /// Running total for, after this vote.
    pub votes_for: i128,
    /// Running total against, after this vote.
    pub votes_against: i128,
}

/// Emitted when a passed proposal is executed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalEnacted {
    /// Proposal executed.
    #[topic]
    pub proposal_id: u64,
    /// The change it made.
    pub action: ProposalAction,
    /// Final tally for.
    pub votes_for: i128,
    /// Final tally against.
    pub votes_against: i128,
}

/// Emitted when the admin withdraws a proposal before enactment.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCancelled {
    /// Proposal cancelled.
    #[topic]
    pub proposal_id: u64,
    /// Admin that cancelled it.
    pub admin: Address,
}

/// Emitted when a voter takes back the tokens escrowed by a vote.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VotesReclaimed {
    /// Proposal the vote was cast on.
    #[topic]
    pub proposal_id: u64,
    /// Voter.
    #[topic]
    pub voter: Address,
    /// Tokens returned.
    pub weight: i128,
}

/// Emitted once, when the admin binds the subscription contract.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubscriptionBound {
    /// Subscription contract now governed.
    pub subscription: Address,
}

/// Emitted when an admin handover completes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminChanged {
    /// Previous admin.
    #[topic]
    pub old_admin: Address,
    /// New admin.
    #[topic]
    pub new_admin: Address,
}
