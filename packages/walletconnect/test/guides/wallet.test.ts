import { readdir } from "node:fs/promises";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer } from "effect";
import { Socket } from "effect/socket";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import { mainnet, optimism } from "@ethect/core/chains";
import { WalletConnect } from "../../src/index.ts";
import { reown } from "../harness/reown.ts";
import { terminal } from "./terminal.ts";

// The files of `walletconnect/guides/wallet`.

const appOn = (chain: typeof mainnet | typeof optimism) =>
  WalletConnect.layer({
    projectId: "0".repeat(32),
    metadata: { name: "Example", description: "", url: "https://example.com", icons: [] },
    chains: [chain],
  }).pipe(Layer.provide([KeyValueStore.layerMemory, Socket.layerWebSocketConstructorGlobal]));

const PAGE = "walletconnect/guides/wallet";
const FILES = ["wallet.ts", "confirm.ts", "answers.ts"];

describe("walletconnect/guides/wallet", () => {
  it.live("connects, refuses, and asks again what it left open", () =>
    Effect.gen(function* () {
      yield* reown;
      const { asked, folder, opened, type } = yield* terminal(PAGE, FILES);
      yield* Effect.gen(function* () {
        const { approval, uri } = yield* WalletConnect.connect();
        const sign = Effect.fnUntraced(function* (text: string) {
          const session = yield* approval;
          return yield* Signer.signMessage(text).pipe(Effect.provide(session.signer));
        });

        const second = yield* Effect.gen(function* () {
          const wallet = yield* opened;
          yield* wallet.pair(uri);
          yield* asked(`Connect to "Example", https://example.com?`);
          yield* type("y");
          yield* approval;

          // typed while nothing is asked: it answers nothing
          yield* type("y");
          yield* Effect.sleep("50 millis");
          const refused = yield* sign("One").pipe(Effect.flip, Effect.forkChild);
          assert.include(yield* asked(`"Example" asks, on chain 1`), `"text": "One"`);
          yield* type("n");
          assert.strictEqual((yield* Fiber.join(refused))._tag, "SignerRejected");

          const signed = yield* Effect.forkChild(sign("Two"), { startImmediately: true });
          yield* asked(`"text": "Two"`);
          return signed;
        }).pipe(Effect.scoped);

        // stopped with a question open: the next start asks it again
        assert.isNotEmpty(yield* Effect.promise(() => readdir(folder)));
        yield* Effect.gen(function* () {
          yield* opened;
          yield* asked(`"text": "Two"`);
          yield* type("y");
          assert.isTrue(Exit.isSuccess(yield* Fiber.await(second)));
        }).pipe(Effect.scoped);
      }).pipe(Effect.provide(appOn(mainnet)));
    }),
  );

  it.live("asks nothing about an app that needs a chain it does not have", () =>
    Effect.gen(function* () {
      yield* reown;
      const { opened, said } = yield* terminal(PAGE, FILES);
      const wallet = yield* opened;
      yield* Effect.gen(function* () {
        const { approval, uri } = yield* WalletConnect.connect();
        yield* wallet.pair(uri);
        assert.isTrue(Exit.isFailure(yield* Effect.exit(approval)));
        assert.notInclude(yield* said("chain"), "Yes?");
      }).pipe(Effect.provide(appOn(optimism)));
    }),
  );
});
