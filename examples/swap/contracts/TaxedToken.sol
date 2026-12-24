// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Token} from "devnet/Token.sol";

/// A token that burns one percent of what it moves: whoever receives it gets less than was sent.
contract TaxedToken is Token("Taxed", "TAX", 18) {
    function _move(address from, address to, uint256 value) internal override {
        uint256 tax = value / 100;
        super._move(from, to, value - tax);
        super._move(from, address(0xdead), tax);
    }
}
