// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IToken {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

interface IOracle {
    function price() external view returns (uint256);
}

struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

/// A lending market with the ABI of Morpho, for a local chain: what a liquidation needs, and
/// nothing else. There is no interest, no fee, no authorization and no callback.
contract Morpho {
    struct Position {
        uint256 supplyShares;
        uint128 borrowShares;
        uint128 collateral;
    }

    struct Market {
        uint128 totalSupplyAssets;
        uint128 totalSupplyShares;
        uint128 totalBorrowAssets;
        uint128 totalBorrowShares;
        uint128 lastUpdate;
        uint128 fee;
    }

    uint256 private constant WAD = 1e18;
    uint256 private constant ORACLE_SCALE = 1e36;
    uint256 private constant VIRTUAL_SHARES = 1e6;
    uint256 private constant VIRTUAL_ASSETS = 1;

    mapping(bytes32 id => mapping(address user => Position)) public position;
    mapping(bytes32 id => Market) public market;
    mapping(bytes32 id => MarketParams) public idToMarketParams;

    event CreateMarket(bytes32 indexed id, MarketParams marketParams);
    event Borrow(
        bytes32 indexed id,
        address caller,
        address indexed onBehalf,
        address indexed receiver,
        uint256 assets,
        uint256 shares
    );
    event Liquidate(
        bytes32 indexed id,
        address indexed caller,
        address indexed borrower,
        uint256 repaidAssets,
        uint256 repaidShares,
        uint256 seizedAssets,
        uint256 badDebtAssets,
        uint256 badDebtShares
    );

    function createMarket(MarketParams memory params) external {
        bytes32 id = _id(params);
        require(market[id].lastUpdate == 0, "market already created");
        market[id].lastUpdate = uint128(block.timestamp);
        idToMarketParams[id] = params;
        emit CreateMarket(id, params);
    }

    function supply(MarketParams memory params, uint256 assets, uint256, address onBehalf, bytes calldata)
        external
        returns (uint256, uint256 shares)
    {
        bytes32 id = _created(params);
        Market storage m = market[id];
        shares = assets * (m.totalSupplyShares + VIRTUAL_SHARES) / (m.totalSupplyAssets + VIRTUAL_ASSETS);
        position[id][onBehalf].supplyShares += shares;
        m.totalSupplyShares += uint128(shares);
        m.totalSupplyAssets += uint128(assets);
        IToken(params.loanToken).transferFrom(msg.sender, address(this), assets);
        return (assets, shares);
    }

    function supplyCollateral(MarketParams memory params, uint256 assets, address onBehalf, bytes calldata) external {
        position[_created(params)][onBehalf].collateral += uint128(assets);
        IToken(params.collateralToken).transferFrom(msg.sender, address(this), assets);
    }

    function borrow(MarketParams memory params, uint256 assets, uint256, address onBehalf, address receiver)
        external
        returns (uint256, uint256 shares)
    {
        require(msg.sender == onBehalf, "unauthorized");
        bytes32 id = _created(params);
        Market storage m = market[id];
        shares = _divUp(assets * (m.totalBorrowShares + VIRTUAL_SHARES), m.totalBorrowAssets + VIRTUAL_ASSETS);
        position[id][onBehalf].borrowShares += uint128(shares);
        m.totalBorrowShares += uint128(shares);
        m.totalBorrowAssets += uint128(assets);
        require(_healthy(params, id, onBehalf, IOracle(params.oracle).price()), "insufficient collateral");
        require(m.totalBorrowAssets <= m.totalSupplyAssets, "insufficient liquidity");
        emit Borrow(id, msg.sender, onBehalf, receiver, assets, shares);
        IToken(params.loanToken).transfer(receiver, assets);
        return (assets, shares);
    }

    /// Seizes `seizedAssets` of collateral, or repays `repaidShares` of debt: one of them is zero.
    function liquidate(
        MarketParams memory params,
        address borrower,
        uint256 seizedAssets,
        uint256 repaidShares,
        bytes calldata
    ) external returns (uint256, uint256) {
        bytes32 id = _created(params);
        require((seizedAssets == 0) != (repaidShares == 0), "inconsistent input");
        uint256 price = IOracle(params.oracle).price();
        require(!_healthy(params, id, borrower, price), "position is healthy");

        Market storage m = market[id];
        uint256 incentive = _incentive(params.lltv);
        if (seizedAssets > 0) {
            uint256 quoted = _divUp(_divUp(seizedAssets * price, ORACLE_SCALE) * WAD, incentive);
            repaidShares =
                _divUp(quoted * (m.totalBorrowShares + VIRTUAL_SHARES), m.totalBorrowAssets + VIRTUAL_ASSETS);
        } else {
            uint256 assets =
                repaidShares * (m.totalBorrowAssets + VIRTUAL_ASSETS) / (m.totalBorrowShares + VIRTUAL_SHARES);
            seizedAssets = assets * incentive / WAD * ORACLE_SCALE / price;
        }
        uint256 repaidAssets = _toAssetsUp(repaidShares, m);

        Position storage p = position[id][borrower];
        p.borrowShares -= uint128(repaidShares);
        p.collateral -= uint128(seizedAssets);
        m.totalBorrowShares -= uint128(repaidShares);
        m.totalBorrowAssets = uint128(_minus(m.totalBorrowAssets, repaidAssets));

        uint256 badDebtShares;
        uint256 badDebtAssets;
        if (p.collateral == 0) {
            badDebtShares = p.borrowShares;
            badDebtAssets = _min(m.totalBorrowAssets, _toAssetsUp(badDebtShares, m));
            m.totalBorrowAssets -= uint128(badDebtAssets);
            m.totalSupplyAssets -= uint128(badDebtAssets);
            m.totalBorrowShares -= uint128(badDebtShares);
            p.borrowShares = 0;
        }

        IToken(params.collateralToken).transfer(msg.sender, seizedAssets);
        emit Liquidate(
            id, msg.sender, borrower, repaidAssets, repaidShares, seizedAssets, badDebtAssets, badDebtShares
        );
        IToken(params.loanToken).transferFrom(msg.sender, address(this), repaidAssets);
        return (seizedAssets, repaidAssets);
    }

    function _id(MarketParams memory params) private pure returns (bytes32) {
        return keccak256(abi.encode(params));
    }

    function _created(MarketParams memory params) private view returns (bytes32 id) {
        id = _id(params);
        require(market[id].lastUpdate != 0, "market not created");
    }

    function _healthy(MarketParams memory params, bytes32 id, address user, uint256 price)
        private
        view
        returns (bool)
    {
        Position storage p = position[id][user];
        if (p.borrowShares == 0) return true;
        uint256 borrowed = _toAssetsUp(p.borrowShares, market[id]);
        return uint256(p.collateral) * price / ORACLE_SCALE * params.lltv / WAD >= borrowed;
    }

    /// 15% at most: the lower the LLTV, the more a liquidator is given.
    function _incentive(uint256 lltv) private pure returns (uint256) {
        return _min(1.15e18, WAD * WAD / (WAD - 0.3e18 * (WAD - lltv) / WAD));
    }

    function _toAssetsUp(uint256 shares, Market storage m) private view returns (uint256) {
        return _divUp(shares * (m.totalBorrowAssets + VIRTUAL_ASSETS), m.totalBorrowShares + VIRTUAL_SHARES);
    }

    function _divUp(uint256 a, uint256 b) private pure returns (uint256) {
        return (a + b - 1) / b;
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    function _minus(uint256 a, uint256 b) private pure returns (uint256) {
        return a > b ? a - b : 0;
    }
}
