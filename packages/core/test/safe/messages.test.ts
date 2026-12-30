/** What the app and the page around it say to each other, message by message. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Wallets } from "../../src/index.ts";
import { type Options, make } from "../../src/safe/app/messages.ts";
import { type Around as State, SafeApp, wallets } from "../../src/safe/SafeApp.ts";
import { type Around, around, SITE, turn } from "./around.ts";

const OTHER = "https://other.example";

/** The app, with this page around it. */
const speaking = (page: Around, options?: Options) => make(page, options);

/** What is known of the page around, each time it changes. */
const watched = (app: SafeApp["Service"]) =>
  Effect.gen(function* () {
    const states: Array<State> = [];
    yield* app.changes.pipe(
      Stream.runForEach((state) => Effect.sync(() => void states.push(state))),
      Effect.forkScoped({ startImmediately: true }),
    );
    return states;
  });

/** The failure of a request, once `time` has passed. */
const failing = Effect.fnUntraced(function* (
  request: ReturnType<SafeApp["Service"]["request"]>,
  time: Parameters<typeof TestClock.adjust>[0],
) {
  const asking = yield* Effect.forkChild(Effect.flip(request), { startImmediately: true });
  yield* TestClock.adjust(time);
  return yield* Fiber.join(asking);
});

describe("the handshake", () => {
  it.effect("asks nothing when there is no page around, or one that is not trusted", () =>
    Effect.gen(function* () {
      const stranger = around(OTHER);
      for (const frame of [undefined, stranger]) {
        const app = yield* make(frame);
        assert.deepStrictEqual(yield* app.around, { _tag: "Outside" });
        assert.deepStrictEqual(yield* Stream.runCollect(app.changes), [{ _tag: "Outside" }]);
        const error = yield* Effect.flip(app.request("getSafeInfo"));
        assert.strictEqual(error.reason._tag, "Outside");
      }
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(stranger.sent, []);
      assert.strictEqual(stranger.listeners(), 0);
    }),
  );

  it.effect("asks again while the page around loads, and never names it to another", () =>
    Effect.gen(function* () {
      const page = around();
      const app = yield* speaking(page);
      const states = yield* watched(app);
      const counts: Array<number> = [];
      for (const pause of [0, 99, 1, 200, 400, 800]) {
        yield* TestClock.adjust(pause);
        counts.push(page.sent.length);
      }
      assert.deepStrictEqual(counts, [1, 1, 2, 3, 4, 5]);
      page.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(states, [{ _tag: "Asking" }, { _tag: "Safe" }]);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(page.sent.length, 5);
      assert.isTrue(page.sent.every(({ to }) => to === SITE));
      assert.isTrue(page.sent.every(({ env }) => env.sdkVersion === "9.1.0"));
      // one question, asked again
      assert.strictEqual(new Set(page.sent.map(({ id }) => id)).size, 1);
    }),
  );

  it.effect("goes on asking every 5 seconds a page that says nothing for an hour", () =>
    Effect.gen(function* () {
      const page = around();
      const app = yield* speaking(page);
      yield* TestClock.adjust("1 hour");
      const asked = page.sent.length;
      yield* TestClock.adjust("5 seconds");
      assert.strictEqual(page.sent.length, asked + 1);
      page.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Safe" });
    }),
  );

  it.effect("gives up after 2 seconds, and takes an answer that comes later", () =>
    Effect.gen(function* () {
      const page = around();
      const app = yield* speaking(page);
      const states = yield* watched(app);
      yield* TestClock.adjust("1999 millis");
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      const early = yield* failing(app.request("sendTransactions"), "1 millis");
      assert.strictEqual(early.reason._tag, "Outside");
      yield* TestClock.adjust("2 seconds");
      page.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(states, [{ _tag: "Asking" }, { _tag: "Outside" }, { _tag: "Safe" }]);
      const late = yield* Effect.forkChild(app.request("getSafeInfo"), { startImmediately: true });
      page.answer("getSafeInfo", "the Safe");
      assert.strictEqual(yield* Fiber.join(late), "the Safe");
    }),
  );

  for (const [time, seconds] of [
    ["5 seconds", 5],
    ["20 seconds", 20],
    ["an hour", 3_600],
  ] as const) {
    it.effect(`gives up nothing when the browser names the Safe: it answers after ${time}`, () =>
      Effect.gen(function* () {
        const page = around(SITE);
        // a time limit is for a page nobody names
        const app = yield* speaking(page, { timeout: "1 second" });
        const states = yield* watched(app);
        const early = yield* Effect.forkChild(app.request("rpcCall"), { startImmediately: true });
        yield* TestClock.adjust(seconds * 1_000);
        assert.deepStrictEqual(states, [{ _tag: "Asking" }]);
        assert.isUndefined(early.pollUnsafe());
        assert.deepStrictEqual(page.asked(), []);
        page.answer("getSafeInfo", {});
        yield* turn;
        assert.deepStrictEqual(states, [{ _tag: "Asking" }, { _tag: "Safe" }]);
        page.answer("rpcCall", "0x1");
        assert.strictEqual(yield* Fiber.join(early), "0x1");
      }),
    );
  }

  it.effect("waits as long as it is told, when the browser does not say who is around", () =>
    Effect.gen(function* () {
      const app = yield* speaking(around(), { timeout: "10 seconds" });
      yield* TestClock.adjust("9 seconds");
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* app.around, { _tag: "Outside" });
    }),
  );

  it.effect("takes the answer of a site that is trusted, and then of that one only", () =>
    Effect.gen(function* () {
      const [mine, theirs] = ["https://safe.example", "https://multisig.example"];
      // a URL is its origin, however it is written
      const page = around();
      const app = yield* speaking(page, { origins: [`${mine}/`, `${theirs}/welcome?a=b`] });
      assert.deepStrictEqual(
        page.sent.map(({ to }) => to),
        [mine, theirs],
      );
      page.answer("getSafeInfo", {}, OTHER);
      page.answer("getSafeInfo", {}, SITE);
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      page.answer("getSafeInfo", {}, theirs);
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Safe" });

      const asking = yield* Effect.forkChild(app.request("rpcCall"), { startImmediately: true });
      assert.strictEqual(page.sent.at(-1)!.to, theirs);
      page.answer("rpcCall", "from another trusted site", mine);
      page.answer("rpcCall", "from the Safe", theirs);
      assert.strictEqual(yield* Fiber.join(asking), "from the Safe");
      assert.strictEqual(page.sent.length, 3);
    }),
  );

  it.effect("sends nothing to what is no site, and still asks the others", () =>
    Effect.gen(function* () {
      const nobody = around();
      const app = yield* speaking(nobody, { origins: ["*", "", "safe.example", "file:///safe"] });
      assert.deepStrictEqual(yield* app.around, { _tag: "Outside" });
      assert.deepStrictEqual(nobody.sent, []);
      assert.strictEqual(nobody.listeners(), 0);

      const page = around();
      yield* speaking(page, { origins: ["*", SITE] });
      assert.deepStrictEqual(
        page.sent.map(({ to }) => to),
        [SITE],
      );
    }),
  );

  it.effect("asks only the page around, when the browser names it", () =>
    Effect.gen(function* () {
      const page = around("https://safe.example");
      yield* speaking(page, { origins: [SITE, "https://safe.example"] });
      assert.deepStrictEqual(
        page.sent.map(({ to }) => to),
        ["https://safe.example"],
      );
    }),
  );

  it.effect("does not take what is no answer for one", () =>
    Effect.gen(function* () {
      const page = around();
      const app = yield* speaking(page);
      const { id } = page.sent[0]!;
      // the theme, which Safe{Wallet} says to every app, and what other scripts post
      page.say({ id, success: true, data: { darkMode: true } }, OTHER);
      page.say({ id: "of-nobody", success: true, data: {} });
      page.say({ id, data: {} });
      page.say({ id: 1, success: true });
      page.say({ success: true });
      page.say(`{"id":"${id}","success":true}`);
      page.say(null);
      page.say(undefined);
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      // one that refuses to say what it is did not say it is a Safe
      page.refuse("getSafeInfo", "No");
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      page.say({ id, success: true, data: {} });
      yield* turn;
      // that question was answered already
      assert.deepStrictEqual(yield* app.around, { _tag: "Asking" });
      yield* TestClock.adjust("100 millis");
      page.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(yield* app.around, { _tag: "Safe" });
    }),
  );

  it.effect("stops listening and asking with the scope", () =>
    Effect.gen(function* () {
      const page = around();
      const scope = yield* Scope.make();
      yield* Scope.provide(speaking(page), scope);
      assert.strictEqual(page.listeners(), 1);
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual(page.listeners(), 0);
      const asked = page.sent.length;
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(page.sent.length, asked);
    }),
  );
});

