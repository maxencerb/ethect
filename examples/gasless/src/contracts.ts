import { Abi, Address, Contract, Erc4626 } from "@ethect/core";

/** What people deposit. */
export const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
export const DECIMALS = 6;

/** Where they deposit it: Steakhouse USDC, a vault of Morpho. */
export const VAULT = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");

/** A vault: the standard, and what this one refuses with. */
export const Vault = Contract.extend(
  Erc4626,
  Abi.parse(["error AllCapsReached()", "error NotEnoughLiquidity()"]),
);

/** The account of a person: Coinbase Smart Wallet. Each of its owners can act alone. */
export const Account = Abi.parse([
  "struct Call { address target; uint256 value; bytes data; }",
  "function execute(address target, uint256 value, bytes data) payable",
  "function executeBatch(Call[] calls) payable",
  "function addOwnerPublicKey(bytes32 x, bytes32 y)",
  "function nextOwnerIndex() view returns (uint256)",
  "function ownerAtIndex(uint256 index) view returns (bytes)",
]);

/** What makes the account of a person, in their first operation. */
export const FACTORY = Address.makeUnsafe("0xBA5ED110eFDBa3D005bfC882d75358ACBbB85842");

/** What a call of the page may revert with, besides words. */
export const errors = [Vault.AllCapsReached, Vault.NotEnoughLiquidity] as const;
export type ContractError = InstanceType<(typeof errors)[number]>;
