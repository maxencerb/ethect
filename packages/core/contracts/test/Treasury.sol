// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Probe} from "./Probe.sol";

/// A contract whose constructor does what constructors do: it takes arguments of several types and
/// ether, reads another contract, and refuses what it is given with errors of its own.
contract Treasury {
    string public name;
    address public owner;
    uint256 public cap;
    /// Who ran the constructor: an account, or a factory.
    address public deployer;

    error CapIsZero();
    error CapTooHigh(uint256 cap, uint256 most);
    error AboveCap(uint256 sent, uint256 cap);

    /// `most` is where the highest cap is written. Without one, any cap will do.
    constructor(string memory name_, address owner_, uint256 cap_, Probe most) payable {
        if (cap_ == 0) revert CapIsZero();
        if (address(most) != address(0) && cap_ > most.value()) revert CapTooHigh(cap_, most.value());
        if (msg.value > cap_) revert AboveCap(msg.value, cap_);
        name = name_;
        owner = owner_;
        cap = cap_;
        deployer = msg.sender;
    }

    function raise(uint256 to) external {
        cap = to;
    }
}
