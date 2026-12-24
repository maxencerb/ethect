// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A token as USDT is: `transfer`, `approve` and `transferFrom` return nothing where ERC-20 says
/// `bool`, it reverts with no data, and an allowance goes from one amount to another through 0.
contract Silent {
    mapping(address account => uint256) public balanceOf;
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    function mint(address to, uint256 value) external {
        balanceOf[to] += value;
    }

    function transfer(address to, uint256 value) external {
        _move(msg.sender, to, value);
    }

    function approve(address spender, uint256 value) external {
        if (value != 0 && allowance[msg.sender][spender] != 0) revert();
        allowance[msg.sender][spender] = value;
    }

    function transferFrom(address from, address to, uint256 value) external {
        if (allowance[from][msg.sender] < value) revert();
        allowance[from][msg.sender] -= value;
        _move(from, to, value);
    }

    function _move(address from, address to, uint256 value) internal {
        if (balanceOf[from] < value) revert();
        balanceOf[from] -= value;
        balanceOf[to] += value;
    }
}
