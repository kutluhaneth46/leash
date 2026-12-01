// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";
import {TestUSD8} from "./mocks/TestUSD8.sol";

/// @notice Drives Leash with random owners, agents, payees and time jumps, and records anything that should
///         never happen.
contract LeashHandler is Test {
    Leash public leash;
    TestUSD8 public usd;

    address[2] public owners;
    address[3] public agents;
    address[4] public payees;
    uint256[] public mandateIds;
    uint256[] public pendingIds;

    uint256 public ghostVault;
    uint256 public ghostPaid;
    uint256 public violations;
    mapping(address => bool) public isOwner;

    constructor(Leash leash_, TestUSD8 usd_) {
        leash = leash_;
        usd = usd_;
        owners = [makeAddr("o0"), makeAddr("o1")];
        agents = [makeAddr("a0"), makeAddr("a1"), makeAddr("a2")];
        payees = [makeAddr("p0"), makeAddr("p1"), makeAddr("p2"), makeAddr("p3")];
        for (uint256 i; i < 2; ++i) {
            usd.mint(owners[i], 1_000_000e6);
            vm.prank(owners[i]);
            usd.approve(address(leash), type(uint256).max);
        }
    }

    function mandateCountLocal() external view returns (uint256) {
        return mandateIds.length;
    }

    function deposit(uint256 o, uint256 amount) external {
        amount = bound(amount, 1, 5_000e6);
        vm.prank(owners[o % 2]);
        leash.deposit(amount);
        ghostVault += amount;
    }

    function withdraw(uint256 o, uint256 amount) external {
        address who = owners[o % 2];
        uint256 bal = leash.vaultBalance(who);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(who);
        leash.withdraw(amount, who);
        ghostVault -= amount;
    }

    function create(
        uint256 o,
        uint256 a,
        uint256 cap,
        uint256 budget,
        uint256 thr,
        uint256 dur,
        uint256 pmask
    ) external {
        cap = bound(cap, 1, 1_000e6);
        budget = bound(budget, cap, 3_000e6);
        thr = bound(thr, 0, cap);
        dur = bound(dur, 1 hours, 60 days);
        uint256 n;
        for (uint256 i; i < 3; ++i) {
            if (pmask & (1 << i) != 0) n++;
        }
        address[] memory list = new address[](n);
        n = 0;
        // payee 3 is never allowlisted anywhere
        for (uint256 i; i < 3; ++i) {
            if (pmask & (1 << i) != 0) list[n++] = payees[i];
        }
        vm.prank(owners[o % 2]);
        uint256 id = leash.createMandate(
            Leash.Terms(agents[a % 3], cap, budget, thr, uint64(block.timestamp + dur), false, bytes32(0)),
            list
        );
        mandateIds.push(id);
    }

    function pay(uint256 m, uint256 p, uint256 amount, uint256 inv) external {
        if (mandateIds.length == 0) return;
        uint256 id = mandateIds[m % mandateIds.length];
        Leash.Mandate memory before = leash.getMandate(id);
        address payee = payees[p % 4];
        amount = bound(amount, 0, 1_500e6);
        bytes32 invoice = bytes32(bound(inv, 1, 40));
        bool allowedBefore = leash.payeeAllowed(id, payee);
        bool activeBefore = leash.isActive(id);
        uint256 spentBefore = leash.spentToday(id);
        uint256 balBefore = usd.balanceOf(payee);

        vm.prank(before.agent);
        (Leash.Outcome o, uint256 pid) = leash.pay(id, payee, amount, invoice);

        uint256 got = usd.balanceOf(payee) - balBefore;
        if (o == Leash.Outcome.Queued) pendingIds.push(pid);
        if (got > 0) {
            ghostPaid += got;
            ghostVault -= got;
            if (o != Leash.Outcome.Paid) violations++;
            if (!allowedBefore || !activeBefore) violations++;
            if (amount > before.perTxCap || amount > before.approvalThreshold) violations++;
            if (spentBefore + amount > before.dailyBudget) violations++;
        }
    }

    function approve(uint256 i) external {
        if (pendingIds.length == 0) return;
        uint256 pid = pendingIds[i % pendingIds.length];
        Leash.Pending memory p = leash.getPending(pid);
        Leash.Mandate memory m = leash.getMandate(p.mandateId);
        bool allowedBefore = leash.payeeAllowed(p.mandateId, p.payee);
        bool activeBefore = leash.isActive(p.mandateId);
        uint256 spentBefore = leash.spentToday(p.mandateId);
        uint256 balBefore = usd.balanceOf(p.payee);
        vm.prank(m.owner);
        try leash.approvePending(pid) {
            uint256 got = usd.balanceOf(p.payee) - balBefore;
            ghostPaid += got;
            ghostVault -= got;
            if (got != p.amount) violations++;
            if (p.status != Leash.PendingStatus.Waiting) violations++;
            if (!allowedBefore || !activeBefore) violations++;
            if (p.amount > m.perTxCap) violations++;
            if (spentBefore + p.amount > m.dailyBudget) violations++;
            if (block.timestamp > uint256(p.createdAt) + leash.PENDING_TTL()) violations++;
        } catch {}
    }

    function reject(uint256 i) external {
        if (pendingIds.length == 0) return;
        uint256 pid = pendingIds[i % pendingIds.length];
        Leash.Pending memory p = leash.getPending(pid);
        vm.prank(leash.getMandate(p.mandateId).owner);
        try leash.rejectPending(pid) {} catch {}
    }

    function expire(uint256 i) external {
        if (pendingIds.length == 0) return;
        try leash.expirePending(pendingIds[i % pendingIds.length]) {} catch {}
    }

    function revoke(uint256 m) external {
        if (mandateIds.length == 0) return;
        uint256 id = mandateIds[m % mandateIds.length];
        vm.prank(leash.getMandate(id).owner);
        try leash.revoke(id) {} catch {}
    }

    function revokeAll(uint256 o) external {
        vm.prank(owners[o % 2]);
        leash.revokeAll();
    }

    function strangerPay(uint256 m, address caller, uint256 amount) external {
        if (mandateIds.length == 0) return;
        uint256 id = mandateIds[m % mandateIds.length];
        if (caller == leash.getMandate(id).agent) return;
        uint256 bal = usd.balanceOf(address(leash));
        vm.prank(caller);
        try leash.pay(id, payees[0], bound(amount, 1, 100e6), bytes32(uint256(7))) {
            violations++;
        } catch {}
        if (usd.balanceOf(address(leash)) != bal) violations++;
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 3 days));
    }
}

