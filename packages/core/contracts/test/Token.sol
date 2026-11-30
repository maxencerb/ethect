// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "./ERC20.sol";

/// An ERC-20 for tests: anyone mints.
contract Token is ERC20 {
    string public constant name = "Test Token";
    string public constant symbol = "TEST";

    function mint(address to, uint256 value) external {
        _move(address(0), to, value);
    }
}
