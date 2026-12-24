// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

struct Market {
    uint128 totalSupplyAssets;
    uint128 totalSupplyShares;
    uint128 totalBorrowAssets;
    uint128 totalBorrowShares;
    uint128 lastUpdate;
    uint128 fee;
}

struct Position {
    uint256 supplyShares;
    uint128 borrowShares;
    uint128 collateral;
}

/// What an app reads of Morpho to compute a rate: its markets and who supplied them, with the ABI of
/// the real one. Written for the examples: it lends nothing, and anyone sets a market.
contract Morpho {
    mapping(bytes32 id => MarketParams) public idToMarketParams;
    mapping(bytes32 id => Market) public market;
    mapping(bytes32 id => mapping(address user => Position)) public position;

    function setMarket(MarketParams calldata params, Market calldata state) external returns (bytes32 id) {
        id = keccak256(abi.encode(params));
        idToMarketParams[id] = params;
        market[id] = state;
    }

    function setSupplyShares(bytes32 id, address user, uint256 shares) external {
        position[id][user].supplyShares = shares;
    }
}

/// The interest rate model of the markets above: one rate, whatever is borrowed.
contract FlatIrm {
    /// 6% a year, per second and in 18 decimals.
    uint256 public constant RATE = 0.06e18 / uint256(365 days);

    function borrowRateView(MarketParams memory, Market memory) external pure returns (uint256) {
        return RATE;
    }
}
