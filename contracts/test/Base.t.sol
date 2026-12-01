// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";
import {TestUSD8} from "./mocks/TestUSD8.sol";

abstract contract LeashBase is Test {
    TestUSD8 internal usd;
    Leash internal leash;

    address internal owner;
    uint256 internal ownerKey;
    address internal agent;
    uint256 internal agentKey;
    address internal vendorA = makeAddr("vendorA");
    address internal vendorB = makeAddr("vendorB");
    address internal stranger = makeAddr("stranger");
    address internal relayer = makeAddr("relayer");

    uint256 internal constant CAP = 100e6;
    uint256 internal constant BUDGET = 250e6;
    uint256 internal constant THRESHOLD = 40e6;

    function setUp() public virtual {
        vm.warp(1_780_000_000);
        (owner, ownerKey) = makeAddrAndKey("owner");
        (agent, agentKey) = makeAddrAndKey("agent");
        usd = new TestUSD8();
        leash = new Leash(ITUSD8(address(usd)), address(0));
        usd.mint(owner, 1_000e6);
        vm.startPrank(owner);
        usd.approve(address(leash), type(uint256).max);
        leash.deposit(500e6);
        vm.stopPrank();
    }

    function _payees() internal view returns (address[] memory p) {
        p = new address[](2);
        p[0] = vendorA;
        p[1] = vendorB;
    }

    function _mandate() internal returns (uint256 id) {
        vm.prank(owner);
        id = leash.createMandate(
            Leash.Terms(
                agent, CAP, BUDGET, THRESHOLD, uint64(block.timestamp + 30 days), false, bytes32("ops")
            ),
            _payees()
        );
    }

    function _inv(string memory s) internal pure returns (bytes32) {
        return keccak256(bytes(s));
    }

    function _agentPay(uint256 id, address payee, uint256 amount, bytes32 inv)
        internal
        returns (Leash.Outcome o, uint256 pid)
    {
        vm.prank(agent);
        (o, pid) = leash.pay(id, payee, amount, inv);
    }

    function _noProof() internal pure returns (Leash.PqProof memory p) {}

    function _signIntent(uint256 key, Leash.PayIntent memory intent) internal view returns (bytes memory) {
        bytes32 digest = leash.hashPayIntent(intent);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}
