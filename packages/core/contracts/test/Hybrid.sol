// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A token whose units are also NFTs, as ERC-404 has it: `balanceOf` is an amount with decimals, and
/// `ownerOf` says who has each id. Anyone moves what they like.
contract Hybrid {
    string public constant symbol = "HYB";
    uint8 public constant decimals = 18;

    mapping(address account => uint256) public balanceOf;
    mapping(uint256 tokenId => address) public ownerOf;
    mapping(address owner => mapping(address spender => uint256)) public allowance;
    mapping(uint256 tokenId => address) public getApproved;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /// Allows an id when there is one of that number, and an amount otherwise, with one event for both.
    function approve(address spender, uint256 value) external returns (bool) {
        if (ownerOf[value] == msg.sender) getApproved[value] = spender;
        else allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /// Gives `to` an amount and an id. Logs the id, and the amount too when `both`, with the event of an
    /// ERC-20: the same name and types as the other, and one topic less.
    function give(address to, uint256 tokenId, uint256 value, bool both) external {
        balanceOf[to] += value;
        ownerOf[tokenId] = to;
        emit Transfer(address(0), to, tokenId);
        bytes32 topic = Transfer.selector;
        if (both) {
            assembly {
                mstore(0, value)
                log3(0, 32, topic, 0, to)
            }
        }
    }
}
