// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Leash} from "../../src/Leash.sol";
import {ITUSD8} from "../../src/ITUSD8.sol";

interface ITUSD8Full is ITUSD8 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function decimals() external view returns (uint8);
}

/// @notice Runs Leash against the real tUSD8 on a local fork of Aevum testnet (chain 44005). No funds needed.
///         forge test --match-path 'test/fork/*' --fork-url aevum
contract LeashAevumForkTest is Test {
    ITUSD8Full constant TUSD8 = ITUSD8Full(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    function setUp() public {
        // only meaningful on a fork of Aevum testnet; plain `forge test` skips it
        if (block.chainid != 44005) vm.skip(true);
    }

    Leash internal leash;
    address internal owner;
    uint256 internal ownerKey;
    address internal agent;
    uint256 internal agentKey;
    address internal vendor = makeAddr("fork-vendor");
    address internal relayer = makeAddr("fork-relayer");

    function _gaslessDeposit(uint256 amount) internal {
        uint256 vb = block.timestamp + 1 hours;
        bytes32 nonce = keccak256("fork-deposit");
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                TUSD8.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(RECEIVE_TYPEHASH, owner, address(leash), amount, 0, vb, nonce))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, digest);
        vm.prank(relayer);
        leash.depositWithAuthorization(owner, amount, 0, vb, nonce, v, r, s);
    }

    function _noProof() internal pure returns (Leash.PqProof memory p) {}

    function _signedPay(uint256 id, uint256 amount, bytes32 inv) internal returns (Leash.Outcome o) {
        Leash.PayIntent memory it =
            Leash.PayIntent(id, vendor, amount, inv, bytes32(0), 1, block.timestamp + 10 minutes);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, leash.hashPayIntent(it));
        vm.prank(relayer);
        (o,) = leash.payBySig(it, abi.encodePacked(r, s, v), _noProof());
    }

    function test_fork_fullFlowOnRealTusd8() public {
        assertEq(TUSD8.decimals(), 6);
        (owner, ownerKey) = makeAddrAndKey("fork-owner");
        (agent, agentKey) = makeAddrAndKey("fork-agent");
        leash = new Leash(TUSD8, address(0));
        deal(address(TUSD8), owner, 100e6);

        // gasless deposit with the real EIP-3009 receiveWithAuthorization
        _gaslessDeposit(60e6);
        assertEq(leash.vaultBalance(owner), 60e6);
        assertEq(TUSD8.balanceOf(address(leash)), 60e6);

        address[] memory p = new address[](1);
        p[0] = vendor;
        vm.prank(owner);
        uint256 id = leash.createMandate(
            Leash.Terms(agent, 20e6, 30e6, 10e6, uint64(block.timestamp + 1 days), false, bytes32("fork")), p
        );

        vm.prank(agent);
        (Leash.Outcome o,) = leash.pay(id, vendor, 5e6, keccak256("INV-F1"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));

        assertEq(uint8(_signedPay(id, 7e6, keccak256("INV-F2"))), uint8(Leash.Outcome.Paid));

        vm.prank(agent);
        (Leash.Outcome q, uint256 pid) = leash.pay(id, vendor, 15e6, keccak256("INV-F3"));
        assertEq(uint8(q), uint8(Leash.Outcome.Queued));
        vm.prank(owner);
        leash.approvePending(pid);

        vm.prank(agent);
        (o,) = leash.pay(id, vendor, 4e6, keccak256("INV-F4"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));

        assertEq(TUSD8.balanceOf(vendor), 27e6);
        assertEq(leash.vaultBalance(owner), 33e6);
        assertEq(TUSD8.balanceOf(address(leash)), 33e6);

        vm.prank(owner);
        leash.withdraw(33e6, owner);
        assertEq(TUSD8.balanceOf(owner), 40e6 + 33e6);
    }
}
