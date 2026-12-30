// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A contract that takes signed orders (EIP-712) and publishes its domain (ERC-5267). Its domain has
/// no version until it is upgraded. `lie` makes it answer another domain than its own.
contract Orders {
    struct Item {
        address token;
        uint256 amount;
    }

    struct Order {
        address maker;
        Item[] items;
    }

    struct Answer {
        bytes1 fields;
        string name;
        string version;
        uint256 chainId;
        address verifyingContract;
        bytes32 salt;
        uint256[] extensions;
    }

    bytes32 public constant ITEM_TYPEHASH = keccak256("Item(address token,uint256 amount)");
    bytes32 public constant ORDER_TYPEHASH =
        keccak256("Order(address maker,Item[] items)Item(address token,uint256 amount)");

    bool public upgraded;
    bool lies;
    Answer lied;

    function upgrade() external {
        upgraded = true;
    }

    function lie(Answer calldata answer) external {
        lies = true;
        lied = answer;
    }

    function eip712Domain()
        external
        view
        returns (
            bytes1 fields,
            string memory name,
            string memory version,
            uint256 chainId,
            address verifyingContract,
            bytes32 salt,
            uint256[] memory extensions
        )
    {
        if (lies) {
            Answer memory a = lied;
            return (a.fields, a.name, a.version, a.chainId, a.verifyingContract, a.salt, a.extensions);
        }
        // what a field that is not present holds is not specified
        return upgraded
            ? (bytes1(0x0f), "Orders", "2", block.chainid, address(this), bytes32(0), extensions)
            : (bytes1(0x0d), "Orders", "unused", block.chainid, address(this), bytes32(uint256(1)), extensions);
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return upgraded
            ? keccak256(
                abi.encode(
                    keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                    keccak256("Orders"),
                    keccak256("2"),
                    block.chainid,
                    address(this)
                )
            )
            : keccak256(
                abi.encode(
                    keccak256("EIP712Domain(string name,uint256 chainId,address verifyingContract)"),
                    keccak256("Orders"),
                    block.chainid,
                    address(this)
                )
            );
    }

    /// The id of an order.
    function idOf(Order calldata order) public pure returns (bytes32) {
        bytes memory items;
        for (uint256 i; i < order.items.length; i++) {
            items = bytes.concat(
                items, keccak256(abi.encode(ITEM_TYPEHASH, order.items[i].token, order.items[i].amount))
            );
        }
        return keccak256(abi.encode(ORDER_TYPEHASH, order.maker, keccak256(items)));
    }

    /// Whether the maker signed the order, for this contract.
    function isSigned(Order calldata order, bytes32 r, bytes32 s, uint8 v) external view returns (bool) {
        bytes32 digest = keccak256(abi.encodePacked(hex"1901", DOMAIN_SEPARATOR(), idOf(order)));
        return ecrecover(digest, v, r, s) == order.maker;
    }
}
