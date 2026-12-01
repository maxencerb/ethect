// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A resolver that keeps its records elsewhere (EIP-3668). It stands for the Universal Resolver
/// in the tests of offchain lookups: asked for a record, it reverts with `OffchainLookup`, and
/// gives what the gateway answered once it is called back.
contract OffchainResolver {
    error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);
    error HttpError(uint16 status, string message);
    error ResolverError(bytes errorData);

    /// One lookup of a batch, as a batch gateway is asked for it.
    struct Query {
        address sender;
        string[] urls;
        bytes data;
    }

    /// The gateways to ask, in order.
    string[] public urls;
    /// How many lookups a read asks for, one after the other. None: the record is kept here.
    uint256 public hops = 1;
    /// Who a lookup says is asking. Zero: this contract, as EIP-3668 requires.
    address public sender;
    /// Whether the lookup is a batch for the gateways the caller names, as the Universal Resolver makes it.
    bool public batched;

    function configure(string[] memory urls_, uint256 hops_, address sender_, bool batched_) external {
        urls = urls_;
        hops = hops_;
        sender = sender_;
        batched = batched_;
    }

    /// Asks the gateways for `data`, a call of a resolver's function. `name` is not read.
    function resolveWithGateways(bytes calldata, bytes calldata data, string[] calldata gateways)
        external
        view
        returns (bytes memory, address)
    {
        // with no lookup to make, every text record is "onchain"
        if (hops == 0) return (abi.encode("onchain"), address(this));
        if (batched) {
            Query[] memory queries = new Query[](1);
            queries[0] = Query(address(this), urls, data);
            // query((address,string[],bytes)[]), of a batch gateway
            bytes memory batch = abi.encodeWithSelector(0xa780bab6, queries);
            revert OffchainLookup(address(this), gateways, batch, this.batchCallback.selector, "");
        }
        _lookup(data, hops);
    }

    /// What the gateway answered is the record, unless more lookups are left: then it is what the next asks.
    function resolveCallback(bytes calldata response, bytes calldata extraData)
        external
        view
        returns (bytes memory, address)
    {
        uint256 left = abi.decode(extraData, (uint256));
        if (left > 0) _lookup(response, left);
        return (response, address(this));
    }

    /// The answer of a batch of one. A query that failed is reported as the Universal Resolver reports it.
    function batchCallback(bytes calldata response, bytes calldata) external view returns (bytes memory, address) {
        (bool[] memory failures, bytes[] memory responses) = abi.decode(response, (bool[], bytes[]));
        bytes memory answer = responses[0];
        if (failures[0]) {
            if (bytes4(answer) != HttpError.selector) revert ResolverError(answer);
            assembly {
                revert(add(answer, 32), mload(answer))
            }
        }
        return (answer, address(this));
    }

    function _lookup(bytes memory callData, uint256 left) internal view {
        address from = sender == address(0) ? address(this) : sender;
        revert OffchainLookup(from, urls, callData, this.resolveCallback.selector, abi.encode(left - 1));
    }
}
