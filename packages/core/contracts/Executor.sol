// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Placed at the sender's address by a state override, for one eth_call that the sender makes
/// to itself. It runs the calls in order: every target sees the sender as `msg.sender` and as
/// `tx.origin`, and value is paid from the sender's own balance.
/// calldata: [to (20) | value (32) | length (4) | data]*
/// returns:  [success (1) | gas used (8) | length (4) | return data]*, stopping after the first failure
///
/// Called by anyone else, it answers as an account with no code would, with two exceptions that
/// such an account is never asked: it takes the tokens of ERC-721 and ERC-1155, and it validates
/// its own signature (ERC-1271).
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
                    let s := calldataload(add(signature, 64))
                    // Only what every such check takes: 65 bytes, and `s` in the lower half of
                    // the curve's order (EIP-2), which the precompile alone does not ask for.
                    if and(
                        eq(calldataload(signature), 65),
                        lt(s, 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a1)
                    ) {
                        mstore(0, calldataload(4))
                        mstore(32, byte(0, calldataload(add(signature, 96))))
                        mstore(64, calldataload(add(signature, 32)))
                        mstore(96, s)
                        // ecrecover answers nothing for what is no signature: 32 bytes are an address.
                        let recovered := staticcall(gas(), 1, 0, 128, 0, 32)
                        if and(recovered, and(eq(returndatasize(), 32), eq(mload(0), address()))) {
                            mstore(0, shl(224, 0x1626ba7e))
                            return(0, 32)
                        }
                    }
                    mstore(0, shl(224, 0xffffffff))
                    return(0, 32)
                }
                // Anything else, ether included: an account with no code takes it and answers nothing.
                return(0, 0)
            }
            let out := mload(0x40)
            let ptr := out
            let i := 0
            for {} lt(i, calldatasize()) {} {
                let to := shr(96, calldataload(i))
                let value := calldataload(add(i, 20))
                let len := shr(224, calldataload(add(i, 52)))
                // A call to the sender itself would run this code again, on bytes that are no list
                // of calls. An account with no code does nothing with a call: it succeeds when the
                // account has the value, and returns nothing.
                let ok := iszero(gt(value, selfbalance()))
                let used := 0
                let size := 0
                if iszero(eq(to, address())) {
                    let input := add(ptr, 0x40)
                    calldatacopy(input, add(i, 56), len)
                    let before := gas()
                    ok := call(gas(), to, value, input, len, 0, 0)
                    used := sub(before, gas())
                    size := returndatasize()
                }
                mstore8(ptr, ok)
                mstore(add(ptr, 1), shl(192, used))
                mstore(add(ptr, 9), shl(224, size))
                returndatacopy(add(ptr, 13), 0, size)
                ptr := add(ptr, add(13, size))
                i := add(i, add(56, len))
                if iszero(ok) { break }
            }
            return(out, sub(ptr, out))
        }
    }
}
