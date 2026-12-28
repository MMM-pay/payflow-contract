//! Error types returned by the governance contract.

use payflow_shared::ErrorCode;
use soroban_sdk::contracterror;

/// Errors returned by the governance contract. Codes live in the governance
/// contract's reserved range, starting at `GOVERNANCE_ERROR_BASE` (4000).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A configuration key, or the bound subscription contract, is missing.
    NotInitialized = 4001,
    /// `set_subscription` was called after the subscription contract was
    /// already bound.
    AlreadyInitialized = 4002,
    /// The address passed as `admin` is not the governance admin.
    NotAdmin = 4003,
    /// The constructor was given a non-positive quorum, a zero voting period,
    /// or a voting period or timelock above its ceiling.
    InvalidConfig = 4004,
    /// A fee proposal asked for more than `MAX_PROTOCOL_FEE_BPS`.
    FeeTooHigh = 4005,
    /// An address is this contract, the zero address, or otherwise unusable
    /// for the requested role.
    InvalidAddress = 4006,
    /// A withdrawal proposal asked for a zero or negative amount.
    InvalidAmount = 4007,
    /// No proposal exists with this ID.
    ProposalNotFound = 4008,
    /// The proposal's voting period has ended, or it was cancelled.
    VotingClosed = 4009,
    /// The voter already voted on this proposal.
    AlreadyVoted = 4010,
    /// The voter holds no governance tokens.
    NoVotingPower = 4011,
    /// The proposal's voting period has not ended yet.
    VotingNotEnded = 4012,
    /// The proposal passed, but its timelock has not elapsed yet.
    TimelockActive = 4013,
    /// Fewer votes were cast than the quorum requires.
    QuorumNotReached = 4014,
    /// Votes against were at least as many as votes for.
    ProposalDefeated = 4015,
    /// The proposal passed but was not enacted within `ENACT_WINDOW_SECS`
    /// of its timelock ending, so it can no longer be enacted.
    ProposalExpired = 4016,
    /// The proposal was already enacted or cancelled.
    ProposalNotActive = 4017,
    /// The voter has no vote recorded on this proposal.
    VoteNotFound = 4018,
    /// The voter already reclaimed the tokens escrowed by this vote.
    AlreadyReclaimed = 4019,
    /// `accept_admin` was called with no pending admin handover.
    PendingAdminNotFound = 4020,
    /// The address accepting the admin role is not the one proposed.
    NotPendingAdmin = 4021,
    /// A vote tally, proposal ID or timestamp calculation overflowed.
    ArithmeticOverflow = 4022,
}

impl From<Error> for ErrorCode {
    fn from(error: Error) -> Self {
        ErrorCode::new(error as u32)
    }
}
