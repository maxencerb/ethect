// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A contract whose constructor asks who it is: where it is put, who runs it, and who sent the
/// transaction. Each is another one when its code is run any other way than it is deployed.
contract Hook {
    error WrongAddress(address at);
    error WrongOrigin(address origin);
    error WrongSender(address sender);
    error ManagerIsZero();

    /// `last` is what the last half byte of its address has to be, as a hook says in its address
    /// what it does.
    constructor(uint8 last, address origin, address sender, address manager) payable {
        if (uint160(address(this)) & 0x0f != last) revert WrongAddress(address(this));
        if (tx.origin != origin) revert WrongOrigin(tx.origin);
        if (msg.sender != sender) revert WrongSender(msg.sender);
        if (manager == address(0)) revert ManagerIsZero();
    }
}
