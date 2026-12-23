import { Abi, Address, Contract, Erc20, Erc4626 } from "@ethect/core";

/** The vaults of the page. */
export const VAULTS = [
  Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"), // Steakhouse USDC
  Address.makeUnsafe("0xdd0f28e19C1780eb6396170735D45153D261490d"), // Gauntlet USDC Prime
  Address.makeUnsafe("0xbEef047a543E45807105E51A8BBEFCc5950fcfBa"), // Steakhouse USDT
];

/** Takes a permit and a deposit in one transaction. */
export const VAULT_BUNDLES = Address.makeUnsafe("0x02912516d49dE997db75B9D7858faAE59209650B");

/** An ERC-20 whose `approve` may answer nothing, as the one of USDT does. */
export const Token = Contract.extend(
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

export const VaultBundles = Abi.parse([
  "struct TokenPermit { uint8 kind; bytes data; }",
  "function vaultBundlesV1Deposit(address vault, uint256 assets, uint256 maxSharePriceE27, TokenPermit assetPermit, uint256 referralFeePct, address referralFeeRecipient, uint256 deadline) payable",
  "error DeadlinePassed()",
  "error SlippageExceeded()",
]);

/** What a token with permits (EIP-2612) has more than an ERC-20. */
export const Permit = Abi.parse([
  "function nonces(address owner) view returns (uint256)",
  "function version() view returns (string)",
]);
