/** The page around this one, as a browser has it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Layer, Scope, Stream } from "effect";
import type { Received } from "../../src/safe/app/frame.ts";
import { around } from "../../src/safe/app/frame.ts";
import * as SafeApp from "../../src/safe/SafeApp.ts";
import { page as opened, type Page } from "../wallets/page.ts";
import { SITE, turn } from "./around.ts";

/** The window of the page around, which another site cannot look into: it can only be written to. */
const parentOf = () => {
  const posted: Array<{ readonly message: any; readonly origin: string }> = [];
  return {
    posted,
    postMessage: (message: unknown, origin: string) => void posted.push({ message, origin }),
  };
};

/** Puts a page in a frame. `said` is the origins the browser says are around it. */
const framed = (page: Page, said?: ReadonlyArray<string>) => {
  const parent = parentOf();
  Object.assign(page, { parent, location: { ancestorOrigins: said } });
  return parent;
};

/** A message comes to the page, as the browser gives it. */
const receive = (page: Page, message: Received & { readonly source: unknown }) =>
  page.dispatchEvent(Object.assign(new Event("message"), message));

describe("the page around", () => {
  it.effect("is none without a window, or in a page of its own", () =>
    Effect.gen(function* () {
      assert.isUndefined(around());
      const page = yield* opened;
      assert.isUndefined(around());
      Object.assign(page, { parent: page });
      assert.isUndefined(around());
    }),
  );

  it.effect("has the origin the browser says, when it says one", () =>
    Effect.gen(function* () {
      const page = yield* opened;
      // Firefox has no `ancestorOrigins`, and a browser writes "null" for an origin it hides
      framed(page);
      assert.isUndefined(around()!.parent);
      framed(page, ["null"]);
      assert.isUndefined(around()!.parent);
      framed(page, [SITE, "https://around-both.example"]);
      assert.strictEqual(around()!.parent, SITE);
    }),
  );

  it.effect("is one the browser says nothing of, when the page may not read who it is", () =>
    Effect.gen(function* () {
      const page = yield* opened;
      const parent = framed(page);
      const refuses = () => {
        throw new DOMException("Blocked a frame from reading it", "SecurityError");
      };
      for (const location of [
        Object.defineProperty({}, "ancestorOrigins", { get: refuses }),
        { ancestorOrigins: Object.defineProperty([], 0, { get: refuses }) },
      ]) {
        Object.assign(page, { location });
        const frame = around()!;
        assert.isUndefined(frame.parent);
        frame.post({ id: "1" }, "*");
      }
      assert.strictEqual(parent.posted.length, 2);
    }),
  );

  it.effect("is written to by its origin, and heard alone", () =>
    Effect.gen(function* () {
      const page = yield* opened;
      const parent = framed(page);
      const frame = around()!;
      frame.post({ id: "1" }, SITE);
      assert.deepStrictEqual(parent.posted, [{ message: { id: "1" }, origin: SITE }]);

      const heard: Array<unknown> = [];
      const stop = frame.listen(({ data, origin }) => heard.push({ data, origin }));
      receive(page, { source: parent, origin: SITE, data: "from the page around" });
      // a popup of Safe{Wallet}, or a frame inside this page
      receive(page, { source: parentOf(), origin: SITE, data: "from another window" });
      receive(page, { source: null, origin: SITE, data: "from nobody" });
      assert.deepStrictEqual(heard, [{ data: "from the page around", origin: SITE }]);
      stop();
      assert.strictEqual(page.listenerCount("message"), 0);
    }),
  );
});

describe("SafeApp.layer", () => {
  const now = SafeApp.SafeApp.use(({ around }) => around);

  it.effect("does nothing on a server, and in a page of its own", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Effect.provide(now, SafeApp.layer()), { _tag: "Outside" });
      const page = yield* opened;
      assert.deepStrictEqual(yield* Effect.provide(now, SafeApp.layer()), { _tag: "Outside" });
      assert.strictEqual(page.listenerCount("message"), 0);
    }),
  );

  it.effect("finds the Safe around the page", () =>
    Effect.gen(function* () {
      const page = yield* opened;
      const parent = framed(page, [SITE]);
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(SafeApp.layer(), scope);
      yield* Effect.gen(function* () {
        const states: Array<SafeApp.Around> = [];
        const app = yield* SafeApp.SafeApp;
        yield* app.changes.pipe(
          Stream.runForEach((state) => Effect.sync(() => void states.push(state))),
          Effect.forkScoped({ startImmediately: true }),
        );
        const { id } = parent.posted[0]!.message;
        receive(page, { source: parent, origin: SITE, data: { id, success: true, data: {} } });
        yield* turn;
        assert.deepStrictEqual(states, [{ _tag: "Asking" }, { _tag: "Safe" }]);
      }).pipe(Effect.provide(context));
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual(page.listenerCount("message"), 0);
    }),
  );

  it.effect("is told which sites to trust", () =>
    Effect.gen(function* () {
      const page = yield* opened;
      const parent = framed(page, ["https://safe.example"]);
      yield* Effect.scoped(Layer.build(SafeApp.layer()));
      assert.deepStrictEqual(parent.posted, []);
      yield* Effect.scoped(Layer.build(SafeApp.layer({ origins: ["https://safe.example"] })));
      assert.strictEqual(parent.posted[0]!.origin, "https://safe.example");
    }),
  );
});
