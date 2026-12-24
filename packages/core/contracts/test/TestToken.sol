// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// A token for the tests of an account: all of it is the holder's.
contract TestToken is ERC20 {
    constructor(address holder) ERC20("Test", "TEST") {
        _mint(holder, 1_000);
    }
}
