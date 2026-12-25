import { Effect } from "effect";
import { Abi, type Address, Hex, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import * as Contracts from "./contracts.ts";

/** Gives where the contract is, and the block it was deployed in. */
export interface Deployed {
  readonly address: Address.Address;
  readonly fromBlock: bigint;
}

/**
 * Deploys a contract, the arguments of its constructor encoded already. With `at`, its code is put
 * at that address, the one of the real contract on mainnet. What the constructor set as immutable is
 * in the code. What it stored is not there.
 */
export const deploy = (creation: Hex.Hex, args: Hex.Hex = "0x", at?: Address.Address) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send({ data: Hex.concat([creation, args]) });
    const [address, fromBlock] = [receipt.contractAddress!, receipt.blockNumber];
    if (at === undefined) return { address, fromBlock } satisfies Deployed;
    yield* Anvil.setCode(at, yield* Eth.getCode(address));
    return { address: at, fromBlock } satisfies Deployed;
  });

/** An ERC-20 that anyone mints: `Token(address).mint(to, units)`. */
export const Token = Abi.fromJson(Contracts.Token.abi);

export const deployToken = (name: string, symbol: string, decimals: number, at?: Address.Address) =>
  Effect.flatMap(
    Abi.encode([Abi.string, Abi.string, Abi.uint8], [name, symbol, decimals]),
    (args) => deploy(Contracts.Token.creation, args, at),
  );
