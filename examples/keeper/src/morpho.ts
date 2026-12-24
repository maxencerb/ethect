import { Abi, type Address, type Hash } from "@ethect/core";

/** What the keeper reads and calls of the lending market. */
export const Morpho = Abi.parse([
  "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function liquidate(MarketParams marketParams, address borrower, uint256 seizedAssets, uint256 repaidShares, bytes data) returns (uint256 seizedAssets, uint256 repaidAssets)",
  "event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
]);

export const Oracle = Abi.parse(["function price() view returns (uint256)"]);

/** The market the keeper is on. */
export interface Market {
  readonly morpho: Address.Address;
  readonly id: Hash.Hash;
  /** The block it was created in: nobody borrowed before. */
  readonly fromBlock: bigint;
}
