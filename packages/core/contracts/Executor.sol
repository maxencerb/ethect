// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Placed at the sender's address by a state override, for one eth_call.
/// calldata: [to (20) | value (32) | length (4) | data]*
/// returns:  [success (1) | gas used (8) | length (4) | return data]*, stopping after the first failure
contract Executor {
    fallback() external payable {
        assembly {
            // Someone else calling in: a contract asking the sender something, as it would an account.
            if iszero(eq(caller(), address())) {
                let selector := shr(224, calldataload(0))
                // A token asking whether we accept it (ERC-721, ERC-1155): yes, with its selector.
                if or(eq(selector, 0x150b7a02), or(eq(selector, 0xf23a6e61), eq(selector, 0xbc197c81))) {
                    mstore(0, shl(224, selector))
                    return(0, 32)
                }
                // isValidSignature(bytes32,bytes): valid when the signature is the sender's own,
                // which is what the asker would have checked had the sender no code.
                if eq(selector, 0x1626ba7e) {
                    let signature := add(4, calldataload(36))
                    if eq(calldataload(signature), 65) {
                        mstore(0, calldataload(4))
                        mstore(32, byte(0, calldataload(add(signature, 96))))
                        mstore(64, calldataload(add(signature, 32)))
                        mstore(96, calldataload(add(signature, 64)))
                        let recovered := staticcall(gas(), 1, 0, 128, 0, 32)
                        if and(recovered, and(eq(returndatasize(), 32), eq(mload(0), address()))) {
                            mstore(0, shl(224, 0x1626ba7e))
                            return(0, 32)
                        }
                    }
                    mstore(0, shl(224, 0xffffffff))
                    return(0, 32)
                }
                // Anything else: an account with no code answers nothing.
                return(0, 0)
            }
            let out := mload(0x40)
            let ptr := out
            let i := 0
            for {} lt(i, calldatasize()) {} {
                let len := shr(224, calldataload(add(i, 52)))
                let input := add(ptr, 0x40)
                calldatacopy(input, add(i, 56), len)
                let before := gas()
                let ok := call(gas(), shr(96, calldataload(i)), calldataload(add(i, 20)), input, len, 0, 0)
                let used := sub(before, gas())
                mstore8(ptr, ok)
                mstore(add(ptr, 1), shl(192, used))
                mstore(add(ptr, 9), shl(224, returndatasize()))
                returndatacopy(add(ptr, 13), 0, returndatasize())
                ptr := add(ptr, add(13, returndatasize()))
                i := add(i, add(56, len))
                if iszero(ok) { break }
            }
            return(out, sub(ptr, out))
        }
    }
}
