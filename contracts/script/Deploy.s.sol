// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";

/// @notice Deploys Leash. On Aevum testnet it binds to the real tUSD8; elsewhere set TOKEN.
///   forge script script/Deploy.s.sol --rpc-url aevum --broadcast --private-key "$(cat <key file>)"
contract Deploy is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (Leash leash) {
        address token = vm.envOr("TOKEN", AEVUM_TUSD8);
        if (block.chainid == 44005) require(token == AEVUM_TUSD8, "use the real tUSD8 on Aevum");
        vm.startBroadcast();
        leash = new Leash(ITUSD8(token), vm.envOr("PQ_VERIFIER", address(0)));
        vm.stopBroadcast();
        console2.log("Leash deployed at", address(leash));
        console2.log("token", token);
    }
}
