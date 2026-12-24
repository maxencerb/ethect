// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Answers the two questions an app asks the Universal Resolver of ENS, from a list.
contract Names {
    /// The Universal Resolver's error for a name nobody registered.
    error ResolverNotFound(bytes name);

    /// By the hash of a name as DNS writes it.
    mapping(bytes32 => address) private accounts;
    mapping(address => string) private names;

    function set(string calldata name, bytes calldata dnsName, address account) external {
        accounts[keccak256(dnsName)] = account;
        names[account] = name;
    }

    function resolveWithGateways(bytes calldata name, bytes calldata, string[] calldata)
        external
        view
        returns (bytes memory result, address resolver)
    {
        address account = accounts[keccak256(name)];
        if (account == address(0)) revert ResolverNotFound(name);
        return (abi.encode(account), address(this));
    }

    function reverseWithGateways(bytes calldata account, uint256, string[] calldata)
        external
        view
        returns (string memory name, address resolver, address reverseResolver)
    {
        return (names[address(bytes20(account))], address(this), address(this));
    }
}
