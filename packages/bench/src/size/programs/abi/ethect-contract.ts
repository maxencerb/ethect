// The calldata of ERC-20 `balanceOf(owner)` and the decoding of what it returns, with the
// built-in contract as one value. No network.
import { Effect } from "effect";
import { Address, Erc20, Fn } from "@ethect/core";
import { ACCOUNT, RESULT } from "../constants.ts";

const program = Effect.gen(function* () {
  const data = yield* Fn.encode(Erc20.balanceOf(Address.makeUnsafe(ACCOUNT)));
  const balance = yield* Fn.decode(Erc20.balanceOf, RESULT);
  return { data, balance };
});

void Effect.runPromise(program).then(console.log);
