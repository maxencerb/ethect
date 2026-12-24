import { assert, vi } from "@effect/vitest";
import { Context, Effect, Exit, Layer, ManagedRuntime, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Redis } from "effect/persistence/Redis";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { Address, Connection, Signer, Transport, Wallets } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import { AnvilNode, TestWallet } from "../../src/testing.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { alice as aliceKey } from "../signer/local/kit.ts";
import { asked, type Ethect, ethect, user } from "./ethect.ts";

// The guide `guides/sign-in`, run without React and without a browser: its `SignIn.tsx`, its
// routes and its `server.ts`, as the page has them. The wallet is a `TestWallet` over the
// anvil of the harness, `location` is the one of `https://app.example.com`, and `fetch` hands
// the request to the route.

const location = { host: "app.example.com", origin: "https://app.example.com" };

// --- `server.ts`, `nonce.ts`, `session.ts` and `account.ts` ------------------------------------

/** The server of the page. It has one node: the anvil of the harness stands for mainnet. */
const serverOf = (nonces: Layer.Layer<Siwe.Nonces> = Siwe.noncesInMemory()) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const Server = Layer.merge(nonces, Transport.layer(local.pipe(Transport.http(httpUrl))));
    const runtime = ManagedRuntime.make(Layer.provide(Server, FetchHttpClient.layer));
    yield* Effect.addFinalizer(() => runtime.disposeEffect);

    const site = new URL("https://app.example.com"); // its `SITE_URL`
    const DAY = 86_400;
    const sessions = new Map<string, { address: Address.Address; until: number }>();
    const idOf = (cookies: string | null) =>
      /(?:^|; )session=([^;]*)/.exec(cookies ?? "")?.[1] ?? "";
    const cookie = (id: string, seconds: number) =>
      `session=${id}; Max-Age=${seconds}; HttpOnly; SameSite=Lax; Path=/` +
      (site.protocol === "https:" ? "; Secure" : "");

    const open = (address: Address.Address): string => {
      const id = crypto.randomUUID();
      sessions.set(id, { address, until: Date.now() + DAY * 1000 });
      return cookie(id, DAY);
    };
    const accountOf = (cookies: string | null): Address.Address | undefined => {
      const session = sessions.get(idOf(cookies));
      return session && Date.now() < session.until ? session.address : undefined;
    };
    const close = (cookies: string | null): string => {
      sessions.delete(idOf(cookies));
      return cookie("", 0);
    };

    const nonce = (): Promise<Response> =>
      Siwe.nonce.pipe(
        Effect.map((nonce) => Response.json({ nonce })),
        runtime.runPromise,
      );

    const refuse = (status: number, refused: string) =>
      Effect.succeed(Response.json({ refused }, { status }));

    const session = (request: Request): Promise<Response> =>
      Effect.gen(function* () {
        // Another site cannot sign its visitor in here, with an account of its own.
        if (request.headers.get("origin") !== site.origin) {
          return yield* refuse(403, `This server is for ${site.origin}`);
        }
        const body = yield* Effect.tryPromise(() => request.json());
        const signed = yield* Schema.decodeUnknownEffect(Siwe.signedSchema)(body);
        const { address } = yield* Siwe.verify(signed, { domain: site.host });
        return Response.json(
          { address: Address.checksum(address) },
          { headers: { "set-cookie": open(address) } },
        );
      }).pipe(
        Effect.catchTag("SiweRefused", ({ message }) => refuse(401, message)),
        Effect.catchTags({
          SiweMalformed: ({ message }) => refuse(400, message),
          SchemaError: () => refuse(400, "The body is no signed message"),
          UnknownError: () => refuse(400, "The body is no JSON"),
        }),
        runtime.runPromise,
      );

    const account = (request: Request): Response => {
      const address = accountOf(request.headers.get("cookie"));
      return Response.json({ address: address ? Address.checksum(address) : null });
    };
    const signOut = (request: Request): Response => {
      if (request.headers.get("origin") !== site.origin) {
        return Response.json({ refused: `This server is for ${site.origin}` }, { status: 403 });
      }
      const headers = { "set-cookie": close(request.headers.get("cookie")) };
      return Response.json({ address: null }, { headers });
    };

    const routes: Record<string, (request: Request) => Response | Promise<Response>> = {
      "POST /api/nonce": nonce,
      "POST /api/session": session,
      "GET /api/account": account,
      "POST /api/sign-out": signOut,
    };
    /** The cookies of the browser. An empty one is removed. */
    const jar = new Map<string, string>([["theme", "dark"]]);
    const cookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");

    /** `fetch`, to these routes. A browser adds the origin of its page, and its cookies. */
    const fetch = async (
      path: string,
      init: { readonly method: string; readonly body?: string },
      from = location.origin,
    ) => {
      const request = new Request(new URL(path, location.origin), {
        headers: { origin: from, cookie: cookies() },
        ...init,
      });
      const answer = await routes[`${init.method} ${path}`]!(request);
      for (const line of answer.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (value) jar.set(name!, value);
        else jar.delete(name!);
      }
      return answer;
    };
    return { accountOf, cookies, fetch };
  });
