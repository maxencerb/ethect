// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// The contract of the guide on deployments: a constructor with two arguments, that takes ether and
/// refuses a cap of zero.
contract Savings {
    string public name;
    uint256 public cap;

    error CapIsZero();

    constructor(string memory name_, uint256 cap_) payable {
        if (cap_ == 0) revert CapIsZero();
        name = name_;
        cap = cap_;
    }

    function raise(uint256 to) external {
        cap = to;
    }
}
