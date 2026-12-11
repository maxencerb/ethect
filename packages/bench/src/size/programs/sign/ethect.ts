// A personal message and an EIP-712 permit, signed with a local key. No network.
import { Effect, Redacted } from "effect";
import { Signer } from "@ethect/core";
import { MESSAGE, KEY, PERMIT } from "../constants.ts";

const program = Effect.gen(function* () {
  const message = yield* Signer.signMessage(MESSAGE);
  const typed = yield* Signer.signTypedData(PERMIT);
  return { message, typed };
});

void program
  .pipe(Effect.provide(Signer.privateKey(Redacted.make(KEY))), Effect.runPromise)
  .then(console.log);
