// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IMandateRegistry} from "../../src/mandate/IMandateRegistry.sol";
import {IERC8183} from "../../src/erc8183/IERC8183.sol";
import {ShikigamiJobs8183} from "../../src/erc8183/ShikigamiJobs8183.sol";
import {MandateBase} from "./MandateBase.t.sol";

/// @dev The ERC-8183 view over the real registry: each escrow state reads as the matching job status.
contract Jobs8183Test is MandateBase {
    ShikigamiJobs8183 jobs;
    uint256 id;
    bytes32 e;
    uint256 jobId;

    function setUp() public override {
        super.setUp();
        jobs = new ShikigamiJobs8183(address(registry));
        id = _createRoot();
        e = _hold(id, hotel, 10e6, 1);
        jobId = uint256(e);
    }

    function _status() internal view returns (IERC8183.JobStatus) {
        return jobs.getJob(jobId).status;
    }

    function _deliver() internal {
        vm.warp(block.timestamp + UNDO);
        vm.prank(hotel);
        registry.markDelivered(e, keccak256("result"));
    }

    function test_idIsTheEscrowId() public view {
        assertEq(jobs.jobIdOf(id, 1), jobId);
    }

    function test_fundedJobFields() public view {
        IERC8183.Job memory j = jobs.getJob(jobId);
        assertEq(j.id, jobId);
        assertEq(j.client, tripAgent);
        assertEq(j.provider, hotel);
        assertEq(j.evaluator, tripAgent);
        assertEq(j.budget, 10e6);
        assertEq(j.expiredAt, block.timestamp + 1 days);
        assertEq(j.hook, address(0));
        assertEq(bytes(j.description).length, 0);
        assertEq(uint8(j.status), uint8(IERC8183.JobStatus.Funded));
        assertEq(jobs.paymentTokenOf(jobId), address(usdc));
        assertEq(jobs.fundsOwnerOf(jobId), owner);
    }

    function test_jobsGetterMatchesGetJob() public view {
        (uint256 i, address c, address p,,, uint256 b, uint256 x, IERC8183.JobStatus s,) =
            jobs.jobs(jobId);
        assertEq(i, jobId);
        assertEq(c, tripAgent);
        assertEq(p, hotel);
        assertEq(b, 10e6);
        assertEq(x, block.timestamp + 1 days);
        assertEq(uint8(s), uint8(IERC8183.JobStatus.Funded));
    }

    function test_deliveredIsSubmittedWithTheDeliverable() public {
        assertEq(jobs.deliverableOf(jobId), bytes32(0));
        _deliver();
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Submitted));
        assertEq(jobs.deliverableOf(jobId), keccak256("result"));
    }

    function test_releasedAndClaimedAreCompleted() public {
        _deliver();
        vm.prank(tripAgent);
        registry.release(e);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Completed));

        bytes32 e2 = _hold(id, hotel, 5e6, 2);
        vm.warp(block.timestamp + UNDO);
        vm.prank(hotel);
        registry.markDelivered(e2, keccak256("again"));
        vm.warp(block.timestamp + REVIEW);
        registry.claim(e2);
        assertEq(uint8(jobs.getJob(uint256(e2)).status), uint8(IERC8183.JobStatus.Completed));
    }

    function test_disputedStaysSubmittedButIsFlagged() public {
        _deliver();
        vm.prank(owner);
        registry.dispute(e);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Submitted));
        assertTrue(jobs.isDisputed(jobId));
    }

    function test_cancelledInTheUndoWindowIsRejected() public {
        vm.prank(owner);
        registry.cancel(e);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Rejected));
    }

    function test_payeeRefundIsRejected() public {
        _deliver();
        vm.prank(hotel);
        registry.refund(e);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Rejected));
    }

    function test_neverDeliveredThenReclaimedIsExpired() public {
        vm.warp(block.timestamp + 1 days + 1);
        registry.reclaim(e);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Expired));
    }

    function test_claimRefundForwardsReclaim() public {
        vm.expectRevert(IERC8183.WrongStatus.selector);
        jobs.claimRefund(jobId); // not expired yet
        vm.warp(block.timestamp + 1 days + 1);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Funded), "still Funded until refunded");
        vm.prank(stranger);
        jobs.claimRefund(jobId);
        assertEq(uint8(_status()), uint8(IERC8183.JobStatus.Expired));
        assertEq(usdc.balanceOf(owner), 1000e6);
        assertEq(usdc.balanceOf(address(registry)), 0);
    }

    function test_claimRefundNotForADeliveredJob() public {
        _deliver();
        vm.warp(block.timestamp + 1 days + 1);
        vm.expectRevert(IERC8183.WrongStatus.selector);
        jobs.claimRefund(jobId);
    }

    function test_unknownJob() public {
        vm.expectRevert(IERC8183.InvalidJob.selector);
        jobs.getJob(123);
        vm.expectRevert(IERC8183.InvalidJob.selector);
        jobs.claimRefund(123);
    }

    function test_buyerFunctionsCannotBeForwarded() public {
        // The registry sees the adapter, not the buyer, so the buyer-only calls would fail.
        _deliver();
        vm.prank(address(jobs));
        vm.expectRevert(IMandateRegistry.NotAuthorized.selector);
        registry.release(e);
    }

    function test_zeroRegistryRejected() public {
        vm.expectRevert(IERC8183.InvalidJob.selector);
        new ShikigamiJobs8183(address(0));
    }
}
