// @vitest-environment happy-dom
/** "Copy link" and "Copy address": in each browser, or it is not said that it is copied. */
import { afterEach, assert, beforeEach, describe, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Connection } from "@ethect/core";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletList } from "../src/WalletList.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, bob, page, showing, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

const uri = "wc:1743646e@2?symKey=8f01";

/** What the page has copied. */
const copied: Array<string> = [];
beforeEach(() => {
  copied.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "execCommand");
});

// --- the browser -------------------------------------------------------------------------------

const hasClipboard = () =>
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => {
    copied.push(text);
  });
const refusesIt = () =>
  vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
/** As a page that is not on https. */
const hasNone = () =>
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);

/** What there was before the clipboard: it asks the page what to copy. */
const asksWhat = () =>
  Object.assign(document, {
    execCommand: () => {
      const clipboardData = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", { clipboardData, cancelable: true }));
      copied.push(clipboardData.getData("text/plain"));
      return true;
    },
  });
/** The same in a browser that says yes, and asks nobody. */
const asksNobody = () => Object.assign(document, { execCommand: () => true });

// --- the page ----------------------------------------------------------------------------------

const link = Effect.map(draw(WalletList, {}), (list) => ({
  ...list,
  text: uri,
  copy: "Copy link",
  isCopied: "Link copied",
}));
const address = Effect.map(draw(WalletAccount, {}), (account) => ({
  ...account,
  text: alice,
  copy: "Copy address",
  isCopied: "Address copied",
}));

/** Somebody who has an account, and is asked by another wallet to scan its code. */
const shop = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const phone = yield* showing("phone");
    yield* Effect.gen(function* () {
      yield* Connection.reconnect;
      yield* WalletUi.WalletUi.use((ui) => ui.pick("phone"));
      yield* phone.code(undefined, uri);
      return yield* test;
    }).pipe(
      page({
        wallets: [phone.wallet, wallet("one", { isKnown: true }).wallet],
        initial: { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 },
      }),
    );
  });

/** The person may pick another account or wallet before the browser says that it copied. */
const slowClipboard = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation((text) => {
    copied.push(text);
    return promise;
  });
  return Effect.andThen(Effect.sync(resolve), turn);
};

it.effect("what the clipboard copied late is the address of the account before", () => {
  const one = wallet("one", { isKnown: true });
  return Effect.gen(function* () {
    const done = slowClipboard();
    yield* Connection.reconnect;
    const { click, copy, has, isCopied } = yield* address;
    yield* click(copy);
    yield* one.has([bob]);
    yield* done;
    assert.deepStrictEqual(copied, [alice]);
    assert.isFalse(has(isCopied));
    assert.isTrue(has(copy));
  }).pipe(
    page({
      wallets: [one.wallet],
      initial: { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 },
    }),
  );
});

it.effect("a late copy of a link does not give the next code to an app", () =>
  Effect.gen(function* () {
    const one = yield* showing("one");
    const two = yield* showing("two");
    yield* Effect.gen(function* () {
      const done = slowClipboard();
      const ui = yield* WalletUi.WalletUi;
      yield* ui.pick("one");
      yield* one.code(undefined, uri);
      const { click, copy, has, isCopied } = yield* link;
      yield* click(copy);
      yield* ui.pick("two");
      yield* two.code(undefined, "wc:2");
      yield* done;
      assert.deepStrictEqual(copied, [uri]);
      assert.isFalse(has(isCopied));
      yield* ui.leave;
      yield* turn;
      assert.deepStrictEqual(two.did, ["cancel"]);
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  }),
);

for (const [name, drawn] of Object.entries({ link, address })) {
  describe(`the ${name}`, () => {
    for (const [browser, is] of Object.entries({
      "a clipboard": () => hasClipboard(),
      "no clipboard": () => {
        hasNone();
        asksWhat();
      },
    })) {
      it.effect(`is copied in the press, since it is refused later: ${browser}`, () => {
        is();
        return shop(
          Effect.gen(function* () {
            const { click, copy, has, isCopied, text } = yield* drawn;
            yield* click(copy);
            assert.deepStrictEqual(copied, [text]);
            yield* turn;
            assert.isTrue(has(isCopied));
            yield* TestClock.adjust("2 seconds");
            yield* turn;
            assert.isTrue(has(copy));
          }),
        );
      });
    }

    it.effect("is all that is copied, on a page that adds to what people copy", () => {
      hasNone();
      asksWhat();
      const adds = ({ clipboardData }: ClipboardEvent) =>
        clipboardData?.setData("text/plain", "Read more at https://app.test");
      return shop(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => document.addEventListener("copy", adds)),
            () => Effect.sync(() => document.removeEventListener("copy", adds)),
          );
          const { copy, press, text } = yield* drawn;
          yield* press(copy);
          assert.deepStrictEqual(copied, [text]);
        }),
      );
    });

    it.effect("is copied where the clipboard is refused, as in the frame of another site", () => {
      refusesIt();
      asksWhat();
      return shop(
        Effect.gen(function* () {
          const { copy, has, isCopied, press, text } = yield* drawn;
          yield* press(copy);
          assert.deepStrictEqual(copied, [text]);
          assert.isTrue(has(isCopied));
        }),
      );
    });

    for (const [browser, is] of Object.entries({
      "it says that it did": asksNobody,
      "it has nothing to copy with": () => {},
    })) {
      it.effect(`is not said to be copied by a browser that does not: ${browser}`, () => {
        refusesIt();
        is();
        return shop(
          Effect.gen(function* () {
            const { copy, has, isCopied, press } = yield* drawn;
            yield* press(copy);
            assert.isFalse(has(isCopied));
            assert.isTrue(has(copy));
            // what the person copies after that is theirs
            asksWhat().execCommand();
            assert.deepStrictEqual(copied, [""]);
          }),
        );
      });
    }
  });
}
