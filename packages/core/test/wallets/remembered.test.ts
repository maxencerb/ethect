import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Layer, Scope } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Wallets } from "../../src/index.ts";
import { alice, asked, bob, gives, wallet as scripted, wire } from "../signer/wallet/scripted.ts";
import { announcing, app, listed, turn, until } from "./app.ts";

/** `document`, as far as a cookie goes: a jar, and every text it was given. */
const browser = (held: Record<string, string> = {}) => {
  const jar = new Map(Object.entries(held));
  const written: Array<string> = [];
  const document = {
    get cookie() {
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(text: string) {
      written.push(text);
      const [, name, value] = /^([^=]*)=([^;]*)/.exec(text)!;
      jar.set(name!, value!);
    },
  };
  return { document, written };
};

/** Puts a `document` on `globalThis` for as long as the scope. */
const page = (document: object) =>
  Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { document })),
    () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "document")),
  );

const connected = { status: "connected", wallet: "one", accounts: [alice], chainId: 1 } as const;

/** A wallet that gives alice without a prompt, and one prompt away. */
const willing = (accounts: ReadonlyArray<string> = [wire.alice]) =>
  scripted({
    eth_accounts: gives(accounts),
    eth_requestAccounts: gives(accounts),
    eth_chainId: gives("0x1"),
  });

/** A visit: what runs in it has the layer over these wallets, and the page closes when it ends. */
const visit = (
  wallets: Layer.Layer<Wallets.Wallets>,
  options?: Parameters<typeof Connection.remembered>[0],
) => Effect.provide(Connection.remembered(options).pipe(Layer.provideMerge(wallets)));

/** The cookie of a visit that left alice connected to the wallet "one". */
const cookieOf = (state: Connection.State) =>
  Connection.toCookie(state).split(";")[0]!.slice("connection=".length);

describe("Connection.remembered", () => {
  it.effect("finds the connection of the last visit again, with no prompt", () =>
    Effect.gen(function* () {
      const { document } = browser({ theme: "dark" });
      yield* page(document);
      const provider = willing();
      const wallet = listed("one", provider);

      // A first visit: nothing is remembered, and no wallet is asked.
      yield* Effect.gen(function* () {
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });
        assert.deepStrictEqual(asked(provider), []);
        yield* Connection.connect(wallet);
        yield* turn;
      }).pipe(visit(Wallets.of([wallet])));
      const stored = { ...connected, status: "reconnecting" };
      assert.deepStrictEqual<unknown>(Connection.fromCookie(document.cookie), stored);

      // The next one.
      const again = willing();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual<unknown>(yield* Connection.get, stored);
        yield* until("connected");
        assert.deepStrictEqual(yield* Connection.get, connected);
      }).pipe(visit(Wallets.of([listed("one", again)])));
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
      assert.include(document.cookie, "theme=dark");
    }),
  );

  it.effect("keeps the cookie in step with the wallet, until the page closes", () =>
    Effect.gen(function* () {
      const { document, written } = browser({ connection: cookieOf(connected) });
      yield* page(document);
      const provider = willing();
      const read = () => Connection.fromCookie(document.cookie);
      const scope = yield* Scope.make();
      const services = yield* Connection.remembered().pipe(
        Layer.provide(Wallets.of([listed("one", provider)])),
        Layer.buildWithScope(scope),
      );
      yield* Effect.provide(until("connected"), services);
      yield* turn;

      provider.emit("accountsChanged", [wire.bob]);
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 1 });
      provider.emit("chainChanged", "0xa");
      yield* turn;
      assert.deepInclude(read(), { accounts: [bob], chainId: 10 });

      yield* Effect.provide(Connection.disconnect, services);
      yield* turn;
      assert.deepStrictEqual(read(), { status: "disconnected", left: "one" });
      // Once: it does not come back by itself.
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);

      yield* Effect.provide(Connection.connect(listed("one", provider)), services);
      yield* turn;
      yield* Scope.close(scope, Exit.void);
      const { length } = written;
      provider.emit("accountsChanged", [wire.alice]);
      yield* turn;
      assert.strictEqual(written.length, length);
      assert.deepInclude(read(), { accounts: [alice], wallet: "one" });
    }),
  );

  it.effect("writes and reads the cookie as its options say", () =>
    Effect.gen(function* () {
      const other = cookieOf({ ...connected, accounts: [bob] });
      const { document, written } = browser({ connection: other, wallet: cookieOf(connected) });
      yield* page(document);
      const options = {
        name: "wallet",
        maxAge: "30 days",
        path: "/app",
        domain: "example.com",
        secure: true,
        sameSite: "strict",
      } as const;
      yield* Effect.gen(function* () {
        assert.deepInclude(yield* Connection.get, { accounts: [alice] });
        yield* until("connected");
        yield* turn;
      }).pipe(visit(Wallets.of([listed("one", willing())]), options));
      assert.strictEqual(written.at(-1), Connection.toCookie(connected, options));
      assert.include(document.cookie, `connection=${other}`);
    }),
  );

  it.effect("gives up a wallet that does not show up, after `reconnectTimeout`", () =>
    Effect.gen(function* () {
      const { document } = browser({ connection: cookieOf(connected) });
      yield* page(document);
      const { layer } = yield* announcing;
      yield* Effect.gen(function* () {
        yield* turn;
        yield* TestClock.adjust("4 seconds");
        assert.strictEqual((yield* Connection.get).status, "reconnecting");
        yield* TestClock.adjust("1 second");
        yield* until("disconnected");
        yield* turn;
      }).pipe(visit(layer, { reconnectTimeout: "5 seconds" }));
      assert.deepStrictEqual(Connection.fromCookie(document.cookie), { status: "disconnected" });
    }),
  );

  it.effect("is `Connection.layer()` where there is no document", () =>
    Effect.gen(function* () {
      const provider = willing();
      // The wallet a page runs inside, which `reconnect` would connect.
      const host = { ...listed("one", provider), host: true };
      const seen = Effect.gen(function* () {
        yield* turn;
        const before = yield* Connection.get;
        yield* Connection.connect(host);
        return [before, yield* Connection.get];
      });
      const remembered = yield* seen.pipe(visit(Wallets.of([host])));
      assert.deepStrictEqual(asked(provider), ["eth_requestAccounts", "eth_chainId"]);
      assert.deepStrictEqual(remembered, yield* seen.pipe(app({}, Wallets.of([host]))));
      assert.deepStrictEqual(remembered, [{ status: "disconnected" }, connected]);
    }),
  );

  it.effect("connects in a frame that has no cookies", () =>
    Effect.gen(function* () {
      const refused = () => {
        throw new Error("The document is sandboxed and lacks the 'allow-same-origin' flag.");
      };
      yield* page(Object.defineProperty({}, "cookie", { get: refused, set: refused }));
      const wallet = listed("one", willing());
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });
        yield* Connection.connect(wallet);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connected);
      }).pipe(visit(Wallets.of([wallet])));
    }),
  );
});
