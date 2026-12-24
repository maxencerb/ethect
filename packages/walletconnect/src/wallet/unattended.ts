import { Effect, Stream } from "effect";
import type * as Chain from "@ethect/core/Chain";
import * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { answer } from "./handle.ts";
import { Wallet } from "./service.ts";

/**
 * A wallet with nobody in front of it: it approves every app, and signs and sends all they ask. For
 * tests, and for a key that holds nothing. It runs until it is interrupted.
 */
export const unattended = (options: {
  readonly chains: ReadonlyArray<Chain.Any>;
}): Effect.Effect<never, never, Wallet | Signer.Signer | Signer.Sender | Transport.Chains> =>
  Wallet.use(({ proposals, requests }) =>
    Effect.all(
      [
        Stream.runForEach(proposals, ({ app, approve }) =>
          Effect.flatMap(Signer.accounts, (accounts) =>
            approve({ chains: options.chains, accounts }),
          ).pipe(
            Effect.catch((error) =>
              Effect.logWarning(`${app.name} was not approved: ${error.message}`),
            ),
          ),
        ),
        Stream.runForEach(requests, answer),
      ],
      { concurrency: "unbounded", discard: true },
    ),
  ).pipe(Effect.andThen(Effect.never));
