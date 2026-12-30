// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {OutisVault} from "./OutisVault.sol";
import {Proof} from "./IVerifiers.sol";

interface ISwapRouter {
    function WETH() external view returns (address);
    function swapETHForExactTokens(uint256 amountOut, address[] calldata path, address to, uint256 deadline)
        external
        payable
        returns (uint256[] memory amounts);
}

/// @title OutisFunder
/// @notice Turns BNB, for example a private withdrawal from Privacy Pools, into an Outis deposit in one
/// transaction. Swaps through PancakeSwap for the exact deposit amount and returns the leftover BNB.
contract OutisFunder {
    using SafeERC20 for IERC20;

    OutisVault public immutable vault;
    ISwapRouter public immutable router;
    IERC20 public immutable token;
    uint256 private transient locked;

    error RefundFailed();
    error Reentered();

    constructor(OutisVault v, ISwapRouter r) {
        vault = v;
        router = r;
        token = v.token();
    }

    /// @notice The salt this contract passes to the vault. Mixing in the caller stops others taking the id.
    function saltFor(address caller, uint256 salt) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(caller, salt)));
    }

    function depositId(address caller, uint256 ownerHash, uint256 salt) external view returns (uint64) {
        return vault.depositId(address(this), ownerHash, saltFor(caller, salt));
    }

    /// @dev msg.value is the most BNB the caller will pay, so it doubles as the slippage limit.
    function depositBNB(
        uint64 amount,
        uint256 ownerHash,
        uint256 salt,
        uint256 noteX,
        uint256 noteY,
        Proof calldata p,
        uint256 deadline
    ) external payable returns (uint64 did) {
        if (locked != 0) revert Reentered();
        locked = 1;
        uint256 tokens = uint256(amount) * vault.scale();
        address[] memory path = new address[](2);
        path[0] = router.WETH();
        path[1] = address(token);
        router.swapETHForExactTokens{value: msg.value}(tokens, path, address(this), deadline);
        token.forceApprove(address(vault), tokens);
        did = vault.deposit(amount, ownerHash, saltFor(msg.sender, salt), noteX, noteY, p);
        uint256 rest = address(this).balance;
        if (rest != 0) {
            (bool ok,) = msg.sender.call{value: rest}("");
            if (!ok) revert RefundFailed();
        }
        locked = 0;
    }

    receive() external payable {}
}
