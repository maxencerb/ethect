// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// USDbC, what the bridge of Base gives for USDC: a token of 6 decimals that only the bridge mints
/// and burns. Written for the example, with what the bridge and an app call.
contract UsdBaseCoin {
    string public constant name = "USD Base Coin";
    string public constant symbol = "USDbC";
    uint8 public constant decimals = 6;
    address public constant bridge = 0x4200000000000000000000000000000000000010;
    address public constant remoteToken = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;

    uint256 public totalSupply;
    mapping(address owner => uint256) public balanceOf;
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    modifier onlyBridge() {
        require(msg.sender == bridge, "only the bridge");
        _;
    }

    /// ERC-165, and the interface by which the bridge knows its tokens: `remoteToken`, `mint`, `burn`.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0xec4fc8e3;
    }

    function mint(address to, uint256 amount) external onlyBridge {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function burn(address from, uint256 amount) external onlyBridge {
        balanceOf[from] -= amount;
        totalSupply -= amount;
        emit Transfer(from, address(0), amount);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        return move(msg.sender, to, value);
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        allowance[from][msg.sender] -= value;
        return move(from, to, value);
    }

    function move(address from, address to, uint256 value) private returns (bool) {
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
        return true;
    }
}
