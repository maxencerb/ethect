// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// An account with a batch function of its own, and no library.
contract PlainAccount {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    error OnlyTheAccount();
    error ExecuteError(uint256 index, bytes reason);

    receive() external payable {}

    /// Runs every call, or none of them.
    function executeBatch(Call[] calldata calls) external payable {
        if (msg.sender != address(this)) revert OnlyTheAccount();
        for (uint256 i = 0; i < calls.length; i++) {
            (bool ok, bytes memory reason) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert ExecuteError(i, reason);
        }
    }
}
