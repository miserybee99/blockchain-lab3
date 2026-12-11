// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "./DEXv2.sol";

/**
 * @title TwapOracle — fixed-window time-weighted average price over a DEXv2 pool
 * @notice Modelled on Uniswap V2's ExampleOracleSimple. Anyone calls `update()` once per `period`;
 *         consumers read the average price of the last completed window. A manipulator who pushes the
 *         spot price inside one block barely moves this average, because the pushed price only counts
 *         for the seconds it survives (and arbitrageurs pull it back).
 */
contract TwapOracle {
    error PeriodNotElapsed(uint256 elapsed, uint256 period);
    error OracleNotReady();
    error DexNotInitialized();

    uint256 private constant Q = 1e18;

    DEXv2 public immutable dex;
    uint256 public immutable period;

    uint256 public priceTokenPerEthCumulativeLast;
    uint256 public priceEthPerTokenCumulativeLast;
    uint256 public timestampLast;

    /// @notice average BAL per ETH over the last window (1e18-scaled)
    uint256 public priceTokenPerEthAverage;
    /// @notice average ETH per BAL over the last window (1e18-scaled)
    uint256 public priceEthPerTokenAverage;

    event OracleUpdated(uint256 priceTokenPerEthAverage, uint256 priceEthPerTokenAverage, uint256 window);

    constructor(address dexAddress, uint256 periodSeconds) {
        dex = DEXv2(dexAddress);
        period = periodSeconds;
        if (dex.reserveEth() == 0 || dex.reserveToken() == 0) revert DexNotInitialized();
        (priceTokenPerEthCumulativeLast, priceEthPerTokenCumulativeLast, timestampLast) = dex.currentCumulativePrices();
    }

    /// @notice Close the current window and store its average price
    function update() external {
        (uint256 c0, uint256 c1, uint256 t) = dex.currentCumulativePrices();
        uint256 elapsed = t - timestampLast;
        if (elapsed < period) revert PeriodNotElapsed(elapsed, period);

        priceTokenPerEthAverage = (c0 - priceTokenPerEthCumulativeLast) / elapsed;
        priceEthPerTokenAverage = (c1 - priceEthPerTokenCumulativeLast) / elapsed;

        priceTokenPerEthCumulativeLast = c0;
        priceEthPerTokenCumulativeLast = c1;
        timestampLast = t;

        emit OracleUpdated(priceTokenPerEthAverage, priceEthPerTokenAverage, elapsed);
    }

    /// @notice Value of `ethAmount` in BAL at the time-weighted average price
    function consultEthToToken(uint256 ethAmount) external view returns (uint256) {
        if (priceTokenPerEthAverage == 0) revert OracleNotReady();
        return (ethAmount * priceTokenPerEthAverage) / Q;
    }

    /// @notice Value of `tokenAmount` in ETH at the time-weighted average price
    function consultTokenToEth(uint256 tokenAmount) external view returns (uint256) {
        if (priceEthPerTokenAverage == 0) revert OracleNotReady();
        return (tokenAmount * priceEthPerTokenAverage) / Q;
    }
}
