// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {LeashBase} from "./Base.t.sol";
import {Leash} from "../src/Leash.sol";

contract LeashFuzzTest is LeashBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _mandate();
    }

    /// preview must always predict exactly what pay does.
    function testFuzz_previewMatchesPay(uint256 amount, uint8 payeeSel, uint256 warpBy, bool revoke) public {
        amount = bound(amount, 0, 600e6);
        warpBy = bound(warpBy, 0, 40 days);
        address payee = payeeSel % 3 == 0 ? vendorA : payeeSel % 3 == 1 ? vendorB : stranger;
        vm.warp(block.timestamp + warpBy);
        if (revoke) {
            vm.prank(owner);
            leash.revoke(id);
        }
        bytes32 inv = keccak256(abi.encode(amount, payeeSel, warpBy));
        (Leash.Outcome po,) = leash.preview(id, payee, amount, inv, bytes32(0));
        uint256 before = usd.balanceOf(payee);
        (Leash.Outcome o,) = _agentPay(id, payee, amount, inv);
        assertEq(uint8(o), uint8(po));
        if (o == Leash.Outcome.Paid) {
            assertEq(usd.balanceOf(payee), before + amount);
            assertLe(amount, THRESHOLD);
        } else {
            assertEq(usd.balanceOf(payee), before);
        }
    }

    /// However the agent splits its spending, one day never sees more than the budget leave the vault.
    function testFuzz_dailyBudgetNeverExceeded(uint256[12] memory amounts) public {
        uint256 total;
        for (uint256 i; i < amounts.length; ++i) {
            uint256 a = bound(amounts[i], 1, THRESHOLD);
            (Leash.Outcome o,) = _agentPay(id, vendorA, a, keccak256(abi.encode(i)));
            if (o == Leash.Outcome.Paid) total += a;
        }
        assertLe(total, BUDGET);
        assertEq(usd.balanceOf(vendorA), total);
        assertEq(leash.spentToday(id), total);
    }

    function testFuzz_strangerNeverMovesFunds(address caller, uint256 amount) public {
        vm.assume(caller != agent);
        vm.prank(caller);
        vm.expectRevert(Leash.NotAgent.selector);
        leash.pay(id, vendorA, amount, bytes32("x"));
    }

    function testFuzz_signatureFromAnyOtherKeyFails(uint256 key) public {
        key = bound(key, 1, 115792089237316195423570985008687907852837564279074904382605163141518161494336);
        vm.assume(key != agentKey);
        Leash.PayIntent memory it =
            Leash.PayIntent(id, vendorA, 1e6, bytes32("f"), bytes32(0), 1, block.timestamp + 1);
        bytes memory sig = _signIntent(key, it);
        vm.expectRevert(Leash.BadSignature.selector);
        leash.payBySig(it, sig, _noProof());
    }
}
