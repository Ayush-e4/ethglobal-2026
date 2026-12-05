// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {ShikigamiJobs8183} from "../src/erc8183/ShikigamiJobs8183.sol";

/// @dev Deploys the read-only ERC-8183 view over a deployed MandateRegistry. Not run in CI:
///   MANDATE_REGISTRY_ADDRESS=0x… forge script script/DeployJobs8183.s.sol --rpc-url hedera_testnet \
///   --private-key $KEY --broadcast
contract DeployJobs8183 is Script {
    function run() external returns (ShikigamiJobs8183 jobs) {
        address registry = vm.envAddress("MANDATE_REGISTRY_ADDRESS");
        vm.startBroadcast();
        jobs = new ShikigamiJobs8183(registry);
        vm.stopBroadcast();
        console.log("ShikigamiJobs8183:", address(jobs), "over registry", registry);
    }
}
