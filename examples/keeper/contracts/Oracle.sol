// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A price that anyone sets, for a local chain: what one unit of collateral is worth in the
/// smallest unit of the loan token, times 1e36.
contract Oracle {
    uint256 public price;

    constructor(uint256 price_) {
        price = price_;
    }

    function set(uint256 price_) external {
        price = price_;
    }
}
