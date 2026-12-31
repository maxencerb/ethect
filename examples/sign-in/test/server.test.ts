import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { assert, layer } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { TestClock } from "effect/testing";
import { Abi, Address, Connection, Hash, SignOnly, Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { SafeApp } from "@ethect/core/safe";
import { Siwe } from "@ethect/core/siwe";
import { AnvilNode, TestSafe, TestSigner } from "@ethect/core/testing";
import { eventually, Local, temporaryFolder } from "@ethect/examples-devnet";
import { Api } from "../src/server/api.ts";
import { Store } from "../src/server/Store.ts";

const site = new URL("https://app.example.com");
const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** The first account of anvil, by its key. */
const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const Alice = SignOnly.privateKey(TestSigner.keys[0]);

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
          ...(body !== undefined && {
            body: typeof body === "string" ? body : JSON.stringify(body),
          }),
        });
        const response = await handler(request, context);
        const cookie = response.headers.get("set-cookie") ?? "";
        return {
          status: response.status,
          body: (await response.json()) as any,
          frames: response.headers.get("content-security-policy"),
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
const NoNode = Transport.layer(anvil.pipe(Transport.http("http://127.0.0.1:1"))).pipe(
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
      for (const part of [
        "__Host-session=",
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        "Path=/",
        "Max-Age=86400",
      ]) {
        assert.include(cookie, part);
      }

      const path = `/api/following/${ALICE}/${BOB}`;
      assert.strictEqual((yield* ask("PUT", path)).status, 401);
      yield* ask("PUT", path, undefined, session);
      const again = yield* ask("PUT", path, undefined, session);
      assert.deepStrictEqual(again.body.following, [BOB]);
      const odd = yield* ask("PUT", `/api/following/${ALICE}/0x12`, undefined, session);
      assert.strictEqual(odd.status, 400);
      assert.include(odd.body.message, "not an address");
      const less = yield* ask("DELETE", path, undefined, session);
      assert.deepStrictEqual(less.body.following, []);

      const out = yield* ask("DELETE", "/api/session", undefined, session);
      // A browser ignores a removal of this cookie that is not `Secure`.
      for (const part of ["__Host-session=;", "Max-Age=0", "Path=/", "Secure"]) {
        assert.include(out.cookie, part);
      }
      // The session is over on the server too, for whoever kept the cookie.
      assert.isNull((yield* ask("GET", "/api/session", undefined, session)).body);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("changes its own list only, and from our page only", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const { session } = yield* ask("POST", "/api/session", yield* sign(ask));
      const evil = { ...session, origin: "https://evil.example.com" };
      for (const method of ["PUT", "DELETE"]) {
        const mine = `/api/following/${ALICE}/${BOB}`;
        assert.strictEqual((yield* ask(method, mine, undefined, evil)).status, 403);
        // The page still shows Bob, and the cookie is Alice's by now.
        const his = yield* ask(method, `/api/following/${BOB}/${BOB}`, undefined, session);
        assert.strictEqual(his.status, 409);
        assert.include(his.body.message, "another account");
      }
      assert.strictEqual((yield* ask("DELETE", "/api/session", undefined, evil)).status, 403);
      const { body } = yield* ask("GET", "/api/session", undefined, session);
      assert.deepStrictEqual(body, { address: ALICE, following: [] });
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("leaves nothing in the database that opens a session", () =>
    Effect.gen(function* () {
      const file = yield* database;
      const ask = yield* start(file);
      const { session } = yield* ask("POST", "/api/session", yield* sign(ask));
      const id = session.cookie.split("=")[1]!;
      const files = [file, `${file}-wal`].filter(existsSync).map((each) => readFileSync(each));
      const kept = Buffer.concat(files).toString("latin1");
      assert.include(kept.toLowerCase(), ALICE.toLowerCase());
      assert.notInclude(kept, id);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("asks the browser that no other site shows its page", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const { frames } = yield* ask("GET", "/api/session");
      assert.strictEqual(frames, "frame-ancestors 'none'");
    }),
  );

  it.effect("ends the session before it when it signs in again", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const first = yield* ask("POST", "/api/session", yield* sign(ask));
      const second = yield* ask("POST", "/api/session", yield* sign(ask), first.session);
      assert.isNull((yield* ask("GET", "/api/session", undefined, first.session)).body);
      assert.isNotNull((yield* ask("GET", "/api/session", undefined, second.session)).body);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is told what is wrong with its request", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const long = { message: "", signature: `0x${"00".repeat(80_000)}` };
      const refused = [
        ["no JSON", 400, "This is no JSON"],
        [{ message: "hi" }, 400, "This is no signed message"],
        [long, 413, "This signature is too long"],
      ] as const;
      for (const [body, status, message] of refused) {
        const answer = yield* ask("POST", "/api/session", body);
        assert.deepStrictEqual([answer.status, answer.body], [status, { message }]);
      }
    }),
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

layer(Local.chain(anvil), { excludeTestServices: true })("a contract account", (it) => {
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

  it.effect("signs in before it is deployed, when the signature says how to deploy it", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      // A factory that deploys the account above, whatever it is asked, and what it would deploy.
      const factory = Address.makeUnsafe("0xfac7000000000000000000000000000000000001");
      const init = "6f631626ba7e60e01b60005260206000f35f5260106010f3";
      yield* Anvil.setCode(factory, `0x77${init}5f525f601860085ff500`);
      const account = yield* Address.fromCreate2({
        from: factory,
        salt: `0x${"00".repeat(32)}`,
        initCodeHash: yield* Hash.keccak256Hex(`0x${init}`),
      });
      const { body: given } = yield* ask("POST", "/api/nonce");
      const fields = { domain: site.host, uri: site.origin, address: account, ...given };
      const { text: message } = yield* Siwe.make(fields);
      // ERC-6492: the factory, the call that deploys, the signature, then a mark.
      const wrapped = yield* Abi.encode(
        [Abi.address, Abi.bytes, Abi.bytes],
        [factory, "0x", "0x1234"],
      );
      const plain = yield* ask("POST", "/api/session", { message, signature: "0x1234" });
      assert.strictEqual(plain.status, 401);
      const signature = `${wrapped}${"6492".repeat(16)}`;
      const { body } = yield* ask("POST", "/api/session", { message, signature });
      assert.strictEqual(body.address, Address.checksum(account));
      assert.strictEqual(yield* Eth.getCode(account), "0x");
    }),
  );

  it.effect("signs in as a Safe, once two owners have signed", () =>
    Effect.gen(function* () {
      const ask = yield* start(yield* database);
      const [alice, bob] = yield* Eth.accounts();
      const page = yield* TestSafe.make({ owners: [alice!, bob!], threshold: 2 });
      const App = SignOnly.connected().pipe(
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

layer(Local.chain(mainnet), { excludeTestServices: true })("in production", (it) => {
  it.effect("opens one session for one message, with two processes over one file", () =>
    Effect.gen(function* () {
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const DATABASE = yield* database;
      // As the README starts it.
      const serve = Effect.gen(function* () {
        const PORT = yield* Effect.promise(freePort);
        const env = { ...process.env, SITE_URL: site.origin, RPC_URL: httpUrl, DATABASE, PORT };
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            spawn("node", ["src/server/main.ts"], { cwd: join(import.meta.dirname, ".."), env }),
          ),
          (server) => Effect.sync(() => server.kill()),
        );
        const ask = (method: string, path: string, body?: unknown) =>
          fetch(`http://127.0.0.1:${PORT}/api/${path}`, {
            method,
            headers: { origin: site.origin },
            ...(body !== undefined && { body: JSON.stringify(body) }),
          });
        // It listens a moment before its routes are there, and answers 503 until then.
        yield* Effect.tryPromise(() => ask("GET", "session")).pipe(
          Effect.filterOrFail(({ status }) => status !== 503),
          Effect.retry(Schedule.spaced("50 millis")),
        );
        return ask;
      });
      const servers = yield* Effect.all([serve, serve], { concurrency: 2 });
      for (let round = 0; round < 20; round++) {
        const statuses = yield* Effect.gen(function* () {
          const given: any = yield* Effect.promise(async () =>
            (await servers[0]("POST", "nonce")).json(),
          );
          const signed = yield* Siwe.signIn({ domain: site.host, uri: site.origin, ...given });
          return yield* Effect.promise(() =>
            Promise.all(
              [...servers, ...servers].map(async (ask) => {
                return (await ask("POST", "session", signed)).status;
              }),
            ),
          );
        });
        assert.strictEqual(statuses.filter((status) => status === 200).length, 1);
        assert.strictEqual(statuses.filter((status) => status === 401).length, 3);
      }
    }).pipe(Effect.provide(Alice)),
  );
});

/** A port nobody listens on. */
const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return `${port}`;
};
