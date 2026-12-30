// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Free test dollars for BSC testnet. 18 decimals, like USDT on BNB Chain.
contract TestUSD is ERC20 {
    error TooMuch();

    constructor() ERC20("Outis Test USD", "tUSD") {}

    function mint(address to, uint256 amount) external {
        if (amount > 100_000e18) revert TooMuch();
        _mint(to, amount);
    }
}
