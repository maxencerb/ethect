// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A token that keeps a tenth of what is transferred, and whose `Transfer` says the whole of it: what
/// an account got is read from its balance alone.
contract Taxed {
    string public constant symbol = "TAX";
    uint8 public constant decimals = 6;

    mapping(address account => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 value) external {
        balanceOf[to] += value;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value - value / 10;
        emit Transfer(msg.sender, to, value);
        return true;
    }
}
