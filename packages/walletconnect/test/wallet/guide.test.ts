/** The wallet of the first screen of the guide, as it is written there, and an app that uses it. */
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, ManagedRuntime, Redacted, Result } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { FetchHttpClient } from "effect/http";
import * as Signature from "@ethect/core/Signature";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { base, mainnet } from "@ethect/core/chains";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import { metadata, store as keeping } from "../harness/app.ts";
import { memory } from "../harness/ask.ts";

const key = Redacted.make(`0x${"11".repeat(32)}`);

/** Opens the wallet of the guide on a relay and a store, with the screens of a test. */
const open = ({
  confirm,
  relay,
  store,
  tell,
}: {
  readonly confirm: (question: Wallet.Proposal | Wallet.Request) => Effect.Effect<boolean>;
  readonly tell: (text: string) => Effect.Effect<void>;
  readonly relay: Relay.Relay["Service"];
  readonly store: KeyValueStore.KeyValueStore;
}) => {
  const onProposal = (proposal: Wallet.Proposal) =>
    Effect.gen(function* () {
      const yes = yield* confirm(proposal);
      if (yes !== true) return yield* proposal.reject;
      yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
    }).pipe(Effect.catch((error) => tell(error.message)));

  const onRequest = (request: Wallet.Request) =>
    Effect.gen(function* () {
      const yes = yield* confirm(request);
      if (yes !== true) return yield* request.reject;
      const isAnswered = yield* Wallet.answer(request);
      if (!isAnswered) yield* tell("This question was over: nothing was signed here");
    });

  const App = Layer.effectDiscard(Effect.forkScoped(Wallet.run({ onProposal, onRequest }))).pipe(
    Layer.provideMerge(Wallet.onRelay({ metadata })),
    Layer.provide([
      Signer.privateKey(key),
      Transport.chains([mainnet, base].map(Transport.publicNode)),
    ]),
    Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(store)),
    Layer.provide(Layer.succeed(Relay.Relay)(relay)),
    Layer.provide(FetchHttpClient.layer),
  );

  const runtime = ManagedRuntime.make(App);
  runtime.runPromise(Effect.void).catch(console.error);

  const scanned = (text: string) =>
    runtime.runPromise(Wallet.pair(text).pipe(Effect.catch((error) => tell(error.message))));

  return { close: runtime.disposeEffect, scanned };
};

const textOf = (question: Wallet.Proposal | Wallet.Request) =>
  "app" in question
    ? `Connect to ${question.app.name}?`
    : question.ask._tag === "Message"
      ? question.ask.text
      : question.ask._tag;

describe("the wallet of the guide", () => {
  it.live("connects, signs, says no, and asks again after a restart", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const store = yield* keeping;
      const asked: Array<string | undefined> = [];
      const told: Array<string> = [];
      const tell = (text: string) => Effect.sync(() => void told.push(text));
      const answering = (yes: () => Effect.Effect<boolean>) => ({
        relay,
        store,
        tell,
        confirm: (question: Wallet.Proposal | Wallet.Request) =>
          Effect.suspend(() => {
            asked.push(textOf(question));
            return yes();
          }),
      });

      let says = Effect.succeed(true);
      const first = open(answering(() => says));

      const app = yield* Layer.build(
        WalletConnect.onRelay({ metadata, chains: [mainnet, base] }).pipe(
          Layer.provide(Layer.succeed(Relay.Relay)(relay)),
          Layer.provide(KeyValueStore.layerMemory),
        ),
      );
      const { approval, uri } = yield* WalletConnect.connect().pipe(Effect.provide(app));
      yield* Effect.promise(() => first.scanned(uri));
      const session = yield* approval;
      const sign = (text: string) =>
        Signer.signMessage(text).pipe(Effect.provide(session.signer), Effect.result);

      const [account] = (yield* session.get).accounts;
      const signedBy = (text: string, signature: Effect.Success<ReturnType<typeof sign>>) =>
        Effect.gen(function* () {
          const signed = yield* Effect.fromResult(signature);
          assert.strictEqual(yield* Signature.recoverMessage(text, signed), account!.address);
        });
      yield* signedBy("Hello", yield* sign("Hello"));

      says = Effect.succeed(false);
      const refused = yield* sign("Pay");
      assert.strictEqual(
        Result.isFailure(refused) ? refused.failure._tag : undefined,
        "SignerRejected",
      );

      // The wallet is closed with a question on its screen, and the app still waits.
      const shown = yield* Deferred.make<void>();
      const closed = yield* Deferred.make<void>();
      says = Deferred.succeed(shown, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(closed, undefined)),
      );
      const waiting = yield* Effect.forkChild(sign("Again"));
      yield* Deferred.await(shown);
      yield* first.close;
      yield* Deferred.await(closed);

      // Nobody scans anything: that it is open is enough.
      const second = open(answering(() => Effect.succeed(true)));
      yield* signedBy("Again", yield* Fiber.join(waiting));

      assert.deepStrictEqual(asked, ["Connect to Test dapp?", "Hello", "Pay", "Again", "Again"]);

      assert.deepStrictEqual(told, []);
      yield* Effect.promise(() => second.scanned("no code"));
      assert.lengthOf(told, 1);
      yield* second.close;
    }),
  );
});
