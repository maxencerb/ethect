// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// An account of ERC-7821 that anyone may send a batch to, with a signature of its key beside the
/// calls. The signature is over the chain, the account, the number of the batch and the calls.
contract SignedAccount {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    bytes10 private constant PLAIN = 0x01000000000000000000;
    bytes10 private constant SIGNED = 0x01000000000078210001;
    bytes10 private constant BATCHES = 0x01000000000078210002;

    error Unauthorized();
    error UnsupportedExecutionMode();

    /// How many signed batches ran: each signature is good once.
    uint256 public ran;

    receive() external payable {}

    function supportsExecutionMode(bytes32 mode) external pure returns (bool) {
        return bytes10(mode) == PLAIN || bytes10(mode) == SIGNED || bytes10(mode) == BATCHES;
    }

    function execute(bytes32 mode, bytes calldata executionData) external payable {
        if (bytes10(mode) == BATCHES) {
            bytes[] memory batches = abi.decode(executionData, (bytes[]));
            for (uint256 i = 0; i < batches.length; i++) _read(batches[i]);
        } else if (bytes10(mode) == SIGNED) {
            _read(executionData);
        } else if (bytes10(mode) == PLAIN) {
            _run(abi.decode(executionData, (Call[])), "");
        } else {
            revert UnsupportedExecutionMode();
        }
    }

    /// The calls alone start at the byte 32, and with bytes beside them at the byte 64.
    function _read(bytes memory data) private {
        uint256 start = abi.decode(data, (uint256));
        if (start < 64) return _run(abi.decode(data, (Call[])), "");
        (Call[] memory calls, bytes memory opData) = abi.decode(data, (Call[], bytes));
        _run(calls, opData);
    }

    function _run(Call[] memory calls, bytes memory opData) private {
        if (opData.length == 0) {
            if (msg.sender != address(this)) revert Unauthorized();
        } else {
            bytes32 hash = keccak256(abi.encode(block.chainid, address(this), ran++, calls));
            if (_signer(hash, opData) != address(this)) revert Unauthorized();
        }
        for (uint256 i = 0; i < calls.length; i++) {
            (bool ok, bytes memory reason) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) {
                assembly {
                    revert(add(reason, 32), mload(reason))
                }
            }
        }
    }

    /// Who signed the 32 bytes as a message (EIP-191).
    function _signer(bytes32 hash, bytes memory signature) private pure returns (address) {
        if (signature.length != 65) return address(0);
        (bytes32 r, bytes32 s) = abi.decode(signature, (bytes32, bytes32));
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hash));
        return ecrecover(digest, uint8(signature[64]), r, s);
    }
}
