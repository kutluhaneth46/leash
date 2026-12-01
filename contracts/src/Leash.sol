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
        DuplicateInvoice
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

    /// @notice A payment request signed by the agent, so the agent key never needs gas.
    struct PayIntent {
        uint256 mandateId;
        address payee;
        uint256 amount;
        bytes32 invoiceId;
        uint256 nonce;
        uint256 deadline;
    }

    // -------------------------------------------------------------- constants

    bytes32 public constant PAY_INTENT_TYPEHASH = keccak256(
        "PayIntent(uint256 mandateId,address payee,uint256 amount,bytes32 invoiceId,uint256 nonce,uint256 deadline)"
    );
    /// @notice How long a payment above the threshold waits for the owner before it lapses.
    uint256 public constant PENDING_TTL = 7 days;
    /// @notice The longest a single mandate may live. Short leashes are the point.
    uint256 public constant MAX_MANDATE_DURATION = 365 days;
    uint256 public constant MAX_PAYEES_PER_CALL = 50;

    // ------------------------------------------------------------------ state

    ITUSD8 public immutable token;

    uint256 public mandateCount;
    uint256 public pendingCount;

    mapping(uint256 mandateId => Mandate) internal _mandates;
    mapping(uint256 mandateId => mapping(address payee => bool)) public payeeAllowed;
    mapping(uint256 pendingId => Pending) internal _pendings;

    mapping(address owner => uint256) public vaultBalance;
    mapping(address owner => uint32) public ownerEpoch;
    mapping(address owner => mapping(bytes32 invoiceId => InvoiceState)) public invoiceState;
    mapping(uint256 mandateId => mapping(uint256 nonce => bool)) public intentNonceUsed;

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
        bytes32 label
    );
    event MandateUpdated(
        uint256 indexed mandateId, uint256 perTxCap, uint256 dailyBudget, uint256 approvalThreshold, uint64 expiry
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
        uint256 indexed mandateId, address indexed payee, bytes32 indexed invoiceId, uint256 amount, Reason reason
    );
    event PendingApproved(uint256 indexed pendingId, uint256 indexed mandateId);
    event PendingRejected(uint256 indexed pendingId, uint256 indexed mandateId);
    event PendingExpired(uint256 indexed pendingId, uint256 indexed mandateId);
    event InvoiceReset(address indexed owner, bytes32 indexed invoiceId);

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

    constructor(ITUSD8 token_) EIP712("Leash", "1") {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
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
    /// @param approvalThreshold payments strictly above this wait for the owner. Set it equal to
    ///        `perTxCap` to never ask.
    function createMandate(
        address agent,
        uint256 perTxCap,
        uint256 dailyBudget,
        uint256 approvalThreshold,
        uint64 expiry,
        address[] calldata payees,
        bytes32 label
    ) external returns (uint256 mandateId) {
        if (agent == address(0)) revert ZeroAddress();
        _checkLimits(perTxCap, dailyBudget, approvalThreshold, expiry);

        mandateId = ++mandateCount;
        Mandate storage m = _mandates[mandateId];
        m.owner = msg.sender;
        m.agent = agent;
        m.expiry = expiry;
        m.epoch = ownerEpoch[msg.sender];
        m.perTxCap = perTxCap;
        m.dailyBudget = dailyBudget;
        m.approvalThreshold = approvalThreshold;

        emit MandateCreated(mandateId, msg.sender, agent, perTxCap, dailyBudget, approvalThreshold, expiry, label);
        _setPayees(mandateId, payees, true);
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
        return _pay(mandateId, m, payee, amount, invoiceId);
    }

    /// @notice Same as `pay`, but the agent only signs. Anyone can relay, the agent key holds no gas.
    function payBySig(PayIntent calldata intent, bytes calldata signature)
        external
        nonReentrant
        returns (Outcome outcome, uint256 pendingId)
    {
        if (block.timestamp > intent.deadline) revert IntentExpired();
        Mandate storage m = _existing(intent.mandateId);
        if (intentNonceUsed[intent.mandateId][intent.nonce]) revert NonceUsed();
        address signer = ECDSA.recover(hashPayIntent(intent), signature);
        if (signer != m.agent) revert BadSignature();
        intentNonceUsed[intent.mandateId][intent.nonce] = true;
        return _pay(intent.mandateId, m, intent.payee, intent.amount, intent.invoiceId);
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

    /// @notice Dry run of `pay`: what would happen to this request right now. The agent calls this first.
    function preview(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId)
        external
        view
        returns (Outcome outcome, Reason reason)
    {
        Mandate storage m = _mandates[mandateId];
        if (m.owner == address(0)) revert UnknownMandate();
        reason = _requestReason(mandateId, m, payee, amount, invoiceId);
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

    function _pay(uint256 mandateId, Mandate storage m, address payee, uint256 amount, bytes32 invoiceId)
        internal
        returns (Outcome, uint256)
    {
        if (invoiceId == bytes32(0)) revert InvalidInvoice();

        Reason reason = _requestReason(mandateId, m, payee, amount, invoiceId);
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

    function _requestReason(uint256 mandateId, Mandate storage m, address payee, uint256 amount, bytes32 invoiceId)
        internal
        view
        returns (Reason)
    {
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
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_MANDATE_DURATION) revert InvalidExpiry();
    }

    function _setPayees(uint256 mandateId, address[] calldata payees, bool allowed) internal {
        if (payees.length > MAX_PAYEES_PER_CALL) revert TooManyPayees();
        for (uint256 i; i < payees.length; ++i) {
            address payee = payees[i];
            if (payee == address(0) || payee == address(this) || payee == address(token)) revert InvalidPayee();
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
