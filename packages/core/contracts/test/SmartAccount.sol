// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A small contract account for tests. It says a signature is its own when the key of its owner
/// made it (ERC-1271), and it reverts on bytes that are no signature of a key.
contract SmartAccount {
    address public owner;

    error NotASignature(uint256 length);

    constructor(address owner_) {
        owner = owner_;
    }

    /// Hands the account to another key. Anyone can: it is a fixture, and this is how a test
    /// has an account that is deployed and not yet ready for a signature.
    function setOwner(address owner_) external {
        owner = owner_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) revert NotASignature(signature.length);
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        return ecrecover(hash, v, r, s) == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// Deploys accounts at addresses known before they exist (CREATE2): what a signature of an
/// account that is not deployed yet names, so that it can be checked (ERC-6492).
contract SmartAccountFactory {
    function deploy(address owner, bytes32 salt) external returns (SmartAccount) {
        return new SmartAccount{salt: salt}(owner);
    }

    function addressOf(address owner, bytes32 salt) external view returns (address) {
        bytes32 code = keccak256(abi.encodePacked(type(SmartAccount).creationCode, abi.encode(owner)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, code)))));
    }
}