type Server = Effect.Success<ReturnType<typeof serverOf>>;

// --- `SignIn.tsx` and `onPick.ts` ------------------------------------------------------------

const askOf =
  ({ fetch }: Server) =>
  (method: "GET" | "POST", path: string, body?: unknown) =>
    Effect.promise(() =>
      fetch(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }).then(
        (answer): Promise<any> => answer.json(),
      ),
    );

interface User {
  readonly address: string | null;
  readonly refused?: string;
}

/** The component, without React: what it renders with, after the page loads and after a click. */
const button = (app: Ethect, server: Server) =>
  Effect.gen(function* () {
    const ask = askOf(server);
    const signIn = Effect.gen(function* () {
      const wallet = yield* Connection.get;
      if (wallet.status !== "connected") return { refused: "Connect a wallet first" };
      const { nonce } = yield* ask("POST", "/api/nonce");
      const signed = yield* Siwe.signIn({
        domain: location.host,
        uri: location.origin,
        chainId: wallet.chainId,
        nonce,
        statement: "Sign in to Example.",
      });
      return yield* ask("POST", "/api/session", signed);
    }).pipe(Effect.catch((error) => Effect.succeed({ refused: error.message })));

    let user: User | undefined;
    const show = (exit: Exit.Exit<Partial<User>, unknown>) =>
      (user = {
        address: user?.address ?? null,
        ...(Exit.isSuccess(exit) ? exit.value : { refused: "The server did not answer" }),
      });
    show(yield* app.click(ask("GET", "/api/account")));
    return {
      user: () => user!,
      /** A click, and what the component then renders with. */
      click: Effect.suspend(() =>
        Effect.map(app.click(user!.address ? ask("POST", "/api/sign-out") : signIn), show),
      ),
    };
  });

const onPick = (server: Server, wallet: Wallets.Wallet, nonce: string) =>
  Effect.gen(function* () {
    const signed = yield* Siwe.connect(wallet, {
      domain: location.host,
      uri: location.origin,
      chainId: local.id,
      nonce,
    });
    return yield* askOf(server)("POST", "/api/session", signed);
  });

/** A page with one wallet, connected when `connected` says so. */
const page = (approve?: ReturnType<typeof user>["approve"], connected = true) =>
  Effect.gen(function* () {
    const testWallet = yield* TestWallet.make({
      accounts: [aliceKey.address],
      ...(approve && { approve }),
    });
    const wallet: Wallets.Wallet = {
      id: "test",
      name: "Test",
      provider: Effect.succeed(testWallet.provider),
    };
    const app = yield* ethect(Wallets.of([wallet]));
    if (connected) yield* app.click(Connection.connect(wallet));
    return { app, wallet, testWallet };
  });

