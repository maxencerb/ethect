import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import * as Address from "@ethect/core/Address";
import type { Siwe } from "@ethect/core/siwe";
import { type Browser, browser } from "../../../core/test/guides/browser.ts";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import { account, phone } from "../harness/person.ts";
import { reown } from "../harness/reown.ts";
import { code, drawn, type Login, shown } from "./drawn.ts";

// The files of `walletconnect/guides/connect`, rendered by React.

/** A visit, with what the page gives its server. */
const visit = Effect.fnUntraced(function* (page: Browser) {
  const files = yield* programs<{
    readonly Login: Login;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>(
    "walletconnect/guides/connect",
    ["walletconnect.ts", "connect.ts", "session.ts", "page.ts", "ShowCode.tsx", "Login.tsx"],
    undefined,
    undefined,
    drawn,
  );
  yield* Effect.addFinalizer(() => files.runtime.disposeEffect);
  const given: Array<Siwe.Signed> = [];
  const onSigned = (signed: Siwe.Signed) => void given.push(signed);
  yield* page.open(() => files.Login({ nonce: "a1b2c3d4e5", onSigned }));
  return given;
});

const LOG_IN = "Log in with your phone";

describe("walletconnect/guides/connect", () => {
  it.live("a code to scan or to copy, a login, and the next visit with no code", () =>
    Effect.gen(function* () {
      yield* reown;
      const theirs = yield* phone();
      const page = yield* browser({});
      const copied: Array<string> = [];
      const clipboard = { writeText: async (text: string) => void copied.push(text) };
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true }),
        ),
        () => Effect.sync(() => Reflect.deleteProperty(navigator, "clipboard")),
      );
      yield* Effect.gen(function* () {
        const given = yield* visit(page);
        yield* page.click(LOG_IN);
        const uri = yield* code(page);
        // drawn, and written under it
        assert.strictEqual(page.text(), `[${uri}]${uri}Copy the code`);
        yield* page.click("Copy the code");
        assert.deepStrictEqual(copied, [uri]);
        yield* theirs.scan(copied[0]!);
        yield* eventually(() => given.length === 1);
        assert.include(given[0]!.message, Address.checksum(account));
        yield* eventually(() => page.text() === LOG_IN);
      }).pipe(Effect.scoped);

      const given = yield* visit(page);
      yield* page.click(LOG_IN);
      yield* eventually(() => given.length === 1);
      assert.isUndefined(shown(page));
    }),
  );

  it.live("says why a login failed, and tries again", () =>
    Effect.gen(function* () {
      const { knows } = yield* reown;
      const theirs = yield* phone();
      const page = yield* browser({});
      const given = yield* visit(page);
      yield* knows(false);
      yield* page.click(LOG_IN);
      yield* page.shows("refused the project id");
      yield* page.shows(LOG_IN);

      yield* knows(true);
      theirs.says("no");
      yield* page.click(LOG_IN);
      yield* theirs.scan(yield* code(page));
      yield* eventually(() => page.text().startsWith(LOG_IN) && page.text() !== LOG_IN);
      assert.notInclude(page.text(), "project id");

      theirs.says("yes");
      yield* page.click(LOG_IN);
      yield* theirs.scan(yield* code(page));
      yield* eventually(() => given.length === 1);
      yield* eventually(() => page.text() === LOG_IN);
    }),
  );
});
