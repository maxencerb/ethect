// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A contract that sends calls and is called back by what it calls, as Morpho Blue is by a vault
/// that supplies into it: for tests of a simulation whose sender has code of its own.
contract Pool {
    uint256 public supplied;

    /// Takes an amount, from anyone. Returns what the pool holds after it.
    function supply(uint256 amount) external returns (uint256) {
        supplied += amount;
        return supplied;
    }

    /// Supplies into the pool that calls: the call comes back to its sender. Returns what that
    /// pool holds after it.
    function supplyBack(uint256 amount) external returns (uint256) {
        return Pool(msg.sender).supply(amount);
    }
}
