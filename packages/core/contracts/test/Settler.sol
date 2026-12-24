// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A vault whose withdrawal settles the deposits made since the last one, as real vaults pay out
/// what is due first. One that was measured before a deposit costs more after it.
contract Settler {
    /// The deposits made, how many of them were settled, and in how many times.
    uint256 public deposits;
    uint256 public settled;
    uint256 public settlements;

    /// Four lines for each withdrawal: what one costs when nothing is to be settled.
    uint256[] public history;

    event Received(address indexed sender, uint256 value);

    /// Takes ether, and says so: sending it here costs more than to an account without code.
    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    function deposit() external {
        deposits++;
    }

    function withdraw() external {
        if (settled != deposits) {
            settled = deposits;
            settlements++;
        }
        for (uint256 line = 0; line < 4; line++) history.push(block.number);
    }
}
