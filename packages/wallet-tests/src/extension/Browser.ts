/** A Chromium with one extension in it, on a profile that is thrown away. */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Exit, FileSystem } from "effect";
import { type BrowserContext, chromium } from "playwright";
import * as Cache from "./Cache.ts";
import type { Browser, Extension } from "./Extension.ts";
import * as Network from "./Network.ts";

const PASSWORD = "correct horse battery";

const promise = <A>(run: () => Promise<A>) => Effect.promise(run);

/** The id of the extension: where its worker runs. */
const idOf = async (context: BrowserContext) => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return new URL(worker.url()).host;
};

interface Options {
  /** The folder of the unpacked extension. */
  readonly extension: string;
  readonly profile: string;
  readonly switches: ReadonlyArray<string>;
  /** What it is opened for: where a failure leaves its artifacts. */
  readonly name: string;
}

/** What a failure leaves behind, to read or to look at with `playwright show-trace`. */
export const artifacts = (path: string) =>
  fileURLToPath(new URL(`../../artifacts/${path}/`, import.meta.url));

/** Whether to leave them: after a failure, and always when `WALLET_TESTS_KEEP` is set. */
export const kept = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) || process.env["WALLET_TESTS_KEEP"] !== undefined;

/** Keeps a trace and a picture of each page when the scope closes on a failure. */
const recorded = (context: BrowserContext, directory: string) =>
  Effect.gen(function* () {
    yield* promise(() => context.tracing.start({ screenshots: true, snapshots: true }));
    yield* Effect.addFinalizer((exit) =>
      promise(async () => {
        if (!kept(exit)) return context.tracing.stop();
        for (const [index, page] of context.pages().entries())
          await page
            .screenshot({ path: `${directory}page-${index}.png`, timeout: 5_000 })
            .catch(() => undefined);
        await context.tracing.stop({ path: `${directory}trace.zip` });
      }),
    );
  });

/** The whole Chromium, without a window: the smaller headless one loads no extension. */
export const chrome = {
  channel: "chromium",
  headless: true,
  // The code of a wallet is someone else's. A runner of GitHub has no sandbox to give: its Ubuntu
  // refuses the namespaces it is made of to a program that is not root.
  chromiumSandbox: process.env["GITHUB_ACTIONS"] === undefined,
} as const;

const launch = ({ extension, profile, switches, name }: Options) =>
  Effect.gen(function* () {
    const context = yield* Effect.acquireRelease(
      promise(() =>
        chromium.launchPersistentContext(profile, {
          ...chrome,
          viewport: { width: 420, height: 800 },
          args: [
            `--disable-extensions-except=${extension}`,
            `--load-extension=${extension}`,
            ...switches,
          ],
        }),
      ),
      (opened) => promise(() => opened.close()),
    );
    context.setDefaultTimeout(15_000);
    yield* recorded(context, artifacts(name));
    const id = yield* promise(() => idOf(context));
    return { context, url: (path: string) => `chrome-extension://${id}/${path}` };
  });

/** What the tests of one wallet share. */
export interface Ready {
  readonly wallet: Extension;
  readonly extension: string;
  /** A profile where the wallet is set up. */
  readonly profile: string;
  readonly certificate: { readonly key: string; readonly cert: string };
}

/**
 * Downloads the wallet and sets it up with the phrase, once: the profile is kept for the next
 * runs, for as long as neither the release nor the script that sets it up changes.
 */
export const prepare = (wallet: Extension, phrase: string) =>
  Effect.gen(function* () {
    const extension = yield* Cache.release(wallet.name, wallet.release);
    const certificate = yield* Network.certificate;
    const key = Cache.sha256(`${wallet.release.sha256} ${wallet.setUp.toString()} ${phrase}`);
    const profile = yield* Cache.folder(`profiles/${wallet.name}-${key.slice(0, 16)}`, (made) =>
      Effect.gen(function* () {
        const { switches } = yield* Network.serve({
          certificate,
          chains: new Map(),
          nodeOf: wallet.nodeOf,
          routes: wallet.routes ?? [],
        });
        const opened = launch({
          extension,
          profile: made,
          switches,
          name: `${wallet.name}/set-up`,
        });
        yield* Effect.scoped(
          Effect.flatMap(opened, (browser) =>
            // A wallet writes what it knows a moment after it learned it.
            promise(() => wallet.setUp(browser, phrase, PASSWORD)).pipe(
              Effect.andThen(Effect.sleep("3 seconds")),
            ),
          ),
        );
        // Not kept before it is seen to work: a profile the wallet starts anew from is useless.
        yield* Effect.scoped(
          Effect.flatMap(opened, (browser) =>
            promise(() => wallet.hands(browser).unlock(PASSWORD)),
          ),
        );
      }),
    );
    return { wallet, extension, profile, certificate } satisfies Ready;
  });

/** Opens a browser on a copy of the profile, and unlocks the wallet. */
export const open = (ready: Ready, switches: ReadonlyArray<string>, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "wallet-tests-" });
    const profile = join(directory, "profile");
    yield* fs.copy(ready.profile, profile);
    const browser: Browser = yield* launch({ extension: ready.extension, profile, switches, name });
    const hands = ready.wallet.hands(browser);
    yield* promise(() => hands.unlock(PASSWORD));
    return { ...browser, hands, unlock: () => hands.unlock(PASSWORD) };
  });