anvil("guides/sign-in", (it) => {
  const alice = Address.checksum(aliceKey.address);

  it.effect("signs in, is still signed in after a reload, and signs out", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page();
      const first = yield* button(app, server);
      assert.deepStrictEqual(first.user(), { address: null });
      assert.deepStrictEqual(yield* first.click, { address: alice });
      assert.strictEqual(server.accountOf(server.cookies()), aliceKey.address);
      assert.isUndefined(server.accountOf("session=another"));
      assert.isUndefined(server.accountOf(null));

      const reloaded = yield* button(app, server);
      assert.deepStrictEqual(reloaded.user(), { address: alice });
      const stolen = server.cookies();
      assert.deepStrictEqual(yield* reloaded.click, { address: null });
      assert.strictEqual(server.cookies(), "theme=dark");
      assert.isUndefined(server.accountOf(stolen));
      assert.deepStrictEqual((yield* button(app, server)).user(), { address: null });
    }),
  );

  it.effect("ends a session after a day", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page();
      yield* (yield* button(app, server)).click;
      const now = Date.now();
      const clock = vi.spyOn(Date, "now");
      yield* Effect.addFinalizer(() => Effect.sync(() => clock.mockRestore()));
      clock.mockReturnValue(now + 86_000_000);
      assert.strictEqual(server.accountOf(server.cookies()), aliceKey.address);
      clock.mockReturnValue(now + 86_500_000);
      assert.isUndefined(server.accountOf(server.cookies()));
    }),
  );

  it.effect("asks for a wallet first", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page(undefined, false);
      assert.deepStrictEqual(yield* (yield* button(app, server)).click, {
        address: null,
        refused: "Connect a wallet first",
      });
    }),
  );

  it.effect("says that the user refused, and signs in at the next click", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const someone = user("personal_sign");
      const { app } = yield* page(someone.approve);
      const signIn = yield* button(app, server);
      const { address, refused } = yield* signIn.click;
      assert.isNull(address);
      assert.match(refused!, /refused/);
      assert.strictEqual(server.cookies(), "theme=dark");
      someone.relent();
      assert.deepStrictEqual(yield* signIn.click, { address: alice });
    }),
  );

  it.effect("answers each refusal with its status, and opens no session", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page();
      const { nonce } = yield* askOf(server)("POST", "/api/nonce");
      const sign = (more: Partial<Siwe.Fields>) =>
        app.runtime.runPromise(
          Siwe.signIn({
            domain: location.host,
            uri: location.origin,
            chainId: local.id,
            nonce,
            ...more,
          }),
        );
      const statusOf = (body: string, from?: string) =>
        Effect.promise(() =>
          server.fetch("/api/session", { method: "POST", body }, from).then((a) => a.status),
        );
      const signed = JSON.stringify(yield* Effect.promise(() => sign({})));
      const forEvil = yield* Effect.promise(() => sign({ domain: "evil.example" }));

      assert.strictEqual(yield* statusOf(signed, "https://evil.example"), 403);
      assert.strictEqual(yield* statusOf(JSON.stringify(forEvil)), 401);
      assert.strictEqual(yield* statusOf("no JSON"), 400);
      assert.strictEqual(yield* statusOf("{}"), 400);
      assert.strictEqual(yield* statusOf('{"message":"Hello","signature":"0x"}'), 400);
      assert.strictEqual(server.cookies(), "theme=dark");
      // None of them took the nonce. The one that passes does.
      assert.strictEqual(yield* statusOf(signed), 200);
      assert.strictEqual(yield* statusOf(signed), 401);
      assert.strictEqual(server.accountOf(server.cookies()), aliceKey.address);

      // Another site does not sign its visitor out either.
      const out = yield* Effect.promise(() =>
        server.fetch("/api/sign-out", { method: "POST" }, "https://evil.example"),
      );
      assert.strictEqual(out.status, 403);
      assert.strictEqual(server.accountOf(server.cookies()), aliceKey.address);
    }),
  );

  it.effect("connects and signs in from the picker", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app, wallet, testWallet } = yield* page(undefined, false);
      const { nonce } = yield* askOf(server)("POST", "/api/nonce");
      const exit = yield* app.click(onPick(server, wallet, nonce));
      assert.deepStrictEqual(exit, Exit.succeed({ address: alice }));
      assert.strictEqual(server.accountOf(server.cookies()), aliceKey.address);
      const state = yield* Effect.promise(() => app.runtime.runPromise(Connection.get));
      assert.strictEqual(state.status, "connected");
      assert.include(yield* asked(testWallet), "personal_sign");
    }),
  );

  it.effect("asks a contract account on the node of its chain", () =>
    Effect.gen(function* () {
      const address = yield* deploy(Account, aliceKey.address);
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const verify = (signed: Siwe.Signed) =>
        Effect.gen(function* () {
          const { chainId } = yield* Siwe.parse(signed.message);
          return yield* Siwe.verify(signed, { domain: "app.example.com" }).pipe(
            Transport.on(chainId),
          );
        }).pipe(
          Effect.catchTag("TransportUnknownChain", ({ message }) =>
            Effect.fail(new Siwe.Malformed({ field: "chainId", message })),
          ),
        );
      const Nodes = Transport.chains([
        mainnet.pipe(Transport.http("http://127.0.0.1:1")),
        local.pipe(Transport.http(httpUrl)),
      ]).pipe(Layer.provide(FetchHttpClient.layer));
      const { app } = yield* page();
      yield* Effect.gen(function* () {
        const nonce = yield* Siwe.nonce;
        // The wallet signs with the key that owns the contract, and the message names the contract.
        const { text } = yield* Siwe.make({
          domain: location.host,
          uri: location.origin,
          chainId: local.id,
          nonce,
          address,
        });
        const signature = yield* Effect.promise(() =>
          app.runtime.runPromise(Signer.signMessage(text)),
        );
        const message = yield* verify({ message: text, signature });
        assert.strictEqual(message.address, address);

        // A chain the server does not read is a bad message: the route answers 400.
        const elsewhere = yield* Effect.flip(
          verify({ message: text.replace(`Chain ID: ${local.id}`, "Chain ID: 5"), signature }),
        );
        assert.strictEqual(elsewhere._tag, "SiweMalformed");
        assert.include(elsewhere.message, "chain 5");
      }).pipe(Effect.provide(Layer.merge(Nodes, Siwe.noncesInMemory())));
    }),
  );

  it.effect("keeps the nonces in Redis, for two servers", () =>
    Effect.gen(function* () {
      const kept = new Map<string, string>();
      const sent: Array<ReadonlyArray<string>> = [];
      const answers: Record<string, (key: string, value?: string) => unknown> = {
        SET: (key, value) => (kept.set(key, value!), "OK"),
        GETDEL: (key) => {
          const value = kept.get(key) ?? null;
          kept.delete(key);
          return value;
        },
      };
      const FakeRedis = Layer.succeed(Redis)({
        send: (command: string, ...args: ReadonlyArray<string>) =>
          Effect.sync(() => {
            sent.push([command, ...args]);
            return answers[command]!(args[0]!, args[1]);
          }),
      } as unknown as Context.Service.Shape<typeof Redis>);

      const failed = Effect.mapError(
        (cause: Error) => new Siwe.NoncesError({ message: "Redis did not answer", cause }),
      );
      const NoncesInRedis = Layer.effect(Siwe.Nonces)(
        Effect.map(Redis, (redis) => ({
          keep: (nonce) => failed(redis.send("SET", `nonce:${nonce}`, "1", "EX", "600")),
          take: (nonce) =>
            failed(redis.send("GETDEL", `nonce:${nonce}`)).pipe(Effect.map((kept) => kept === "1")),
        })),
      );

      const Nonces = Layer.provide(NoncesInRedis, FakeRedis);
      const [one, two] = [yield* serverOf(Nonces), yield* serverOf(Nonces)];
      const { app } = yield* page();
      // The nonce comes from one server, and the sign-in goes to the other.
      const split: Server = {
        ...two,
        fetch: (path, init) => (path === "/api/nonce" ? one : two).fetch(path, init),
      };
      assert.deepStrictEqual(yield* (yield* button(app, split)).click, { address: alice });
      assert.deepStrictEqual(
        sent.map(([command, , ...rest]) => [command, ...rest]),
        [["SET", "1", "EX", "600"], ["GETDEL"]],
      );
      assert.strictEqual(kept.size, 0);
    }),
  );
});
