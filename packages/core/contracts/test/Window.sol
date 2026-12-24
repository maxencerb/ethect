// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A contract that looks at the block it runs in, as an auction, a vesting or a deadline does: for
/// tests of a transaction that reverted, run again, and of a block that is pretended.
contract Window {
    /// The block and the price a call saw.
    error Closed(
        uint256 number,
        uint256 time,
        uint256 baseFee,
        address recipient,
        uint256 randomness,
        uint256 gasLimit,
        uint256 price
    );
    error Taken();

    /// What came before.
    uint256 public entered;

    function look() external view returns (uint256 number, uint256 time) {
        return (block.number, block.timestamp);
    }

    /// Reverts in a block of this time, and passes in any other.
    function enter(uint256 closedAt) external {
        if (block.timestamp == closedAt) {
            revert Closed(
                block.number,
                block.timestamp,
                block.basefee,
                block.coinbase,
                block.prevrandao,
                block.gaslimit,
                tx.gasprice
            );
        }
        entered++;
    }

    /// Reverts for everyone but the first.
    function enterFirst() external {
        if (entered != 0) revert Taken();
        entered++;
    }

    /// Uses all the gas it is given.
    function burn() external pure {
        assembly {
            invalid()
        }
    }

    /// Reverts with no data.
    function refuse() external pure {
        revert();
    }
}
