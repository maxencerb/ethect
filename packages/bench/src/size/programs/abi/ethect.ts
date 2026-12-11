// The calldata of ERC-20 `balanceOf(owner)`, and the decoding of what it returns. No network.
import { Effect } from "effect";
import { Abi, Address, Fn, type _ } from "@ethect/core";
import { ACCOUNT, RESULT } from "../constants.ts";

const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});

const program = Effect.gen(function* () {
  const data = yield* Fn.encodeInput(balanceOf, Address.makeUnsafe(ACCOUNT));
  const balance = yield* Fn.decodeOutput(balanceOf, RESULT);
  return { data, balance };
});

void Effect.runPromise(program).then(console.log);
