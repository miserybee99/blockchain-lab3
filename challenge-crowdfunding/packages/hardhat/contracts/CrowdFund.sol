// SPDX-License-Identifier: MIT
pragma solidity 0.8.20; // Do not change the solidity version as it negatively impacts submission grading

import "hardhat/console.sol";
import "./FundingRecipient.sol";

contract CrowdFund {
    /////////////////
    /// Errors //////
    /////////////////

    error NotOpenToWithdraw();
    error WithdrawTransferFailed(address to, uint256 amount);
    error TooEarly(uint256 deadline, uint256 currentTimestamp);
    error AlreadyCompleted();

    //////////////////////
    /// State Variables //
    //////////////////////

    FundingRecipient public fundingRecipient;

    /// @notice How much ETH each address has contributed
    mapping(address => uint256) public balances;

    /// @notice Set to true by execute() when the threshold was not reached after the deadline
    bool public openToWithdraw;

    /// @notice Realistic deadline for a live testnet (use `30 seconds` for fast local testing)
    uint256 public deadline = block.timestamp + 2 hours;

    /// @notice Minimum amount that must be raised for the funds to go to the FundingRecipient
    uint256 public constant threshold = 1 ether;

    ////////////////
    /// Events /////
    ////////////////

    event Contribution(address, uint256);

    ///////////////////
    /// Modifiers /////
    ///////////////////

    /// @dev Once the FundingRecipient has been paid, no further contributions / withdrawals / executions
    modifier notCompleted() {
        if (fundingRecipient.completed()) revert AlreadyCompleted();
        _;
    }

    ///////////////////
    /// Constructor ///
    ///////////////////

    constructor(address fundingRecipientAddress) {
        fundingRecipient = FundingRecipient(fundingRecipientAddress);
    }

    ///////////////////
    /// Functions /////
    ///////////////////

    /// @notice Contribute ETH to the crowdfund and track the contributor's balance
    function contribute() public payable notCompleted {
        balances[msg.sender] += msg.value;
        emit Contribution(msg.sender, msg.value);
    }

    /// @notice Withdraw your contribution if the crowdfund failed to reach the threshold
    function withdraw() public notCompleted {
        if (!openToWithdraw) revert NotOpenToWithdraw();

        uint256 balance = balances[msg.sender];
        // Checks-Effects-Interactions: zero the balance before sending to prevent re-entrancy
        balances[msg.sender] = 0;

        (bool success, ) = msg.sender.call{ value: balance }("");
        if (!success) revert WithdrawTransferFailed(msg.sender, balance);
    }

    /// @notice After the deadline, send funds to the recipient if threshold met, otherwise open withdrawals
    function execute() public notCompleted {
        if (block.timestamp <= deadline) revert TooEarly(deadline, block.timestamp);

        if (address(this).balance >= threshold) {
            fundingRecipient.complete{ value: address(this).balance }();
        } else {
            openToWithdraw = true;
        }
    }

    /// @notice Plain ETH transfers are treated as contributions
    receive() external payable {
        contribute();
    }

    ////////////////////////
    /// View Functions /////
    ////////////////////////

    /// @notice Seconds remaining until the deadline (0 once it has passed)
    function timeLeft() public view returns (uint256) {
        return deadline > block.timestamp ? deadline - block.timestamp : 0;
    }
}
