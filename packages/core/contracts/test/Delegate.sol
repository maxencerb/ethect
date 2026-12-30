// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Code for an account that delegates to it (EIP-7702). Another key signs for the account
/// (ERC-1271), and whoever calls first says which: a fixture, with nothing that guards it.
contract Delegate {
    address public signer;

    error AlreadySet(address signer);

    function initialize(address signer_) external {
        if (signer != address(0)) revert AlreadySet(signer);
        signer = signer_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) return 0xffffffff;
        address by = ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64]));
        return by != address(0) && by == signer ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}
