import { assert, describe, it } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, type Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { anvil } from "@ethect/core/chains";
import type { Siwe } from "@ethect/core/siwe";
import { browser } from "../../../core/test/guides/browser.ts";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import { sockets } from "../harness/reown.ts";
import { code, drawn, type Login } from "./drawn.ts";
import { terminal } from "./terminal.ts";

// The files of `walletconnect/guides/relay`. Its programs run for good, so a test takes the place of
// `runMain`, and its relay is on a free port.

interface Files {
  readonly App: Layer.Layer<WalletConnect.WalletConnect, never, KeyValueStore.KeyValueStore>;
  readonly Answering: Layer.Layer<Wallet.Wallet, never, KeyValueStore.KeyValueStore>;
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
/** A free port for the test number `n` of this file. */
const portOf = (n: number) => 20_000 + ((process.pid * 2 + n) % 20_000);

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
      const port = portOf(0);
      const { Answering, App } = yield* files<Files>(["sides.ts", "mine.ts", "relay.ts"], port);
      yield* Effect.forkScoped(mains.pop()!);

      const theirs = yield* Layer.build(
        Layer.mergeAll(
          Answering,
          Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
          Transport.chains([anvil].map(Transport.publicNode)),
        ).pipe(Layer.provide([Layer.fresh(KeyValueStore.layerMemory), FetchHttpClient.layer])),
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

  it.live("the page of `connect` and the wallet of `wallet`, with the files changed here", () =>
    Effect.gen(function* () {
      const port = portOf(1);
      const here = (code: string) => code.replaceAll("8787", String(port));
      yield* files(["relay.ts"], port);
      yield* Effect.forkScoped(mains.pop()!);

      const { asked, opened, said, type } = yield* terminal(
        "walletconnect/guides/relay",
        [
          "sides.ts",
          "mine.ts",
          "wallet.ts",
          "walletconnect/guides/wallet/confirm.ts",
          "walletconnect/guides/wallet/answers.ts",
        ],
        undefined,
        here,
      );
      const wallet = yield* opened;

      yield* sockets((url) => url);
      const page = yield* browser({});
      const { Login, runtime } = yield* programs<{
        readonly Login: Login;
        readonly runtime: {
          readonly disposeEffect: Effect.Effect<void>;
          readonly runPromise: <A>(effect: Effect.Effect<A, never, Relay.Relay>) => Promise<A>;
        };
      }>(
        "walletconnect/guides/relay",
        [
          "sides.ts",
          "mine.ts",
          "walletconnect.ts",
          "page.ts",
          "walletconnect/guides/connect/connect.ts",
          "walletconnect/guides/connect/session.ts",
          "walletconnect/guides/connect/ShowCode.tsx",
          "walletconnect/guides/connect/Login.tsx",
        ],
        undefined,
        undefined,
        (code) => drawn(here(code)),
      );
      yield* Effect.addFinalizer(() => runtime.disposeEffect);
      // what `Offline.tsx` of the picker reads
      yield* Effect.promise(() => runtime.runPromise(Effect.asVoid(Relay.Relay)));

      const given: Array<Siwe.Signed> = [];
      const onSigned = (signed: Siwe.Signed) => void given.push(signed);
      yield* page.open(() => Login({ nonce: "a1b2c3d4e5", onSigned }));
      yield* page.click("Log in with your phone");
      yield* wallet.pair(yield* code(page));
      yield* asked(`Connect to "My app", https://example.com?`);
      yield* type("y");
      assert.include(yield* asked(`"My app" asks, on chain 31337`), "Connected");
      yield* type("y");
      yield* said("Answered");
      yield* eventually(() => given.length === 1);
    }),
  );
});
