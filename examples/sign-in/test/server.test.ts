import { join } from "node:path";
import { assert, layer } from "@effect/vitest";
import { Effect, Fiber, Layer, Redacted } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { TestClock } from "effect/testing";
import { Address, Connection, Signing, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { SafeApp } from "@ethect/core/safe";
import { Siwe } from "@ethect/core/siwe";
import { TestSafe } from "@ethect/core/testing";
import { eventually, Local, temporaryFolder } from "@ethect/examples-devnet";
import { node } from "../src/node.ts";
import { Api } from "../src/server/api.ts";
import { Store } from "../src/server/Store.ts";

const site = new URL("https://app.example.com");
const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** The first account of anvil, by its key. */
const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const Alice = Signing.privateKey(
  Redacted.make("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"),
);

const database = Effect.map(temporaryFolder, (folder) => join(folder, "sign-in.db"));

/** The server over a database, for as long as the scope is open. `ask` keeps the cookie. */
const start = (file: string) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Layer.merge(Store.layer(file), Layer.effectContext(Effect.context<Transport.Transport>())),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(Api(site, anvil.id), {
      disableLogger: true,
    });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      Effect.promise(async () => {
        const request = new Request(new URL(path, site), {
          method,
          headers: { origin: site.origin, ...headers },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        const response = await handler(request, context);
        const cookie = response.headers.get("set-cookie") ?? "";
        return {
          status: response.status,
          body: (await response.json()) as any,
          cookie,
          session: { cookie: cookie.split(";")[0]! },
        };
      });
  });
type Ask = Effect.Success<ReturnType<typeof start>>;

/** A message for a nonce of the server, signed by the signer in context. */
const sign = (ask: Ask, fields: Partial<Siwe.Fields> = {}) =>
  Effect.gen(function* () {
    const { body } = yield* ask("POST", "/api/nonce");
    return yield* Siwe.signIn({ domain: site.host, uri: site.origin, ...body, ...fields });
  });

/** No key needs a node: this one does not answer. */
const NoNode = Transport.layer(node(anvil, "http://127.0.0.1:1")).pipe(
  Layer.provide(FetchHttpClient.layer),
);

layer(NoNode)("a key", (it) => {
  it.effect("signs in, keeps a list, and signs out", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      assert.isNull((yield* ask("GET", "/api/session")).body);
      const { status, body, cookie, session } = yield* ask(
        "POST",
        "/api/session",
        yield* sign(ask),
      );
      assert.strictEqual(status, 200);
      assert.deepStrictEqual(body, { address: ALICE, following: [] });
      for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=86400"]) {
        assert.include(cookie, part);
      }

      const path = `/api/following/${BOB}`;
      assert.strictEqual((yield* ask("PUT", path)).status, 401);
      yield* ask("PUT", path, undefined, session);
      const again = yield* ask("PUT", path, undefined, session);
      assert.deepStrictEqual(again.body.following, [BOB]);
      const odd = yield* ask("PUT", "/api/following/0x12", undefined, session);
      assert.strictEqual(odd.status, 400);
      assert.include(odd.body.message, "not an address");
      const less = yield* ask("DELETE", path, undefined, session);
      assert.deepStrictEqual(less.body.following, []);

      const out = yield* ask("DELETE", "/api/session", undefined, session);
      assert.include(out.cookie, "Max-Age=0");
      // The session is over on the server too, for whoever kept the cookie.
      assert.isNull((yield* ask("GET", "/api/session", undefined, session)).body);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is refused with a nonce that was used, or that is too old", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const signed = yield* sign(ask);
      assert.strictEqual((yield* ask("POST", "/api/session", signed)).status, 200);
      const twice = yield* ask("POST", "/api/session", signed);
      assert.strictEqual(twice.status, 401);
      assert.strictEqual(twice.cookie, "");

      const late = yield* sign(ask);
      yield* TestClock.adjust("11 minutes");
      assert.strictEqual((yield* ask("POST", "/api/session", late)).status, 401);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is refused with a message for another site, or from another site", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const elsewhere = yield* sign(ask, { domain: "evil.example.com" });
      const refused = yield* ask("POST", "/api/session", elsewhere);
      assert.strictEqual(refused.status, 401);

      const signed = yield* sign(ask);
      const evil = { origin: "https://evil.example.com" };
      assert.strictEqual((yield* ask("POST", "/api/session", signed, evil)).status, 403);
      assert.strictEqual((yield* ask("POST", "/api/session", { message: "hi" })).status, 400);
      // Neither used the nonce up.
      assert.strictEqual((yield* ask("POST", "/api/session", signed)).status, 200);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("stays signed in over a restart, and for a day", () =>
    Effect.gen(function* () {
      const file = yield* database;
      const [signed, late] = yield* Effect.scoped(
        Effect.gen(function* () {
          const ask = yield* start(file);
          return [yield* sign(ask), yield* sign(ask)];
        }),
      );
      const { session } = yield* Effect.scoped(
        Effect.flatMap(start(file), (ask) => ask("POST", "/api/session", signed)),
      );
      const ask = yield* start(file);
      const { body } = yield* ask("GET", "/api/session", undefined, session);
      assert.strictEqual(body.address, ALICE);
      assert.strictEqual((yield* ask("POST", "/api/session", signed)).status, 401);
      assert.strictEqual((yield* ask("POST", "/api/session", late)).status, 200);

      yield* TestClock.adjust("1 day");
      assert.isNull((yield* ask("GET", "/api/session", undefined, session)).body);
    }).pipe(Effect.provide(Alice)),
  );
});

layer(Local.chain(anvil, { node }), { excludeTestServices: true })("a contract account", (it) => {
  it.effect("signs in when its code says that it signed", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const account = Address.makeUnsafe("0x5a17000000000000000000000000000000000001");
      const { body: given } = yield* ask("POST", "/api/nonce");
      const { text: message } = yield* Siwe.make({
        domain: site.host,
        uri: site.origin,
        address: account,
        ...given,
      });
      const signed = { message, signature: "0x1234" };
      assert.strictEqual((yield* ask("POST", "/api/session", signed)).status, 401);
      // Answers `isValidSignature` with yes, whatever it is asked (ERC-1271).
      yield* Anvil.setCode(account, "0x631626ba7e60e01b60005260206000f3");
      const { body } = yield* ask("POST", "/api/session", signed);
      assert.strictEqual(body.address, Address.checksum(account));
    }),
  );

  it.effect("signs in as a Safe, once two owners have signed", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const [alice, bob] = yield* Eth.accounts();
      const page = yield* TestSafe.make({ owners: [alice!, bob!], threshold: 2 });
      const App = Signing.connected().pipe(
        Layer.provideMerge(Connection.layer()),
        Layer.provideMerge(SafeApp.wallets),
        Layer.provideMerge(page.layer),
      );
      const signed = yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        const signing = yield* Effect.forkChild(sign(ask));
        const [waiting] = yield* page.messages.pipe(eventually((all) => all.length === 1));
        yield* page.confirm(waiting!.id, bob!);
        return yield* Fiber.join(signing);
      }).pipe(Effect.provide(App));
      const { body } = yield* ask("POST", "/api/session", signed);
      assert.strictEqual(body.address, Address.checksum(page.address));
    }),
  );
});
