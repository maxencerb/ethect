// The sign program with every module imported from its own path (see get-balance).
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Signer from "@ethect/core/Signer";
import * as SignOnly from "@ethect/core/SignOnly";
import { MESSAGE, KEY, PERMIT } from "../constants.ts";

const program = Effect.gen(function* () {
  const message = yield* Signer.signMessage(MESSAGE);
  const typed = yield* Signer.signTypedData(PERMIT);
  return { message, typed };
});

void program
  .pipe(Effect.provide(SignOnly.privateKey(Redacted.make(KEY))), Effect.runPromise)
  .then(console.log);
