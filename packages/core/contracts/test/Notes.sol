// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A contract with an anonymous event beside one that is not: four fields in topics, which only an
/// anonymous event can have.
contract Notes {
    event LogNote(
        bytes4 indexed sig,
        address indexed usr,
        bytes32 indexed arg1,
        bytes32 indexed arg2,
        bytes data
    ) anonymous;

    /// It has as many topics as `LogNote`, the hash of its signature among them.
    event Filed(address indexed usr, bytes32 indexed what, uint256 indexed value);

    function file(bytes32 what, uint256 value) external {
        emit LogNote(msg.sig, msg.sender, what, bytes32(value), msg.data);
        emit Filed(msg.sender, what, value);
    }
}
