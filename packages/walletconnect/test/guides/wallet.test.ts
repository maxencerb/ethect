import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Fiber, Layer, type Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { mainnet } from "@ethect/core/chains";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import { WalletConnect } from "../../src/index.ts";
import { Wallet } from "../../src/wallet.ts";
import { reown } from "../harness/reown.ts";

// The files of `walletconnect/guides/wallet`, with a keyboard and a screen that the test holds in the
// place of those of the terminal. `main.ts` is what `opened` does: it runs the wallet for good.

interface Files {
  readonly onProposal: (proposal: Wallet.Proposal) => Effect.Effect<void, unknown, Signer.Signer>;
  readonly onRequest: (
    request: Wallet.Request,
  ) => Effect.Effect<
    void,
    unknown,
    Wallet.Wallet | Signer.Signer | Signer.Sender | Transport.Chains
  >;
  readonly WalletLive: Layer.Layer<
    Wallet.Wallet | Signer.Signer | Signer.Sender | Transport.Chains,
    unknown
  >;
}

const terminal = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ethect-wallet-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true })),
  );
  const keyboard = new PassThrough();
  const screen = new PassThrough();
  let shown = "";
  screen.on("data", (text) => (shown += String(text)));
  Object.assign(globalThis, { keyboard, screen });
  const { WalletLive, onProposal, onRequest } = yield* programs<Files>(
    "walletconnect/guides/wallet",
    ["wallet.ts", "confirm.ts", "answers.ts"],
    undefined,
    undefined,
    (code) =>
      code
        .replace("process.stdin", "(globalThis as any).keyboard")
        .replace("process.stdout", "(globalThis as any).screen")
        .replace(`"./sessions"`, JSON.stringify(folder)),
  );
  /** Starts the wallet, until the scope closes. */
  const opened: Effect.Effect<Wallet.Wallet["Service"], unknown, Scope.Scope> = Effect.gen(
    function* () {
      const context = yield* Layer.build(WalletLive);
      yield* Wallet.run({ onProposal, onRequest }).pipe(Effect.provide(context), Effect.forkScoped);
      return yield* Effect.provide(Wallet.Wallet, context);
    },
  ).pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown({ PRIVATE_KEY: `0x${"11".repeat(32)}` }),
    ),
  );
  return {
    opened,
    folder,
    type: (line: string) => Effect.sync(() => void keyboard.write(`${line}\n`)),
    /** Waits for a question, and clears the screen. */
    asked: (question: string) =>
      eventually(() => shown.includes(question) && shown.endsWith("Yes? [y/N] ")).pipe(
        Effect.map(() => {
          const text = shown;
          shown = "";
          return text;
        }),
      ),
  };
});

const App = WalletConnect.layer({
  projectId: "0".repeat(32),
  metadata: { name: "Example", description: "", url: "https://example.com", icons: [] },
  chains: [mainnet],
}).pipe(Layer.provide(KeyValueStore.layerMemory));

describe("walletconnect/guides/wallet", () => {
  it.live("connects, refuses, and asks again what it left open", () =>
    Effect.gen(function* () {
      yield* reown;
      const { asked, folder, opened, type } = yield* terminal;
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
      }).pipe(Effect.provide(App));
    }),
  );
});
