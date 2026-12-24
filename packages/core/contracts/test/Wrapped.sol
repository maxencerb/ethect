// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Ether as a token, as WETH is: a deposit has an event of its own, and no `Transfer`. Its symbol is
/// 32 bytes, as in tokens older than the standard.
contract Wrapped {
    bytes32 public constant symbol = "WRAP";
    uint8 public constant decimals = 18;

    mapping(address account => uint256) public balanceOf;

    event Deposit(address indexed to, uint256 value);
    event Transfer(address indexed from, address indexed to, uint256 value);

    /// The caller gives ether, and `to` gets the token.
    function deposit(address to) external payable {
        balanceOf[to] += msg.value;
        emit Deposit(to, msg.value);
    }

    /// Takes the caller's tokens, and gives ether back.
    function sell(uint256 value) external {
        balanceOf[msg.sender] -= value;
        emit Transfer(msg.sender, address(0), value);
        (bool sent,) = msg.sender.call{value: value}("");
        require(sent);
    }
}

/// Calls a token for somebody: it is not the target of their call.
contract Desk {
    function buy(Wrapped token) external payable {
        token.deposit{value: msg.value}(msg.sender);
    }

    /// Mints 50 of a token. {Taxed} logs nothing of it.
    function grant(address token) external {
        (bool ok,) = token.call(abi.encodeWithSignature("mint(address,uint256)", msg.sender, 50));
        require(ok);
    }
}
