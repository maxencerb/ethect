// A login: one personal message signed with a local key that sends nothing. No network.
import { Effect, Redacted } from "effect";
import { Signer, SignOnly } from "@ethect/core";
import { KEY, MESSAGE } from "../constants.ts";

void Signer.signMessage(MESSAGE)
  .pipe(Effect.provide(SignOnly.privateKey(Redacted.make(KEY))), Effect.runPromise)
  .then(console.log);
