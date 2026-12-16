// The same, with a contract read from signatures: what a backend that only encodes writes.
import { Effect } from "effect";
import { Abi, Address, Fn } from "@ethect/core";
import { ACCOUNT, RESULT } from "../constants.ts";

const Token = Abi.parse(["function balanceOf(address owner) view returns (uint256)"]);

const program = Effect.gen(function* () {
  const data = yield* Fn.encode(Token.balanceOf(Address.makeUnsafe(ACCOUNT)));
  const balance = yield* Fn.decode(Token.balanceOf, RESULT);
  return { data, balance };
});

void Effect.runPromise(program).then(console.log);
