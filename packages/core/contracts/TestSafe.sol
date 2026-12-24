// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// The account of the Safe that `TestSafe` plays, on a test node. It counts no owner and checks
/// no signature: the page of the test does, and whoever calls `execute` is obeyed. What a program
/// sees of a Safe on its chain is there: it is a contract, its calls come from it, it says
/// what it has signed, and it tells of each execution.
contract TestSafe {
    /// Calls that ran, all of them.
    event ExecutionSuccess(bytes32 indexed txHash, uint256 payment);
    /// Calls of which one failed: nothing of them is kept, and the transaction succeeds.
    event ExecutionFailure(bytes32 indexed txHash, uint256 payment);

    /// The hash of the signature of each digest the owners signed. The test writes it in storage.
    mapping(bytes32 digest => bytes32) private signatures;

    receive() external payable {}

    /// Runs calls as the Safe: [to (20) | value (32) | length (4) | data]*. When one fails, the
    /// whole transaction reverts with what it reverted with, or succeeds when `keep` says so.
    function execute(bytes32 txHash, bytes calldata calls, bool keep) external {
        (bool ok, bytes memory answer) = address(this).call(abi.encodeCall(this.run, (calls)));
        if (ok) {
            emit ExecutionSuccess(txHash, 0);
        } else if (keep) {
            emit ExecutionFailure(txHash, 0);
        } else {
            assembly {
                revert(add(answer, 32), mload(answer))
            }
        }
    }

    /// The calls, one after the other: in a call of its own, so that a failure undoes them all.
    function run(bytes calldata calls) external {
        require(msg.sender == address(this));
        for (uint256 at = 0; at < calls.length;) {
            address to = address(bytes20(calls[at:at + 20]));
            uint256 value = uint256(bytes32(calls[at + 20:at + 52]));
            uint256 length = uint32(bytes4(calls[at + 52:at + 56]));
            (bool ok, bytes memory answer) = to.call{value: value}(calls[at + 56:at + 56 + length]);
            if (!ok) {
                assembly {
                    revert(add(answer, 32), mload(answer))
                }
            }
            at += 56 + length;
        }
    }

    /// ERC-1271: whether the owners signed this digest, with this signature.
    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        return signatures[digest] == keccak256(signature) ? this.isValidSignature.selector : bytes4(0xffffffff);
    }

    /// A token asking whether the account takes it (ERC-721, ERC-1155): yes, with its selector.
    fallback(bytes calldata input) external returns (bytes memory) {
        bytes4 selector = bytes4(input);
        bool asked = selector == 0x150b7a02 || selector == 0xf23a6e61 || selector == 0xbc197c81;
        return asked ? abi.encode(selector) : bytes("");
    }
}
