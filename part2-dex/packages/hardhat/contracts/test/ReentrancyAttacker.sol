// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "../DEXv2.sol";

/**
 * @notice Test helper: sells BAL to DEXv2 and, when the ETH arrives, tries to re-enter tokenToEth.
 *         The re-entrant call is wrapped in try/catch so the test can inspect why it was rejected.
 */
contract ReentrancyAttacker {
    DEXv2 public immutable dex;
    IERC20 public immutable token;

    uint256 private amountPerCall;
    bool private reentered;

    bool public reentrySucceeded;
    bytes public reentryRevertData;

    constructor(address dexAddress, address tokenAddress) {
        dex = DEXv2(dexAddress);
        token = IERC20(tokenAddress);
    }

    function attack(uint256 amount) external {
        amountPerCall = amount;
        token.approve(address(dex), type(uint256).max);
        dex.tokenToEth(amount, 0, block.timestamp);
    }

    receive() external payable {
        if (reentered) return;
        reentered = true;
        try dex.tokenToEth(amountPerCall, 0, block.timestamp) {
            reentrySucceeded = true;
        } catch (bytes memory reason) {
            reentryRevertData = reason;
        }
    }
}
