import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, type Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { anvil } from "@ethect/core/chains";
import { programs } from "../../../core/test/harness/page.ts";
import { WalletConnect } from "../../src/index.ts";
import { Wallet } from "../../src/wallet.ts";

// The files of `walletconnect/guides/relay`. Its programs run for good, so a test takes the place of
// `runMain`, and its relay is on a free port.

interface Files {
  readonly App: Layer.Layer<WalletConnect.WalletConnect, never, KeyValueStore.KeyValueStore>;
  readonly Phone: Layer.Layer<Wallet.Wallet, never, KeyValueStore.KeyValueStore>;
}

/** What a page hands to `NodeRuntime.runMain`. */
const mains: Array<Effect.Effect<unknown, unknown>> = [];
Object.assign(globalThis, { mains });

const files = <A>(
  names: ReadonlyArray<string>,
  port = 8787,
): Effect.Effect<A, never, Scope.Scope> =>
  programs<A>("walletconnect/guides/relay", names, undefined, undefined, (code) =>
    code
      .replaceAll("8787", String(port))
      .replace(
        "NodeRuntime.runMain(Layer.launch(Server))",
        "(globalThis as any).mains.push(Layer.launch(Server))",
      )
      .replace("NodeRuntime.runMain,", "(main) => (globalThis as any).mains.push(main),")
      .replace("Console.log", "Effect.succeed"),
  );

const KEY = `0x${"11".repeat(32)}`;
const env = Effect.provideService(
  ConfigProvider.ConfigProvider,
  ConfigProvider.fromUnknown({ PRIVATE_KEY: KEY }),
);
/** What the key signs of "Hello", as the page prints it. */
const SIGNED = "0x1883da2b42577b7689a37c4babbeee275ff5fae5";

describe("walletconnect/guides/relay", () => {
  it.live("a test with the relay in memory", () =>
    Effect.gen(function* () {
      yield* files(["sides.ts", "hello.ts"]);
      const signed = yield* env(mains.pop()!);
      assert.isTrue(String(signed).startsWith(SIGNED));
    }),
  );

  it.live("two programs with the relay of this machine", () =>
    Effect.gen(function* () {
      const port = 20_000 + (process.pid % 20_000);
      const { App, Phone } = yield* files<Files>(["sides.ts", "mine.ts", "relay.ts"], port);
      yield* Effect.forkScoped(mains.pop()!);

      const theirs = yield* Layer.build(
        Layer.mergeAll(
          Phone,
          Signer.privateKeyFromEnv("PRIVATE_KEY"),
          Transport.chains([anvil]),
        ).pipe(Layer.provide(Layer.fresh(KeyValueStore.layerMemory))),
      ).pipe(env);
      yield* Wallet.unattended({ chains: [anvil] }).pipe(Effect.provide(theirs), Effect.forkScoped);

      // a program of its own, with a store of its own
      yield* Effect.gen(function* () {
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Effect.provide(Wallet.pair(uri), theirs);
        const session = yield* approval;
        const signed = yield* Effect.provide(Signer.signMessage("Hello"), session.signer);
        assert.isTrue(signed.startsWith(SIGNED));
      }).pipe(
        Effect.provide(App.pipe(Layer.provide(Layer.fresh(KeyValueStore.layerMemory))), {
          local: true,
        }),
      );
    }),
  );
});
