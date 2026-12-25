/**
 * The wallet of the pages `walletconnect/guides/wallet` and `show-a-request`, with a keyboard and a
 * screen that the test holds in the place of those of the terminal. `opened` does what `main.ts` does:
 * that file runs the wallet for good.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { vi } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, type Scope } from "effect";
import type * as Chain from "@ethect/core/Chain";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import { Wallet } from "../../src/wallet.ts";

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

/**
 * The wallet of a page, with the files `names`, and what its person does. `chains` are the `mainnet`
 * and the `base` it works on, and `edit` changes the code. The folder it keeps its sessions in is
 * removed when the scope closes.
 */
export const terminal = Effect.fnUntraced(function* (
  page: string,
  names: ReadonlyArray<string>,
  chains?: { readonly mainnet: Chain.Chain; readonly base: Chain.Chain },
  edit: (code: string) => string = (code) => code,
) {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ethect-wallet-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true })),
  );
  const keyboard = new PassThrough();
  const screen = new PassThrough();
  let shown = "";
  screen.on("data", (text) => (shown += String(text)));
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(console, "log").mockImplementation((line) => void (shown += `${line}\n`)),
    ),
    (log) => Effect.sync(() => log.mockRestore()),
  );
  Object.assign(globalThis, { keyboard, screen, ...(chains && { chains }) });
  const { WalletLive, onProposal, onRequest } = yield* programs<Files>(
    page,
    names,
    chains && "export const { mainnet, base } = (globalThis as any).chains;",
    undefined,
    (code) =>
      edit(code)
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
  /** Waits for the screen to be so, and clears it. */
  const screenIs = (isSo: () => boolean) =>
    Effect.map(eventually(isSo), () => {
      const text = shown;
      shown = "";
      return text;
    });
  return {
    opened,
    folder,
    type: (line: string) => Effect.sync(() => void keyboard.write(`${line}\n`)),
    /** Waits for a question, and clears the screen. */
    asked: (question: string) =>
      screenIs(() => shown.includes(question) && shown.endsWith("Yes? [y/N] ")),
    /** Waits for a text that asks nothing, and clears the screen. */
    said: (text: string) => screenIs(() => shown.includes(text)),
  };
});
