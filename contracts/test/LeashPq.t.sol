// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {LeashBase} from "./Base.t.sol";
import {Leash} from "../src/Leash.sol";
import {ITUSD8} from "../src/ITUSD8.sol";
import {MockPqVerifier} from "./mocks/MockPqVerifier.sol";

/// @notice Post quantum invoices: ML-DSA-65 keys registered by payees, proofs bound to the exact payment.
contract LeashPqTest is LeashBase {
    uint256 internal id;
    bytes internal pk;
    bytes internal sig;

    function setUp() public virtual override {
        super.setUp();
        id = _mandate();
        pk = _bytes(1952, 0xA1);
        sig = _bytes(3309, 0xB2);
        vm.prank(vendorA);
        leash.registerPqKey(pk);
    }

    function _bytes(uint256 n, uint8 seed) internal pure returns (bytes memory b) {
        b = new bytes(n);
        for (uint256 i; i < n; ++i) {
            b[i] = bytes1(uint8(uint256(keccak256(abi.encode(seed, i)))));
        }
    }

    function _proof() internal view returns (Leash.PqProof memory) {
        return Leash.PqProof(pk, sig);
    }

    function _payAttested(uint256 mid, address payee, uint256 amount, bytes32 inv, Leash.PqProof memory p)
        internal
        returns (Leash.Outcome o, uint256 pid)
    {
        vm.prank(agent);
        (o, pid) = leash.payAttested(mid, payee, amount, inv, p);
    }

    function test_registerPqKey() public {
        assertEq(leash.pqKeyHash(vendorA), keccak256(pk));
        vm.prank(vendorB);
        vm.expectRevert(Leash.BadPqKey.selector);
        leash.registerPqKey(_bytes(1951, 1));
        // rotation
        bytes memory pk2 = _bytes(1952, 0xC3);
        vm.prank(vendorA);
        vm.expectEmit(true, false, false, true);
        emit Leash.PqKeyRegistered(vendorA, keccak256(pk2));
        leash.registerPqKey(pk2);
        assertEq(leash.pqKeyHash(vendorA), keccak256(pk2));
    }

    function test_invoiceDigest_bindsEveryField() public view {
        bytes32 d = leash.invoiceDigest(owner, vendorA, 5e6, _inv("x"));
        assertEq(
            d,
            keccak256(
                abi.encode(
                    keccak256("LEASH_PQ_INVOICE_V1"),
                    block.chainid,
                    address(usd),
                    owner,
                    vendorA,
                    5e6,
                    _inv("x")
                )
            )
        );
        assertTrue(d != leash.invoiceDigest(stranger, vendorA, 5e6, _inv("x")));
        assertTrue(d != leash.invoiceDigest(owner, vendorB, 5e6, _inv("x")));
        assertTrue(d != leash.invoiceDigest(owner, vendorA, 5e6 + 1, _inv("x")));
        assertTrue(d != leash.invoiceDigest(owner, vendorA, 5e6, _inv("y")));
    }

    function test_attestedPay_anchorsProof() public {
        bytes32 inv = _inv("PQ-1");
        bytes32 digest = leash.invoiceDigest(owner, vendorA, 10e6, inv);
        vm.expectEmit(true, true, true, true);
        emit Leash.InvoiceAttested(
            id, vendorA, inv, digest, keccak256(pk), keccak256(sig), leash.pqVerifier() != address(0)
        );
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentExecuted(id, vendorA, inv, 10e6, 0);
        (Leash.Outcome o,) = _payAttested(id, vendorA, 10e6, inv, _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        assertEq(usd.balanceOf(vendorA), 10e6);
    }

    function test_attestedQueue_thenApprove() public {
        (Leash.Outcome o, uint256 pid) = _payAttested(id, vendorA, 80e6, _inv("PQ-2"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Queued));
        vm.prank(owner);
        leash.approvePending(pid);
        assertEq(usd.balanceOf(vendorA), 80e6);
    }

    function test_preview_matchesKeyHash() public view {
        (Leash.Outcome po, Leash.Reason pr) = leash.preview(id, vendorA, 1e6, _inv("pv"), keccak256(pk));
        assertEq(uint8(po), uint8(Leash.Outcome.Paid));
        assertEq(uint8(pr), uint8(Leash.Reason.None));
        (po, pr) = leash.preview(id, vendorA, 1e6, _inv("pv"), keccak256("another key"));
        assertEq(uint8(po), uint8(Leash.Outcome.Blocked));
        assertEq(uint8(pr), uint8(Leash.Reason.PqKeyMismatch));
    }

    function test_blocked_keyNotRegistered() public {
        (Leash.Outcome po, Leash.Reason pr) = leash.preview(id, vendorB, 1e6, _inv("n"), keccak256(pk));
        assertEq(uint8(po), uint8(Leash.Outcome.Blocked));
        assertEq(uint8(pr), uint8(Leash.Reason.PqKeyMismatch));
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentBlocked(id, vendorB, _inv("n"), 1e6, Leash.Reason.PqKeyMismatch);
        (Leash.Outcome o,) = _payAttested(id, vendorB, 1e6, _inv("n"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_blocked_wrongKey() public {
        Leash.PqProof memory p = Leash.PqProof(_bytes(1952, 0xEE), sig);
        (Leash.Outcome o,) = _payAttested(id, vendorA, 1e6, _inv("w"), p);
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        assertEq(usd.balanceOf(vendorA), 0);
    }

    function test_blocked_badSignatureLength() public {
        Leash.PqProof memory p = Leash.PqProof(pk, _bytes(64, 1));
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentBlocked(id, vendorA, _inv("l"), 1e6, Leash.Reason.BadPqSignature);
        _payAttested(id, vendorA, 1e6, _inv("l"), p);
    }

    function test_requirePq_blocksPlainPay() public {
        vm.prank(stranger);
        vm.expectRevert(Leash.NotOwner.selector);
        leash.setRequirePqInvoice(id, true);
        vm.prank(owner);
        leash.setRequirePqInvoice(id, true);
        assertTrue(leash.getMandate(id).requirePqInvoice);

        (Leash.Outcome po, Leash.Reason pr) = leash.preview(id, vendorA, 1e6, _inv("r"), bytes32(0));
        assertEq(uint8(po), uint8(Leash.Outcome.Blocked));
        assertEq(uint8(pr), uint8(Leash.Reason.MissingPqProof));
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentBlocked(id, vendorA, _inv("r"), 1e6, Leash.Reason.MissingPqProof);
        (Leash.Outcome o,) = _agentPay(id, vendorA, 1e6, _inv("r"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        // the signed one goes through
        (o,) = _payAttested(id, vendorA, 1e6, _inv("r"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_requirePq_atCreation() public {
        vm.prank(owner);
        uint256 strict = leash.createMandate(
            Leash.Terms(agent, CAP, BUDGET, THRESHOLD, uint64(block.timestamp + 1 days), true, bytes32("pq")),
            _payees()
        );
        assertTrue(leash.getMandate(strict).requirePqInvoice);
        (Leash.Outcome o,) = _agentPay(strict, vendorA, 1e6, _inv("s"));
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_policyStillComesFirst() public {
        // a valid proof never lifts a cap
        (Leash.Outcome o,) = _payAttested(id, vendorA, CAP + 1, _inv("cap"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
    }

    function test_payAttested_onlyAgent() public {
        vm.prank(stranger);
        vm.expectRevert(Leash.NotAgent.selector);
        leash.payAttested(id, vendorA, 1e6, _inv("a"), _proof());
    }

    function test_payBySig_withProof() public {
        Leash.PayIntent memory it = Leash.PayIntent(
            id, vendorA, 3e6, _inv("sig-pq"), keccak256(sig), 1, block.timestamp + 10 minutes
        );
        bytes memory s = _signIntent(agentKey, it);
        // a relayer can't swap the proof
        Leash.PqProof memory other = Leash.PqProof(pk, _bytes(3309, 0x77));
        vm.prank(relayer);
        vm.expectRevert(Leash.ProofMismatch.selector);
        leash.payBySig(it, s, other);
        // nor drop it
        vm.prank(relayer);
        vm.expectRevert(Leash.ProofMismatch.selector);
        leash.payBySig(it, s, _noProof());
        vm.prank(relayer);
        (Leash.Outcome o,) = leash.payBySig(it, s, _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_payBySig_unsignedIntentRejectsProof() public {
        Leash.PayIntent memory it =
            Leash.PayIntent(id, vendorA, 3e6, _inv("np"), bytes32(0), 2, block.timestamp + 10 minutes);
        bytes memory s = _signIntent(agentKey, it);
        vm.expectRevert(Leash.ProofMismatch.selector);
        leash.payBySig(it, s, _proof());
    }
}

/// @notice The same contract with an on chain verifier, the way it will run once the precompile is live.
contract LeashPqVerifierTest is LeashPqTest {
    MockPqVerifier internal verifier;

    function setUp() public override {
        super.setUp();
        verifier = new MockPqVerifier();
        // redeploy Leash bound to the verifier
        leash = new Leash(ITUSD8(address(usd)), address(verifier));
        vm.startPrank(owner);
        usd.approve(address(leash), type(uint256).max);
        leash.deposit(400e6);
        vm.stopPrank();
        id = _mandate();
        vm.prank(vendorA);
        leash.registerPqKey(pk);
    }

    function test_onChainVerification_accepts() public {
        bytes32 inv = _inv("ok");
        bytes32 digest = leash.invoiceDigest(owner, vendorA, 2e6, inv);
        vm.expectEmit(true, true, true, true);
        emit Leash.InvoiceAttested(id, vendorA, inv, digest, keccak256(pk), keccak256(sig), true);
        (Leash.Outcome o,) = _payAttested(id, vendorA, 2e6, inv, _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
    }

    function test_onChainVerification_rejects() public {
        verifier.set(false, false);
        vm.expectEmit(true, true, true, true);
        emit Leash.PaymentBlocked(id, vendorA, _inv("no"), 2e6, Leash.Reason.BadPqSignature);
        (Leash.Outcome o,) = _payAttested(id, vendorA, 2e6, _inv("no"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked));
        verifier.set(true, true);
        (o,) = _payAttested(id, vendorA, 2e6, _inv("no"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Blocked), "a failing precompile call is a refusal");
    }

    function test_verifierSeesTheSignedDigest() public {
        // the mock only accepts the wiki layout, so a pass here proves what Leash sends
        (Leash.Outcome o,) = _payAttested(id, vendorA, 2e6, _inv("lay"), _proof());
        assertEq(uint8(o), uint8(Leash.Outcome.Paid));
        (bool ok, bytes memory ret) = address(verifier).staticcall(abi.encode(pk, bytes("short"), sig));
        assertTrue(ok);
        assertFalse(abi.decode(ret, (bool)));
    }
}
