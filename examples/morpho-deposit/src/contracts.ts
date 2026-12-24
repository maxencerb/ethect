import { Abi, Address, Contract, Erc20, Erc4626 } from "@ethect/core";

/** The vaults of the page. */
export const VAULTS = [
  Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"), // Steakhouse USDC
  Address.makeUnsafe("0xdd0f28e19C1780eb6396170735D45153D261490d"), // Gauntlet USDC Prime
  Address.makeUnsafe("0xbEef047a543E45807105E51A8BBEFCc5950fcfBa"), // Steakhouse USDT
];

// Until `Erc20` reads the `approve` of USDT, which answers nothing.
export const AnyToken = Contract.extend(
  Erc20,
  Abi.parse(["function approve(address spender, uint256 value)"]),
);

/** A Morpho vault: the standard, its fee, the markets it supplies, and what it refuses with. */
export const Vault = Contract.extend(
  Erc4626,
  Abi.parse([
    "function MORPHO() view returns (address)",
    "function fee() view returns (uint96)",
    "function withdrawQueueLength() view returns (uint256)",
    "function withdrawQueue(uint256 index) view returns (bytes32)",
    "error AllCapsReached()",
    "error NotEnoughLiquidity()",
  ]),
);

/** What a vault may revert with, besides words. */
export const errors = [Vault.AllCapsReached, Vault.NotEnoughLiquidity] as const;
export type ContractError = InstanceType<(typeof errors)[number]>;

export const Morpho = Abi.parse([
  "function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
]);

export const RateModel = Abi.parse([
  "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "struct Market { uint128 totalSupplyAssets; uint128 totalSupplyShares; uint128 totalBorrowAssets; uint128 totalBorrowShares; uint128 lastUpdate; uint128 fee; }",
  "function borrowRateView(MarketParams params, Market market) view returns (uint256)",
]);
