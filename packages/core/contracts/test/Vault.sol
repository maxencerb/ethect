// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "./ERC20.sol";

/// A small ERC-4626 for tests: one share per asset, and a cap on what it holds.
contract Vault is ERC20 {
    string public constant name = "Test Vault";
    string public constant symbol = "vTEST";

    ERC20 public immutable asset;
    /// The most assets the vault takes, all depositors together.
    uint256 public immutable cap;

    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares
    );

    error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max);
    error ERC4626ExceededMaxWithdraw(address owner, uint256 assets, uint256 max);

    constructor(ERC20 asset_, uint256 cap_) {
        asset = asset_;
        cap = cap_;
    }

    function totalAssets() public view returns (uint256) {
        return asset.balanceOf(address(this));
    }

    function maxDeposit(address) public view returns (uint256) {
        uint256 held = totalAssets();
        return held < cap ? cap - held : 0;
    }

    function maxWithdraw(address owner) public view returns (uint256) {
        return balanceOf[owner];
    }

    /// Takes `assets` from the caller, who approved them, and gives `receiver` as many shares.
    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        uint256 max = maxDeposit(receiver);
        if (assets > max) revert ERC4626ExceededMaxDeposit(receiver, assets, max);
        shares = assets;
        asset.transferFrom(msg.sender, address(this), assets);
        _move(address(0), receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    /// Burns the caller's shares and sends `receiver` as many assets. Only an owner withdraws.
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        uint256 max = msg.sender == owner ? maxWithdraw(owner) : 0;
        if (assets > max) revert ERC4626ExceededMaxWithdraw(owner, assets, max);
        shares = assets;
        _burn(owner, shares);
        asset.transfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }
}