contract LeashInvariantTest is Test {
    Leash internal leash;
    TestUSD8 internal usd;
    LeashHandler internal handler;

    function setUp() public {
        vm.warp(1_780_000_000);
        usd = new TestUSD8();
        leash = new Leash(ITUSD8(address(usd)), address(0));
        handler = new LeashHandler(leash, usd);
        targetContract(address(handler));
    }

    function invariant_tokenBalanceEqualsVaults() public view {
        uint256 sum = leash.vaultBalance(handler.owners(0)) + leash.vaultBalance(handler.owners(1));
        assertEq(usd.balanceOf(address(leash)), sum);
        assertEq(sum, handler.ghostVault());
    }

    function invariant_paidMatchesMandateTotals() public view {
        uint256 sum;
        for (uint256 i = 1; i <= leash.mandateCount(); ++i) {
            sum += leash.getMandate(i).totalSpent;
        }
        assertEq(sum, handler.ghostPaid());
        uint256 received;
        for (uint256 i; i < 4; ++i) {
            received += usd.balanceOf(handler.payees(i));
        }
        assertEq(received, handler.ghostPaid());
    }

    function invariant_neverAllowlistedPayeeGetsNothing() public view {
        assertEq(usd.balanceOf(handler.payees(3)), 0);
    }

    function invariant_noPolicyViolation() public view {
        assertEq(handler.violations(), 0);
    }
}
