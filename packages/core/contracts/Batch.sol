// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// What a wallet that batches runs calls with: code placed at the account's own address for the
/// length of one transaction, which the account sends to itself.
/// calldata: [to (20) | value (32) | length (4) | data]*
/// reverts:  what the call that failed reverted with, as the wallets that batch do. Where the
///           account has ASKED set, the index of that call comes before it: [index (32) | what]
/// It runs the calls in order, each paid from the account's own balance. When one fails the
/// whole transaction reverts, so that nothing of the batch is kept.
contract Batch {
    /// Set in the state an estimate pretends, and never on a chain.
    bytes32 private constant ASKED = "which call failed?";

    fallback(bytes calldata input) external payable returns (bytes memory) {
        if (msg.sender != address(this)) return _asAnAccount(input);
        uint256 at = 0;
        for (uint256 index = 0; at < input.length; index++) {
            address to = address(bytes20(input[at:at + 20]));
            uint256 value = uint256(bytes32(input[at + 20:at + 52]));
            uint256 length = uint32(bytes4(input[at + 52:at + 56]));
            (bool ok, bytes memory answer) = to.call{value: value}(input[at + 56:at + 56 + length]);
            if (!ok) {
                bytes memory reason = _asked() ? abi.encodePacked(index, answer) : answer;
                assembly {
                    revert(add(reason, 32), mload(reason))
                }
            }
            at += 56 + length;
        }
        return "";
    }

    function _asked() private view returns (bool asked) {
        assembly {
            asked := sload(ASKED)
        }
    }

    /// Someone else calling in: a contract asking the account something, as it would a wallet.
    function _asAnAccount(bytes calldata input) private view returns (bytes memory) {
        bytes4 selector = bytes4(input);
        // A token asking whether we accept it (ERC-721, ERC-1155): yes, with its selector.
        if (selector == 0x150b7a02 || selector == 0xf23a6e61 || selector == 0xbc197c81) {
            return abi.encode(selector);
        }
        // isValidSignature(bytes32,bytes): valid when the signature is the account's own.
        if (selector == 0x1626ba7e) {
            (bytes32 hash, bytes memory signature) = abi.decode(input[4:], (bytes32, bytes));
            return abi.encode(_signer(hash, signature) == address(this) ? selector : bytes4(0xffffffff));
        }
        // Anything else: an account with no code answers nothing.
        return "";
    }

    /// Who signed `hash`, or the zero address when `signature` is not one.
    function _signer(bytes32 hash, bytes memory signature) private pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
        return ecrecover(hash, v, r, s);
    }
}
