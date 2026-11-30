// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// What a call looks like from the contract it reaches, and what its caller answers when a
/// contract asks it something: for tests of who sends, of what a sender with code does, and of
/// calls that follow each other.
contract Probe {
    uint256 public value;

    event Set(address indexed sender, uint256 value);

    error Failed(address sender, uint256 value);

    /// Who calls, and who signed the transaction.
    function who() external view returns (address sender, address origin) {
        return (msg.sender, tx.origin);
    }

    /// Writes a value, which the next call sees. Returns the one it replaces.
    function set(uint256 next) external returns (uint256 previous) {
        previous = value;
        value = next;
        emit Set(msg.sender, next);
    }

    /// Always reverts, with a custom error that holds the caller and the value.
    function fail() external view {
        revert Failed(msg.sender, value);
    }

    /// Takes ether. Returns what the call carried.
    function pay() external payable returns (uint256) {
        return msg.value;
    }

    /// Asks the caller the three questions a token asks before it gives one (ERC-721, ERC-1155,
    /// ERC-1155 in batch). Each is true when the caller answered that it takes the token.
    function hook() external returns (bool erc721, bool erc1155, bool erc1155Batch) {
        uint256[] memory none;
        erc721 = _accepts(abi.encodeWithSelector(0x150b7a02, address(this), address(0), 0, ""));
        erc1155 = _accepts(abi.encodeWithSelector(0xf23a6e61, address(this), address(0), 0, 0, ""));
        erc1155Batch = _accepts(abi.encodeWithSelector(0xbc197c81, address(this), address(0), none, none, ""));
    }

    /// Asks the caller whether a signature of `hash` is its own (ERC-1271).
    function signed(bytes32 hash, bytes calldata signature) external view returns (bool) {
        (bool ok, bytes memory answer) = msg.sender.staticcall(abi.encodeWithSelector(0x1626ba7e, hash, signature));
        return ok && answer.length == 32 && abi.decode(answer, (bytes4)) == 0x1626ba7e;
    }

    /// Calls the caller with a selector no standard defines. Returns what came back.
    function poke() external returns (bool ok, bytes memory answer) {
        return msg.sender.call(abi.encodeWithSelector(0xdeadbeef));
    }

    /// Whether the caller answers a question with the selector it was asked with.
    function _accepts(bytes memory question) private returns (bool) {
        (bool ok, bytes memory answer) = msg.sender.call(question);
        return ok && answer.length == 32 && bytes4(answer) == bytes4(question);
    }
}
