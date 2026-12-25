import { Effect } from "effect";
import type * as Chain from "@ethect/core/Chain";
import * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { answer } from "./handle.ts";
import { run } from "./run.ts";
import type { Wallet } from "./service.ts";

/**
 * A wallet with nobody in front of it: it approves every app, and signs and sends all they ask. For
 * tests, and for a key that holds nothing. It runs until it is interrupted.
 */
export const unattended = ({
  chains,
}: {
  readonly chains: ReadonlyArray<Chain.Chain>;
}): Effect.Effect<never, never, Wallet | Signer.Signer | Signer.Sender | Transport.Chains> =>
  run({
    onProposal: ({ approve }) =>
      Effect.flatMap(Signer.accounts, (accounts) => approve({ chains, accounts })),
    onRequest: answer,
  });
