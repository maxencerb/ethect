import { Effect } from "effect";
import { type Address, Call } from "../../src/index.ts";
import * as Multicall3 from "../../src/internal/bytecode/Multicall3.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import { deploy } from "../harness/deploy.ts";
import { MULTICALL3 } from "./aggregates.ts";

/** What a fresh anvil lacks: Multicall3, deployed where it is on a real chain. */
export const deployed = (at: Address.Address = MULTICALL3) => Anvil.setCode(at, Multicall3.runtime);

/** Fifty addresses that hold no code. */
export const holders = Array.from(
  { length: 50 },
  (_, index) => `0x${(index + 0x1000).toString(16).padStart(40, "0")}` as Address.Address,
);

/** Sends a call as a transaction from the first account of the node. */
export const send = (call: Call.Call<unknown, unknown>) =>
  Effect.gen(function* () {
    const [from] = yield* Eth.accounts();
    const { to, data } = yield* Call.encode(call);
    return yield* Eth.sendTransactionSync({ from: from!, ...(to && { to }), data });
  });

/** The address of a token whose first five holders have one to five units. */
export const funded = Effect.gen(function* () {
  const address = yield* deploy(CompiledToken);
  for (const [index, holder] of holders.slice(0, 5).entries()) {
    yield* send(Token.at(address).mint(holder, BigInt(index + 1)));
  }
  return address;
});

/** The balance of every holder, each read issued on its own. */
export const balances = (token: Address.Address) =>
  Effect.forEach(holders, (holder) => Token.at(token).balanceOf(holder), {
    concurrency: "unbounded",
  });
