// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {OutisVault} from "../src/OutisVault.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {BabyJub} from "../src/BabyJub.sol";
import "../src/IVerifiers.sol";

/// Accepts any proof whose first element is non-zero, so these tests cover the state machine alone.
/// Real proofs are covered end to end in packages/core/test/vault.e2e.test.ts.
contract FakeVerifier {
    fallback(bytes calldata data) external returns (bytes memory) {
        return abi.encode(abi.decode(data[4:36], (uint256)) != 0);
    }
}

contract OutisVaultTest is Test {
    OutisVault v;
    TestUSD t;
    address op = address(0x09);
    address user = address(0xA1);
    address out = address(0xB2);
    Proof ok;
    Proof bad;
    uint64 constant U = 1e6;

    function setUp() public {
        vm.warp(1_800_000_000);
        ok.a[0] = 1;
        t = new TestUSD();
        address f = address(new FakeVerifier());
        v = new OutisVault(_config(f));
        t.mint(user, 100_000e18);
        vm.prank(user);
        t.approve(address(v), type(uint256).max);
    }

    function _config(address f) internal view returns (OutisVault.Config memory c) {
        c.token = IERC20(address(t));
        c.scale = 1e12;
        c.minDeposit = U;
        c.maxDeposit = 1000 * U;
        c.maxTotal = 5000 * U;
        c.window = 1 hours;
        c.life = 90 days;
        c.operator = op;
        c.signerX = 1;
        c.signerY = 2;
        c.issue = IIssueVerifier(f);
        c.spend = ISpendVerifier(f);
        c.split = ISplitVerifier(f);
        c.exit = IExitVerifier(f);
    }

    function _deposit(uint64 amount, uint256 salt) internal returns (uint64) {
        vm.prank(user);
        return v.deposit(amount, 77, salt, 11, 12, ok);
    }

    function test_exitPaysOnce() public {
        uint64 d = _deposit(10 * U, 1);
        v.startExit(d, 4 * U, 5, out, ok);
        vm.expectRevert(OutisVault.TooEarly.selector);
        v.finishExit(5);
        skip(1 hours);
        v.finishExit(5);
        assertEq(t.balanceOf(out), 4e18);
        vm.expectRevert(OutisVault.NoSuchExit.selector);
        v.finishExit(5);
        vm.expectRevert(OutisVault.NoteUsed.selector);
        v.startExit(d, 4 * U, 5, out, ok);
    }

    function test_sameNoteCannotOpenTwoExits() public {
        uint64 d = _deposit(10 * U, 1);
        v.startExit(d, 4 * U, 5, out, ok);
        vm.expectRevert(OutisVault.ExitExists.selector);
        v.startExit(d, 4 * U, 5, out, ok);
    }

    function test_exitsNeverExceedDeposit() public {
        uint64 d = _deposit(10 * U, 1);
        _deposit(10 * U, 2);
        v.startExit(d, 7 * U, 5, out, ok);
        v.startExit(d, 7 * U, 6, out, ok);
        skip(1 hours);
        v.finishExit(5);
        vm.expectRevert(OutisVault.InsufficientDeposit.selector);
        v.finishExit(6);
    }

    function test_challengeOnlyByOperatorInsideWindow() public {
        uint64 d = _deposit(10 * U, 1);
        v.startExit(d, 4 * U, 5, out, ok);
        vm.expectRevert(OutisVault.NotOperator.selector);
        v.challengeSpend(5, 2, 1, 0, 1, ok);
        vm.startPrank(op);
        vm.expectRevert(OutisVault.BadProof.selector);
        v.challengeSpend(5, 2, 1, 0, 1, bad);
        vm.expectRevert(OutisVault.BadAmount.selector);
        v.challengeSpend(5, 2, 3, 0, 1, ok);
        v.challengeSpend(5, 2, 1, 0, 1, ok);
        assertTrue(v.known(keccak256(abi.encode(BabyJub.GX, BabyJub.GY))));
        vm.stopPrank();
        v.startExit(d, 4 * U, 6, out, ok);
        skip(1 hours);
        vm.prank(op);
        vm.expectRevert(OutisVault.TooLate.selector);
        v.challengeSpend(6, 2, 1, 0, 1, ok);
    }

    function test_sweepKeepsOpenExits() public {
        uint64 d = _deposit(10 * U, 1);
        skip(90 days - 1);
        v.startExit(d, 4 * U, 5, out, ok);
        vm.startPrank(op);
        vm.expectRevert(OutisVault.TooEarly.selector);
        v.sweep(d);
        skip(3 hours + 1);
        v.sweep(d);
        vm.stopPrank();
        assertEq(t.balanceOf(op), 6e18);
        v.finishExit(5);
        assertEq(t.balanceOf(out), 4e18);
        assertEq(v.totalHeld(), 0);
    }

    function test_withheldRefundIsRecoverableAfterExpiry() public {
        uint64 d = _deposit(10 * U, 1);
        skip(90 days - 1);
        v.startExit(d, 4 * U, 5, out, ok);
        skip(1 hours - 1);
        vm.prank(op);
        v.challengeSpend(5, 2, 0, 11, 12, ok);
        vm.expectRevert(OutisVault.Expired.selector);
        v.startExit(d, 3 * U, 6, out, ok);
        v.startExitKnown(d, 3 * U, 6, out, 11, 12, ok);
        skip(2 hours + 2);
        vm.prank(op);
        v.sweep(d);
        v.finishExit(6);
        assertEq(t.balanceOf(out), 3e18);
    }

    function test_unknownNoteRejected() public {
        uint64 d = _deposit(10 * U, 1);
        vm.expectRevert(OutisVault.UnknownNote.selector);
        v.startExitKnown(d, U, 6, out, 98, 99, ok);
    }

    function test_limits() public {
        vm.startPrank(user);
        vm.expectRevert(OutisVault.BadAmount.selector);
        v.deposit(U - 1, 77, 1, 11, 12, ok);
        vm.expectRevert(OutisVault.BadAmount.selector);
        v.deposit(1001 * U, 77, 1, 11, 12, ok);
        vm.expectRevert(OutisVault.BadProof.selector);
        v.deposit(U, 77, 1, 11, 12, bad);
        for (uint256 i; i < 5; ++i) v.deposit(1000 * U, 77, i, 11, 12, ok);
        vm.expectRevert(OutisVault.CapReached.selector);
        v.deposit(U, 77, 9, 11, 12, ok);
        vm.expectRevert(OutisVault.CapReached.selector);
        v.deposit(U, 77, 1, 11, 12, ok);
    }

    function test_operatorHandover() public {
        vm.prank(op);
        v.offerOperator(user);
        vm.expectRevert(OutisVault.NotOperator.selector);
        v.acceptOperator();
        vm.prank(user);
        v.acceptOperator();
        assertEq(v.operator(), user);
    }

    /// The vault always holds enough to pay every open balance.
    function testFuzz_solvent(uint64 a, uint64 b, uint64 x, bool challenge) public {
        a = uint64(bound(a, U, 1000 * U));
        b = uint64(bound(b, U, 1000 * U));
        x = uint64(bound(x, 0, a));
        uint64 d = _deposit(a, 1);
        _deposit(b, 2);
        v.startExit(d, x, 5, out, ok);
        if (challenge) {
            vm.prank(op);
            v.challengeSpend(5, 2, 1, 0, 1, ok);
        } else {
            skip(1 hours);
            v.finishExit(5);
        }
        assertEq(t.balanceOf(address(v)), v.totalHeld() * 1e12);
        (uint64 left, uint64 pending,,) = v.deposits(d);
        assertEq(left, challenge ? a : a - x);
        assertEq(pending, 0);
    }

    /// Adding a refund in two steps equals adding it once.
    function testFuzz_addBalanceIsAdditive(uint32 m, uint32 n) public view {
        (uint256 x, uint256 y) = BabyJub.addBalance(0, 1, m);
        (x, y) = BabyJub.addBalance(x, y, n);
        (uint256 p, uint256 q) = BabyJub.addBalance(0, 1, uint64(m) + n);
        assertEq(x, p);
        assertEq(y, q);
    }
}
