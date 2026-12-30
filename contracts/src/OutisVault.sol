// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BabyJub} from "./BabyJub.sol";
import {Proof, IIssueVerifier, ISpendVerifier, ISplitVerifier, IExitVerifier} from "./IVerifiers.sol";

/// @title OutisVault
/// @notice Holds prepaid AI balances. Spending happens offchain with zero-knowledge notes; this contract
/// guarantees that whoever holds a deposit's owner secret can always walk away with the unspent part,
/// without the operator's help, until the deposit expires.
/// @dev Balances are in micro-dollars (1e-6 USD) and fit in 64 bits. `scale` converts them to token units.
contract OutisVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Config {
        IERC20 token;
        uint256 scale; // token units per micro-dollar
        uint64 minDeposit;
        uint64 maxDeposit;
        uint64 maxTotal; // cap on everything held, kept low until audited
        uint32 window; // how long the operator has to answer an exit
        uint32 life; // how long a deposit lasts
        address operator;
        uint256 signerX; // operator's note-signing key (BabyJubjub)
        uint256 signerY;
        IIssueVerifier issue;
        ISpendVerifier spend;
        ISplitVerifier split;
        IExitVerifier exit;
    }

    struct Deposit {
        uint64 left; // balance not yet paid out
        uint64 pending; // reserved by open exits
        uint64 expiry;
        uint256 ownerHash;
    }

    struct ExitClaim {
        uint64 did;
        uint64 balance;
        uint64 readyAt;
        address to;
    }

    IERC20 public immutable token;
    uint256 public immutable scale;
    uint64 public immutable minDeposit;
    uint64 public immutable maxDeposit;
    uint64 public immutable maxTotal;
    uint64 public immutable window;
    uint64 public immutable life;
    uint256 public immutable signerX;
    uint256 public immutable signerY;
    /// @notice Bound into every note signature, so notes cannot move between chains or contracts.
    uint256 public immutable domain;
    IIssueVerifier public immutable issueVerifier;
    ISpendVerifier public immutable spendVerifier;
    ISplitVerifier public immutable splitVerifier;
    IExitVerifier public immutable exitVerifier;

    address public operator;
    address public pendingOperator;
    uint256 public totalHeld;

    mapping(uint64 did => Deposit) public deposits;
    mapping(uint256 nullifier => ExitClaim) public exits;
    mapping(uint256 nullifier => bool) public used;
    /// @notice Note commitments recorded onchain, which can be exited without an operator signature.
    mapping(bytes32 commitment => bool) public known;

    event Deposited(uint64 indexed did, uint64 amount, uint256 ownerHash, uint256 noteX, uint256 noteY, uint64 expiry);
    event ExitStarted(uint256 indexed nullifier, uint64 indexed did, uint64 balance, address to, uint64 readyAt);
    event ExitCancelled(uint256 indexed nullifier);
    event ExitPaid(uint256 indexed nullifier, uint64 indexed did, uint64 balance, address to);
    event NoteRecorded(uint256 noteX, uint256 noteY);
    event Swept(uint64 indexed did, uint64 amount);
    event OperatorOffered(address indexed next);
    event OperatorChanged(address indexed next);

    error BadConfig();
    error BadAmount();
    error CapReached();
    error DepositExists();
    error BadProof();
    error UnknownDeposit();
    error Expired();
    error NoteUsed();
    error ExitExists();
    error NoSuchExit();
    error UnknownNote();
    error TooEarly();
    error TooLate();
    error NotOperator();
    error InsufficientDeposit();

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    constructor(Config memory c) {
        if (
            address(c.token) == address(0) || c.scale == 0 || c.minDeposit == 0 || c.maxDeposit < c.minDeposit
                || c.maxTotal < c.maxDeposit || c.window < 10 minutes || c.life < 1 days || c.life < 4 * uint256(c.window)
                || c.operator == address(0) || c.signerX >= BabyJub.P || c.signerY >= BabyJub.P
        ) revert BadConfig();
        token = c.token;
        scale = c.scale;
        minDeposit = c.minDeposit;
        maxDeposit = c.maxDeposit;
        maxTotal = c.maxTotal;
        window = c.window;
        life = c.life;
        operator = c.operator;
        signerX = c.signerX;
        signerY = c.signerY;
        issueVerifier = c.issue;
        spendVerifier = c.spend;
        splitVerifier = c.split;
        exitVerifier = c.exit;
        domain = uint256(keccak256(abi.encode(block.chainid, address(this)))) >> 8;
    }

    // ───────────────────────────── Fund ─────────────────────────────

    /// @notice The id a deposit will get. It depends on the sender, so nobody else can take it first.
    function depositId(address sender, uint256 ownerHash, uint256 salt) public pure returns (uint64) {
        return uint64(uint256(keccak256(abi.encode(sender, ownerHash, salt))));
    }

    /// @notice Locks `amount` micro-dollars and records the first note.
    function deposit(uint64 amount, uint256 ownerHash, uint256 salt, uint256 noteX, uint256 noteY, Proof calldata p)
        external
        nonReentrant
        returns (uint64 did)
    {
        if (amount < minDeposit || amount > maxDeposit) revert BadAmount();
        if (totalHeld + amount > maxTotal) revert CapReached();
        did = depositId(msg.sender, ownerHash, salt);
        if (deposits[did].expiry != 0) revert DepositExists();
        if (!issueVerifier.verifyProof(p.a, p.b, p.c, [uint256(amount), did, noteX, noteY])) revert BadProof();

        uint64 expiry = uint64(block.timestamp) + life;
        deposits[did] = Deposit(amount, 0, expiry, ownerHash);
        totalHeld += amount;
        known[_key(noteX, noteY)] = true;
        emit Deposited(did, amount, ownerHash, noteX, noteY, expiry);

        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), uint256(amount) * scale);
        if (token.balanceOf(address(this)) - before != uint256(amount) * scale) revert BadAmount();
    }

    // ────────────────────────── Walk away ───────────────────────────

    /// @notice Starts cashing out an operator-signed note. The note itself stays hidden.
    function startExit(uint64 did, uint64 balance, uint256 nullifier, address to, Proof calldata p) external {
        _startExit(did, balance, nullifier, to, 1, 0, 0, p);
    }

    /// @notice Starts cashing out a note recorded onchain, for when the operator never signed it.
    function startExitKnown(
        uint64 did,
        uint64 balance,
        uint256 nullifier,
        address to,
        uint256 noteX,
        uint256 noteY,
        Proof calldata p
    ) external {
        if (!known[_key(noteX, noteY)]) revert UnknownNote();
        _startExit(did, balance, nullifier, to, 0, noteX, noteY, p);
    }

    function _startExit(
        uint64 did,
        uint64 balance,
        uint256 nullifier,
        address to,
        uint256 signed,
        uint256 noteX,
        uint256 noteY,
        Proof calldata p
    ) private {
        Deposit storage d = deposits[did];
        if (d.expiry == 0) revert UnknownDeposit();
        // Known notes get two extra windows, so a refund withheld at the last minute is still recoverable.
        if (block.timestamp >= d.expiry + (signed == 1 ? 0 : 2 * window)) revert Expired();
        if (used[nullifier]) revert NoteUsed();
        if (exits[nullifier].readyAt != 0) revert ExitExists();
        uint256[11] memory s = [
            domain,
            signerX,
            signerY,
            nullifier,
            balance,
            did,
            d.ownerHash,
            uint256(uint160(to)),
            signed,
            noteX,
            noteY
        ];
        if (to == address(0) || !exitVerifier.verifyProof(p.a, p.b, p.c, s)) revert BadProof();
        uint64 readyAt = uint64(block.timestamp) + window;
        exits[nullifier] = ExitClaim(did, balance, readyAt, to);
        d.pending += balance;
        emit ExitStarted(nullifier, did, balance, to, readyAt);
    }

    /// @notice Pays an unchallenged exit. Anyone can call it; the money only goes to the proven address.
    function finishExit(uint256 nullifier) external nonReentrant {
        ExitClaim memory x = exits[nullifier];
        if (x.readyAt == 0) revert NoSuchExit();
        if (block.timestamp < x.readyAt) revert TooEarly();
        Deposit storage d = deposits[x.did];
        if (d.left < x.balance) revert InsufficientDeposit();
        used[nullifier] = true;
        delete exits[nullifier];
        d.left -= x.balance;
        d.pending -= x.balance;
        totalHeld -= x.balance;
        emit ExitPaid(nullifier, x.did, x.balance, x.to);
        token.safeTransfer(x.to, uint256(x.balance) * scale);
    }

    // ─────────────────────────── Operator ───────────────────────────

    /// @notice Cancels an exit of a note that was already spent, by showing the spend.
    /// The successor note is recorded, so if the operator had withheld it, the user exits from that instead.
    function challengeSpend(uint256 nullifier, uint64 cmax, uint64 refund, uint256 noteX, uint256 noteY, Proof calldata p)
        external
        onlyOperator
    {
        if (refund > cmax) revert BadAmount();
        _cancel(nullifier);
        if (!spendVerifier.verifyProof(p.a, p.b, p.c, [domain, signerX, signerY, cmax, nullifier, noteX, noteY])) {
            revert BadProof();
        }
        (uint256 x, uint256 y) = BabyJub.addBalance(noteX, noteY, refund);
        _record(x, y);
    }

    /// @notice Cancels an exit of a note that was already split, by showing the split.
    function challengeSplit(uint256 nullifier, uint256[4] calldata notes, Proof calldata p) external onlyOperator {
        _cancel(nullifier);
        if (
            !splitVerifier.verifyProof(
                p.a, p.b, p.c, [domain, signerX, signerY, nullifier, notes[0], notes[1], notes[2], notes[3]]
            )
        ) revert BadProof();
        _record(notes[0], notes[1]);
        _record(notes[2], notes[3]);
    }

    /// @notice Collects what was spent from an expired deposit. Open exits stay reserved for their owners.
    function sweep(uint64 did) external onlyOperator nonReentrant {
        Deposit storage d = deposits[did];
        if (d.expiry == 0) revert UnknownDeposit();
        if (block.timestamp < d.expiry + 3 * window) revert TooEarly();
        uint64 amount = d.left > d.pending ? d.left - d.pending : 0;
        if (amount == 0) revert BadAmount();
        d.left -= amount;
        totalHeld -= amount;
        emit Swept(did, amount);
        token.safeTransfer(operator, uint256(amount) * scale);
    }

    function offerOperator(address next) external onlyOperator {
        pendingOperator = next;
        emit OperatorOffered(next);
    }

    function acceptOperator() external {
        if (msg.sender != pendingOperator) revert NotOperator();
        operator = msg.sender;
        pendingOperator = address(0);
        emit OperatorChanged(msg.sender);
    }

    // ─────────────────────────── Internal ───────────────────────────

    function _cancel(uint256 nullifier) private {
        ExitClaim memory x = exits[nullifier];
        if (x.readyAt == 0) revert NoSuchExit();
        if (block.timestamp >= x.readyAt) revert TooLate();
        used[nullifier] = true;
        delete exits[nullifier];
        deposits[x.did].pending -= x.balance;
        emit ExitCancelled(nullifier);
    }

    function _record(uint256 x, uint256 y) private {
        known[_key(x, y)] = true;
        emit NoteRecorded(x, y);
    }

    function _key(uint256 x, uint256 y) private pure returns (bytes32) {
        return keccak256(abi.encode(x, y));
    }
}
