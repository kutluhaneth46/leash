// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ITUSD8} from "./ITUSD8.sol";

/// @title Leash
/// @notice A tUSD8 vault that lets an invoice paying agent spend on its owner's behalf, but only inside a
///         time boxed mandate the owner controls. The contract, not the agent, enforces every rule:
///         a per payment cap, a daily budget, a payee allowlist, an expiry, owner approval above a
///         threshold, invoice deduplication and a one transaction kill switch.
///         Every decision the agent asks for, including refusals, ends up as an event on chain.
///         Invoices can carry a post quantum ML-DSA-65 signature from the payee. The contract checks it
///         against the key the payee registered, binds it to the exact payment, and anchors it on chain.
///         Once Aevum ships its ML-DSA-65 precompile, a deployment with `pqVerifier` set verifies it on chain too.
contract Leash is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    /// @notice Why a payment request was refused. `None` means the request passes the policy.
    enum Reason {
        None,
        Revoked,
        Expired,
        PayeeNotAllowed,
        ZeroAmount,
        OverPerTxCap,
        OverDailyBudget,
        InsufficientVault,
        DuplicateInvoice,
        MissingPqProof,
        PqKeyMismatch,
        BadPqSignature
    }

    enum Outcome {
        Paid,
        Queued,
        Blocked
    }

    enum InvoiceState {
        None,
        Queued,
        Paid,
        Rejected
    }

    enum PendingStatus {
        None,
        Waiting,
        Approved,
        Rejected,
        Expired
    }

    struct Mandate {
        address owner;
        uint64 expiry;
        uint32 epoch;
        bool revoked;
        bool requirePqInvoice;
        address agent;
        uint256 perTxCap;
        uint256 dailyBudget;
        uint256 approvalThreshold;
        uint256 spentInDay;
        uint256 day;
        uint256 totalSpent;
    }

    struct Pending {
        uint256 mandateId;
        address payee;
        uint64 createdAt;
        PendingStatus status;
        uint256 amount;
        bytes32 invoiceId;
    }

    /// @notice What the owner grants an agent.
    struct Terms {
        address agent;
        uint256 perTxCap;
        uint256 dailyBudget;
        uint256 approvalThreshold;
        uint64 expiry;
        bool requirePqInvoice;
        bytes32 label;
    }

    /// @notice A payment request signed by the agent, so the agent key never needs gas.
    ///         `pqSigHash` is keccak256 of the payee's ML-DSA-65 signature, or zero for an unsigned invoice,
    ///         so a relayer can't swap the attached proof.
    struct PayIntent {
        uint256 mandateId;
        address payee;
        uint256 amount;
        bytes32 invoiceId;
        bytes32 pqSigHash;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice The payee's ML-DSA-65 public key and its signature over `invoiceDigest(...)`.
    struct PqProof {
        bytes publicKey;
        bytes signature;
    }

    // -------------------------------------------------------------- constants

    bytes32 public constant PAY_INTENT_TYPEHASH = keccak256(
        "PayIntent(uint256 mandateId,address payee,uint256 amount,bytes32 invoiceId,bytes32 pqSigHash,uint256 nonce,uint256 deadline)"
    );
    /// @notice Domain tag of the invoice digest a payee signs with ML-DSA-65.
    bytes32 public constant PQ_INVOICE_TAG = keccak256("LEASH_PQ_INVOICE_V1");
    uint256 public constant MLDSA65_PUBLIC_KEY_LENGTH = 1952;
    uint256 public constant MLDSA65_SIGNATURE_LENGTH = 3309;
    /// @notice How long a payment above the threshold waits for the owner before it lapses.
    uint256 public constant PENDING_TTL = 7 days;
    /// @notice The longest a single mandate may live. Short leashes are the point.
    uint256 public constant MAX_MANDATE_DURATION = 365 days;
    uint256 public constant MAX_PAYEES_PER_CALL = 50;

    // ------------------------------------------------------------------ state

    ITUSD8 public immutable token;
    /// @notice ML-DSA-65 verifier, the Aevum precompile once it is live. Zero on today's testnet, where the
    ///         signature is anchored on chain and checked by the agent and the dashboard instead.
    address public immutable pqVerifier;

    uint256 public mandateCount;
    uint256 public pendingCount;

    mapping(uint256 mandateId => Mandate) internal _mandates;
    mapping(uint256 mandateId => mapping(address payee => bool)) public payeeAllowed;
    mapping(uint256 pendingId => Pending) internal _pendings;

    mapping(address owner => uint256) public vaultBalance;
    mapping(address owner => uint32) public ownerEpoch;
    mapping(address owner => mapping(bytes32 invoiceId => InvoiceState)) public invoiceState;
    mapping(uint256 mandateId => mapping(uint256 nonce => bool)) public intentNonceUsed;
    /// @notice keccak256 of the ML-DSA-65 public key each payee registered from its own address.
    mapping(address payee => bytes32) public pqKeyHash;

    // ----------------------------------------------------------------- events

    event Deposited(address indexed owner, address indexed from, uint256 amount);
    event Withdrawn(address indexed owner, address indexed to, uint256 amount);
    event MandateCreated(
        uint256 indexed mandateId,
        address indexed owner,
        address indexed agent,
        uint256 perTxCap,
        uint256 dailyBudget,
        uint256 approvalThreshold,
        uint64 expiry,
        bool requirePqInvoice,
        bytes32 label
    );
    event MandateUpdated(
        uint256 indexed mandateId,
        uint256 perTxCap,
        uint256 dailyBudget,
        uint256 approvalThreshold,
        uint64 expiry
    );
    event PayeeSet(uint256 indexed mandateId, address indexed payee, bool allowed);
    event MandateRevoked(uint256 indexed mandateId, address indexed owner);
    event AllMandatesRevoked(address indexed owner, uint32 newEpoch);
    event PaymentExecuted(
        uint256 indexed mandateId,
        address indexed payee,
        bytes32 indexed invoiceId,
        uint256 amount,
        uint256 pendingId
    );
    event PaymentQueued(
        uint256 indexed pendingId,
        uint256 indexed mandateId,
        address indexed payee,
        uint256 amount,
        bytes32 invoiceId
    );
    event PaymentBlocked(
        uint256 indexed mandateId,
        address indexed payee,
        bytes32 indexed invoiceId,
        uint256 amount,
        Reason reason
    );
    event PendingApproved(uint256 indexed pendingId, uint256 indexed mandateId);
    event PendingRejected(uint256 indexed pendingId, uint256 indexed mandateId);
    event PendingExpired(uint256 indexed pendingId, uint256 indexed mandateId);
    event InvoiceReset(address indexed owner, bytes32 indexed invoiceId);
    event PqKeyRegistered(address indexed payee, bytes32 keyHash);
    event MandatePqRequirementSet(uint256 indexed mandateId, bool required);
    /// @notice The payee's post quantum signature for this invoice, anchored next to the payment decision.
    ///         The full key and signature are in this transaction's calldata for anyone to verify.
    event InvoiceAttested(
        uint256 indexed mandateId,
        address indexed payee,
        bytes32 indexed invoiceId,
        bytes32 digest,
        bytes32 keyHash,
        bytes32 signatureHash,
        bool verifiedOnChain
    );

    // ----------------------------------------------------------------- errors

    error ZeroAddress();
    error ZeroValue();
    error UnknownMandate();
    error NotOwner();
    error NotAgent();
    error InvalidLimits();
    error InvalidExpiry();
    error InvalidPayee();
    error TooManyPayees();
    error MandateInactive();
    error InvalidInvoice();
    error InsufficientBalance();
    error IntentExpired();
    error NonceUsed();
    error BadSignature();
    error UnknownPending();
    error PendingNotWaiting();
    error PendingLapsed();
    error PendingStillOpen();
    error PolicyFailed(Reason reason);
    error InvoiceNotRejected();
    error BadPqKey();
    error ProofMismatch();

    constructor(ITUSD8 token_, address pqVerifier_) EIP712("Leash", "2") {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        pqVerifier = pqVerifier_;
    }

    // ------------------------------------------------------------------ vault

    /// @notice Move tUSD8 into your own vault. Needs a prior `approve`.
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroValue();
        uint256 received = _pull(msg.sender, amount);
        vaultBalance[msg.sender] += received;
        emit Deposited(msg.sender, msg.sender, received);
    }

    /// @notice Gasless deposit: `from` signs an EIP-3009 ReceiveWithAuthorization to this contract and anyone
    ///         relays it. The funds are always credited to `from`, so a relayer can't redirect them.
    function depositWithAuthorization(
        address from,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        if (value == 0) revert ZeroValue();
        uint256 before = token.balanceOf(address(this));
        token.receiveWithAuthorization(from, address(this), value, validAfter, validBefore, nonce, v, r, s);
        uint256 received = token.balanceOf(address(this)) - before;
        vaultBalance[from] += received;
        emit Deposited(from, msg.sender, received);
    }

    /// @notice The owner can always take money out, whatever the agent is doing.
    function withdraw(uint256 amount, address to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroValue();
        uint256 bal = vaultBalance[msg.sender];
        if (amount > bal) revert InsufficientBalance();
        vaultBalance[msg.sender] = bal - amount;
        IERC20(address(token)).safeTransfer(to, amount);
        emit Withdrawn(msg.sender, to, amount);
    }

    // --------------------------------------------------------------- mandates

    /// @notice Put an agent on a leash. Amounts are in tUSD8 base units (6 decimals).
    ///         Payments strictly above `approvalThreshold` wait for the owner; set it equal to `perTxCap` to
    ///         never ask. With `requirePqInvoice` the agent can only pay invoices the payee signed with ML-DSA-65.
    function createMandate(Terms calldata t, address[] calldata payees) external returns (uint256 mandateId) {
        if (t.agent == address(0)) revert ZeroAddress();
        _checkLimits(t.perTxCap, t.dailyBudget, t.approvalThreshold, t.expiry);

        mandateId = ++mandateCount;
        Mandate storage m = _mandates[mandateId];
        m.owner = msg.sender;
        m.agent = t.agent;
        m.expiry = t.expiry;
        m.epoch = ownerEpoch[msg.sender];
        m.requirePqInvoice = t.requirePqInvoice;
        m.perTxCap = t.perTxCap;
        m.dailyBudget = t.dailyBudget;
        m.approvalThreshold = t.approvalThreshold;

        emit MandateCreated(
            mandateId,
            msg.sender,
            t.agent,
            t.perTxCap,
            t.dailyBudget,
            t.approvalThreshold,
            t.expiry,
            t.requirePqInvoice,
            t.label
        );
        _setPayees(mandateId, payees, true);
    }

    /// @notice Turn the post quantum invoice requirement on or off for a live mandate.
    function setRequirePqInvoice(uint256 mandateId, bool required) external {
        Mandate storage m = _ownedLive(mandateId);
        m.requirePqInvoice = required;
        emit MandatePqRequirementSet(mandateId, required);
    }

    function updateMandate(
        uint256 mandateId,
        uint256 perTxCap,
        uint256 dailyBudget,
        uint256 approvalThreshold,
        uint64 expiry
    ) external {
        Mandate storage m = _ownedLive(mandateId);
        _checkLimits(perTxCap, dailyBudget, approvalThreshold, expiry);
        m.perTxCap = perTxCap;
        m.dailyBudget = dailyBudget;
        m.approvalThreshold = approvalThreshold;
        m.expiry = expiry;
        emit MandateUpdated(mandateId, perTxCap, dailyBudget, approvalThreshold, expiry);
    }

    function setPayees(uint256 mandateId, address[] calldata payees, bool allowed) external {
        _ownedLive(mandateId);
        _setPayees(mandateId, payees, allowed);
    }

    /// @notice Cut one leash. Permanent: a revoked mandate can't be revived, make a new one instead.
    ///         Any payment still waiting for approval under it can no longer be approved.
    function revoke(uint256 mandateId) external {
        Mandate storage m = _owned(mandateId);
        if (m.revoked) revert MandateInactive();
        m.revoked = true;
        emit MandateRevoked(mandateId, msg.sender);
    }

    /// @notice Kill switch: every mandate you have ever created stops working in this one transaction.
    function revokeAll() external {
        uint32 next = ownerEpoch[msg.sender] + 1;
        ownerEpoch[msg.sender] = next;
        emit AllMandatesRevoked(msg.sender, next);
    }

    // ----------------------------------------------------------- post quantum

    /// @notice A payee binds its ML-DSA-65 public key to its address. Sending this from the payee's own
    ///         ECDSA account is what links the two keys. Registering again rotates the key.
    function registerPqKey(bytes calldata publicKey) external {
        if (publicKey.length != MLDSA65_PUBLIC_KEY_LENGTH) revert BadPqKey();
        bytes32 h = keccak256(publicKey);
        pqKeyHash[msg.sender] = h;
        emit PqKeyRegistered(msg.sender, h);
    }

    /// @notice The 32 bytes a payee signs with ML-DSA-65 for one invoice. It binds the chain, the token,
    ///         who is billed, who is paid, the amount and the invoice id.
    function invoiceDigest(address billTo, address payee, uint256 amount, bytes32 invoiceId)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(PQ_INVOICE_TAG, block.chainid, address(token), billTo, payee, amount, invoiceId)
        );
    }

    // --------------------------------------------------------------- payments

    /// @notice Called by the agent. Pays, queues for approval, or records a refusal. Policy refusals do not
    ///         revert, so they stay on chain as `PaymentBlocked` for the owner to audit.
    function pay(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId)
        external
        nonReentrant
        returns (Outcome outcome, uint256 pendingId)
    {
        Mandate storage m = _existing(mandateId);
        if (msg.sender != m.agent) revert NotAgent();
        return _pay(mandateId, m, payee, amount, invoiceId, false, msg.data[0:0], msg.data[0:0]);
    }

    /// @notice Same as `pay`, for an invoice the payee signed with ML-DSA-65.
    function payAttested(
        uint256 mandateId,
        address payee,
        uint256 amount,
        bytes32 invoiceId,
        PqProof calldata proof
    ) external nonReentrant returns (Outcome outcome, uint256 pendingId) {
        Mandate storage m = _existing(mandateId);
        if (msg.sender != m.agent) revert NotAgent();
        return _pay(mandateId, m, payee, amount, invoiceId, true, proof.publicKey, proof.signature);
    }

    /// @notice Same as `pay` or `payAttested`, but the agent only signs. Anyone can relay; the agent key holds
    ///         no gas. `proof` must be empty when `intent.pqSigHash` is zero, and match it otherwise.
    function payBySig(PayIntent calldata intent, bytes calldata signature, PqProof calldata proof)
        external
        nonReentrant
        returns (Outcome outcome, uint256 pendingId)
    {
        if (block.timestamp > intent.deadline) revert IntentExpired();
        Mandate storage m = _existing(intent.mandateId);
        if (intentNonceUsed[intent.mandateId][intent.nonce]) revert NonceUsed();
        address signer = ECDSA.recover(hashPayIntent(intent), signature);
        if (signer != m.agent) revert BadSignature();
        bool attested = intent.pqSigHash != bytes32(0);
        if (attested
                ? keccak256(proof.signature) != intent.pqSigHash
                : proof.signature.length + proof.publicKey.length != 0) {
            revert ProofMismatch();
        }
        intentNonceUsed[intent.mandateId][intent.nonce] = true;
        return _pay(
            intent.mandateId,
            m,
            intent.payee,
            intent.amount,
            intent.invoiceId,
            attested,
            proof.publicKey,
            proof.signature
        );
    }

    /// @notice The owner releases a payment that was above the threshold. The full policy is checked again
    ///         at this moment, so a revoke, an expiry, a removed payee or an emptied vault still wins.
    function approvePending(uint256 pendingId) external nonReentrant {
        Pending storage p = _waiting(pendingId);
        Mandate storage m = _mandates[p.mandateId];
        if (msg.sender != m.owner) revert NotOwner();
        if (block.timestamp > uint256(p.createdAt) + PENDING_TTL) revert PendingLapsed();

        Reason reason = _policy(p.mandateId, m, p.payee, p.amount);
        if (reason != Reason.None) revert PolicyFailed(reason);

        p.status = PendingStatus.Approved;
        emit PendingApproved(pendingId, p.mandateId);
        _execute(p.mandateId, m, p.payee, p.amount, p.invoiceId, pendingId);
    }

    function rejectPending(uint256 pendingId) external {
        Pending storage p = _waiting(pendingId);
        Mandate storage m = _mandates[p.mandateId];
        if (msg.sender != m.owner) revert NotOwner();
        p.status = PendingStatus.Rejected;
        invoiceState[m.owner][p.invoiceId] = InvoiceState.Rejected;
        emit PendingRejected(pendingId, p.mandateId);
    }

    /// @notice Anyone can close a request the owner ignored for `PENDING_TTL`. The invoice becomes payable
    ///         again so the agent can resubmit it.
    function expirePending(uint256 pendingId) external {
        Pending storage p = _waiting(pendingId);
        if (block.timestamp <= uint256(p.createdAt) + PENDING_TTL) revert PendingStillOpen();
        Mandate storage m = _mandates[p.mandateId];
        p.status = PendingStatus.Expired;
        invoiceState[m.owner][p.invoiceId] = InvoiceState.None;
        emit PendingExpired(pendingId, p.mandateId);
    }

    /// @notice Lets the owner change their mind about a rejected invoice so it can be paid later.
    function resetInvoice(bytes32 invoiceId) external {
        if (invoiceState[msg.sender][invoiceId] != InvoiceState.Rejected) revert InvoiceNotRejected();
        invoiceState[msg.sender][invoiceId] = InvoiceState.None;
        emit InvoiceReset(msg.sender, invoiceId);
    }

    // ------------------------------------------------------------------ views

    function getMandate(uint256 mandateId) external view returns (Mandate memory) {
        return _mandates[mandateId];
    }

    function getPending(uint256 pendingId) external view returns (Pending memory) {
        return _pendings[pendingId];
    }

    function isActive(uint256 mandateId) public view returns (bool) {
        Mandate storage m = _mandates[mandateId];
        return m.owner != address(0) && !_isRevoked(m) && block.timestamp < m.expiry;
    }

    function spentToday(uint256 mandateId) public view returns (uint256) {
        Mandate storage m = _mandates[mandateId];
        return m.day == _today() ? m.spentInDay : 0;
    }

    function remainingToday(uint256 mandateId) external view returns (uint256) {
        Mandate storage m = _mandates[mandateId];
        uint256 spent = spentToday(mandateId);
        return spent >= m.dailyBudget ? 0 : m.dailyBudget - spent;
    }

    /// @notice Dry run of `pay` (when `pqKey` is zero) or `payAttested` with the key whose keccak256 is
    ///         `pqKey`, assuming the signature itself is valid. The agent calls this first.
    function preview(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId, bytes32 pqKey)
        external
        view
        returns (Outcome outcome, Reason reason)
    {
        Mandate storage m = _mandates[mandateId];
        if (m.owner == address(0)) revert UnknownMandate();
        reason = _requestReason(mandateId, m, payee, amount, invoiceId);
        if (reason == Reason.None) {
            if (pqKey != bytes32(0)) {
                if (pqKeyHash[payee] != pqKey) reason = Reason.PqKeyMismatch;
            } else if (m.requirePqInvoice) {
                reason = Reason.MissingPqProof;
            }
        }
        if (reason != Reason.None) return (Outcome.Blocked, reason);
        return (amount > m.approvalThreshold ? Outcome.Queued : Outcome.Paid, Reason.None);
    }

    function hashPayIntent(PayIntent calldata intent) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    PAY_INTENT_TYPEHASH,
                    intent.mandateId,
                    intent.payee,
                    intent.amount,
                    intent.invoiceId,
                    intent.pqSigHash,
                    intent.nonce,
                    intent.deadline
                )
            )
        );
    }

    // solhint-disable-next-line func-name-mixedcase
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // --------------------------------------------------------------- internal

    function _pay(
        uint256 mandateId,
        Mandate storage m,
        address payee,
        uint256 amount,
        bytes32 invoiceId,
        bool attested,
        bytes calldata pqPublicKey,
        bytes calldata pqSignature
    ) internal returns (Outcome, uint256) {
        if (invoiceId == bytes32(0)) revert InvalidInvoice();

        Reason reason = _requestReason(mandateId, m, payee, amount, invoiceId);
        if (reason == Reason.None) {
            if (attested) {
                reason = _attest(mandateId, m.owner, payee, amount, invoiceId, pqPublicKey, pqSignature);
            } else if (m.requirePqInvoice) {
                reason = Reason.MissingPqProof;
            }
        }
        if (reason != Reason.None) {
            emit PaymentBlocked(mandateId, payee, invoiceId, amount, reason);
            return (Outcome.Blocked, 0);
        }

        if (amount > m.approvalThreshold) {
            uint256 pendingId = ++pendingCount;
            _pendings[pendingId] = Pending({
                mandateId: mandateId,
                payee: payee,
                createdAt: uint64(block.timestamp),
                status: PendingStatus.Waiting,
                amount: amount,
                invoiceId: invoiceId
            });
            invoiceState[m.owner][invoiceId] = InvoiceState.Queued;
            emit PaymentQueued(pendingId, mandateId, payee, amount, invoiceId);
            return (Outcome.Queued, pendingId);
        }

        _execute(mandateId, m, payee, amount, invoiceId, 0);
        return (Outcome.Paid, 0);
    }

    /// @dev Checks the proof against the payee's registered key, verifies it on chain when a verifier exists,
    ///      and anchors it. Returns a refusal reason instead of reverting.
    function _attest(
        uint256 mandateId,
        address billTo,
        address payee,
        uint256 amount,
        bytes32 invoiceId,
        bytes calldata publicKey,
        bytes calldata signature
    ) internal returns (Reason) {
        bytes32 keyHash = pqKeyHash[payee];
        if (
            keyHash == bytes32(0) || publicKey.length != MLDSA65_PUBLIC_KEY_LENGTH
                || keccak256(publicKey) != keyHash
        ) return Reason.PqKeyMismatch;
        if (signature.length != MLDSA65_SIGNATURE_LENGTH) return Reason.BadPqSignature;

        bytes32 digest = invoiceDigest(billTo, payee, amount, invoiceId);
        bool onChain = pqVerifier != address(0);
        if (onChain) {
            (bool ok, bytes memory ret) =
                pqVerifier.staticcall(abi.encode(publicKey, abi.encodePacked(digest), signature));
            if (!ok || ret.length < 32 || !abi.decode(ret, (bool))) return Reason.BadPqSignature;
        }
        emit InvoiceAttested(mandateId, payee, invoiceId, digest, keyHash, keccak256(signature), onChain);
        return Reason.None;
    }

    function _execute(
        uint256 mandateId,
        Mandate storage m,
        address payee,
        uint256 amount,
        bytes32 invoiceId,
        uint256 pendingId
    ) internal {
        uint256 today = _today();
        if (m.day != today) {
            m.day = today;
            m.spentInDay = 0;
        }
        m.spentInDay += amount;
        m.totalSpent += amount;
        vaultBalance[m.owner] -= amount;
        invoiceState[m.owner][invoiceId] = InvoiceState.Paid;

        IERC20(address(token)).safeTransfer(payee, amount);
        emit PaymentExecuted(mandateId, payee, invoiceId, amount, pendingId);
    }

    function _requestReason(
        uint256 mandateId,
        Mandate storage m,
        address payee,
        uint256 amount,
        bytes32 invoiceId
    ) internal view returns (Reason) {
        Reason reason = _policy(mandateId, m, payee, amount);
        if (reason != Reason.None) return reason;
        if (invoiceState[m.owner][invoiceId] != InvoiceState.None) return Reason.DuplicateInvoice;
        return Reason.None;
    }

    /// @dev The rules that hold both when the agent asks and when the owner approves.
    function _policy(uint256 mandateId, Mandate storage m, address payee, uint256 amount)
        internal
        view
        returns (Reason)
    {
        if (_isRevoked(m)) return Reason.Revoked;
        if (block.timestamp >= m.expiry) return Reason.Expired;
        if (!payeeAllowed[mandateId][payee]) return Reason.PayeeNotAllowed;
        if (amount == 0) return Reason.ZeroAmount;
        if (amount > m.perTxCap) return Reason.OverPerTxCap;
        uint256 spent = m.day == _today() ? m.spentInDay : 0;
        if (spent + amount > m.dailyBudget) return Reason.OverDailyBudget;
        if (amount > vaultBalance[m.owner]) return Reason.InsufficientVault;
        return Reason.None;
    }

    function _isRevoked(Mandate storage m) internal view returns (bool) {
        return m.revoked || m.epoch != ownerEpoch[m.owner];
    }

    function _today() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }

    function _checkLimits(uint256 perTxCap, uint256 dailyBudget, uint256 approvalThreshold, uint64 expiry)
        internal
        view
    {
        if (perTxCap == 0 || perTxCap > dailyBudget || approvalThreshold > perTxCap) revert InvalidLimits();
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_MANDATE_DURATION) {
            revert InvalidExpiry();
        }
    }

    function _setPayees(uint256 mandateId, address[] calldata payees, bool allowed) internal {
        if (payees.length > MAX_PAYEES_PER_CALL) revert TooManyPayees();
        for (uint256 i; i < payees.length; ++i) {
            address payee = payees[i];
            if (payee == address(0) || payee == address(this) || payee == address(token)) {
                revert InvalidPayee();
            }
            payeeAllowed[mandateId][payee] = allowed;
            emit PayeeSet(mandateId, payee, allowed);
        }
    }

    function _pull(address from, uint256 amount) internal returns (uint256 received) {
        uint256 before = token.balanceOf(address(this));
        IERC20(address(token)).safeTransferFrom(from, address(this), amount);
        received = token.balanceOf(address(this)) - before;
    }

    function _existing(uint256 mandateId) internal view returns (Mandate storage m) {
        m = _mandates[mandateId];
        if (m.owner == address(0)) revert UnknownMandate();
    }

    function _owned(uint256 mandateId) internal view returns (Mandate storage m) {
        m = _existing(mandateId);
        if (m.owner != msg.sender) revert NotOwner();
    }

    function _ownedLive(uint256 mandateId) internal view returns (Mandate storage m) {
        m = _owned(mandateId);
        if (_isRevoked(m)) revert MandateInactive();
    }

    function _waiting(uint256 pendingId) internal view returns (Pending storage p) {
        p = _pendings[pendingId];
        if (p.status == PendingStatus.None) revert UnknownPending();
        if (p.status != PendingStatus.Waiting) revert PendingNotWaiting();
    }
}