describe("a request", () => {
  const inside = Effect.gen(function* () {
    const page = around(SITE, { getSafeInfo: () => ({}) });
    const app = yield* speaking(page);
    yield* turn;
    return { app, page };
  });

  it.effect("waits for the handshake, then is asked", () =>
    Effect.gen(function* () {
      const page = around(SITE);
      const app = yield* speaking(page);
      const asking = yield* Effect.forkChild(app.request("rpcCall", { call: "eth_chainId" }), {
        startImmediately: true,
      });
      assert.deepStrictEqual(page.asked(), []);
      page.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(page.asked(), ["rpcCall"]);
      assert.deepStrictEqual(page.sent.at(-1)!.params, { call: "eth_chainId" });
      page.answer("rpcCall", "0x1");
      assert.strictEqual(yield* Fiber.join(asking), "0x1");
    }),
  );

  it.effect("has 10 seconds, or the time it is given", () =>
    Effect.gen(function* () {
      const { app, page } = yield* inside;
      const late = yield* Effect.forkChild(Effect.flip(app.request("a")), {
        startImmediately: true,
      });
      yield* TestClock.adjust("9999 millis");
      assert.isUndefined(late.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      const error = yield* Fiber.join(late);
      assert.strictEqual(error.reason._tag, "NoAnswer");
      assert.strictEqual(error.message, "Safe{Wallet} did not answer a in time");
      // an answer nobody waits for any more
      page.answer("a", 1);

      const sooner = yield* failing(app.request("b", [], { timeout: "1 second" }), "1 second");
      assert.strictEqual(sooner.reason._tag, "NoAnswer");

      const prompt = yield* Effect.forkChild(app.request("c", [], { timeout: "Infinity" }), {
        startImmediately: true,
      });
      yield* TestClock.adjust("7 days");
      page.answer("c", "signed");
      assert.strictEqual(yield* Fiber.join(prompt), "signed");
    }),
  );

  it.effect("gives each question its own answer", () =>
    Effect.gen(function* () {
      const { app, page } = yield* inside;
      const both = yield* Effect.forkChild(
        Effect.all([app.request("a"), app.request("b")], { concurrency: 2 }),
        { startImmediately: true },
      );
      page.answer("b", 2);
      page.answer("a", 1);
      assert.deepStrictEqual(yield* Fiber.join(both), [1, 2]);
    }),
  );

  it.effect("fails with what the page around says", () =>
    Effect.gen(function* () {
      const { app, page } = yield* inside;
      const refused = (error: unknown) =>
        Effect.gen(function* () {
          const asking = yield* Effect.forkChild(Effect.flip(app.request("sendTransactions")), {
            startImmediately: true,
          });
          page.refuse("sendTransactions", error);
          return yield* Fiber.join(asking);
        });
      const said = yield* refused("Transaction was rejected");
      assert.deepStrictEqual(said.reason, {
        _tag: "Refused",
        answer: "Transaction was rejected",
      });
      assert.strictEqual(
        said.message,
        "Safe{Wallet} refused sendTransactions: Transaction was rejected",
      );
      const escape = String.fromCharCode(27);
      const styled = yield* refused(`${escape}[2Jgone`);
      assert.strictEqual(styled.message, "Safe{Wallet} refused sendTransactions: <U+001B>[2Jgone");
      const silent = yield* refused({ code: 1 });
      assert.deepStrictEqual(silent.reason, { _tag: "Refused" });
      assert.strictEqual(
        silent.message,
        "Safe{Wallet} refused sendTransactions: it does not say why",
      );
    }),
  );

  it.effect("fails when its params are nothing another page can be given", () =>
    Effect.gen(function* () {
      const { app, page } = yield* inside;
      const error = yield* Effect.flip(app.request("rpcCall", { on: () => undefined }));
      assert.strictEqual(error.reason._tag, "Refused");
      assert.include(error.message, "plain data");
      assert.deepStrictEqual(page.asked(), []);
    }),
  );
});

describe("the wallets of the page", () => {
  /** What the list has, each time it changes, with this page around. */
  const lists = (page: Around | undefined) =>
    Effect.gen(function* () {
      const seen: Array<ReadonlyArray<string>> = [];
      const names = (list: ReadonlyArray<Wallets.Wallet>) => list.map(({ id }) => id);
      yield* Wallets.changes.pipe(
        Stream.runForEach((list) => Effect.sync(() => void seen.push(names(list)))),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* turn;
      yield* TestClock.adjust("2 seconds");
      page?.answer("getSafeInfo", {});
      yield* turn;
      assert.deepStrictEqual(names(yield* Wallets.get), seen.at(-1));
      return seen;
    }).pipe(
      Effect.provide(wallets.pipe(Layer.provide(Layer.effect(SafeApp)(make(page))))),
      Effect.scoped,
    );

  it.effect("have the Safe while the page around may be one", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* lists(around()), [["safe"], [], ["safe"]]);
      assert.deepStrictEqual(yield* lists(around(OTHER)), [[]]);
      assert.deepStrictEqual(yield* lists(undefined), [[]]);
    }),
  );
});
