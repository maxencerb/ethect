/** A phone with a wallet, and the person who holds it: what they are asked, and what they say. */
import { Context, Effect, Layer, Redacted, type Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "@ethect/core/Address";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { mainnet } from "@ethect/core/chains";
import { Wallet } from "../../src/wallet.ts";

const key = Redacted.make(`0x${"11".repeat(32)}`);
export const account = Address.makeUnsafe("0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A");

export interface Phone {
  readonly wallet: Wallet.Wallet["Service"];
  /** Reads the code a page shows. */
  readonly scan: (uri: string) => Effect.Effect<void>;
  /** What was asked, the oldest first: an app that connects is its name. */
  readonly asked: ReadonlyArray<string>;
  /** What the person does from now on. With `never`, the question stays on the screen. */
  readonly says: (answer: "yes" | "no" | "never") => void;
}

/** A wallet that is open until the scope closes, on Reown's relay: see `reown.ts`. */
export const phone = (name = "Pocket"): Effect.Effect<Phone, never, Scope.Scope> =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Layer.mergeAll(
        Wallet.layer({
          projectId: "0".repeat(32),
          metadata: { name, description: "", url: "https://wallet.example", icons: [] },
        }),
        Signer.privateKey(key),
        Transport.chains([mainnet.pipe(Transport.publicNode)]),
      ).pipe(
        Layer.provide([
          KeyValueStore.layerMemory,
          Socket.layerWebSocketConstructorGlobal,
          FetchHttpClient.layer,
        ]),
      ),
    ).pipe(Effect.orDie);
    const asked: Array<string> = [];
    let said: "yes" | "no" | "never" = "yes";
    const ask = (question: string) =>
      Effect.suspend(() => {
        asked.push(question);
        return said === "never" ? Effect.never : Effect.succeed(said === "yes");
      });
    yield* Wallet.run({
      onProposal: (proposal) =>
        Effect.gen(function* () {
          if (!(yield* ask(proposal.app.name))) return yield* proposal.reject;
          yield* proposal.approve({ chains: [mainnet], accounts: yield* Signer.accounts });
        }).pipe(Effect.orDie),
      onRequest: (request) =>
        Effect.gen(function* () {
          const { ask: what } = request;
          const isText = what._tag === "Message" && what.text !== undefined;
          const yes = yield* ask(isText ? what.text! : what._tag);
          yield* yes ? Wallet.answer(request) : request.reject;
        }),
    }).pipe(Effect.provide(context), Effect.forkScoped);
    const wallet = Context.get(context, Wallet.Wallet);
    return {
      wallet,
      asked,
      scan: (uri) => Effect.orDie(wallet.pair(uri)),
      says: (answer) => void (said = answer),
    };
  });
