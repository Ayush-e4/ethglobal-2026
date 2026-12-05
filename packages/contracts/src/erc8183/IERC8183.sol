// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The ERC-8183 (Agentic Commerce) job types and the part of its interface that a
///   read-only view can honour, as in the draft's reference implementation
///   (eips.ethereum.org/EIPS/eip-8183). The write functions (createJob, fund, submit, complete,
///   reject) are left out on purpose: see docs/erc-8183.md.
interface IERC8183 {
    enum JobStatus {
        Open,
        Funded,
        Submitted,
        Completed,
        Rejected,
        Expired
    }

    struct Job {
        uint256 id;
        address client;
        address provider;
        address evaluator;
        string description;
        uint256 budget;
        uint256 expiredAt;
        JobStatus status;
        address hook;
    }

    event JobExpired(uint256 indexed jobId);

    error InvalidJob();
    error WrongStatus();

    function getJob(uint256 jobId) external view returns (Job memory);

    /// @notice Anyone may send an expired, unsubmitted job's budget back to the client.
    function claimRefund(uint256 jobId) external;
}
