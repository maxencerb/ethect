// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Token} from "./Token.sol";

/// The part of ERC-4626 that writes the events an indexer reads: one share for one asset.
contract Vault is Token {
    Token public immutable asset;

    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares
    );

    error ERC4626ExceededMaxWithdraw(address owner, uint256 assets, uint256 max);

    constructor(Token asset_, string memory name_, string memory symbol_)
        Token(name_, symbol_, asset_.decimals())
    {
        asset = asset_;
    }

    /// Shares come from a deposit alone.
    function mint(address, uint256) external pure override {
        revert("use deposit");
    }

    function totalAssets() external view returns (uint256) {
        return asset.balanceOf(address(this));
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        shares = assets;
        asset.transferFrom(msg.sender, address(this), assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    /// Only the owner withdraws.
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        uint256 max = msg.sender == owner ? balanceOf[owner] : 0;
        if (assets > max) revert ERC4626ExceededMaxWithdraw(owner, assets, max);
        shares = assets;
        _burn(owner, shares);
        asset.transfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }
}
