// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A token without a name, a symbol or decimals: the standard says they are optional.
contract NamelessToken {
    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 value) external {
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }
}

/// A token whose symbol is 32 bytes, as MKR's, and that does not answer balances while it is paused.
contract PausedToken {
    bytes32 public constant symbol = "PAUSED";
    uint8 public constant decimals = 18;

    function balanceOf(address) external pure returns (uint256) {
        revert("paused");
    }
}
