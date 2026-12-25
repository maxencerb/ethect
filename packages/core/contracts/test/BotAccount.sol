// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MyAccount} from "./MyAccount.sol";

/// A second key spends up to a limit each day. The slot is that of
/// `cast index-erc7201 my-app.BotAccount`: no other contract writes there.
contract BotAccount is MyAccount layout at 0xe4a133299be63ee2ba186442b5f595b53ba9c4cc9105b812ace2c82e646a8f00 {
    error OnlyTheAccount();
    error OverTheLimit(uint256 left);

    /// By key and token, and what was spent by day too.
    mapping(address => mapping(IERC20 => uint256)) public perDay;
    mapping(address => mapping(IERC20 => mapping(uint256 => uint256))) spent;

    /// The account itself gives a limit. Zero takes it back.
    function limit(address key, IERC20 token, uint256 amount) external {
        if (msg.sender != address(this)) revert OnlyTheAccount();
        perDay[key][token] = amount;
    }

    /// The key that calls spends from the account.
    function spend(IERC20 token, address to, uint256 amount) external {
        uint256 most = perDay[msg.sender][token];
        uint256 day = block.timestamp / 1 days;
        uint256 used = spent[msg.sender][token][day];
        uint256 left = most > used ? most - used : 0;
        if (most == 0 || amount > left) revert OverTheLimit(left);
        spent[msg.sender][token][day] = used + amount;
        SafeERC20.safeTransfer(token, to, amount);
    }
}
