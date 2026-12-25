// The wallet of the page signs a sign-in message (EIP-4361), for the server to check.
import { Effect } from "effect";
import { type Eip1193, SignOnly } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { LOGIN } from "../../constants.ts";

declare const ethereum: Eip1193.Provider;

void Siwe.signIn(LOGIN)
  .pipe(Effect.provide(SignOnly.wallet(ethereum)), Effect.runPromise)
  .then(console.log);
