// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract Savings {
    uint256 public cap;

    error CapIsZero();

    constructor(uint256 cap_) payable {
        if (cap_ == 0) revert CapIsZero();
        cap = cap_;
    }

    function raise(uint256 to) external {
        cap = to;
    }
}
