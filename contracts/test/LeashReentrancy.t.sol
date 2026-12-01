// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";
import {ReentrantUSD8} from "./mocks/ReentrantUSD8.sol";

/// @notice Even with a token that calls back during transfers, nothing can be paid twice.
contract LeashReentrancyTest is Test {
    function test_reentryIntoPayAndWithdrawIsBlocked() public {
        ReentrantUSD8 usd = new ReentrantUSD8();
        Leash leash = new Leash(ITUSD8(address(usd)), address(0));
        address owner = makeAddr("owner");
        address vendor = makeAddr("vendor");
        usd.mint(owner, 100e6);
        vm.startPrank(owner);
        usd.approve(address(leash), type(uint256).max);
        leash.deposit(100e6);
        address[] memory p = new address[](1);
        p[0] = vendor;
        // the token itself is the agent, so a callback from it would pass the agent check
        uint256 id = leash.createMandate(
            Leash.Terms(address(usd), 50e6, 100e6, 50e6, uint64(block.timestamp + 1 days), false, bytes32(0)),
            p
        );
        vm.stopPrank();

        usd.arm(address(leash), abi.encodeCall(Leash.pay, (id, vendor, 10e6, bytes32("re"))));
        vm.prank(address(usd));
        leash.pay(id, vendor, 10e6, bytes32("first"));

        assertFalse(usd.lastCallSucceeded(), "reentrant call must fail");
        assertEq(
            bytes4(usd.lastRevert()),
            bytes4(keccak256("ReentrancyGuardReentrantCall()")),
            "guard is the reason"
        );
        assertEq(usd.balanceOf(vendor), 10e6);
        assertEq(leash.vaultBalance(owner), 90e6);
    }
}
