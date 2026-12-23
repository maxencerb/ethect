import { assert } from "@effect/vitest";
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
// two routes and its `server.ts`, as the page has them. The wallet is a `TestWallet` over the
// anvil of the harness, `location` is the one of `https://app.example.com`, and `fetch` hands
// the request to the route.

const location = { host: "app.example.com", origin: "https://app.example.com" };

// --- `server.ts`, `nonce.ts` and `session.ts` --------------------------------------------------

/** The server of the page. It has one node: the anvil of the harness stands for mainnet. */
const serverOf = (nonces: Layer.Layer<Siwe.Nonces> = Siwe.noncesInMemory()) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const Server = Layer.merge(nonces, Transport.layer(local.pipe(Transport.http(httpUrl))));
    const runtime = ManagedRuntime.make(Layer.provide(Server, FetchHttpClient.layer));
    yield* Effect.addFinalizer(() => runtime.disposeEffect);

    const sessions = new Map<string, Address.Address>();
    const open = (address: Address.Address): string => {
      const id = crypto.randomUUID();
      sessions.set(id, address);
      return id;
    };
    const accountOf = (cookies: string | null): Address.Address | undefined =>
      sessions.get(/(?:^|; )session=([^;]*)/.exec(cookies ?? "")?.[1] ?? "");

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
        if (request.headers.get("origin") !== "https://app.example.com") {
          return yield* refuse(403, "The request is from another site");
        }
        const body = yield* Effect.tryPromise(() => request.json());
        const signed = yield* Schema.decodeUnknownEffect(Siwe.signedSchema)(body);
        const { address } = yield* Siwe.verify(signed, { domain: "app.example.com" });
        const headers = {
          "set-cookie": `session=${open(address)}; HttpOnly; Secure; SameSite=Lax; Path=/`,
        };
        return Response.json({ address: Address.checksum(address) }, { headers });
      }).pipe(
        Effect.catchTag("SiweRefused", ({ message }) => refuse(401, message)),
        Effect.catchTags({
          SiweMalformed: ({ message }) => refuse(400, message),
          SchemaError: () => refuse(400, "The body is no signed message"),
          UnknownError: () => refuse(400, "The body is no JSON"),
        }),
        runtime.runPromise,
      );

    /** `fetch`, to these two routes. A browser adds the origin of its page. */
    const answers: Array<Response> = [];
    const fetch = async (
      path: string,
      init: { readonly body?: string },
      from = location.origin,
    ) => {
      const request = new Request(new URL(path, location.origin), {
        method: "POST",
        headers: { origin: from },
        ...init,
      });
      const answer = await (path === "/api/nonce" ? nonce() : session(request));
      answers.push(answer.clone());
      return answer;
    };
    return { accountOf, answers, fetch };
  });
type Server = Effect.Success<ReturnType<typeof serverOf>>;

/** The cookies a browser sends back, once the server has set them. */
const cookiesOf = ({ answers }: Server) =>
  answers.flatMap((answer) =>
    answer.headers.getSetCookie().map((cookie) => cookie.slice(0, cookie.indexOf(";"))),
  );

// --- `SignIn.tsx` and `onPick.ts` ------------------------------------------------------------

const postTo =
  ({ fetch }: Server) =>
  (path: string, body?: unknown) =>
    Effect.promise(() =>
      fetch(path, body === undefined ? {} : { body: JSON.stringify(body) }).then(
        (answer): Promise<any> => answer.json(),
      ),
    );

/** The button. The chain is the one of the harness, where the page has mainnet. */
const button = (app: Ethect, server: Server) => {
  const post = postTo(server);
  const signIn = Effect.gen(function* () {
    const { nonce } = yield* post("/api/nonce");
    const signed = yield* Siwe.signIn({
      domain: location.host,
      uri: location.origin,
      chainId: local.id,
      nonce,
      statement: "Sign in to Example.",
    });
    const { address, refused } = yield* post("/api/session", signed);
    return (refused ?? `Signed in as ${address}`) as string;
  }).pipe(Effect.catch((error) => Effect.succeed(error.message)));
  /** A click, and what the button then says. */
  return Effect.map(app.click(signIn), (exit) =>
    Exit.isSuccess(exit) ? exit.value : "The server did not answer",
  );
};

const onPick = (wallet: Wallets.Wallet, nonce: string) =>
  Siwe.connect(wallet, {
    domain: location.host,
    uri: location.origin,
    chainId: local.id,
    nonce,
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
  it.effect("signs in: a nonce, a signature, a session", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page();
      assert.strictEqual(
        yield* button(app, server),
        `Signed in as ${Address.checksum(aliceKey.address)}`,
      );
      const cookies = cookiesOf(server);
      assert.lengthOf(cookies, 1);
      assert.strictEqual(server.accountOf(`theme=dark; ${cookies[0]}`), aliceKey.address);
      assert.isUndefined(server.accountOf("session=another"));
      assert.isUndefined(server.accountOf(null));
    }),
  );

  it.effect("says that the user refused, and signs in at the next click", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const someone = user("personal_sign");
      const { app } = yield* page(someone.approve);
      assert.match(yield* button(app, server), /refused/);
      assert.lengthOf(cookiesOf(server), 0);
      someone.relent();
      assert.match(yield* button(app, server), /^Signed in as 0x/);
    }),
  );

  it.effect("answers each refusal with its status, and opens no session", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app } = yield* page();
      const { nonce } = yield* postTo(server)("/api/nonce");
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
        Effect.promise(() => server.fetch("/api/session", { body }, from).then((a) => a.status));
      const signed = JSON.stringify(yield* Effect.promise(() => sign({})));
      const forEvil = yield* Effect.promise(() => sign({ domain: "evil.example" }));

      assert.strictEqual(yield* statusOf(signed, "https://evil.example"), 403);
      assert.strictEqual(yield* statusOf(JSON.stringify(forEvil)), 401);
      assert.strictEqual(yield* statusOf("no JSON"), 400);
      assert.strictEqual(yield* statusOf("{}"), 400);
      assert.strictEqual(yield* statusOf('{"message":"Hello","signature":"0x"}'), 400);
      assert.lengthOf(cookiesOf(server), 0);
      // None of them took the nonce. The one that passes does.
      assert.strictEqual(yield* statusOf(signed), 200);
      assert.strictEqual(yield* statusOf(signed), 401);
      assert.lengthOf(cookiesOf(server), 1);
    }),
  );

  it.effect("connects and signs in from the picker", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { app, wallet, testWallet } = yield* page(undefined, false);
      const { nonce } = yield* postTo(server)("/api/nonce");
      const exit = yield* app.click(onPick(wallet, nonce));
      assert.isTrue(Exit.isSuccess(exit));
      const signed = Exit.isSuccess(exit) ? exit.value : undefined;
      const { address } = yield* postTo(server)("/api/session", signed);
      assert.strictEqual(address, Address.checksum(aliceKey.address));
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
        });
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
      assert.match(yield* button(app, split), /^Signed in as 0x/);
      assert.deepStrictEqual(
        sent.map(([command, , ...rest]) => [command, ...rest]),
        [["SET", "1", "EX", "600"], ["GETDEL"]],
      );
      assert.strictEqual(kept.size, 0);
    }),
  );
});
