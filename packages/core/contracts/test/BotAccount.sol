// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SlotDerivation} from "@openzeppelin/contracts/utils/SlotDerivation.sol";
import {MyAccount} from "./MyAccount.sol";

/// An account with a second key, that may spend so much of a token each day.
contract BotAccount is MyAccount {
    using SafeERC20 for IERC20;

    struct Limit {
        uint256 perDay;
        uint256 spent;
        uint256 day;
    }

    /// @custom:storage-location erc7201:my-app.BotAccount.limits
    struct Limits {
        mapping(address key => mapping(IERC20 token => Limit)) byKey;
    }

    event Limited(address indexed key, IERC20 indexed token, uint256 perDay);

    error OnlyTheAccount();
    error NoLimit(address key);
    error OverTheLimit(uint256 left);

    /// Lets a key spend up to `perDay` of a token each day. Zero takes it back.
    function limit(address key, IERC20 token, uint256 perDay) external {
        if (msg.sender != address(this)) revert OnlyTheAccount();
        _limits().byKey[key][token].perDay = perDay;
        emit Limited(key, token, perDay);
    }

    /// What the key may still spend today.
    function left(address key, IERC20 token) public view returns (uint256) {
        Limit storage its = _limits().byKey[key][token];
        uint256 spent = its.day == _today() ? its.spent : 0;
        return its.perDay > spent ? its.perDay - spent : 0;
    }

    /// The key that calls sends `amount` of the account's tokens.
    function spend(IERC20 token, address to, uint256 amount) external {
        Limit storage its = _limits().byKey[msg.sender][token];
        if (its.perDay == 0) revert NoLimit(msg.sender);
        uint256 most = left(msg.sender, token);
        if (amount > most) revert OverTheLimit(most);
        if (its.day != _today()) (its.day, its.spent) = (_today(), 0);
        its.spent += amount;
        token.safeTransfer(to, amount);
    }

    /// Days since 1970: a new one begins at midnight, UTC.
    function _today() private view returns (uint256) {
        return block.timestamp / 1 days;
    }

    /// A place of its own in the storage of the account (ERC-7201), whatever ran there before.
    function _limits() private pure returns (Limits storage $) {
        bytes32 slot = SlotDerivation.erc7201Slot("my-app.BotAccount.limits");
        assembly ("memory-safe") {
            $.slot := slot
        }
    }
}
