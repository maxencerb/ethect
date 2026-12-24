// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// The account of the Safe that `TestSafe` plays, on a test node. It counts no signature: the page of
/// the test does, and whoever calls `execute` is obeyed. What a program sees of a Safe on its chain
/// is there: it is a contract, its calls come from it, it says who owns it and what it has signed,
/// it counts its transactions, and it tells of each execution.
contract TestSafe {
    string public constant VERSION = "1.4.1";

    /// Calls that ran, all of them.
    event ExecutionSuccess(bytes32 indexed txHash, uint256 payment);
    /// Calls of which one failed: nothing of them is kept, and the transaction succeeds.
    event ExecutionFailure(bytes32 indexed txHash, uint256 payment);

    // The test writes all but the nonce in storage, by the order they are in here.

    /// The hash of the signature of each digest the owners signed.
    mapping(bytes32 digest => bytes32) private signatures;
    /// How many transactions the Safe has executed.
    uint256 public nonce;
    uint256 public getThreshold;
    address[] private owners;
    /// Not zero for a transaction an owner approved on chain.
    mapping(address owner => mapping(bytes32 txHash => uint256)) public approvedHashes;

    receive() external payable {}

    /// Runs calls as the Safe: [to (20) | value (32) | length (4) | data]*. When one fails, the
    /// whole transaction reverts with what it reverted with, or succeeds when `keep` says so.
    function execute(bytes32 txHash, bytes calldata calls, bool keep) external {
        (bool ok, bytes memory answer) = address(this).call(abi.encodeCall(this.run, (calls)));
        if (!ok && !keep) {
            assembly {
                revert(add(answer, 32), mload(answer))
            }
        }
        nonce++;
        if (ok) emit ExecutionSuccess(txHash, 0);
        else emit ExecutionFailure(txHash, 0);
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

    function getOwners() external view returns (address[] memory) {
        return owners;
    }

    /// It has no module: the list ends where it starts.
    function getModulesPaginated(address, uint256) external pure returns (address[] memory, address) {
        return (new address[](0), address(1));
    }

    /// The words of the storage from a slot on, which say that it has no guard and no fallback handler.
    function getStorageAt(uint256 slot, uint256 length) external view returns (bytes memory words) {
        words = new bytes(length * 32);
        for (uint256 at = 0; at < length; at++) {
            assembly {
                mstore(add(add(words, 32), mul(at, 32)), sload(add(slot, at)))
            }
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
