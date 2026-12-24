// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Prices kept on a server (EIP-3668), each signed by a key this contract knows: it takes an
/// answer only when the key signed it for this contract and for the price that was asked for.
contract Prices {
    error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);
    /// The key did not sign this price for this id.
    error NotSigned(bytes32 id);

    address public signer;
    string[] public urls;

    function configure(address signer_, string[] memory urls_) external {
        signer = signer_;
        urls = urls_;
    }

    /// The price of an id: it asks a server for it, and `priceCallback` checks the answer.
    function priceOf(bytes32 id) external view returns (uint256) {
        _ask(id, this.priceCallback.selector, abi.encode(id));
    }

    /// The same, for the account that asks: the call back has to come from it too.
    function priceForMe(bytes32 id) external view returns (uint256) {
        _ask(id, this.mineCallback.selector, abi.encode(id, msg.sender));
    }

    /// `response` is the price and its signature.
    function priceCallback(bytes calldata response, bytes calldata extraData) external view returns (uint256) {
        return _checked(response, abi.decode(extraData, (bytes32)));
    }

    function mineCallback(bytes calldata response, bytes calldata extraData) external view returns (uint256) {
        (bytes32 id, address asked) = abi.decode(extraData, (bytes32, address));
        require(asked == msg.sender, "asked by another account");
        return _checked(response, id);
    }

    function _ask(bytes32 id, bytes4 callbackFunction, bytes memory extraData) internal view {
        revert OffchainLookup(address(this), urls, abi.encode(id), callbackFunction, extraData);
    }

    function _checked(bytes calldata response, bytes32 id) internal view returns (uint256) {
        (uint256 price, uint8 v, bytes32 r, bytes32 s) = abi.decode(response, (uint256, uint8, bytes32, bytes32));
        address by = ecrecover(keccak256(abi.encode(address(this), id, price)), v, r, s);
        if (by == address(0) || by != signer) revert NotSigned(id);
        return price;
    }
}
