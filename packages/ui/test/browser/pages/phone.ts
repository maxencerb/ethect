/** A phone with a wallet on it, on the relay of the page, and the person who holds it. */
import { Deferred, Effect, Layer, Redacted } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Signer } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Wallet } from "@ethect/walletconnect/wallet";
import type { Person } from "./extension.ts";

export interface Phone extends Person {
  /** Reads a code: its camera, or its app that a link opens. */
  readonly scan: (uri: string) => Effect.Effect<void, unknown, Wallet.Wallet>;
}

const prompts: Array<{ readonly question: string; readonly answer: Deferred.Deferred<boolean> }> =
  [];

/** The person is asked until they answer, or until nobody waits for them. */
const ask = (question: string) =>
  Effect.gen(function* () {
    const prompt = { question, answer: yield* Deferred.make<boolean>() };
    prompts.push(prompt);
    return yield* Effect.ensuring(
      Deferred.await(prompt.answer),
      Effect.sync(() => {
        const at = prompts.indexOf(prompt);
        if (at !== -1) prompts.splice(at, 1);
      }),
    );
  });

const says = (yes: boolean) => {
  const prompt = prompts.shift();
  if (prompt === undefined) throw new Error("The phone has nothing to answer");
  Effect.runSync(Deferred.succeed(prompt.answer, yes));
};

export const phone: Phone = {
  get asked() {
    return prompts.map(({ question }) => question);
  },
  yes: () => says(true),
  no: () => says(false),
  scan: Wallet.pair,
};

const running = Wallet.run({
  onProposal: (proposal) =>
    Effect.gen(function* () {
      const yes = yield* ask(`connect to ${proposal.app.name}`);
      if (!yes) return yield* proposal.reject;
      yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
    }),
  onRequest: (request) =>
    Effect.flatMap(ask(request.method), (yes) => (yes ? Wallet.answer(request) : request.reject)),
});

/** Layer: the phone is on for as long as the page is. */
export const layer = Layer.effectDiscard(Effect.forkScoped(running)).pipe(
  Layer.provideMerge(
    Wallet.onRelay({
      metadata: {
        name: "Rainbow",
        description: "",
        url: "https://rainbow.me",
        icons: [],
        redirect: { native: "rainbow://", universal: "https://rnbwapp.com" },
      },
    }),
  ),
  Layer.provide([
    Signer.privateKey(Redacted.make(`0x${"11".repeat(32)}`)),
    KeyValueStore.layerMemory,
  ]),
);
