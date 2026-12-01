// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {LeashBase} from "./Base.t.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";

contract LeashVaultTest is LeashBase {
    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(Leash.ZeroAddress.selector);
        new Leash(ITUSD8(address(0)), address(0));
    }

    function test_deposit_creditsSender() public view {
        assertEq(leash.vaultBalance(owner), 500e6);
        assertEq(usd.balanceOf(address(leash)), 500e6);
    }

    function test_deposit_zeroReverts() public {
        vm.prank(owner);
        vm.expectRevert(Leash.ZeroValue.selector);
        leash.deposit(0);
    }

    function test_withdraw() public {
        vm.prank(owner);
        vm.expectEmit(true, true, false, true);
        emit Leash.Withdrawn(owner, stranger, 120e6);
        leash.withdraw(120e6, stranger);
        assertEq(leash.vaultBalance(owner), 380e6);
        assertEq(usd.balanceOf(stranger), 120e6);
    }

    function test_withdraw_reverts() public {
        vm.startPrank(owner);
        vm.expectRevert(Leash.InsufficientBalance.selector);
        leash.withdraw(500e6 + 1, owner);
        vm.expectRevert(Leash.ZeroAddress.selector);
        leash.withdraw(1, address(0));
        vm.expectRevert(Leash.ZeroValue.selector);
        leash.withdraw(0, owner);
        vm.stopPrank();
        // someone else can't touch the owner's vault
        vm.prank(stranger);
        vm.expectRevert(Leash.InsufficientBalance.selector);
        leash.withdraw(1, stranger);
    }

    function _authSig(uint256 key, address from, uint256 value, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(
            abi.encode(usd.RECEIVE_TYPEHASH(), from, address(leash), value, 0, validBefore, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(key, digest);
    }

    function test_depositWithAuthorization_creditsSignerNotRelayer() public {
        uint256 before = leash.vaultBalance(owner);
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _authSig(ownerKey, owner, 50e6, vb, bytes32("n1"));
        vm.prank(relayer);
        vm.expectEmit(true, true, false, true);
        emit Leash.Deposited(owner, relayer, 50e6);
        leash.depositWithAuthorization(owner, 50e6, 0, vb, bytes32("n1"), v, r, s);
        assertEq(leash.vaultBalance(owner), before + 50e6);
        assertEq(leash.vaultBalance(relayer), 0);

        // replay fails inside the token
        vm.prank(relayer);
        vm.expectRevert();
        leash.depositWithAuthorization(owner, 50e6, 0, vb, bytes32("n1"), v, r, s);
    }

    function test_depositWithAuthorization_cannotCreditSomeoneElse() public {
        uint256 vb = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _authSig(ownerKey, owner, 50e6, vb, bytes32("n2"));
        vm.expectRevert();
        leash.depositWithAuthorization(stranger, 50e6, 0, vb, bytes32("n2"), v, r, s);
        vm.expectRevert(Leash.ZeroValue.selector);
        leash.depositWithAuthorization(owner, 0, 0, vb, bytes32("n2"), v, r, s);
    }
}

contract LeashMandateTest is LeashBase {
    function test_create_storesEverything() public {
        uint64 exp = uint64(block.timestamp + 30 days);
        vm.expectEmit(true, true, true, true);
        emit Leash.MandateCreated(1, owner, agent, CAP, BUDGET, THRESHOLD, exp, false, bytes32("ops"));
        uint256 id = _mandate();
        assertEq(id, 1);
        Leash.Mandate memory m = leash.getMandate(id);
        assertEq(m.owner, owner);
        assertEq(m.agent, agent);
        assertEq(m.perTxCap, CAP);
        assertEq(m.dailyBudget, BUDGET);
        assertEq(m.approvalThreshold, THRESHOLD);
        assertEq(m.expiry, exp);
        assertTrue(leash.payeeAllowed(id, vendorA));
        assertTrue(leash.payeeAllowed(id, vendorB));
        assertFalse(leash.payeeAllowed(id, stranger));
        assertTrue(leash.isActive(id));
        assertFalse(leash.isActive(99));
        assertEq(leash.remainingToday(id), BUDGET);
    }

    function test_create_validation() public {
        address[] memory p = _payees();
        uint64 exp = uint64(block.timestamp + 1 days);
        vm.startPrank(owner);
        vm.expectRevert(Leash.ZeroAddress.selector);
        leash.createMandate(Leash.Terms(address(0), CAP, BUDGET, THRESHOLD, exp, false, bytes32(0)), p);
        vm.expectRevert(Leash.InvalidLimits.selector);
        leash.createMandate(Leash.Terms(agent, 0, BUDGET, 0, exp, false, bytes32(0)), p);
        vm.expectRevert(Leash.InvalidLimits.selector);
        leash.createMandate(Leash.Terms(agent, BUDGET + 1, BUDGET, THRESHOLD, exp, false, bytes32(0)), p);
        vm.expectRevert(Leash.InvalidLimits.selector);
        leash.createMandate(Leash.Terms(agent, CAP, BUDGET, CAP + 1, exp, false, bytes32(0)), p);
        vm.expectRevert(Leash.InvalidExpiry.selector);
        leash.createMandate(
            Leash.Terms(agent, CAP, BUDGET, THRESHOLD, uint64(block.timestamp), false, bytes32(0)), p
        );
        vm.expectRevert(Leash.InvalidExpiry.selector);
        leash.createMandate(
            Leash.Terms(agent, CAP, BUDGET, THRESHOLD, uint64(block.timestamp + 366 days), false, bytes32(0)),
            p
        );

        address[] memory bad = new address[](1);
        bad[0] = address(0);
        vm.expectRevert(Leash.InvalidPayee.selector);
        leash.createMandate(Leash.Terms(agent, CAP, BUDGET, THRESHOLD, exp, false, bytes32(0)), bad);
        bad[0] = address(leash);
        vm.expectRevert(Leash.InvalidPayee.selector);
        leash.createMandate(Leash.Terms(agent, CAP, BUDGET, THRESHOLD, exp, false, bytes32(0)), bad);
        bad[0] = address(usd);
        vm.expectRevert(Leash.InvalidPayee.selector);
        leash.createMandate(Leash.Terms(agent, CAP, BUDGET, THRESHOLD, exp, false, bytes32(0)), bad);

        address[] memory many = new address[](51);
        for (uint256 i; i < 51; ++i) {
            many[i] = address(uint160(1000 + i));
        }
        vm.expectRevert(Leash.TooManyPayees.selector);
        leash.createMandate(Leash.Terms(agent, CAP, BUDGET, THRESHOLD, exp, false, bytes32(0)), many);
        vm.stopPrank();
    }

    function test_update_onlyOwnerAndLive() public {
        uint256 id = _mandate();
        uint64 exp = uint64(block.timestamp + 2 days);
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.updateMandate(id, 10e6, 20e6, 5e6, exp);

        vm.prank(owner);
        leash.updateMandate(id, 10e6, 20e6, 5e6, exp);
        Leash.Mandate memory m = leash.getMandate(id);
        assertEq(m.perTxCap, 10e6);
        assertEq(m.dailyBudget, 20e6);
        assertEq(m.approvalThreshold, 5e6);
        assertEq(m.expiry, exp);

        vm.prank(owner);
        leash.revoke(id);
        vm.prank(owner);
        vm.expectRevert(Leash.MandateInactive.selector);
        leash.updateMandate(id, 10e6, 20e6, 5e6, exp);
        vm.expectRevert(Leash.UnknownMandate.selector);
        leash.updateMandate(77, 10e6, 20e6, 5e6, exp);
    }

    function test_setPayees_addAndRemove() public {
        uint256 id = _mandate();
        address[] memory p = new address[](1);
        p[0] = stranger;
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.setPayees(id, p, true);
        vm.prank(owner);
        leash.setPayees(id, p, true);
        assertTrue(leash.payeeAllowed(id, stranger));
        p[0] = vendorA;
        vm.prank(owner);
        leash.setPayees(id, p, false);
        assertFalse(leash.payeeAllowed(id, vendorA));
        (Leash.Outcome o,) = _agentPay(id, vendorA, 1e6, _inv("x"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_revoke() public {
        uint256 id = _mandate();
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.revoke(id);
        vm.prank(owner);
        vm.expectEmit(true, true, false, false);
        emit Leash.MandateRevoked(id, owner);
        leash.revoke(id);
        assertFalse(leash.isActive(id));
        vm.prank(owner);
        vm.expectRevert(Leash.MandateInactive.selector);
        leash.revoke(id);
    }

    function test_revokeAll_killsEveryMandate_newOnesWork() public {
        uint256 a = _mandate();
        uint256 b = _mandate();
        vm.prank(owner);
        leash.revokeAll();
        assertFalse(leash.isActive(a));
        assertFalse(leash.isActive(b));
        (Leash.Outcome o,) = _agentPay(a, vendorA, 1e6, _inv("k1"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        uint256 c = _mandate();
        assertTrue(leash.isActive(c));
        (o,) = _agentPay(c, vendorA, 1e6, _inv("k1"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_revokeAll_doesNotAffectOtherOwners() public {
        uint256 id = _mandate();
        vm.prank(stranger);
        leash.revokeAll();
        assertTrue(leash.isActive(id));
    }
}

contract LeashPayTest is LeashBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _mandate();
    }

    function test_pay_belowThreshold_paysAtOnce() public {
        bytes32 inv = _inv("INV-1");
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentExecuted(id, vendorA, inv, 30e6, 0);
        (Leash.Outcome o, uint256 pid) = _agentPay(id, vendorA, 30e6, inv);
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        assertEq(pid, 0);
        assertEq(usd.balanceOf(vendorA), 30e6);
        assertEq(leash.vaultBalance(owner), 470e6);
        assertEq(leash.spentToday(id), 30e6);
        assertEq(leash.remainingToday(id), BUDGET - 30e6);
        assertEq(leash.getMandate(id).totalSpent, 30e6);
        assertEq(uint8(leash.invoiceState(owner, inv)), uint8(Leash.InvoiceState.Paid));
    }

    function test_pay_exactlyAtThreshold_isNotQueued() public {
        (Leash.Outcome o,) = _agentPay(id, vendorA, THRESHOLD, _inv("edge"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_pay_onlyAgent() public {
        vm.prank(owner);
        vm.expectRevert(Leash.NotAgent.selector);
        leash.pay(id, vendorA, 1e6, _inv("a"));
        vm.prank(stranger);
        vm.expectRevert(Leash.NotAgent.selector);
        leash.pay(id, vendorA, 1e6, _inv("a"));
        vm.prank(agent);
        vm.expectRevert(Leash.UnknownMandate.selector);
        leash.pay(42, vendorA, 1e6, _inv("a"));
        vm.prank(agent);
        vm.expectRevert(Leash.InvalidInvoice.selector);
        leash.pay(id, vendorA, 1e6, bytes32(0));
    }

    function _expectBlocked(address payee, uint256 amount, bytes32 inv, Leash.Reason reason) internal {
        uint256 vault = leash.vaultBalance(owner);
        uint256 payeeBal = usd.balanceOf(payee);
        (Leash.Outcome po, Leash.Reason pr) = leash.preview(id, payee, amount, inv, bytes32(0));
        assertEq(uint8(po), uint8(Leash.Outcome.Blocked), "preview outcome");
        assertEq(uint8(pr), uint8(reason), "preview reason");
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentBlocked(id, payee, inv, amount, reason);
        (Leash.Outcome o, uint256 pid) = _agentPay(id, payee, amount, inv);
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        assertEq(pid, 0);
        assertEq(leash.vaultBalance(owner), vault, "vault unchanged");
        assertEq(usd.balanceOf(payee), payeeBal, "payee unchanged");
    }

    function test_blocked_payeeNotAllowed() public {
        _expectBlocked(stranger, 1e6, _inv("b1"), Leash.Reason.PayeeNotAllowed);
    }

    function test_blocked_zeroAmount() public {
        _expectBlocked(vendorA, 0, _inv("b2"), Leash.Reason.ZeroAmount);
    }

    function test_blocked_overPerTxCap() public {
        _expectBlocked(vendorA, CAP + 1, _inv("b3"), Leash.Reason.OverPerTxCap);
    }

    function test_blocked_overDailyBudget_andResetsNextDay() public {
        _agentPay(id, vendorA, 40e6, _inv("d1"));
        _agentPay(id, vendorA, 40e6, _inv("d2"));
        _agentPay(id, vendorB, 40e6, _inv("d3"));
        _agentPay(id, vendorB, 40e6, _inv("d4"));
        _agentPay(id, vendorB, 40e6, _inv("d5"));
        _agentPay(id, vendorB, 40e6, _inv("d6"));
        assertEq(leash.spentToday(id), 240e6);
        _expectBlocked(vendorA, 11e6, _inv("d7"), Leash.Reason.OverDailyBudget);
        // the exact remainder still fits
        (Leash.Outcome o,) = _agentPay(id, vendorA, 10e6, _inv("d8"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        assertEq(leash.remainingToday(id), 0);

        vm.warp(block.timestamp + 1 days);
        assertEq(leash.spentToday(id), 0);
        (o,) = _agentPay(id, vendorA, 11e6, _inv("d7"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        assertEq(leash.spentToday(id), 11e6);
    }

    function test_blocked_insufficientVault() public {
        vm.prank(owner);
        leash.withdraw(495e6, owner);
        _expectBlocked(vendorA, 6e6, _inv("v1"), Leash.Reason.InsufficientVault);
    }

    function test_blocked_duplicateInvoice() public {
        _agentPay(id, vendorA, 5e6, _inv("dup"));
        _expectBlocked(vendorA, 5e6, _inv("dup"), Leash.Reason.DuplicateInvoice);
        _expectBlocked(vendorB, 7e6, _inv("dup"), Leash.Reason.DuplicateInvoice);
    }

    function test_blocked_duplicateInvoice_acrossMandatesOfSameOwner() public {
        uint256 second = _mandate();
        _agentPay(id, vendorA, 5e6, _inv("shared"));
        (Leash.Outcome o,) = _agentPay(second, vendorA, 5e6, _inv("shared"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_blocked_expired() public {
        vm.warp(block.timestamp + 30 days);
        assertFalse(leash.isActive(id));
        _expectBlocked(vendorA, 1e6, _inv("e1"), Leash.Reason.Expired);
    }

    function test_blocked_revoked() public {
        vm.prank(owner);
        leash.revoke(id);
        _expectBlocked(vendorA, 1e6, _inv("r1"), Leash.Reason.Revoked);
    }

    function test_blocked_afterRevokeAll() public {
        vm.prank(owner);
        leash.revokeAll();
        _expectBlocked(vendorA, 1e6, _inv("r2"), Leash.Reason.Revoked);
    }

    function test_blocked_doesNotBurnInvoice() public {
        _expectBlocked(vendorA, CAP + 1, _inv("retry"), Leash.Reason.OverPerTxCap);
        (Leash.Outcome o,) = _agentPay(id, vendorA, 2e6, _inv("retry"));
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_tightenedLimitsApplyImmediately() public {
        vm.prank(owner);
        leash.updateMandate(id, 5e6, 5e6, 5e6, uint64(block.timestamp + 1 days));
        _expectBlocked(vendorA, 6e6, _inv("t1"), Leash.Reason.OverPerTxCap);
    }
}

contract LeashApprovalTest is LeashBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _mandate();
    }

    function _queue(string memory s, uint256 amount) internal returns (uint256 pid) {
        Leash.Outcome o;
        (o, pid) = _agentPay(id, vendorA, amount, _inv(s));
        assertEq(uint8(o), uint8(Leash.Outcome.Queued));
    }

    function test_queue_holdsFunds() public {
        (Leash.Outcome po,) = leash.preview(id, vendorA, 80e6, _inv("q"), bytes32(0));
        assertEq(uint8(po), uint8(Leash.Outcome.Queued));
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentQueued(1, id, vendorA, 80e6, _inv("q"));
        uint256 pid = _queue("q", 80e6);
        assertEq(pid, 1);
        assertEq(usd.balanceOf(vendorA), 0);
        assertEq(leash.spentToday(id), 0);
        Leash.Pending memory p = leash.getPending(pid);
        assertEq(p.amount, 80e6);
        assertEq(uint8(p.status), uint8(Leash.PendingStatus.Waiting));
        assertEq(uint8(leash.invoiceState(owner, _inv("q"))), uint8(Leash.InvoiceState.Queued));
        // the same invoice can't be queued twice
        (Leash.Outcome o,) = _agentPay(id, vendorA, 80e6, _inv("q"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_approve_pays() public {
        uint256 pid = _queue("q", 80e6);
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.approvePending(pid);
        vm.prank(agent);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.approvePending(pid);

        vm.prank(owner);
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentExecuted(id, vendorA, _inv("q"), 80e6, pid);
        leash.approvePending(pid);
        assertEq(usd.balanceOf(vendorA), 80e6);
        assertEq(leash.spentToday(id), 80e6);
        assertEq(uint8(leash.getPending(pid).status), uint8(Leash.PendingStatus.Approved));
        assertEq(uint8(leash.invoiceState(owner, _inv("q"))), uint8(Leash.InvoiceState.Paid));

        vm.prank(owner);
        vm.expectRevert(Leash.PendingNotWaiting.selector);
        leash.approvePending(pid);
        vm.prank(owner);
        vm.expectRevert(Leash.UnknownPending.selector);
        leash.approvePending(99);
    }

    function test_approve_recheckPolicy_revoked() public {
        uint256 pid = _queue("q", 80e6);
        vm.prank(owner);
        leash.revoke(id);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Leash.PolicyFailed.selector, Leash.Reason.Revoked));
        leash.approvePending(pid);
        // the owner can still clean it up
        vm.prank(owner);
        leash.rejectPending(pid);
    }

    function test_approve_recheckPolicy_payeeRemoved() public {
        uint256 pid = _queue("q", 80e6);
        address[] memory p = new address[](1);
        p[0] = vendorA;
        vm.prank(owner);
        leash.setPayees(id, p, false);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Leash.PolicyFailed.selector, Leash.Reason.PayeeNotAllowed));
        leash.approvePending(pid);
    }

    function test_approve_recheckPolicy_budget() public {
        uint256 p1 = _queue("q1", 90e6);
        uint256 p2 = _queue("q2", 90e6);
        uint256 p3 = _queue("q3", 90e6);
        vm.startPrank(owner);
        leash.approvePending(p1);
        leash.approvePending(p2);
        vm.expectRevert(abi.encodeWithSelector(Leash.PolicyFailed.selector, Leash.Reason.OverDailyBudget));
        leash.approvePending(p3);
        vm.warp(block.timestamp + 1 days);
        leash.approvePending(p3);
        vm.stopPrank();
        assertEq(usd.balanceOf(vendorA), 270e6);
    }

    function test_approve_recheckPolicy_vaultEmptied() public {
        uint256 pid = _queue("q", 80e6);
        vm.startPrank(owner);
        leash.withdraw(450e6, owner);
        vm.expectRevert(abi.encodeWithSelector(Leash.PolicyFailed.selector, Leash.Reason.InsufficientVault));
        leash.approvePending(pid);
        vm.stopPrank();
    }

    function test_approve_recheckPolicy_expired() public {
        uint256 pid = _queue("q", 80e6);
        vm.prank(owner);
        leash.updateMandate(id, CAP, BUDGET, THRESHOLD, uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 hours);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Leash.PolicyFailed.selector, Leash.Reason.Expired));
        leash.approvePending(pid);
    }

    function test_approve_afterTtl_lapses_thenExpire() public {
        uint256 pid = _queue("q", 80e6);
        vm.expectRevert(Leash.PendingStillOpen.selector);
        leash.expirePending(pid);
        vm.warp(block.timestamp + 7 days + 1);
        vm.prank(owner);
        vm.expectRevert(Leash.PendingLapsed.selector);
        leash.approvePending(pid);
        vm.prank(stranger);
        leash.expirePending(pid);
        assertEq(uint8(leash.getPending(pid).status), uint8(Leash.PendingStatus.Expired));
        assertEq(uint8(leash.invoiceState(owner, _inv("q"))), uint8(Leash.InvoiceState.None));
        // invoice can be submitted again
        _queue("q", 80e6);
    }

    function test_reject_blocksInvoiceUntilReset() public {
        uint256 pid = _queue("q", 80e6);
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.rejectPending(pid);
        vm.prank(owner);
        leash.rejectPending(pid);
        assertEq(uint8(leash.getPending(pid).status), uint8(Leash.PendingStatus.Rejected));
        (Leash.Outcome o,) = _agentPay(id, vendorA, 80e6, _inv("q"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));

        vm.prank(stranger);
        vm.expectRevert(Leash.InvoiceNotRejected.selector);
        leash.resetInvoice(_inv("q"));
        vm.prank(owner);
        leash.resetInvoice(_inv("q"));
        _queue("q", 80e6);
        vm.prank(owner);
        vm.expectRevert(Leash.InvoiceNotRejected.selector);
        leash.resetInvoice(_inv("q"));
    }

    function test_reject_thenApproveFails() public {
        uint256 pid = _queue("q", 80e6);
        vm.startPrank(owner);
        leash.rejectPending(pid);
        vm.expectRevert(Leash.PendingNotWaiting.selector);
        leash.approvePending(pid);
        vm.expectRevert(Leash.PendingNotWaiting.selector);
        leash.rejectPending(pid);
        vm.stopPrank();
    }
}

contract LeashSignatureTest is LeashBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _mandate();
    }

    function _intent(uint256 nonce) internal view returns (Leash.PayIntent memory) {
        return Leash.PayIntent({
            mandateId: id,
            payee: vendorA,
            amount: 12e6,
            invoiceId: keccak256(abi.encode("sig", nonce)),
            pqSigHash: bytes32(0),
            nonce: nonce,
            deadline: block.timestamp + 10 minutes
        });
    }

    function test_payBySig_relayed() public {
        Leash.PayIntent memory it = _intent(1);
        bytes memory sig = _signIntent(agentKey, it);
        vm.prank(relayer);
        (Leash.Outcome o,) = leash.payBySig(it, sig, _noProof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        assertEq(usd.balanceOf(vendorA), 12e6);
        assertTrue(leash.intentNonceUsed(id, 1));

        vm.prank(relayer);
        vm.expectRevert(Leash.NonceUsed.selector);
        leash.payBySig(it, sig, _noProof());
    }

    function test_payBySig_wrongSigner() public {
        Leash.PayIntent memory it = _intent(2);
        bytes memory sig = _signIntent(ownerKey, it);
        vm.expectRevert(Leash.BadSignature.selector);
        leash.payBySig(it, sig, _noProof());
    }

    function test_payBySig_tamperedFields() public {
        Leash.PayIntent memory it = _intent(3);
        bytes memory sig = _signIntent(agentKey, it);
        it.amount = 99e6;
        vm.expectRevert(Leash.BadSignature.selector);
        leash.payBySig(it, sig, _noProof());
        it = _intent(3);
        it.payee = vendorB;
        vm.expectRevert(Leash.BadSignature.selector);
        leash.payBySig(it, sig, _noProof());
    }

    function test_payBySig_otherMandateOrDeployment() public {
        uint256 other = _mandate();
        Leash.PayIntent memory it = _intent(4);
        bytes memory sig = _signIntent(agentKey, it);
        it.mandateId = other;
        vm.expectRevert(Leash.BadSignature.selector);
        leash.payBySig(it, sig, _noProof());

        // a second deployment has its own EIP-712 domain
        Leash second = new Leash(ITUSD8(address(usd)), address(0));
        assertTrue(second.DOMAIN_SEPARATOR() != leash.DOMAIN_SEPARATOR());
    }

    function test_payBySig_deadline() public {
        Leash.PayIntent memory it = _intent(5);
        bytes memory sig = _signIntent(agentKey, it);
        vm.warp(it.deadline + 1);
        vm.expectRevert(Leash.IntentExpired.selector);
        leash.payBySig(it, sig, _noProof());
    }

    function test_payBySig_blockedStillBurnsNonce() public {
        Leash.PayIntent memory it = _intent(6);
        it.payee = stranger;
        bytes memory sig = _signIntent(agentKey, it);
        (Leash.Outcome o,) = leash.payBySig(it, sig, _noProof());
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        vm.expectRevert(Leash.NonceUsed.selector);
        leash.payBySig(it, sig, _noProof());
    }

    function test_payBySig_unknownMandate() public {
        Leash.PayIntent memory it = _intent(7);
        it.mandateId = 55;
        vm.expectRevert(Leash.UnknownMandate.selector);
        leash.payBySig(it, hex"", _noProof());
    }
}
