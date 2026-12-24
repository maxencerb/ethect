// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {BotAccount} from "./BotAccount.sol";
import {MyAccount} from "./MyAccount.sol";

/// The same account, for ERC-4337: the entry point may ask for a batch
/// that the key has signed.
contract GaslessAccount is BotAccount, Account {
    receive() external payable override(MyAccount, Account) {}

    function _erc7821AuthorizedExecutor(address caller, bytes32, bytes calldata) internal view override returns (bool) {
        return caller == address(this) || caller == address(entryPoint());
    }
}
