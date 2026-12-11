// The abi program written with `Abi.encode` and `Abi.decode` and no function definition: a
// definition made with `Fn.view` carries `at`, whose calls are effects that read, and with
// it the whole read path. The selector is written out.
import { Effect } from "effect";
import { Abi, Address, Hex } from "@ethect/core";
import { ACCOUNT, RESULT } from "../constants.ts";

// balanceOf(address)
const SELECTOR = "0x70a08231";

const program = Effect.gen(function* () {
  const data = Hex.concat(SELECTOR, yield* Abi.encode(Abi.address, Address.makeUnsafe(ACCOUNT)));
  const balance = yield* Abi.decode(Abi.uint256, RESULT);
  return { data, balance };
});

void Effect.runPromise(program).then(console.log);
