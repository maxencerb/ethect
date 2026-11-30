// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// What a contract can find out about the account that calls it, and what it can hand it back:
/// for tests of a caller that has code placed on it for the length of a call.
contract Teller {
    /// The size of the caller's code: zero for an account.
    function codeSize() external view returns (uint256) {
        return msg.sender.code.length;
    }

    /// Sends back the ether it is called with, as `transfer` does: with 2,300 gas.
    function refund() external payable {
        payable(msg.sender).transfer(msg.value);
    }
}
