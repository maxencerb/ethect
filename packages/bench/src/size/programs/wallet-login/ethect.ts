// A login in the browser: the wallet signs one personal message. Nothing is sent.
import { Effect } from "effect";
import { type Eip1193, Signer, Signing } from "@ethect/core";
import { MESSAGE } from "../constants.ts";

declare const ethereum: Eip1193.Provider;

void Signer.signMessage(MESSAGE)
  .pipe(Effect.provide(Signing.wallet(ethereum)), Effect.runPromise)
  .then(console.log);
