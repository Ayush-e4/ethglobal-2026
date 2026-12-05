// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IMandateRegistry} from "../mandate/IMandateRegistry.sol";
import {IERC8183} from "./IERC8183.sol";

/// @notice ERC-8183 (Agentic Commerce) read view over a deployed MandateRegistry: each escrow is a
///   job. The jobId is the escrow id read as a uint256 (`uint256(registry.escrowIdOf(mandateId,
///   nonce))`). Nothing is stored here and the registry is not changed.
///
///   Read-only on purpose. The registry's buyer functions (release, dispute, cancel) check
///   `msg.sender` against the mandate's owner or agent, and a call forwarded from this contract
///   would arrive as the adapter, so they cannot be forwarded. The only write that survives is
///   `claimRefund`, since `reclaim` is open to anyone. See docs/erc-8183.md for the full mapping.
contract ShikigamiJobs8183 is IERC8183 {
    IMandateRegistry public immutable REGISTRY;

    constructor(address registry) {
        if (registry == address(0)) revert InvalidJob();
        REGISTRY = IMandateRegistry(registry);
    }

    /// @notice The job id of the escrow made by payment `nonce` of mandate `mandateId`.
    function jobIdOf(uint256 mandateId, uint256 nonce) external view returns (uint256) {
        return uint256(_registry().escrowIdOf(mandateId, nonce));
    }

    /// @notice The job as ERC-8183 describes it. Reverts `InvalidJob` for an unknown id.
    /// client: the mandate's agent (the key that signed the payment); provider: the payee;
    /// evaluator: the client again (the buyer decides during the review, and silence approves);
    /// description and hook: none (not stored by the registry); expiredAt: the delivery deadline.
    function getJob(uint256 jobId) public view returns (Job memory job) {
        IMandateRegistry.Escrow memory e = _registry().getEscrow(bytes32(jobId));
        if (e.state == IMandateRegistry.EscrowState.None) revert InvalidJob();
        address client = _registry().getMandate(e.mandateId).agent;
        job = Job({
            id: jobId,
            client: client,
            provider: e.payee,
            evaluator: client,
            description: "",
            budget: e.amount,
            expiredAt: e.deliverBy,
            status: _status(e),
            hook: address(0)
        });
    }

    /// @notice Same fields as the reference implementation's public `jobs` mapping getter.
    function jobs(uint256 jobId)
        external
        view
        returns (
            uint256 id,
            address client,
            address provider,
            address evaluator,
            string memory description,
            uint256 budget,
            uint256 expiredAt,
            JobStatus status,
            address hook
        )
    {
        Job memory j = getJob(jobId);
        return (
            j.id,
            j.client,
            j.provider,
            j.evaluator,
            j.description,
            j.budget,
            j.expiredAt,
            j.status,
            j.hook
        );
    }

    /// @notice What the provider submitted: the hash passed to `markDelivered` (0 before that).
    function deliverableOf(uint256 jobId) external view returns (bytes32) {
        return _registry().getEscrow(bytes32(jobId)).resultHash;
    }

    /// @notice ERC-8183 has one `paymentToken`; here it is per mandate.
    function paymentTokenOf(uint256 jobId) external view returns (address) {
        return _registry().getMandate(_registry().getEscrow(bytes32(jobId)).mandateId).token;
    }

    /// @notice The money's owner (the mandate's owner), who the budget returns to on a refund.
    function fundsOwnerOf(uint256 jobId) external view returns (address) {
        return _registry().getMandate(_registry().getEscrow(bytes32(jobId)).mandateId).owner;
    }

    /// @notice True while the buyer's dispute freezes a delivered job (ERC-8183 has no such state:
    ///   `getJob` shows it as Submitted).
    function isDisputed(uint256 jobId) external view returns (bool) {
        return _registry().getEscrow(bytes32(jobId)).state == IMandateRegistry.EscrowState.Disputed;
    }

    /// @notice Forwards to the registry's `reclaim` (open to anyone): a funded job nobody
    ///   submitted by its deadline goes back to the owner. A submitted job cannot be refunded
    ///   this way (the registry pays it out after the review instead).
    function claimRefund(uint256 jobId) external {
        bytes32 id = bytes32(jobId);
        IMandateRegistry.Escrow memory e = _registry().getEscrow(id);
        if (e.state == IMandateRegistry.EscrowState.None) revert InvalidJob();
        if (e.state != IMandateRegistry.EscrowState.Held || block.timestamp <= e.deliverBy) {
            revert WrongStatus();
        }
        // Event first (checks-effects-interactions); a failed reclaim reverts it with the rest.
        emit JobExpired(jobId);
        _reclaim(id);
    }

    function _reclaim(bytes32 id) internal {
        // The registry's `reclaim(bytes32)` lives on MandateEscrow, not in IMandateRegistry.
        (bool ok, bytes memory ret) =
            address(REGISTRY).call(abi.encodeWithSignature("reclaim(bytes32)", id));
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function _registry() internal view returns (IRegistryViews) {
        return IRegistryViews(address(REGISTRY));
    }

    /// Held and Disputed/Delivered are all "funded or beyond": the registry has the money from the
    /// first moment, so no job is ever Open. A refund is Expired when nothing was ever submitted
    /// and the deadline has passed (a reclaim, or the payee giving it back late), else Rejected
    /// (cancelled in the undo window, refunded by the payee, or refunded after delivery).
    function _status(IMandateRegistry.Escrow memory e) internal view returns (JobStatus) {
        IMandateRegistry.EscrowState s = e.state;
        if (s == IMandateRegistry.EscrowState.Held) return JobStatus.Funded;
        if (s == IMandateRegistry.EscrowState.Released) return JobStatus.Completed;
        if (s == IMandateRegistry.EscrowState.Refunded) {
            return e.deliveredAt == 0 && block.timestamp > e.deliverBy
                ? JobStatus.Expired
                : JobStatus.Rejected;
        }
        return JobStatus.Submitted; // Delivered or Disputed
    }
}

/// The registry's read functions, which IMandateRegistry leaves out (they are on its base contracts).
interface IRegistryViews {
    function escrowIdOf(uint256 mandateId, uint256 nonce) external pure returns (bytes32);
    function getEscrow(bytes32 id) external view returns (IMandateRegistry.Escrow memory);
    function getMandate(uint256 id) external view returns (IMandateRegistry.Mandate memory);
}
