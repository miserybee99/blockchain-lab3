// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

/**
 * @title DEXv2 — extended ETH/BAL constant-product AMM (Lab 03, Part 2)
 * @notice Same x * y = k pricing and 0.3% fee as the Part 1 DEX, plus:
 *   1. Slippage protection: every swap / liquidity action takes a min-out (or max-in) bound.
 *   2. Deadline: transactions that sit in the mempool too long revert instead of executing at a stale price.
 *   3. LP shares are a transferable ERC-20 token ("BAL-LP"), first deposit mints sqrt(x * y) and
 *      permanently locks MINIMUM_LIQUIDITY to defend against the first-depositor (share inflation) attack.
 *   4. Internal reserve accounting: tokens / ETH donated directly to the contract cannot move the price.
 *   5. TWAP oracle support: cumulative prices (Uniswap V2 style) so other contracts can read a
 *      time-weighted average price that a single-block manipulation cannot move much.
 *   6. ReentrancyGuard + checks-effects-interactions on every state-changing function.
 */
contract DEXv2 is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /////////////////
    /// Errors //////
    /////////////////

    error DexAlreadyInitialized();
    error DexNotInitialized();
    error InvalidEthAmount();
    error InvalidTokenAmount();
    error InvalidLiquidityAmount();
    error InsufficientInitialLiquidity();
    error Expired(uint256 deadline, uint256 timestamp);
    error SlippageExceeded(uint256 actual, uint256 limit);
    error ExcessiveTokenDeposit(uint256 required, uint256 maxTokens);
    error EthTransferFailed(address to, uint256 amount);

    //////////////////////
    /// State Variables //
    //////////////////////

    /// @notice LP shares burned forever on the first deposit (same value as Uniswap V2)
    uint256 public constant MINIMUM_LIQUIDITY = 1000;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// @dev fixed-point scale for cumulative prices
    uint256 private constant Q = 1e18;

    IERC20 public immutable token;

    /// @notice reserves tracked by the contract itself (not balanceOf / address(this).balance)
    uint256 public reserveEth;
    uint256 public reserveToken;
    uint256 public blockTimestampLast;

    /// @notice sum over time of the spot price (BAL per ETH, 1e18-scaled) weighted by seconds it was in effect
    uint256 public priceTokenPerEthCumulativeLast;
    /// @notice same for ETH per BAL
    uint256 public priceEthPerTokenCumulativeLast;

    ////////////////
    /// Events /////
    ////////////////

    event EthToTokenSwap(address swapper, uint256 tokenOutput, uint256 ethInput);
    event TokenToEthSwap(address swapper, uint256 tokensInput, uint256 ethOutput);
    event LiquidityProvided(address liquidityProvider, uint256 liquidityMinted, uint256 ethInput, uint256 tokensInput);
    event LiquidityRemoved(address liquidityRemover, uint256 liquidityWithdrawn, uint256 tokensOutput, uint256 ethOutput);
    event Sync(uint256 reserveEth, uint256 reserveToken);

    ///////////////////
    /// Modifiers /////
    ///////////////////

    modifier ensure(uint256 deadline) {
        if (block.timestamp > deadline) revert Expired(deadline, block.timestamp);
        _;
    }

    modifier initialized() {
        if (totalSupply() == 0) revert DexNotInitialized();
        _;
    }

    ///////////////////
    /// Constructor ///
    ///////////////////

    constructor(address tokenAddr) ERC20("DEXv2 BAL-ETH LP", "BAL-LP") {
        token = IERC20(tokenAddr);
    }

    ///////////////////
    /// Functions /////
    ///////////////////

    /**
     * @notice Seed the pool. Mints sqrt(eth * tokens) LP shares, of which MINIMUM_LIQUIDITY are locked forever.
     */
    function init(uint256 tokens) external payable nonReentrant returns (uint256 liquidity) {
        if (totalSupply() != 0) revert DexAlreadyInitialized();
        if (msg.value == 0) revert InvalidEthAmount();
        if (tokens == 0) revert InvalidTokenAmount();

        liquidity = Math.sqrt(msg.value * tokens);
        if (liquidity <= MINIMUM_LIQUIDITY) revert InsufficientInitialLiquidity();

        _mint(DEAD, MINIMUM_LIQUIDITY);
        liquidity -= MINIMUM_LIQUIDITY;
        _mint(msg.sender, liquidity);
        _update(msg.value, tokens);

        token.safeTransferFrom(msg.sender, address(this), tokens);
        emit LiquidityProvided(msg.sender, liquidity, msg.value, tokens);
    }

    /// @notice Constant-product output with a 0.3% fee on the input (identical to the Part 1 DEX)
    function price(uint256 xInput, uint256 xReserves, uint256 yReserves) public pure returns (uint256 yOutput) {
        uint256 xInputWithFee = xInput * 997;
        uint256 numerator = xInputWithFee * yReserves;
        uint256 denominator = (xReserves * 1000) + xInputWithFee;
        return numerator / denominator;
    }

    /**
     * @notice Swap ETH for BAL.
     * @param minTokensOut revert if fewer tokens would be received (slippage / sandwich protection)
     * @param deadline revert if mined after this timestamp
     */
    function ethToToken(
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant ensure(deadline) initialized returns (uint256 tokenOutput) {
        if (msg.value == 0) revert InvalidEthAmount();

        tokenOutput = price(msg.value, reserveEth, reserveToken);
        if (tokenOutput < minTokensOut) revert SlippageExceeded(tokenOutput, minTokensOut);

        _update(reserveEth + msg.value, reserveToken - tokenOutput);

        token.safeTransfer(msg.sender, tokenOutput);
        emit EthToTokenSwap(msg.sender, tokenOutput, msg.value);
    }

    /**
     * @notice Swap BAL for ETH (requires prior approval of `tokenInput`).
     * @param minEthOut revert if less ETH would be received
     * @param deadline revert if mined after this timestamp
     */
    function tokenToEth(
        uint256 tokenInput,
        uint256 minEthOut,
        uint256 deadline
    ) external nonReentrant ensure(deadline) initialized returns (uint256 ethOutput) {
        if (tokenInput == 0) revert InvalidTokenAmount();

        ethOutput = price(tokenInput, reserveToken, reserveEth);
        if (ethOutput < minEthOut) revert SlippageExceeded(ethOutput, minEthOut);

        _update(reserveEth - ethOutput, reserveToken + tokenInput);

        token.safeTransferFrom(msg.sender, address(this), tokenInput);
        _sendEth(msg.sender, ethOutput);
        emit TokenToEthSwap(msg.sender, tokenInput, ethOutput);
    }

    /**
     * @notice Add liquidity at the current ratio: send ETH, the matching BAL is pulled from the caller.
     * @param maxTokens revert if the ratio moved so that more BAL than this would be pulled
     * @param minLiquidity revert if fewer LP shares than this would be minted
     */
    function addLiquidity(
        uint256 maxTokens,
        uint256 minLiquidity,
        uint256 deadline
    ) external payable nonReentrant ensure(deadline) initialized returns (uint256 liquidityMinted, uint256 tokenDeposit) {
        if (msg.value == 0) revert InvalidEthAmount();

        // +1 rounds the token amount up so the pool never loses value to integer division
        tokenDeposit = (msg.value * reserveToken) / reserveEth + 1;
        if (tokenDeposit > maxTokens) revert ExcessiveTokenDeposit(tokenDeposit, maxTokens);

        liquidityMinted = (msg.value * totalSupply()) / reserveEth;
        if (liquidityMinted == 0 || liquidityMinted < minLiquidity) revert SlippageExceeded(liquidityMinted, minLiquidity);

        _mint(msg.sender, liquidityMinted);
        _update(reserveEth + msg.value, reserveToken + tokenDeposit);

        token.safeTransferFrom(msg.sender, address(this), tokenDeposit);
        emit LiquidityProvided(msg.sender, liquidityMinted, msg.value, tokenDeposit);
    }

    /**
     * @notice Burn `amount` LP shares for the proportional ETH + BAL.
     */
    function removeLiquidity(
        uint256 amount,
        uint256 minEth,
        uint256 minTokens,
        uint256 deadline
    ) external nonReentrant ensure(deadline) initialized returns (uint256 ethAmount, uint256 tokenAmount) {
        if (amount == 0) revert InvalidLiquidityAmount();

        uint256 supply = totalSupply();
        ethAmount = (amount * reserveEth) / supply;
        tokenAmount = (amount * reserveToken) / supply;
        if (ethAmount < minEth) revert SlippageExceeded(ethAmount, minEth);
        if (tokenAmount < minTokens) revert SlippageExceeded(tokenAmount, minTokens);

        _burn(msg.sender, amount); // reverts with ERC20InsufficientBalance if caller holds too few shares
        _update(reserveEth - ethAmount, reserveToken - tokenAmount);

        token.safeTransfer(msg.sender, tokenAmount);
        _sendEth(msg.sender, ethAmount);
        emit LiquidityRemoved(msg.sender, amount, tokenAmount, ethAmount);
    }

    ////////////////////////
    /// View Functions /////
    ////////////////////////

    /// @notice Tokens a swap of `ethInput` would return right now (use it to compute minTokensOut)
    function getEthToTokenQuote(uint256 ethInput) external view returns (uint256) {
        return price(ethInput, reserveEth, reserveToken);
    }

    /// @notice ETH a swap of `tokenInput` would return right now (use it to compute minEthOut)
    function getTokenToEthQuote(uint256 tokenInput) external view returns (uint256) {
        return price(tokenInput, reserveToken, reserveEth);
    }

    /// @notice Spot price, BAL per 1 ETH (1e18-scaled). Easy to manipulate inside one block: prefer the TWAP.
    function spotPriceTokenPerEth() external view returns (uint256) {
        return (reserveToken * Q) / reserveEth;
    }

    /// @notice LP shares held by `lp` (kept for compatibility with the Part 1 interface)
    function getLiquidity(address lp) external view returns (uint256) {
        return balanceOf(lp);
    }

    /**
     * @notice Cumulative prices extrapolated to the current block (no state change needed).
     * @dev Same idea as UniswapV2OracleLibrary.currentCumulativePrices.
     */
    function currentCumulativePrices()
        external
        view
        returns (uint256 tokenPerEthCumulative, uint256 ethPerTokenCumulative, uint256 timestamp)
    {
        tokenPerEthCumulative = priceTokenPerEthCumulativeLast;
        ethPerTokenCumulative = priceEthPerTokenCumulativeLast;
        timestamp = block.timestamp;
        uint256 elapsed = block.timestamp - blockTimestampLast;
        if (elapsed > 0 && reserveEth != 0 && reserveToken != 0) {
            tokenPerEthCumulative += ((reserveToken * Q) / reserveEth) * elapsed;
            ethPerTokenCumulative += ((reserveEth * Q) / reserveToken) * elapsed;
        }
    }

    //////////////////////////
    /// Internal Functions ///
    //////////////////////////

    /**
     * @dev Accumulate the price that held since the last update (i.e. the price at the *start* of this block),
     *      then store the new reserves. Because only the pre-trade price is accumulated, a price pushed by a
     *      trade only enters the TWAP if it survives into later blocks — which costs the manipulator money.
     */
    function _update(uint256 newReserveEth, uint256 newReserveToken) private {
        uint256 elapsed = block.timestamp - blockTimestampLast;
        if (elapsed > 0 && reserveEth != 0 && reserveToken != 0) {
            priceTokenPerEthCumulativeLast += ((reserveToken * Q) / reserveEth) * elapsed;
            priceEthPerTokenCumulativeLast += ((reserveEth * Q) / reserveToken) * elapsed;
        }
        reserveEth = newReserveEth;
        reserveToken = newReserveToken;
        blockTimestampLast = block.timestamp;
        emit Sync(newReserveEth, newReserveToken);
    }

    function _sendEth(address to, uint256 amount) private {
        (bool sent, ) = payable(to).call{ value: amount }("");
        if (!sent) revert EthTransferFailed(to, amount);
    }
}
