import { Abi, type Address, type Hex, Tx } from "@ethect/core";
import { Effect } from "effect";
import * as bytecode from "./bytecode.ts";

/** What `Token.sol` has beyond ERC-20: anyone mints. */
export const Mintable = Abi.parse(["function mint(address to, uint256 value)"]);

const deploy = Effect.fn("deploy")(function* (creation: Hex.Hex, args: Hex.Hex) {
  const receipt = yield* Tx.send({ data: `${creation}${args.slice(2)}` });
  return { address: receipt.contractAddress!, fromBlock: receipt.blockNumber };
});

export const deployToken = Effect.fnUntraced(function* (
  name: string,
  symbol: string,
  decimals: number,
) {
  const args = yield* Abi.encode([Abi.string, Abi.string, Abi.uint8], [name, symbol, decimals]);
  return yield* deploy(bytecode.Token, args);
});

export const deployVault = Effect.fnUntraced(function* (
  asset: Address.Address,
  name: string,
  symbol: string,
) {
  const args = yield* Abi.encode([Abi.address, Abi.string, Abi.string], [asset, name, symbol]);
  return yield* deploy(bytecode.Vault, args);
});
