// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Placed at an address nobody has by a state override, for the length of one eth_simulateV1. It
/// is called before the calls that are simulated and after them, and reads what an account holds.
/// Nothing it calls can change the state: a token whose `balanceOf` writes fails instead.
/// calldata: [to (20) | gas (32) | length (4) | data]*, as the executor's, each with the most gas
///           it may use. It reverts when it has not that much left to give: a read that failed for
///           want of gas would look like one that found nothing
/// returns:  [success (1) | gas used (8) | length (4) | return data]*, one per read
///
/// A list is 56 bytes at least. Called with one word, an address, it returns the ether it holds.
contract Reader {
    /// The most bytes kept of an answer: a symbol fits, and a token cannot make the answer huge.
    uint256 private constant KEPT = 1024;

    fallback() external {
        assembly {
            if eq(calldatasize(), 32) {
                mstore(0, balance(calldataload(0)))
                return(0, 32)
            }
            let out := mload(0x40)
            let ptr := out
            for { let i := 0 } lt(i, calldatasize()) {} {
                let len := shr(224, calldataload(add(i, 52)))
                let input := add(ptr, 0x40)
                calldatacopy(input, add(i, 56), len)
                // a call is given 63/64 of what there is at most, whatever it asks for
                let most := calldataload(add(i, 20))
                if lt(gas(), add(add(most, shr(5, most)), 5000)) { revert(0, 0) }
                let before := gas()
                let ok := staticcall(most, shr(96, calldataload(i)), input, len, 0, 0)
                let used := sub(before, gas())
                let size := returndatasize()
                if gt(size, KEPT) { size := KEPT }
                mstore8(ptr, ok)
                mstore(add(ptr, 1), shl(192, used))
                mstore(add(ptr, 9), shl(224, size))
                returndatacopy(add(ptr, 13), 0, size)
                ptr := add(ptr, add(13, size))
                i := add(i, add(56, len))
            }
            return(out, sub(ptr, out))
        }
    }
}
