//! Data types and storage keys for the governance contract.

use soroban_sdk::{contracttype, Address};

/// Voting parameters, fixed at deployment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GovernanceConfig {
    /// SEP-41 token whose balances weight votes.
    pub token: Address,
    /// Minimum total votes (for plus against, in token units) a proposal
    /// needs before it can pass.
    pub quorum: i128,
    /// Seconds a proposal stays open for voting after it is created.
    pub voting_period: u64,
    /// Seconds between the end of voting and the earliest enactment, so
    /// anyone who disagrees with a passed change can react before it lands.
    pub timelock: u64,
}

/// A treasury withdrawal requested by a proposal.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryWithdrawal {
    /// Treasury contract to withdraw from.
    pub treasury: Address,
    /// Token to withdraw.
    pub token: Address,
    /// Recipient of the withdrawn tokens.
    pub to: Address,
    /// Amount to withdraw.
    pub amount: i128,
}

/// The change a proposal makes once enacted.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ProposalAction {
    /// Set the subscription contract's protocol fee for new mandates, in
    /// basis points (#438).
    SetFeeBps(u32),
    /// Point the subscription contract's protocol fee at a new treasury
    /// (#439).
    SetTreasury(Address),
    /// Move tokens out of a treasury contract governed by this contract.
    WithdrawTreasury(TreasuryWithdrawal),
}

/// Stored lifecycle of a proposal. Whether an `Open` proposal passed is
/// derived from its tallies and the clock: see [`ProposalState`].
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalStatus {
    /// Created and neither enacted nor cancelled.
    Open,
    /// Its action was executed.
    Enacted,
    /// The admin withdrew it before enactment.
    Cancelled,
}

/// Where a proposal stands right now, as reported by `proposal_state`.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalState {
    /// Voting is open.
    Voting,
    /// Voting ended without quorum, or without a majority for.
    Defeated,
    /// Passed; waiting for the timelock to elapse.
    Queued,
    /// Passed and timelock elapsed: `enact_proposal` will execute it.
    Executable,
    /// Passed, but the enactment window closed before anyone enacted it.
    Expired,
    /// Executed.
    Enacted,
    /// Withdrawn by the admin.
    Cancelled,
}

/// A governance proposal.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    /// Sequential ID, starting at 1.
    pub id: u64,
    /// Admin account that opened the proposal.
    pub proposer: Address,
    /// What the proposal changes once enacted.
    pub action: ProposalAction,
    /// Unix seconds when the proposal was created.
    pub created_at: u64,
    /// Unix seconds when voting closes (exclusive).
    pub voting_ends_at: u64,
    /// Unix seconds from which a passed proposal may be enacted.
    pub executable_at: u64,
    /// Unix seconds after which a passed proposal can no longer be enacted.
    pub expires_at: u64,
    /// Total token weight voting for.
    pub votes_for: i128,
    /// Total token weight voting against.
    pub votes_against: i128,
    /// Quorum in force when the proposal was created.
    pub quorum: i128,
    /// Stored lifecycle status.
    pub status: ProposalStatus,
}

/// One voter's vote on one proposal.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VoteRecord {
    /// `true` for, `false` against.
    pub support: bool,
    /// Token weight counted, and held in escrow until reclaimed.
    pub weight: i128,
    /// Whether the escrowed tokens have been returned.
    pub reclaimed: bool,
}

/// Storage keys used by the governance contract.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Account allowed to open and cancel proposals.
    Admin,
    /// Proposed successor admin awaiting acceptance.
    PendingAdmin,
    /// [`GovernanceConfig`].
    Config,
    /// Subscription contract whose fee and treasury this contract governs.
    Subscription,
    /// ID the next proposal will receive.
    NextProposalId,
    /// A proposal by ID.
    Proposal(u64),
    /// A voter's vote on a proposal.
    Vote(u64, Address),
}
