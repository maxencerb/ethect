import { Effect } from "effect";
import { type Address, Hex } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

/** A constructor argument, an address or a number: one word after the creation code. */
const word = (value: Address.Address | bigint): Hex.Hex =>
  `0x${(typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0")}`;

/**
 * Deploys a contract of `test/fixtures/contracts/` from the node's first
 * account and gives its address. `args` are its constructor's: addresses and
 * numbers, which is all the fixtures take.
 */
export const deploy = (
  contract: { readonly creation: Hex.Hex },
  ...args: ReadonlyArray<Address.Address | bigint>
) =>
  Effect.gen(function* () {
    const [from] = yield* Eth.accounts();
    const data = Hex.concat([contract.creation, ...args.map(word)]);
    return (yield* Eth.sendTransactionSync({ from: from!, data })).contractAddress!;
  });
