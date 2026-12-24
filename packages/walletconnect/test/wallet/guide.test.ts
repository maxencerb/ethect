/** The wallet of the first screen of the guide, as it is written there, and an app that uses it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Result, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signature from "@ethect/core/Signature";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { base, mainnet } from "@ethect/core/chains";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import { metadata } from "../harness/app.ts";

const key = Redacted.make(`0x${"11".repeat(32)}`);

describe("the wallet of the guide", () => {
  it.effect("connects, signs, and says no", () =>
    Effect.gen(function* () {
      const questions: Array<string | Wallet.Ask> = [];
      let says = true;
      const confirm = (question: string | Wallet.Ask) =>
        Effect.sync(() => {
          questions.push(question);
          return says;
        });

      const onProposal = (proposal: Wallet.Proposal) =>
        Effect.gen(function* () {
          if (!(yield* confirm(`Connect to ${proposal.app.name}?`))) return yield* proposal.reject;
          yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
        }).pipe(Effect.catch((error) => Effect.logError(error.message)));

      const onRequest = (request: Wallet.Request) =>
        Effect.gen(function* () {
          const yes = request.ask._tag === "Read" || (yield* confirm(request.ask));
          if (!yes) return yield* request.reject;
          yield* Wallet.answer(request);
        });

      const App = Layer.effectDiscard(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Stream.runForEach(Wallet.proposals, onProposal));
          yield* Effect.forkScoped(Stream.runForEach(Wallet.requests, onRequest));
        }),
      ).pipe(
        Layer.provideMerge(Wallet.onRelay({ metadata })),
        Layer.provide([Signer.privateKey(key), Transport.chains([mainnet, base])]),
        Layer.provide(FetchHttpClient.layer),
      );
      const both = Layer.merge(App, WalletConnect.onRelay({ metadata })).pipe(
        Layer.provide([Relay.memory, KeyValueStore.layerMemory]),
      );

      yield* Effect.gen(function* () {
        const { approval, uri } = yield* WalletConnect.connect({ chains: [mainnet, base] });
        yield* Wallet.pair(uri);
        const session = yield* approval;
        const sign = Signer.signMessage("Hello").pipe(Effect.provide(session.signer));
        const signature = yield* sign;
        const [account] = (yield* session.get).accounts;
        assert.strictEqual(yield* Signature.recoverMessage("Hello", signature), account!.address);
        says = false;
        const refused = yield* Effect.result(sign);
        assert.strictEqual(
          Result.isFailure(refused) ? refused.failure._tag : undefined,
          "SignerRejected",
        );
      }).pipe(Effect.provide(both));

      assert.deepStrictEqual(
        questions.map((question) => (typeof question === "string" ? question : question._tag)),
        ["Connect to Test dapp?", "Message", "Message"],
      );
    }),
  );
});
