import { assert, describe, it } from "@effect/vitest";
import { Effect, type Exit, Fiber, Option, Stream } from "effect";
import * as Address from "@ethect/core/Address";
import type * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import { type Browser, browser } from "../../../core/test/guides/browser.ts";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import type { WalletConnect } from "../../src/index.ts";
import { account, phone } from "../harness/person.ts";
import { nodeUrl } from "../harness/node.ts";
import { reown } from "../harness/reown.ts";
import { code, drawn, shown } from "./drawn.ts";

// The files of `walletconnect/guides/sessions` beside those of `walletconnect/guides/connect`. The
// storage is the one of the browser, so the files loaded again are a reload, or another tab.

interface Files {
  readonly PhoneLogin: Parameters<Browser["open"]>[number];
  readonly phone: Stream.Stream<{ readonly session: WalletConnect.Session } | undefined>;
  readonly connect: (
    showCode: (text: string | undefined) => void,
  ) => Effect.Effect<WalletConnect.Session>;
  readonly runtime: {
    readonly disposeEffect: Effect.Effect<void>;
    readonly runPromiseExit: <A, E>(
      effect: Effect.Effect<A, E, Transport.Transport>,
    ) => Promise<Exit.Exit<A, E>>;
  };
}

const visit = Effect.gen(function* () {
  const url = yield* nodeUrl(1);
  const files = yield* programs<Files>(
    "walletconnect/guides/sessions",
    [
      "phone.ts",
      "Connected.tsx",
      "PhoneLogin.tsx",
      "walletconnect/guides/connect/walletconnect.ts",
      "walletconnect/guides/connect/connect.ts",
      "walletconnect/guides/connect/page.ts",
      "walletconnect/guides/connect/ShowCode.tsx",
    ],
    `import { Chain } from "../../../src/index.ts";
    import * as chains from "../../../src/chains.ts";
    export const { base } = chains;
    export const mainnet = Chain.make({ ...chains.mainnet, rpc: { http: ["${url}"] } });`,
    undefined,
    drawn,
  );
  yield* Effect.addFinalizer(() => files.runtime.disposeEffect);
  return files;
});

/** Runs an effect with the services of a page. */
const inside = <A, E>({ runtime }: Files, effect: Effect.Effect<A, E, Transport.Transport>) =>
  Effect.flatMap(
    Effect.promise(() => runtime.runPromiseExit(effect)),
    (exit) => exit,
  );

const CONNECTED = `${Address.checksum(account)} with Pocket`;

describe("walletconnect/guides/sessions", () => {
  it.live("the same phone after a reload, one that is off, and another one", () =>
    Effect.gen(function* () {
      yield* reown;
      const theirs = yield* phone();
      const page = yield* browser({});
      yield* Effect.gen(function* () {
        yield* page.open((yield* visit).PhoneLogin);
        yield* page.click("Connect your phone");
        yield* theirs.scan(yield* code(page));
        yield* page.shows(CONNECTED);
      }).pipe(Effect.scoped);

      const files = yield* visit;
      yield* page.open(files.PhoneLogin);
      yield* page.shows(CONNECTED);
      yield* page.click("Accept the terms");
      yield* eventually(() => theirs.asked.length === 2);
      yield* page.shows("Disconnect");

      // a payment is on the phone, and the text waits behind it: one question at a time
      theirs.says("never");
      const now = yield* inside(files, Stream.runHead(files.phone));
      const { session } = Option.getOrThrow(now)!;
      const paying = yield* inside(
        files,
        Tx.send({ to: account, value: 1n }).pipe(Effect.provide(session.signer), Effect.flip),
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* eventually(() => theirs.asked.length === 3);
      yield* page.click("Accept the terms");
      yield* page.shows("Open Pocket on your phone, and confirm. Keep this page open.");
      yield* page.click("Use another phone");
      yield* page.shows("Connect your phone");
      // it may have paid: a page does not say that nothing was sent
      assert.strictEqual((yield* Fiber.join(paying))._tag, "TxLost");
      yield* page.click("Connect your phone");
      yield* code(page);
      assert.deepStrictEqual(theirs.asked, [
        "Example",
        "I accept the terms of Example",
        "Transaction",
      ]);
    }),
  );

  it.live("a phone that leaves, and two tabs", () =>
    Effect.gen(function* () {
      yield* reown;
      const theirs = yield* phone();
      const page = yield* browser({});
      const tab = yield* visit;
      const other = yield* visit;
      yield* page.open(tab.PhoneLogin);
      yield* page.click("Connect your phone");
      yield* theirs.scan(yield* code(page));
      yield* page.shows(CONNECTED);

      // the other tab connects with no code
      const codes: Array<string | undefined> = [];
      yield* inside(
        other,
        other.connect((text) => void codes.push(text)),
      );
      assert.deepStrictEqual(codes, []);

      const [session] = yield* theirs.wallet.sessions;
      yield* session!.disconnect;
      yield* page.shows("Connect your phone");
      assert.isUndefined(shown(page));
      const left = Stream.filter(other.phone, (phone) => phone === undefined);
      yield* inside(other, Stream.runHead(left));

      // and it is disconnected with the first one
      yield* page.click("Connect your phone");
      yield* theirs.scan(yield* code(page));
      yield* page.shows(CONNECTED);
      yield* inside(
        other,
        other.connect(() => {}),
      );
      yield* page.click("Disconnect");
      yield* inside(other, Stream.runHead(left));
    }),
  );
});
